// AI 老師診斷步驟（diagnose）：放在數據紀錄、手繪圖之後。可疑點由程式算（trend.ts，和圖上圈起來的點相同），
// AI 只負責說明哪裡正確、可能的原因、手繪圖的問題，並提問引導；AI 失敗時仍有程式找到的可疑點，學生不會卡住。
// 有可疑點時學生三選一：更正抄錯或算錯的數字（fix）／重做實驗（redo）／時間不夠，寫說明（必填）。不計分。
//
// 保留原始數據：學生上傳手繪圖（看得到電腦圖）或診斷過之後，數據就鎖住，只有在這一步選 fix／redo 並寫原因才能改；
// 每次診斷都存下當時的整份數據，老師看得到每一版與修改原因（diagnoseReport）。
//
// content = { intro, hints, team }（team 自動跟著它診斷的數據步驟：整組交的數據就整組一份診斷）
// 作答存在 lab_attempts.answers['diagnose:<stepId>'] = { runs: Run[], revise: { kind, reason, at, by } | null, explain: { missed, variable } | null, finished }
// 第一次填完的數據另存 answers['orig:<數據步驟 id>']
import type { Row } from '../_shared/db.ts';
import { type Me, type Req, type Student, fail, requireStudent } from './context.ts';
import { type Exp, type Step, assertUnlocked, markDone, openAttempt, ownExp, studentExp } from './experiments.ts';
import { askAiJson } from './ai.ts';
import { dataState, dataText, isFull, wrongDeltas } from './data.ts';
import { byPatch, isTeamKey, isTeamStep, parseTeamKey, teamBy, teamInputs, teamLabel, teamTarget, writeTeamAnswers } from './group.ts';
import { hintView } from './hint.ts';
import { type Pt, outliers } from './trend.ts';

export const MAX_RUNS = 3;
const TEXT_MAX = 500, TEXT_MIN = 4;
const keyOf = (stepId: string) => 'diagnose:' + stepId;
export const origKey = (dataStepId: string) => 'orig:' + dataStepId;
const KINDS = ['fix', 'redo'];

type Data = ReturnType<typeof dataState>;
export interface Suspect { series: number; i: number; name: string; x: number; y: number; dir: 'high' | 'low'; text: string }
interface AiSay { good: string[]; points: { no: number; say: string; factors: string[] }[]; graph: { ok: boolean; text: string }[]; question: string; overall: string }
interface Run { at: string; by: string; data: Data; suspects: Suspect[]; ai: AiSay | null; error: string; model: string; from: { kind: string; reason: string } | null }

// ---------- 設定 ----------

export const normalizeDiagnoseContent = (c: Row | undefined) => ({ intro: String(c?.intro || '').trim().slice(0, 1000), hints: c?.hints !== false, team: false });

/** 這個診斷步驟看的是哪一個數據步驟：前面最近的一個 */
export const dataStepOf = (e: { steps: Step[] }, st: Step) => e.steps.slice(0, e.steps.findIndex(x => x.id === st.id)).filter(x => x.type === 'data').at(-1);
/** 這個數據步驟由哪個診斷步驟看 */
const diagOf = (e: Exp, dataSt: Step) => e.steps.find(x => x.type === 'diagnose' && dataStepOf(e, x)?.id === dataSt.id);

/** 存檔時檢查順序，並讓 team 跟著數據步驟 */
export function linkDiagnose(steps: Step[]) {
  const used = new Set<string>();
  steps.forEach((st, i) => {
    if (st.type !== 'diagnose') return;
    const d = dataStepOf({ steps }, st);
    if (!d) fail('步驟 ' + i + '：「AI 老師診斷」要放在「數據紀錄」後面');
    if (used.has(d!.id)) fail('步驟 ' + i + '：同一個「數據紀錄」只能有一個「AI 老師診斷」');
    used.add(d!.id);
    st.content.team = !!d!.content.team;
  });
}

// ---------- 可疑點 ----------

/** 「加熱時間（分鐘）」、1.5 → 「加熱時間 1.5 分鐘」 */
function withUnit(label: string, v: number) {
  const m = /^(.*?)\s*[（(]([^（）()]+)[）)]\s*$/.exec(label);
  return m ? m[1] + ' ' + v + ' ' + m[2] : label + ' ' + v;
}

