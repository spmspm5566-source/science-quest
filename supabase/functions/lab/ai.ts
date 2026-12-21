// AI 批改（Claude API）。由 GAS 版 Ai.gs 移植。
//   manual     人工批改
//   ai         AI 立即批改：有把握就直接發佈；信心低或有「無法判讀」→ 進老師待批改
//   ai_review  AI 初評＋老師覆核：AI 只給建議，一律等老師發佈
// 金鑰是 Edge Function 的 secret ANTHROPIC_API_KEY／GEMINI_API_KEY（不進資料庫、不回傳前端；模型 gemini- 開頭就用 Gemini，見 gemini.ts）；
// 主模型、副模型、每日上限、信心門檻存 lab_settings。
// 有設副模型（例如主 Claude、副 Gemini）時，每張照片兩個模型各批一次交叉比對；其中一個失敗（額度用完、逾時）就改由另一個模型批兩次比對。
// 分數一律由系統依「正確」項目計算，不採用 AI 自己算的分數。
import type { Row } from '../_shared/db.ts';
import { AI_MODES, RESULT_OPTIONS, STRICTNESS_TEXT, type Me, type Req, fail, requireOwner, requireTeacher } from './context.ts';
import { normalizePhotoContent, ownUpload, rubricMax, getUpload } from './uploads.ts';
import { loadExp, recomputeScore } from './experiments.ts';
import { GEMINI_DEFAULT_MODEL, isGemini } from './gemini.ts';
import { dataText } from './data.ts';
import { answersForUpload } from './group.ts';

export { AI_MODES, STRICTNESS_TEXT };
export const AI_DEFAULT_MODEL = 'claude-sonnet-5-5';
// 這些模型支援伺服器端「拒答時改用其他模型」（fallbacks: 'default'）；其他模型不送
const FALLBACK_MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-fable-5-2'];

export const DEFAULT_PHOTO_RUBRIC = [
  { name: '照片清楚完整', check: '整張紀錄頁都有拍到，字跡可辨認，沒有嚴重反光或模糊。', points: 1 },
  { name: '手繪關係圖', check: '手繪圖有標示座標軸名稱與單位，刻度合理，描點位置正確並連線。', points: 2 },
  { name: '圖與數據一致', check: '紀錄頁上的數字與手繪圖的點，都要和學生在系統輸入的數據一致（系統沒有輸入數據時，才對照紀錄頁上的數字）；物質、時間或數值明顯對不上就判需修正。', points: 2 },
];

// ---------- 設定與用量 ----------

export async function aiSettings(req: Req) {
  const rows = await req.db.select('lab_settings', { org_id: req.orgId });
  const v = (k: string) => rows.find(r => r.key === k)?.value ?? '';
  const limit = v('ai_daily_limit'), th = v('ai_threshold');
  const model = v('ai_model') || AI_DEFAULT_MODEL;
  const model2 = v('ai_model2');
  return {
    model,
    model2: model2 === model ? '' : model2,   // 副模型（交叉比對／備援），空字串＝沒有
    dailyLimit: limit === '' ? 200 : Number(limit),
    threshold: th === '' ? 0.6 : Number(th),
  };
}
type Settings = Awaited<ReturnType<typeof aiSettings>>;

async function usageToday(req: Req) {
  const [u] = await req.db.select('lab_ai_usage', { org_id: req.orgId, day: req.today });
  return u || { org_id: req.orgId, day: req.today, calls: 0, tokens_in: 0, tokens_out: 0 };
}

/** 模型對應的金鑰有沒有設定 */
export const keyReady = (req: Req, model: string) => (isGemini(model) ? !!req.ctx.ai.hasGemini : req.ctx.ai.hasKey);
const noKey = (model: string) => (isGemini(model) ? '管理員還沒設定 Gemini 金鑰' : '管理員還沒設定 AI 金鑰');

/** 有金鑰可用的模型：主模型在前、副模型在後；都沒有就丟出原因 */
function readyModels(req: Req, set: Settings) {
  const list = [set.model, set.model2].filter((m, i, a) => m && a.indexOf(m) === i && keyReady(req, m));
  if (!list.length) fail(noKey(set.model));
  return list;
}

