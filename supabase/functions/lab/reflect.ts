// 實驗推論步驟（reflect）：學生做完實驗、上傳紀錄頁後，針對數據／圖表推論、是否符合預期、誤差原因、改進方法寫看法。
// 不計分。每題可複選預設選項（老師可改）＋自己打字；「無／無法判斷」這類互斥選項不能和其他選項同時勾。
// AI 回饋會對照學生上傳的紀錄頁照片，每人每步最多 2 次。
//
// content = { intro, aiFeedback: boolean, hints: boolean, items: [{ id, prompt, multi, options: [{ text, exclusive }] }] }
// 學生作答存在 lab_attempts.answers['reflect:<stepId>'] = { picks: { itemId: number[] }, texts: { itemId: string }, feedback: [{ at, text, model }] }
import type { Row } from '../_shared/db.ts';
import { type Me, type Req, fail, newId, requireStudent, requireTeacher } from './context.ts';
import { type Exp, type Step, assertUnlocked, infoText, markDone, openAttempt, ownExp, studentExp } from './experiments.ts';
import { askAiJson } from './ai.ts';
import { dataText } from './data.ts';
import { teamInputs } from './group.ts';
import { hintView } from './hint.ts';

export const FEEDBACK_LIMIT = 2;
const TEXT_MAX = 500;
const keyOf = (stepId: string) => 'reflect:' + stepId;

// ---------- 設定 ----------

export function normalizeReflectContent(c: Row | undefined, label: string) {
  c = c || {};
  const items = (Array.isArray(c.items) ? c.items : []).map((it: Row, j: number) => {
    const il = label + ' 第 ' + (j + 1) + ' 題';
    const prompt = String(it.prompt || '').trim();
    if (!prompt) fail(il + '：請輸入題目');
    const options = (Array.isArray(it.options) ? it.options : []).map((o: Row | string) => {
      const text = String(typeof o === 'string' ? o : o?.text || '').trim().slice(0, 100);
      return { text, exclusive: typeof o === 'object' && !!o?.exclusive };
    });
    if (options.some((o: Row) => !o.text)) fail(il + '：選項不可空白');
    if (options.length > 15) fail(il + '：選項最多 15 個');
    return { id: /^r[0-9a-z]{1,16}$/.test(String(it.id || '')) ? String(it.id) : '', prompt, multi: it.multi !== false, options };
  });
  if (!items.length) fail(label + '：至少需要一題');
  if (items.length > 8) fail(label + '：最多 8 題');
  // id 要穩定（作答用 id 對應），重複或沒有才產生新的
  const used = new Set<string>();
  items.forEach((it: Row) => { if (!it.id || used.has(it.id)) it.id = newId('r'); used.add(it.id); });
  return { intro: String(c.intro || ''), aiFeedback: c.aiFeedback !== false, hints: c.hints !== false, items };
}

// ---------- 學生 ----------

/** 這一步目前的作答（含 AI 回饋、剩幾次） */
export function reflectState(st: Step, answers: Row) {
  const d = answers?.[keyOf(st.id)] || {};
  const feedback = Array.isArray(d.feedback) ? d.feedback : [];
  return {
    picks: d.picks || {}, texts: d.texts || {}, feedback,
    aiLeft: st.content.aiFeedback ? Math.max(0, FEEDBACK_LIMIT - feedback.length) : 0,
  };
}

/** 整理學生送來的勾選與文字；違反單選／互斥規則就丟錯 */
export function cleanInput(st: Step, a: Row) {
  const picks: Record<string, number[]> = {}, texts: Record<string, string> = {};
  for (const it of st.content.items as Row[]) {
    const raw = Array.isArray(a.picks?.[it.id]) ? a.picks[it.id] : [];
    const p = [...new Set<number>(raw.map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n < it.options.length))].sort((x, y) => x - y);
    if (!it.multi && p.length > 1) fail('「' + it.prompt + '」只能選一個');
    const ex = p.find(n => it.options[n].exclusive);
    if (ex !== undefined && p.length > 1) fail('「' + it.prompt + '」選了「' + it.options[ex].text + '」就不能再勾其他選項');
    if (p.length) picks[it.id] = p;
    const t = String(a.texts?.[it.id] || '').trim();
    if (t.length > TEXT_MAX) fail('「' + it.prompt + '」最多 ' + TEXT_MAX + ' 字');
    if (t) texts[it.id] = t;
  }
  return { picks, texts };
}

const missingItems = (st: Step, picks: Row, texts: Row) =>
  (st.content.items as Row[]).map((it, j) => (picks[it.id]?.length || texts[it.id] ? 0 : j + 1)).filter(Boolean);

export async function loadReflect(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const e = await studentExp(req, s, a.expId);
  const att = await openAttempt(req, s, e);
  const st = assertUnlocked(e, a.stepId, att.done_steps || []);
  if (st.type !== 'reflect') fail('步驟類型不正確');
  return { s, e, att, st };
}