/** 和趨勢圖圈起來的點相同：有變化量看變化量（直線從第一點出發），沒有就看原始數據 */
export function suspectsOf(st: Step, d: Data): Suspect[] {
  const c = st.content, grid = c.delta ? d.deltas : d.values;
  const pts = grid.map(row => d.x.map((x, i) => ({ i, x, y: row[i] })).filter((p): p is { i: number; x: number; y: number } => p.y !== null));
  const ys = pts.flat().map(p => p.y);
  const range = ys.length ? Math.max(...ys) - Math.min(...ys) : 0;
  return pts.flatMap((row, k) => {
    const off = outliers(row.map(p => [p.x, p.y] as Pt), range, c.delta ? d.x[0] : undefined);
    return row.flatMap((p, j): Suspect[] => {
      if (!off[j]) return [];
      const name = c.series[k].name, dir = off[j] > 0 ? 'high' : 'low';
      return [{ series: k, i: p.i, name, x: p.x, y: p.y, dir,
        text: name + '，' + withUnit(c.xLabel || 'X', p.x) + '：' + withUnit((c.delta ? c.deltaLabel : c.yLabel) || '數值', p.y) + '，比同一條線其他點的走向' + (dir === 'high' ? '偏高' : '偏低') }];
    });
  });
}

// ---------- 學生 ----------

/** 這一步目前的狀態（學生、老師共用） */
export function diagnoseState(st: Step, answers: Row) {
  const d = answers?.[keyOf(st.id)] || {};
  const runs: Run[] = Array.isArray(d.runs) ? d.runs : [];
  return {
    runs, revise: (d.revise || null) as Row | null, explain: (d.explain || null) as { missed: string; variable: string } | null, finished: !!d.finished,
    runsLeft: Math.max(0, MAX_RUNS - runs.length),
  };
}

const sameData = (a: Data, b: Data) => JSON.stringify([a.x, a.values, a.deltas]) === JSON.stringify([b.x, b.values, b.deltas]);

/** 數據步驟現在能不能改；不能就回傳給學生看的原因。answers＝存這份數據的紀錄（整組交就是小組的） */
export async function dataLock(req: Req, e: Exp, dataSt: Step, answers: Row, attIds: string[]) {
  const dg = diagOf(e, dataSt);
  if (!dg) return '';
  const s = diagnoseState(dg, answers);
  if (s.finished) return '「' + dg.title + '」已經完成，數據不能再改';
  if (s.revise) return '';
  const how = '，要修改請到「' + dg.title + '」選「更正數字」或「重做實驗」並寫下原因';
  if (s.runs.length) return '數據已經診斷過' + how;
  const draw = e.steps.filter(x => x.type === 'photo' && x.content.compare).map(x => x.id);
  if (!draw.length) return '';
  const [up] = await req.db.select('lab_uploads', { attempt_id: attIds, step_id: draw }, { limit: 1, columns: 'id' });
  return up ? '已經上傳手繪圖，原始數據要保留' + how : '';
}

export async function loadDiagnose(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const e = await studentExp(req, s, a.expId);
  const att = await openAttempt(req, s, e);
  const st = assertUnlocked(e, a.stepId, att.done_steps || []);
  if (st.type !== 'diagnose') fail('步驟類型不正確');
  const dataSt = dataStepOf(e, st);
  if (!dataSt) fail('這個診斷步驟前面沒有數據紀錄，請告訴老師');
  const target: Row = isTeamStep(st) ? (await teamTarget(req, e, s)).tatt : att;
  const [cur] = await req.db.select('lab_attempts', { id: target.id });
  const answers: Row = cur.answers || {};
  const state = diagnoseState(st, answers);
  if (state.finished) fail('這一步已經完成了');
  return { s, e, att, st, dataSt: dataSt!, target, answers, state };
}
type Loaded = Awaited<ReturnType<typeof loadDiagnose>>;

/** 寫回診斷狀態（check 用最新的紀錄再檢查一次，不合就丟錯，避免組員同時操作互相蓋掉） */
async function write(req: Req, x: Loaded, patch: Row, more: (answers: Row) => Row = a => a, check: (answers: Row) => void = () => {}) {
  return writeTeamAnswers(req, x.target.id, cur => {
    check(cur);
    let next: Row = { ...cur, [keyOf(x.st.id)]: { ...(cur[keyOf(x.st.id)] || {}), ...patch } };
    if (isTeamStep(x.st)) next = byPatch(x.st.id, x.s, req.iso)(next);
    return more(next);
  });
}
const MOVED = '組員剛剛更新了這一步，請重新整理後再看看';
const unchanged = (x: Loaded) => (cur: Row) => {
  if (JSON.stringify(cur[keyOf(x.st.id)] || {}) !== JSON.stringify(x.answers[keyOf(x.st.id)] || {})) fail(MOVED);
};