/** 能不能呼叫 AI，可以就先記用量（want 次，額度不夠時記剩下的，回傳實際記了幾次）；不行丟出給人看的原因（同時多人上傳時上限可能略超過幾次） */
async function precheck(req: Req, set: Settings, want = 1, model = set.model) {
  if (!keyReady(req, model)) fail(noKey(model));
  if (!(set.dailyLimit > 0)) fail('AI 批改目前停用（每日上限為 0）');
  const u = await usageToday(req);
  const left = set.dailyLimit - Number(u.calls);
  if (left <= 0) fail('已達今日 AI 批改上限（' + set.dailyLimit + ' 次），改由老師批改');
  const n = Math.min(want, left);
  await req.db.upsert('lab_ai_usage', [{ ...u, calls: Number(u.calls) + n }], ['org_id', 'day']);
  return n;
}

async function addTokens(req: Req, usage: Row | undefined) {
  if (!usage) return;
  const u = await usageToday(req);
  const inTok = Number(usage.input_tokens || 0) + Number(usage.cache_read_input_tokens || 0) + Number(usage.cache_creation_input_tokens || 0);
  await req.db.upsert('lab_ai_usage', [{ ...u, tokens_in: Number(u.tokens_in) + inTok, tokens_out: Number(u.tokens_out) + Number(usage.output_tokens || 0) }], ['org_id', 'day']);
}

// ---------- 呼叫 Claude ----------

const SYSTEM_PROMPT = [
  '你是台灣國中自然科老師的批改助理，負責看學生實驗紀錄頁的照片，依老師給的評分規準逐項判斷。',
  '',
  '判斷規則：',
  '- 每個評分項目只能給三種結果之一：「正確」、「需修正」、「無法判讀」。',
  '- 「無法判讀」只用在照片模糊、反光、裁切或字跡無法辨認，導致這一項看不出來時；內容寫錯請給「需修正」。',
  '- 依老師指定的寬鬆度判斷；有標準答案數據時，請和學生的數據比對（實驗數據有合理誤差）。',
  '- 絕對不要猜或編造照片上的字和數字：看不清楚的格子在 summary 寫「看不清」。照片有摩爾紋（翻拍螢幕的條紋）、模糊或反光，使數字讀不出來時，「照片清楚完整」要判「需修正」，和數字有關的項目判「無法判讀」，confidence 給 0.3 以下。',
  '- 規準和計算有關時（例如上升溫度＝每個時間點的溫度－初溫），要用 summary 抄到的數字自己逐格算一次，再和學生寫的比對；全部算對就給「正確」，不要只憑印象說「似乎有誤」。',
  '- 判「需修正」時，評語要指出是哪一格或哪一個點、學生寫多少、應該是多少；指不出具體錯在哪裡，就不能判「需修正」。',
  '- 評語和結果必須一致：評語說「沒錯」「正確」就不能給「需修正」；拿不準時給「正確」並把 confidence 調低，讓老師覆核。',
  '- comment：每項一兩句，具體指出哪裡對或要怎麼改，語氣友善，寫給學生看。',
  '- summary：最先寫。照實抄下照片上看到的關鍵內容（例如紀錄表的物質名稱、時間點與數值、圖的軸名稱），只寫照片上真的看得到的，不要抄提示裡的系統數據；這是給老師覆核用的，之後的判斷要以這裡抄到的內容為依據。',
  '- numbers：緊接在 summary 之後。依照片上紀錄表的順序（由上到下、由左到右），只列出學生在表格格子裡寫的數字，不含表頭（例如時間「0分」「半分鐘」）、單位、頁碼和圖上的刻度；看不清的格子直接略過，不要猜。沒有紀錄表就給空陣列。',
  '- overall：一句話的整體評語，寫給學生看。',
  '- confidence：0 到 1，代表你對整體判斷的把握；照片不清楚、看不懂學生寫什麼或規準難以判斷時要給低分。',
  '- items 的數量與順序必須和評分規準完全一致，name 照抄規準的項目名稱。',
  '- 全部使用繁體中文（台灣用語）。',
].join('\n');