/** 寫入作答（保留 AI 回饋紀錄）；重新讀一次再寫，避免蓋掉同時存的題目作答 */
async function writeReflect(req: Req, att: Row, st: Step, patch: Row) {
  const [cur] = await req.db.select('lab_attempts', { id: att.id });
  const answers: Row = { ...(cur.answers || {}) };
  answers[keyOf(st.id)] = { ...(answers[keyOf(st.id)] || {}), ...patch };
  await req.db.update('lab_attempts', { id: att.id }, { answers });
  att.answers = answers;
  return answers;
}

/** 儲存推論；complete＝true 時每題至少要勾一個或寫字才算完成 */
export async function saveReflect(req: Req, me: Me, a: Row) {
  const { att, st } = await loadReflect(req, me, a);
  const { picks, texts } = cleanInput(st, a);
  const answers = await writeReflect(req, att, st, { picks, texts });
  let done: string[] = att.done_steps || [];
  if (a.complete) {
    const miss = missingItems(st, picks, texts);
    if (miss.length) fail('第 ' + miss.join('、') + ' 題還沒作答（可以勾選，也可以自己寫）');
    done = await markDone(req, att, st.id);
  }
  return { doneStepIds: done, reflect: reflectState(st, answers) };
}

const FEEDBACK_SYSTEM = [
  '你是台灣國中自然科老師。學生剛做完實驗、上傳了實驗紀錄頁照片，接著寫下「實驗推論」。',
  '請對照學生自己的數據（系統輸入的數字與照片裡的紀錄、手繪圖），給學生回饋：',
  '- 推論是否和他自己的數據、圖表一致（例如數據其實符合預期，他卻勾不符合）。',
  '- 誤差原因是否合理、是否對應到他數據中真正怪的地方；改進方法是否能解決他提出的誤差。',
  '- 勾「無法判斷」或寫得很少的學生，給一個具體的思考方向（例如「看看你的圖，哪一條線比較陡？」）。',
  '- 2～4 句、語氣友善、先肯定再建議；不要直接給完整標準答案，不要打分數。',
  '- 照片看不清楚或沒有照片時，只依文字回饋，並提醒可以對照自己的紀錄。',
  '- 全部使用繁體中文（台灣用語）。',
].join('\n');

/** 學生的作答整理成文字（給 AI 與匯出用） */
export function answerLines(st: Step, picks: Row, texts: Row) {
  return (st.content.items as Row[]).map((it, j) => {
    const chosen = (picks[it.id] || []).map((n: number) => it.options[n]?.text).filter(Boolean);
    return '【第 ' + (j + 1) + ' 題】' + it.prompt + '\n  勾選：' + (chosen.length ? chosen.join('；') : '（沒有勾）') + '\n  自己寫：' + (texts[it.id] || '（沒有寫）');
  }).join('\n');
}

/** 取這次作答每個照片步驟最新一次上傳的照片（最多 3 張；整組交的用小組的）；讀不到就不帶照片 */
async function latestPhotos(req: Req, e: Exp, ups: Row[]) {
  const ids: string[] = [];
  for (const st of e.steps.filter(x => x.type === 'photo')) {
    const last = ups.filter(u => u.step_id === st.id).sort((x, y) => y.round - x.round)[0];
    (last?.files || []).forEach((f: Row) => ids.push(f.id));
  }
  if (!ids.length) return [];
  try { return (await req.ctx.relay.get(ids.slice(0, 3))).map(x => ({ mime: x.mime, data: x.data })); }
  catch (err) { console.error('reflect photos', err); return []; }
}

/** 請 AI 看看：先存目前作答，再對照照片給回饋（每人每步最多 2 次；失敗不算次數） */
export async function reflectFeedback(req: Req, me: Me, a: Row) {
  const { s, e, att, st } = await loadReflect(req, me, a);
  if (!st.content.aiFeedback) fail('這一步沒有開放 AI 回饋');
  const { picks, texts } = cleanInput(st, a);
  await writeReflect(req, att, st, { picks, texts });
  const miss = missingItems(st, picks, texts);
  if (miss.length) fail('請先完成第 ' + miss.join('、') + ' 題，再請 AI 看看');
  const before = reflectState(st, att.answers);
  if (before.aiLeft <= 0) fail('AI 回饋已經用完 ' + FEEDBACK_LIMIT + ' 次了');
  const inp = await teamInputs(req, e, s, att);
  const images = await latestPhotos(req, e, inp.uploads);
  const text = [
    '實驗：' + e.title + (e.description ? '（' + e.description + '）' : ''),
    images.length ? '前面附的是學生上傳的實驗紀錄頁照片（共 ' + images.length + ' 張）。' : '（學生沒有上傳照片，或照片讀不到，只能依文字回饋。）',
    dataText(e, inp.answers),
    st.content.intro ? '老師的說明：' + st.content.intro : '',
    '', '學生的實驗推論：', answerLines(st, picks, texts),
  ].filter(x => x !== '').join('\n');
  const { out, model } = await askAiJson(req, {
    system: FEEDBACK_SYSTEM, text, images, maxTokens: 4000,
    schema: { type: 'object', properties: { feedback: { type: 'string' } }, required: ['feedback'], additionalProperties: false },
  });
  const fb = String(out.feedback || '').trim();
  if (!fb) fail('AI 沒有回覆內容，請再試一次');
  const answers = await writeReflect(req, att, st, { feedback: [...before.feedback, { at: req.iso, text: fb, model }] });
  await req.audit(me, 'reflect.feedback', att.id, st.id);
  return reflectState(st, answers);
}