const SYSTEM = [
  '你是台灣國中自然科老師，正在看一組學生剛做完的實驗。請像老師一樣診斷他的數據、紀錄和手繪關係圖，引導他自己找出問題。',
  '「程式找到的可疑點」是用趨勢線算出來的，請以它為準：每一個可疑點都要回一筆 points（no＝編號），不要自己增加或刪除可疑點。',
  '- good：1～3 句，具體說出做得正確的地方（例如哪條線的數據很穩定、哪個變因關係看得出來）。',
  '- points.say：這個點哪裡怪，要請學生回想當時的什麼情況。points.factors：2～4 個可能的因素，貼近這個實驗的器材與步驟，包含變因沒控制好與操作失誤。',
  '- 你沒有看到實驗過程，只能說「可能」，不可以斷定原因。',
  '- 絕對不可以說這個數字「應該是多少」，也不要建議把數字改成某個值；數據要改只能因為抄錯、算錯或重做。',
  '- graph：看手繪關係圖（軸的名稱與單位、刻度、描點、直線的畫法、是否過原點），每項一句，正確 ok=true、有問題 ok=false；照片是數據表時，也可以指出和系統輸入的數字不同的地方。',
  '- 沒有照片就讓 graph 是空陣列；照片看不清楚就只寫一筆 ok=false 說看不清楚，不可以猜照片裡的數字。',
  '- question：一個引導思考的問題，不要直接給答案。沒有可疑點時，問他怎麼從圖看出變因之間的關係。',
  '- overall：1～2 句總評，語氣友善，不打分數。',
  '- 全部使用繁體中文（台灣用語），國中生看得懂。',
].join('\n');

const strs = { type: 'array', items: { type: 'string' } };
const obj = (properties: Row) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const SCHEMA = obj({
  good: strs,
  points: { type: 'array', items: obj({ no: { type: 'integer' }, say: { type: 'string' }, factors: strs }) },
  graph: { type: 'array', items: obj({ ok: { type: 'boolean' }, text: { type: 'string' } }) },
  question: { type: 'string' }, overall: { type: 'string' },
});

/** AI 回覆整理成固定格式；可疑點以程式算的為準 */
function cleanAi(out: Row, n: number): AiSay {
  const t = (v: unknown, max = 400) => String(v ?? '').trim().slice(0, max);
  const list = (v: unknown, max: number) => (Array.isArray(v) ? v : []).map(o => t(o, 200)).filter(Boolean).slice(0, max);
  const seen = new Set<number>();
  return {
    good: list(out.good, 4),
    points: (Array.isArray(out.points) ? out.points : []).map((p: Row) => ({ no: Number(p?.no), say: t(p?.say), factors: list(p?.factors, 5) }))
      .filter((p: { no: number; say: string }) => Number.isInteger(p.no) && p.no >= 1 && p.no <= n && p.say && !seen.has(p.no) && !!seen.add(p.no)),
    graph: (Array.isArray(out.graph) ? out.graph : []).map((g: Row) => ({ ok: g?.ok === true, text: t(g?.text) })).filter((g: { text: string }) => g.text).slice(0, 6),
    question: t(out.question), overall: t(out.overall),
  };
}

/** 診斷步驟之前各照片步驟最新一次的照片（最多 3 張）；整組診斷只看整組交的照片。讀不到就不帶 */
async function photosFor(req: Req, x: Loaded) {
  const ups = (await teamInputs(req, x.e, x.s, x.att)).uploads;
  const list: { id: string; title: string }[] = [];
  for (const p of x.e.steps.slice(0, x.e.steps.indexOf(x.st)).filter(p => p.type === 'photo' && (!isTeamStep(x.st) || isTeamStep(p)))) {
    const last = ups.filter(u => u.step_id === p.id).sort((m, n) => n.round - m.round)[0];
    (last?.files || []).forEach((f: Row) => list.push({ id: f.id, title: p.title + (p.content.compare ? '（手繪關係圖）' : '') }));
  }
  const use = list.slice(-3);
  if (!use.length) return { images: [], titles: [] as string[] };
  try { return { images: (await req.ctx.relay.get(use.map(f => f.id))).map(f => ({ mime: f.mime, data: f.data })), titles: use.map(f => f.title) }; }
  catch (err) { console.error('diagnose photos', err); return { images: [], titles: [] as string[] }; }
}