// summary 放第一個：讓 AI 先把照片上的字抄出來，再逐項判斷（先判斷再描述時，AI 容易直接照抄系統數據、沒有真的看照片）
const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    numbers: { type: 'array', items: { type: 'number' } },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, result: { type: 'string', enum: RESULT_OPTIONS }, comment: { type: 'string' } },
        required: ['name', 'result', 'comment'],
        additionalProperties: false,
      },
    },
    overall: { type: 'string' },
    confidence: { type: 'number' },
  },
  required: ['summary', 'numbers', 'items', 'overall', 'confidence'],
  additionalProperties: false,
};

/** 有系統數據時，提醒 AI 以系統數據為準，照片對不上要判需修正 */
function withDataCheck(t: string) {
  return t ? t + '\n以上系統數據為準：照片上的數據表或手繪圖若和它對不上（物質、時間點或數值不同），和「數據一致」有關的項目請判「需修正」，並在評語指出哪裡不同。' : '';
}

function userText(c: Row, extra = '') {
  const lines = ['以上是學生上傳的實驗紀錄照片（共 ' + c.photoCount + ' 張）。'];
  if (c.prompt) lines.push('老師給學生的拍照說明：' + c.prompt);
  lines.push('', '寬鬆度：' + (STRICTNESS_TEXT[c.strictness] || STRICTNESS_TEXT.normal));
  if (c.referenceData) lines.push('', '標準答案數據（供比對）：', c.referenceData);
  if (extra) lines.push('', extra);
  lines.push('', '評分規準（請依序逐項判斷）：');
  c.rubric.forEach((r: Row, i: number) => lines.push((i + 1) + '. ' + r.name + (r.check ? '：' + r.check : '')));
  return lines.join('\n');
}

function withFallback(model: string, body: Row) {
  return FALLBACK_MODELS.includes(model) ? { ...body, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : body;
}

/** 取出最後一個文字區塊；拒答、被截斷都當失敗 */
function replyText(msg: Row) {
  if (msg.stop_reason === 'refusal') fail('AI 拒絕批改這張照片，改由老師批改');
  if (msg.stop_reason === 'max_tokens') fail('AI 回覆太長被截斷');
  const texts = (msg.content || []).filter((b: Row) => b.type === 'text').map((b: Row) => b.text);
  if (!texts.length) fail('AI 沒有回覆內容');
  return texts[texts.length - 1] as string;
}

type Img = { mime: string; data: string };
type Graded = ReturnType<typeof normalizeAi>;

async function callGrader(req: Req, set: Settings, model: string, c: Row, images: Img[], extra = '', usages?: Row[]): Promise<Graded> {
  const msg = await req.ctx.ai.create(withFallback(model, {
    model,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{
      role: 'user',
      content: [
        ...images.map(im => ({ type: 'image', source: { type: 'base64', media_type: im.mime, data: im.data } })),
        { type: 'text', text: userText(c, extra) },
      ],
    }],
  }));
  // 同時批兩次時先收集用量，等兩次都回來再依序記（同時寫會互相蓋掉）
  if (usages) usages.push(msg.usage); else await addTokens(req, msg.usage);
  let out: Row | null = null;
  try { out = JSON.parse(replyText(msg)); } catch (e) { if (e instanceof Error && e.name !== 'SyntaxError') throw e; }
  if (!out || !Array.isArray(out.items)) fail('AI 回覆格式不正確');
  return normalizeAi(c, out!, String(msg.model || model), set.threshold, req.iso);
}

/** 從 AI 抄到的內容取出所有數字（比對兩次批改用） */
export function summaryNumbers(s: string) {
  return (String(s || '').match(/\d+(?:\.\d+)?/g) || []).map(Number);
}

/** 兩串數字的相符比例：相同數字（含重複次數）的個數 ÷ 較長那串的個數；兩邊都少於 3 個數字時不比（當作相符） */
export function numbersAgreement(a: number[], b: number[]) {
  if (a.length < 3 && b.length < 3) return 1;
  const left = new Map<number, number>();
  a.forEach(n => left.set(n, (left.get(n) || 0) + 1));
  let same = 0;
  b.forEach(n => { const k = left.get(n) || 0; if (k > 0) { same++; left.set(n, k - 1); } });
  return same / Math.max(a.length, b.length);
}