// ---------- 老師 ----------

/** 推論統計與逐人作答：指派班級每位學生的勾選（索引）、文字、AI 回饋 */
export async function reflectReport(req: Req, me: Me, a: Row) {
  const e = await ownExp(req, me, a.expId);
  const steps = e.steps.filter(st => st.type === 'reflect');
  const atts = await req.db.select('lab_attempts', { exp_id: e.id });
  const byKey = Object.fromEntries(atts.map(x => [x.student_key, x]));
  const rows = req.roster.filter(r => e.classes.includes(String(r.cls ?? ''))).map(r => {
    const s = req.studentOf(r), att = byKey[s.key];
    const answers: Record<string, Row> = {};
    for (const st of steps) {
      const d = reflectState(st, att?.answers || {});
      answers[st.id] = { picks: d.picks, texts: d.texts, feedback: d.feedback.map((f: Row) => f.text), hints: hintView(st, att?.answers || {}), done: (att?.done_steps || []).includes(st.id) };
    }
    return { key: s.key, cls: s.cls, seat: s.seat, name: s.name, state: att ? att.status : 'not_started', answers };
  }).sort((x, y) => x.cls.localeCompare(y.cls, 'zh-Hant', { numeric: true }) || Number(x.seat) - Number(y.seat));
  return {
    title: e.title, classes: e.classes,
    steps: steps.map(st => ({ stepId: st.id, title: st.title, items: st.content.items })),
    rows,
  };
}

const DRAFT_SYSTEM = [
  '你是台灣國中自然科老師，要替一個實驗設計「實驗推論」的勾選選項，讓寫不出來的學生可以用勾的完成。',
  '請產生 4 題，順序固定：',
  '1. 從數據和圖表可以推論出什麼？（multi=true）選項是學生可能得出的正確或常見推論 5～7 個。',
  '2. 實驗結果符合預期嗎？（multi=false）選項固定：符合／大致符合，但有幾個數據怪怪的／不符合／無法判斷。',
  '3. 如果有誤差，可能是哪裡造成的？（multi=true）分成「變因沒控制好」與「操作上的錯誤」兩類、共 8～12 個，用「變因：」「操作：」開頭標示，要貼近這個實驗的器材與步驟。',
  '4. 如果再做一次，要怎麼改進？（multi=true）6～8 個，盡量對應第 3 題的誤差。',
  '- 每題最後加上互斥選項（exclusive=true）：第 1 題「無法判斷」；第 3 題「無明顯誤差」「無法判斷」；第 4 題「無」「無法判斷」。第 2 題的「無法判斷」也設 exclusive=true。',
  '- 選項要短（30 字內）、國中生看得懂、用繁體中文（台灣用語）。',
].join('\n');

/** 依實驗內容請 AI 產生推論題目與選項草稿（不存檔，老師在編輯器修改後再儲存） */
export async function reflectDraft(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const d = a.exp || {};
  const parts = ['實驗名稱：' + String(d.title || '（未命名）')];
  if (d.description) parts.push('說明：' + d.description);
  for (const st of (d.steps || []) as Row[]) {
    if (st.type === 'info' && infoText(st.content)) parts.push('【' + st.title + '】\n' + infoText(st.content));
    if (st.type === 'photo') {
      if (st.content?.prompt) parts.push('拍照說明：' + st.content.prompt);
      if (st.content?.referenceData) parts.push('標準答案數據：' + st.content.referenceData);
      const rub = (st.content?.rubric || []).map((r: Row) => r.name + (r.check ? '：' + r.check : '')).join('；');
      if (rub) parts.push('紀錄頁評分規準：' + rub);
    }
  }
  const { out } = await askAiJson(req, {
    system: DRAFT_SYSTEM, text: parts.join('\n\n'), maxTokens: 6000,
    schema: {
      type: 'object', required: ['items'], additionalProperties: false,
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object', required: ['prompt', 'multi', 'options'], additionalProperties: false,
            properties: {
              prompt: { type: 'string' }, multi: { type: 'boolean' },
              options: { type: 'array', items: { type: 'object', required: ['text', 'exclusive'], additionalProperties: false, properties: { text: { type: 'string' }, exclusive: { type: 'boolean' } } } },
            },
          },
        },
      },
    },
  });
  if (!Array.isArray(out.items) || !out.items.length) fail('AI 回覆格式不正確，請再試一次');
  return normalizeReflectContent({ items: out.items }, 'AI 草稿').items;
}