/** 請 AI 老師診斷：存下當時的數據、可疑點與 AI 的說明；更正或重做後可以再診斷，總共 MAX_RUNS 次。AI 失敗的那次可以重試、不多算 */
export async function diagnoseRun(req: Req, me: Me, a: Row) {
  const x = await loadDiagnose(req, me, a);
  const { state, dataSt, answers } = x;
  const data = dataState(dataSt, answers);
  if (!isFull(dataSt, data)) fail('「' + dataSt.title + '」還有格子沒填，填完再請 AI 老師看');
  if (dataSt.content.delta && wrongDeltas(data).length) fail('「' + dataSt.title + '」的「' + dataSt.content.deltaLabel + '」有格子算錯，請先改好');
  const last = state.runs.at(-1);
  const retry = !!last && !last.ai && !state.revise;
  if (last && !retry) {
    if (!state.revise) fail('這份數據已經診斷過了');
    if (sameData(last.data, data)) fail('數據和上次診斷時一樣。請先到「' + dataSt.title + '」改好，或按「不改了」');
    if (state.runs.length >= MAX_RUNS) fail('診斷已經用完 ' + MAX_RUNS + ' 次了');
  }
  const suspects = suspectsOf(dataSt, data);
  const { images, titles } = await photosFor(req, x);
  const prev = state.revise ? last! : null;
  const text = [
    '實驗：' + x.e.title + (x.e.description ? '（' + x.e.description + '）' : ''),
    images.length ? '前面附的照片：' + titles.map((t, i) => '第 ' + (i + 1) + ' 張＝' + t).join('；') : '（沒有照片，graph 請回空陣列。）',
    dataText({ ...x.e, steps: [dataSt] }, answers),
    '程式找到的可疑點：' + (suspects.length ? '\n' + suspects.map((p, i) => (i + 1) + '. ' + p.text).join('\n') : '沒有（points 請回空陣列）'),
    prev ? '學生上次診斷後選擇「' + (state.revise!.kind === 'redo' ? '重做實驗' : '更正抄錯或算錯的數字') + '」，他寫的原因：' + state.revise!.reason
      + (state.revise!.kind === 'fix' ? '\n照片可能是更正前拍的，數字和現在不同時請提醒他更新紀錄簿和圖。' : '') : '',
  ].filter(Boolean).join('\n\n');

  let ai: AiSay | null = null, error = '', model = '';
  try {
    const r = await askAiJson(req, { system: SYSTEM, text, images, schema: SCHEMA, maxTokens: 6000 });
    ai = cleanAi(r.out, suspects.length); model = r.model;
  } catch (err) { error = err instanceof Error ? err.message : String(err); }
  const run: Run = { at: req.iso, by: x.s.name, data, suspects, ai, error, model,
    from: retry ? last!.from : state.revise ? { kind: String(state.revise.kind), reason: String(state.revise.reason) } : null };
  const next = await write(req, x, { runs: [...(retry ? state.runs.slice(0, -1) : state.runs), run], revise: null }, undefined, cur => {
    unchanged(x)(cur);
    if (!sameData(dataState(dataSt, cur), data)) fail('診斷時數據又被改了，請再按一次');
  });
  await req.audit(me, 'diagnose.run', x.target.id, x.st.id + ' 可疑 ' + suspects.length + (error ? ' AI 失敗：' + error : ''));
  return { diagnose: diagnoseState(x.st, next) };
}

const needText = (v: unknown, what: string) => {
  const t = String(v || '').trim();
  if (t.length < TEXT_MIN) fail(what + '（至少 ' + TEXT_MIN + ' 個字）');
  if (t.length > TEXT_MAX) fail('最多 ' + TEXT_MAX + ' 字');
  return t;
};