/** 比對用的數字：優先用 AI 另外列的紀錄表數字，沒有才從 summary 抓 */
const compareNumbers = (r: Row) => (Array.isArray(r.numbers) && r.numbers.length ? r.numbers : summaryNumbers(r.summary));

export const AGREE_MIN = 0.8;

/** 一個模型失敗後，還有多少時間內可以再請另一個（成功的）模型批一次（Edge Function 最多跑 150 秒） */
export const BACKUP_WITHIN_MS = 40_000;

/** 比對結果裡另一次（副模型或同模型第二次）的內容，給老師並排看 */
const otherView = (r: Graded) => ({ model: r.model, score: r.score, max: r.max, confidence: r.confidence, summary: r.summary, overall: r.overall, items: r.items.map((x: Row) => ({ name: x.name, result: x.result, comment: x.comment })) });

/**
 * 比對兩次批改抄到的數字和各項結果；對不上就降信心、轉老師。
 * cross＝兩個不同模型（交叉比對）：分數以主模型（a）為準；同模型批兩次：取分數較低（較保守）的那次。
 */
function compareTwo(a: Graded, b: Graded, cross: boolean, threshold: number) {
  const ratio = numbersAgreement(compareNumbers(a), compareNumbers(b));
  const sameItems = a.items.every((x: Row, i: number) => x.result === b.items[i]?.result);
  const agree = ratio >= AGREE_MIN && sameItems;
  const pick = cross || a.score <= b.score ? a : b, other = pick === a ? b : a;
  const who = cross ? '兩個模型' : '兩次 AI';
  let confidence = Math.min(a.confidence, b.confidence);
  if (ratio < AGREE_MIN) {
    pick.reasons.push(who + '讀到的數字不一致（相符 ' + Math.round(ratio * 100) + '%），照片可能看不清楚');
    confidence = Math.min(confidence, 0.3);
  }
  if (!sameItems) pick.reasons.push(who + '批改的結果不同' + (cross ? '（' + other.model + '：' + other.items.map((x: Row) => x.result).join('、') + '）' : ''));
  if (confidence < threshold && !pick.reasons.some((r: string) => r.startsWith('AI 信心'))) {
    pick.reasons.push('AI 信心 ' + confidence.toFixed(2) + ' 低於門檻 ' + threshold);
  }
  return { ...pick, confidence, check: { kind: cross ? 'cross' : 'same', agree, ratio: Math.round(ratio * 100) / 100, summary2: other.summary, other: otherView(other) } };
}

const single = (r: Graded, why: string) => { r.reasons.push(why); return { ...r, check: { kind: 'single', agree: false, ratio: 0, summary2: '', other: null } }; };
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 一張照片批兩次再比對（照片看不清楚時，AI 常會自己編數字，而且每次編的不一樣）。
 * 有副模型：主、副模型同時各批一次（交叉比對）；只有一個模型：同一個模型批兩次。
 * 其中一個失敗（額度用完、逾時、金鑰問題）且時間還夠 → 成功的那個模型再批一次，仍然做比對。
 * 每次呼叫都算一次 AI 額度。
 */
async function gradeAi(req: Req, set: Settings, c: Row, images: Img[], extra = '') {
  const ready = readyModels(req, set);
  const [m1, m2] = ready.length > 1 ? ready : [ready[0], ready[0]];
  if (await precheck(req, set, 2, m1) < 2) {
    // 今日額度只剩一次：只批一次，交給老師確認
    return single(await callGrader(req, set, m1, c, images, extra), '今日 AI 額度只剩一次，沒有做兩次比對');
  }
  const t0 = Date.now();
  const usages: Row[] = [];
  // 同時批兩次時先收集用量，等兩次都回來再依序記（同時寫會互相蓋掉）
  const [r1, r2] = await Promise.allSettled([callGrader(req, set, m1, c, images, extra, usages), callGrader(req, set, m2, c, images, extra, usages)]);
  for (const u of usages) await addTokens(req, u);
  if (r1.status === 'rejected' && r2.status === 'rejected') {
    if (m1 === m2) throw r1.reason;
    fail(m1 + '：' + errText(r1.reason) + '；' + m2 + '：' + errText(r2.reason));
  }
  if (r1.status === 'fulfilled' && r2.status === 'fulfilled') return compareTwo(r1.value, r2.value, m1 !== m2, set.threshold);

  const ok = r1.status === 'fulfilled' ? r1.value : (r2 as PromiseFulfilledResult<Graded>).value;
  const okModel = r1.status === 'fulfilled' ? m1 : m2, badModel = okModel === m1 ? m2 : m1;
  const bad = r1.status === 'rejected' ? r1.reason : (r2 as PromiseRejectedResult).reason;
  const note = (m1 === m2 ? '兩次 AI 批改有一次失敗' : badModel + ' 批改失敗') + '（' + errText(bad) + '）';
  if (Date.now() - t0 > BACKUP_WITHIN_MS) return single(ok, note + '，時間不夠再批一次，沒有比對');
  try {
    if (await precheck(req, set, 1, okModel) < 1) return single(ok, note + '，今日額度已用完，沒有比對');
    const again = await callGrader(req, set, okModel, c, images, extra);
    // 備援成功、兩次一致時照常可以直接發佈：這段說明只記在 check.note 給老師看，不算轉老師的原因
    const r = compareTwo(ok, again, false, set.threshold);
    return { ...r, check: { ...r.check, note: note + '，改由 ' + okModel + ' 再批一次比對' } };
  } catch (e) {
    return single(ok, note + '；' + okModel + ' 第二次也失敗（' + errText(e) + '），沒有比對');
  }
}

/**
 * 通用：檢查額度 → 呼叫 AI → 記用量 → 解析 JSON（實驗推論回饋、選項草稿用）。失敗丟出給人看的原因。
 * 主模型失敗（額度用完、逾時…）時改用副模型。
 */
export async function askAiJson(req: Req, o: { system: string; text: string; images?: Img[]; schema: Row; maxTokens?: number }) {
  const set = await aiSettings(req);
  const ready = readyModels(req, set);
  for (let i = 0; ; i++) {
    try {
      return await askOnce(req, set, ready[i], o);
    } catch (e) {
      if (i + 1 >= ready.length || /每日上限|停用/.test(errText(e))) throw e;
    }
  }
}

async function askOnce(req: Req, set: Settings, model: string, o: { system: string; text: string; images?: Img[]; schema: Row; maxTokens?: number }) {
  await precheck(req, set, 1, model);
  const msg = await req.ctx.ai.create(withFallback(model, {
    model,
    max_tokens: o.maxTokens || 8000,
    system: o.system,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: o.schema } },
    messages: [{
      role: 'user',
      content: [
        ...(o.images || []).map(im => ({ type: 'image', source: { type: 'base64', media_type: im.mime, data: im.data } })),
        { type: 'text', text: o.text },
      ],
    }],
  }));
  await addTokens(req, msg.usage);
  let out: Row | null = null;
  try { out = JSON.parse(replyText(msg)); } catch (e) { if (e instanceof Error && e.name !== 'SyntaxError') throw e; }
  if (!out || typeof out !== 'object') fail('AI 回覆格式不正確');
  return { out: out!, model: String(msg.model || model) };
}