/** 選「更正數字」或「重做實驗」：寫原因後才解鎖數據；重做會清空表格。cancel＝不改了，數據回到上次診斷的樣子 */
export async function diagnoseRevise(req: Req, me: Me, a: Row) {
  const x = await loadDiagnose(req, me, a);
  const last = x.state.runs.at(-1);
  if (!last) fail('請先請 AI 老師診斷');
  const dk = 'data:' + x.dataSt.id;
  if (a.cancel) {
    if (!x.state.revise) fail('現在沒有在修改數據');
    await write(req, x, { revise: null }, cur => ({ ...cur, [dk]: last!.data }), unchanged(x));
    return true;
  }
  if (x.state.revise) fail('已經在修改數據了');
  if (!KINDS.includes(a.kind)) fail('請選擇要更正數字還是重做實驗');
  if (x.state.runs.length >= MAX_RUNS) fail('診斷已經用完 ' + MAX_RUNS + ' 次，請寫說明完成這一步');
  const reason = needText(a.reason, a.kind === 'fix' ? '請寫出哪一格抄錯或算錯' : '請寫出為什麼要重做、這次要注意什麼');
  const blank = { x: last!.data.x, values: last!.data.values.map(r => r.map(() => null)), deltas: last!.data.deltas.map(r => r.map(() => null)) };
  await write(req, x, { revise: { kind: a.kind, reason, at: req.iso, by: x.s.name } }, cur => (a.kind === 'redo' ? { ...cur, [dk]: blank } : cur), unchanged(x));
  await req.audit(me, 'diagnose.revise', x.target.id, a.kind + ' ' + reason.slice(0, 100));
  return true;
}

/** 完成這一步；最後一次診斷還有可疑點時，一定要說明少考慮了什麼、哪個變因沒控制好 */
export async function diagnoseFinish(req: Req, me: Me, a: Row) {
  const x = await loadDiagnose(req, me, a);
  const last = x.state.runs.at(-1);
  if (!last) fail('請先請 AI 老師診斷');
  if (x.state.revise) fail('數據還在修改中。改好後請再診斷一次，或按「不改了」');
  const explain = last!.suspects.length
    ? { missed: needText(a.missed, '請說明做實驗時少考慮了什麼'), variable: needText(a.variable, '請說明哪個變因沒控制好') } : null;
  const next = await write(req, x, { explain, finished: true }, undefined, unchanged(x));
  if (isTeamStep(x.st)) await markDone(req, x.target, x.st.id);
  const done = await markDone(req, x.att, x.st.id);
  await req.audit(me, 'diagnose.finish', x.target.id, x.st.id);
  return { doneStepIds: done, diagnose: diagnoseState(x.st, next) };
}

// ---------- 老師 ----------

/** 每位學生（整組交就是每組）的診斷過程：第一次填的數據、每一版數據、可疑點、AI 說明、修改原因、說明 */
export async function diagnoseReport(req: Req, me: Me, a: Row) {
  const e = await ownExp(req, me, a.expId);
  const atts = await req.db.select('lab_attempts', { exp_id: e.id });
  const steps = e.steps.filter(st => st.type === 'diagnose').map(st => {
    const d = dataStepOf(e, st)!, team = isTeamStep(st);
    const rows = atts.filter(x => isTeamKey(x.student_key) === team).flatMap(att => {
      const tm = team ? parseTeamKey(att.student_key) : null;
      const s: Pick<Student, 'cls' | 'seat' | 'name'> | null | undefined = tm ? { cls: tm.cls, seat: '', name: teamLabel(tm.group) } : req.studentByKey(att.student_key);
      const orig = att.answers?.[origKey(d.id)], state = diagnoseState(st, att.answers || {});
      if (!s || (!orig && !state.runs.length)) return [];
      return [{ key: att.student_key, cls: s.cls, seat: s.seat, name: s.name, orig: orig || null, ...state, hints: hintView(st, att.answers || {}), by: team ? teamBy(att, st.id) : null }];
    }).sort((m, n) => m.cls.localeCompare(n.cls, 'zh-Hant', { numeric: true }) || Number(m.seat) - Number(n.seat) || m.name.localeCompare(n.name, 'zh-Hant', { numeric: true }));
    const c = d.content;
    return { stepId: st.id, title: st.title, team, data: { title: d.title, xLabel: c.xLabel, yLabel: c.yLabel, deltaLabel: c.delta ? c.deltaLabel : '', series: c.series }, rows };
  });
  return { title: e.title, classes: e.classes, steps };
}