/** 把 AI 回覆對齊規準並算分，判斷要不要老師覆核 */
export function normalizeAi(c: Row, out: Row, model: string, threshold: number, at: string) {
  const items = c.rubric.map((r: Row, i: number) => {
    const it = out.items[i] || {};
    const result = RESULT_OPTIONS.includes(it.result) ? it.result : '無法判讀';
    return { name: r.name, result, comment: String(it.comment || '').trim(), points: r.points, score: result === '正確' ? r.points : 0 };
  });
  let conf = Number(out.confidence);
  if (isNaN(conf)) conf = 0;
  conf = Math.max(0, Math.min(1, conf));
  const reasons: string[] = [];
  if (out.items.length !== c.rubric.length) reasons.push('AI 回覆的項目數和規準不同');
  if (conf < threshold) reasons.push('AI 信心 ' + conf.toFixed(2) + ' 低於門檻 ' + threshold);
  if (items.some((x: Row) => x.result === '無法判讀')) reasons.push('有項目無法判讀');
  return {
    ok: true as const, items, summary: String(out.summary || '').trim(),
    numbers: (Array.isArray(out.numbers) ? out.numbers : []).map(Number).filter((n: number) => isFinite(n)) as number[], overall: String(out.overall || '').trim(), confidence: conf,
    score: items.reduce((s: number, x: Row) => s + x.score, 0), max: rubricMax(c.rubric), reasons, model, at, review: false,
  };
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 對一筆上傳跑 AI 批改並寫回。forceReview＝true（老師按「請 AI 批改」）時結果只當建議。
 * 不丟錯：失敗把原因寫進 ai_result，上傳維持待批改讓老師處理。
 */
export async function aiGradeUpload(req: Req, uploadId: string, forceReview = false): Promise<Row | null> {
  const [u] = await req.db.select('lab_uploads', { id: uploadId });
  if (!u) return null;
  const [att] = await req.db.select('lab_attempts', { id: u.attempt_id });
  const e = await loadExp(req, att.exp_id);
  const st = e.steps.find(x => x.id === u.step_id);
  if (!st || st.type !== 'photo') return null;
  const mode = st.content.gradingMode;
  if (mode === 'manual' && !forceReview) return null;

  const set = await aiSettings(req);
  let ai: Row;
  try {
    const imgs = await req.ctx.relay.get((u.files || []).map((f: Row) => f.id));
    ai = await gradeAi(req, set, st.content, imgs.map(x => ({ mime: x.mime, data: x.data })), withDataCheck(dataText(e, await answersForUpload(req, att, u.step_id))));
  } catch (err) {
    ai = { ok: false, error: errMsg(err), at: req.iso };
  }

  // 批改期間學生換了照片，或老師已經批改／發佈 → 這次結果作廢
  const [cur] = await req.db.select('lab_uploads', { id: uploadId });
  if (!cur || JSON.stringify(cur.files) !== JSON.stringify(u.files) || (cur.grade_status !== 'pending' && !forceReview)) return ai;
  const patch: Row = { ai_result: ai };
  if (ai.ok) {
    ai.review = forceReview || mode !== 'ai' || ai.reasons.length > 0;
    if (mode === 'ai_review') ai.reasons.unshift('這一步設定為 AI 初評＋老師覆核');
    if (!ai.review && cur.grade_status === 'pending') {
      patch.final_result = { items: ai.items, comment: ai.overall, score: ai.score, max: ai.max, gradedBy: 'AI', gradedAt: ai.at };
      patch.grade_status = 'published';
    }
  }
  await req.db.update('lab_uploads', { id: uploadId }, patch);
  if (patch.grade_status === 'published') await recomputeScore(req, cur.attempt_id);
  await req.audit('AI', ai.ok ? (patch.grade_status === 'published' ? 'ai.publish' : 'ai.suggest') : 'ai.fail', uploadId,
    ai.ok ? ai.score + '/' + ai.max + ' 信心 ' + ai.confidence : ai.error);
  return ai;
}

// ---------- 老師 ----------

const IMG_MIME = /^image\/(jpeg|png|webp)$/;

/** 試批：用編輯器目前（未存檔）的設定批改範例照片，不寫入任何資料。images = [{ mime, data(base64) }] */
export async function trialGrade(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const c = normalizePhotoContent(a.content, '試批');
  const images = (a.images || []).slice(0, 3).map((im: Row, i: number) => {
    const mime = String(im.mime || ''), data = String(im.data || '');
    if (!IMG_MIME.test(mime)) fail('第 ' + (i + 1) + ' 張不是支援的圖片格式');
    if (!data || data.length > 8 * 1024 * 1024) fail('第 ' + (i + 1) + ' 張照片是空的或太大');
    return { mime, data };
  });
  if (!images.length) fail('請先選擇範例照片');
  const set = await aiSettings(req);
  const ai = await gradeAi(req, set, c, images);
  ai.review = c.gradingMode !== 'ai' || ai.reasons.length > 0;
  return ai;
}

/** 批改畫面按「請 AI 批改」：結果只當建議 */
export async function retryAi(req: Req, me: Me, a: Row) {
  const x = await ownUpload(req, me, a.uploadId);
  if (x.u.grade_status === 'published') fail('已發佈的批改不能再請 AI 批改');
  const ai = await aiGradeUpload(req, x.u.id, true);
  if (ai && !ai.ok) fail(ai.error);
  return getUpload(req, me, a);
}

export async function defaultRubric(_req: Req, me: Me) {
  requireTeacher(me);
  return DEFAULT_PHOTO_RUBRIC.map(r => ({ ...r }));
}

// ---------- 系統管理者 ----------

const MODEL_RE = /^(claude|gemini)-[a-z0-9.-]+$/;

export async function getAiSettings(req: Req, me: Me) {
  requireOwner(me);
  const set = await aiSettings(req);
  const month = req.today.slice(0, 7);
  const rows = (await req.db.select('lab_ai_usage', { org_id: req.orgId, day: { gte: month + '-01' } })).filter(r => String(r.day).startsWith(month));
  const today = rows.find(r => r.day === req.today);
  return {
    hasKey: keyReady(req, set.model), hasKey2: !set.model2 || keyReady(req, set.model2), hasClaude: req.ctx.ai.hasKey, hasGemini: !!req.ctx.ai.hasGemini,
    defaults: { claude: AI_DEFAULT_MODEL, gemini: GEMINI_DEFAULT_MODEL }, relay: !!(req.ctx.relay.url && req.ctx.relay.secret), ...set,
    usage: {
      day: req.today, dayCalls: Number(today?.calls || 0), month,
      monthCalls: rows.reduce((s, r) => s + Number(r.calls), 0),
      monthIn: rows.reduce((s, r) => s + Number(r.tokens_in), 0), monthOut: rows.reduce((s, r) => s + Number(r.tokens_out), 0),
    },
  };
}

export async function saveAiSettings(req: Req, me: Me, a: Row) {
  requireOwner(me);
  const model = String(a.model || AI_DEFAULT_MODEL).trim();
  if (!MODEL_RE.test(model)) fail('模型名稱格式不正確（要 claude- 或 gemini- 開頭）');
  const model2 = String(a.model2 || '').trim();
  if (model2 && !MODEL_RE.test(model2)) fail('副模型名稱格式不正確（要 claude- 或 gemini- 開頭，不用就留空）');
  if (model2 === model) fail('副模型要和主模型不同（不用就留空）');
  const limit = Math.round(Number(a.dailyLimit));
  if (isNaN(limit) || limit < 0 || limit > 10000) fail('每日上限要在 0～10000 之間');
  const th = Number(a.threshold);
  if (isNaN(th) || th < 0 || th > 1) fail('信心門檻要在 0～1 之間');
  await req.db.upsert('lab_settings', [
    { org_id: req.orgId, key: 'ai_model', value: model },
    { org_id: req.orgId, key: 'ai_model2', value: model2 },
    { org_id: req.orgId, key: 'ai_daily_limit', value: String(limit) },
    { org_id: req.orgId, key: 'ai_threshold', value: String(th) },
  ], ['org_id', 'key']);
  await req.audit(me, 'ai.settings', '', model + (model2 ? '＋' + model2 : '') + ' 上限 ' + limit + ' 門檻 ' + th);
  return getAiSettings(req, me);
}

/** 測試金鑰與模型（用掉 1 次額度） */
export async function testAi(req: Req, me: Me, a: Row = {}) {
  requireOwner(me);
  const set = await aiSettings(req);
  // 可以先測畫面上還沒儲存的模型（挑一個夠快的再存）
  const model = a.model ? String(a.model).trim() : set.model;
  if (!MODEL_RE.test(model)) fail('模型名稱格式不正確（要 claude- 或 gemini- 開頭）');
  await precheck(req, set, 1, model);
  const t0 = Date.now();
  const msg = await req.ctx.ai.create(withFallback(model, {
    model, max_tokens: 2000, output_config: { effort: 'low' },
    messages: [{ role: 'user', content: '請只回覆「連線成功」四個字。' }],
  }));
  const seconds = Math.round((Date.now() - t0) / 100) / 10;
  await addTokens(req, msg.usage);
  return { model: msg.model || model, reply: replyText(msg).trim(), seconds };
}

/** 列出可用的 Gemini 模型（不用額度） */
export async function aiModels(req: Req, me: Me) {
  requireOwner(me);
  if (!req.ctx.ai.hasGemini || !req.ctx.ai.listGemini) fail('還沒設定 Gemini 金鑰');
  return { gemini: await req.ctx.ai.listGemini!() };
}
