// 課前檢核步驟（prelab）：做實驗前先確認學生懂實驗目的、變因、器材與步驟、要記錄的數據。
// 全對才通過（可無限重答，答錯標出錯題＋老師寫的提示，重答時題目與選項重新打亂）；
// 整組（扣掉老師標缺席的）都通過，後面的步驟才解鎖。少數真的過不了的學生由老師在監看頁「核可」。
// 不計分。實驗「開放中」但還沒到開放時間時，也可以先做課前檢核（例如前一天當功課）。
//
// content = { intro, remindAfter, aiFill, draftKinds:[AI 出題要用的題型], questions: [q] }
//   q = { id, kind:'single', stem, options:[], answer, hint }
//     | { id, kind:'fill',   stem, accepts:[可接受答案], hint }
//     | { id, kind:'order',  stem, items:[{ id, text }]（正確順序）, hint }
// 學生作答存在 lab_attempts.answers['prelab:<stepId>'] =
//   { tries, passed, passedAt, last:{ qid: 值 }, wrong:[qid], wrongCount:{ qid: 次數 }, fillCache:{ qid:{ 正規化答案: 對錯 } }, unlockedGroup }
//   值：單選＝原始選項索引；填空＝文字；排序＝項目 id 陣列
// 分組：lab_members 的組號（學生自選／老師改）優先，空白就讀闖關系統本期「原班」分組（groups 表，只讀）。
import type { Row } from '../_shared/db.ts';
import { type Me, type Req, type Student, fail, newId, requireStudent, requireTeacher } from './context.ts';
import { type Exp, type Step, assertUnlocked, markDone, openAttempt, ownExp, recomputeScore, studentExp } from './experiments.ts';
import { askAiJson } from './ai.ts';
import { hasTeamSteps } from './group.ts';

export const KINDS = ['single', 'fill', 'order'];
const keyOf = (stepId: string) => 'prelab:' + stepId;
const QUEST_SCENE = '原班';
const DEFAULT_GROUP_MAX = 8;
const FILL_MAX = 60;

// ======================= 設定 =======================

const text = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max);

const pickKinds = (v: unknown) => KINDS.filter(k => Array.isArray(v) && v.includes(k));

export function normalizePrelabContent(c: Row | undefined, label: string) {
  c = c || {};
  const raw = Array.isArray(c.questions) ? c.questions : [];
  if (!raw.length) fail(label + '：至少需要一題');
  if (raw.length > 20) fail(label + '：最多 20 題');
  const usedQ = new Set<string>();
  const questions = raw.map((q: Row, j: number) => {
    const ql = label + ' 第 ' + (j + 1) + ' 題';
    const kind = KINDS.includes(q.kind) ? q.kind : fail(ql + '：題型不正確');
    const stem = text(q.stem, 500);
    if (!stem) fail(ql + '：請輸入題目');
    let id = /^p[0-9a-z]{1,16}$/.test(String(q.id || '')) ? String(q.id) : '';
    if (!id || usedQ.has(id)) id = newId('p');
    usedQ.add(id);
    const base = { id, kind, stem, hint: text(q.hint, 200) };
    if (kind === 'single') {
      const options = (Array.isArray(q.options) ? q.options : []).map((o: unknown) => text(o, 100));
      if (options.length < 2 || options.length > 6 || options.some((o: string) => !o)) fail(ql + '：選項要 2～6 個且不可空白');
      const answer = Number(q.answer);
      if (!(Number.isInteger(answer) && answer >= 0 && answer < options.length)) fail(ql + '：請選擇正確答案');
      return { ...base, options, answer };
    }
    if (kind === 'fill') {
      const accepts = [...new Set((Array.isArray(q.accepts) ? q.accepts : []).map((o: unknown) => text(o, FILL_MAX)).filter(Boolean))];
      if (!accepts.length) fail(ql + '：請至少填一個可接受的答案');
      if (accepts.length > 10) fail(ql + '：可接受的答案最多 10 個');
      return { ...base, accepts };
    }
    const items = (Array.isArray(q.items) ? q.items : []).map((o: Row | string) => ({
      id: typeof o === 'object' && /^o[0-9a-z]{1,16}$/.test(String(o?.id || '')) ? String(o.id) : '',
      text: text(typeof o === 'string' ? o : o?.text, 100),
    }));
    if (items.length < 3 || items.length > 8 || items.some((o: Row) => !o.text)) fail(ql + '：排序題要 3～8 個項目且不可空白');
    const usedO = new Set<string>();
    items.forEach((o: Row) => { if (!o.id || usedO.has(o.id)) o.id = newId('o'); usedO.add(o.id); });
    return { ...base, items };
  });
  const n = Math.round(Number(c.remindAfter));
  return {
    intro: String(c.intro || ''),
    remindAfter: Number.isFinite(n) && n >= 1 && n <= 20 ? n : 3,
    aiFill: c.aiFill !== false,
    ...(pickKinds(c.draftKinds).length ? { draftKinds: pickKinds(c.draftKinds) } : {}),
    questions,
  };
}

// ======================= 出題（打亂） =======================

/** 固定種子的亂數：同一位學生同一次作答重新整理也是同樣的順序 */
function rng(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}
function shuffle<T>(xs: T[], r: () => number) {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** 學生看到的考卷：題目與選項打亂、不含正解；排序題的項目一定不是正確順序 */
export function paperOf(st: Step, seed: string) {
  const r = rng(seed);
  return shuffle(st.content.questions as Row[], r).map(q => {
    const base = { id: q.id, kind: q.kind, stem: q.stem };
    if (q.kind === 'single') return { ...base, options: shuffle(q.options.map((t: string, k: number) => ({ k, text: t })), r) };
    if (q.kind === 'fill') return base;
    let items = shuffle(q.items as Row[], r);
    if (items.every((o, i) => o.id === q.items[i].id)) items = [...items.slice(1), items[0]];
    return { ...base, items: items.map(o => ({ id: o.id, text: o.text })) };
  });
}

// ======================= 判分 =======================

const norm = (s: unknown) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s，。、．.,;；:：!！?？「」『』()（）"'“”‘’\-－_]/g, '');

/** 整理學生送來的作答（不合法的值丟掉） */
function cleanAnswers(st: Step, input: Row) {
  const out: Row = {};
  for (const q of st.content.questions as Row[]) {
    const v = input?.[q.id];
    if (v === undefined || v === null) continue;
    if (q.kind === 'single') { const n = Number(v); if (Number.isInteger(n) && n >= 0 && n < q.options.length) out[q.id] = n; }
    else if (q.kind === 'fill') { const t = text(v, FILL_MAX); if (t) out[q.id] = t; }
    else if (Array.isArray(v)) {
      const ids = new Set(q.items.map((o: Row) => o.id));
      const arr = [...new Set(v.map(String))].filter(x => ids.has(x));
      if (arr.length === q.items.length) out[q.id] = arr;
    }
  }
  return out;
}

const FILL_SYSTEM = [
  '你是台灣國中自然科老師，正在批改實驗前的填空題。',
  '每一題會給你題目、老師設定的可接受答案、學生的答案。請判斷學生的答案在這個實驗的情境下，意思是否和可接受答案相同。',
  '- 用詞、語序不同、多一兩個字、同義詞、錯字但意思明確 → 算對。',
  '- 概念不同（例如把「操縱變因」寫成「應變變因」的內容、單位或物理量不同）、太籠統到看不出懂不懂、亂寫 → 算錯。',
  '- 只回傳 JSON。',
].join('\n');

/** 填空題：先比可接受答案，比不到再一次問 AI（結果記在這位學生的紀錄，重送同樣的答案不用再問） */
async function gradeFills(req: Req, st: Step, answers: Row, cache: Row) {
  const verdict: Record<string, boolean> = {};
  const ask: Row[] = [];
  for (const q of (st.content.questions as Row[]).filter(x => x.kind === 'fill')) {
    const a = answers[q.id];
    if (!a) { verdict[q.id] = false; continue; }
    const n = norm(a);
    if (q.accepts.some((x: string) => norm(x) === n)) { verdict[q.id] = true; continue; }
    if (cache[q.id] && n in cache[q.id]) { verdict[q.id] = !!cache[q.id][n]; continue; }
    if (!st.content.aiFill || !n) { verdict[q.id] = false; continue; }
    ask.push({ q, a, n });
  }
  if (ask.length) {
    let res: Row[] = [];
    try {
      const { out } = await askAiJson(req, {
        system: FILL_SYSTEM, maxTokens: 2000,
        text: ask.map((x, i) => `【${i + 1}】題目：${x.q.stem}\n可接受答案：${x.q.accepts.join('／')}\n學生答案：${x.a}`).join('\n\n'),
        schema: { type: 'object', required: ['results'], additionalProperties: false, properties: { results: { type: 'array', items: { type: 'object', required: ['no', 'ok'], additionalProperties: false, properties: { no: { type: 'integer' }, ok: { type: 'boolean' } } } } } },
      });
      res = Array.isArray(out.results) ? out.results : [];
    } catch (e) { console.error('prelab fill ai', e); }   // AI 不能用就當作不符合（不寫進快取，下次再問）
    ask.forEach((x, i) => {
      const r = res.find(y => Number(y.no) === i + 1);
      verdict[x.q.id] = !!r?.ok;
      if (r) cache[x.q.id] = { ...(cache[x.q.id] || {}), [x.n]: !!r.ok };
    });
  }
  return verdict;
}

async function gradeAll(req: Req, st: Step, answers: Row, cache: Row) {
  const fills = await gradeFills(req, st, answers, cache);
  return (st.content.questions as Row[]).filter(q => {
    const a = answers[q.id];
    if (q.kind === 'single') return a !== Number(q.answer);
    if (q.kind === 'fill') return !fills[q.id];
    return !Array.isArray(a) || a.join() !== q.items.map((o: Row) => o.id).join();
  }).map(q => q.id as string);
}

// ======================= 分組 =======================

export const prelabStep = (e: Exp) => e.steps.find(s => s.type === 'prelab') || null;
export const stateOf = (att: Row | null | undefined, stepId: string): Row => att?.answers?.[keyOf(stepId)] || {};

export interface GroupCtx { max: number; of: (key: string) => { group: string; source: string }; member: (key: string) => Row | undefined }

/** 這個實驗的分組：lab_members 的組號優先，沒有就用闖關系統本期原班分組 */
export async function groupCtx(req: Req, e: Exp, classes: string[]): Promise<GroupCtx> {
  const [members, settings] = await Promise.all([
    req.db.select('lab_members', { exp_id: e.id }),
    req.db.select('settings', { org_id: req.orgId, key: ['目前分組期間', '組別上限'] }),
  ]);
  const cfg = Object.fromEntries(settings.map(s => [s.key, String(s.value || '').trim()]));
  const period = cfg['目前分組期間'] || '1';
  const quest: Record<string, string> = {};
  if (classes.length) {
    const rows = await req.db.select('groups', { org_id: req.orgId, period, scene: QUEST_SCENE, cls: classes }, { order: [['id', 'asc']] });
    rows.forEach(g => { quest[g.student_key] = String(g.group_no || '').trim(); });   // 每人最後一筆
  }
  const byKey = Object.fromEntries(members.map(m => [m.student_key, m]));
  const max = Number(cfg['組別上限']);
  return {
    max: Number.isInteger(max) && max > 0 && max <= 30 ? max : DEFAULT_GROUP_MAX,
    member: key => byKey[key],
    of: key => {
      const m = byKey[key];
      if (m?.group_no) return { group: String(m.group_no), source: String(m.group_by || 'teacher') };
      if (quest[key]) return { group: quest[key], source: 'quest' };
      return { group: '', source: '' };
    },
  };
}

interface Mate { key: string; seat: string; name: string; absent: boolean; passed: boolean; approved: boolean; state: Row; att: Row | null }

/** 某班某組的組員與是否解鎖：扣掉缺席的都通過；或有組員已經在這一組解鎖過（解鎖後才換進來的人不會讓整組重新鎖住） */
function groupStatus(mates: Mate[], group: string) {
  const unlocked = mates.some(m => m.state.unlockedGroup === group) || (mates.some(m => !m.absent) && mates.filter(m => !m.absent).every(m => m.passed));
  return { unlocked };
}

async function matesOf(req: Req, e: Exp, st: Step | null, g: GroupCtx, cls: string, group: string, atts?: Row[]): Promise<Mate[]> {
  const rows = req.roster.filter(r => String(r.cls ?? '') === cls && g.of(String(r.id)).group === group);
  const list = atts || await req.db.select('lab_attempts', { exp_id: e.id, student_key: rows.map(r => r.id) });
  return rows.map(r => {
    const key = String(r.id), att = list.find(x => x.student_key === key) || null, m = g.member(key), state = st ? stateOf(att, st.id) : {};
    return { key, seat: String(r.seat ?? ''), name: String(r.name ?? ''), absent: !!m?.absent, approved: !!m?.approved_at, passed: !!state.passed || !!m?.approved_at, state, att };
  }).sort((x, y) => Number(x.seat) - Number(y.seat));
}

/** 寫入課前檢核狀態；重新讀一次再寫，避免蓋掉同時存的其他作答 */
async function writeState(req: Req, attId: string, stepId: string, patch: Row) {
  const [cur] = await req.db.select('lab_attempts', { id: attId });
  const answers: Row = { ...(cur.answers || {}) };
  answers[keyOf(stepId)] = { ...(answers[keyOf(stepId)] || {}), ...patch };
  await req.db.update('lab_attempts', { id: attId }, { answers });
  return answers;
}

/**
 * 學生的分組畫面資料；自己通過＋整組解鎖時把課前檢核標成完成（後面的步驟就解鎖了），
 * 並在通過的組員紀錄上記下「在這一組解鎖過」。
 */
export async function prelabView(req: Req, e: Exp, s: Student, att: Row | null) {
  const st = prelabStep(e);
  if (!st) return null;
  const g = await groupCtx(req, e, [s.cls]);
  const { group, source } = g.of(s.key);
  const me = g.member(s.key);
  const state = stateOf(att, st.id);
  const passed = !!state.passed || !!me?.approved_at;
  const done = (att?.done_steps || []).includes(st.id);
  if (!group) return { group: '', source: '', canChoose: true, max: g.max, members: [], unlocked: false, passed, done };
  const mates = await matesOf(req, e, st, g, s.cls, group);
  const { unlocked } = groupStatus(mates, group);
  if (passed && unlocked && att && att.status !== 'submitted' && !done) {
    att.done_steps = await markDone(req, att, st.id);
    for (const m of mates) if (m.passed && m.att && m.state.unlockedGroup !== group) await writeState(req, m.att.id, st.id, { unlockedGroup: group });
  }
  return {
    group, source, canChoose: (source === 'self' || !source) && !(att?.done_steps || []).includes(st.id), max: g.max, unlocked, passed,
    done: (att?.done_steps || []).includes(st.id),
    members: mates.map(m => ({ name: m.name, seat: m.seat, me: m.key === s.key, passed: m.passed, absent: m.absent })),
  };
}

/** 學生看到的課前檢核：考卷（依作答次數打亂）、上次作答、錯題與提示 */
export function prelabState(st: Step, s: Student, att: Row | null) {
  const d = stateOf(att, st.id);
  const tries = Number(d.tries) || 0;
  const hints: Record<string, string> = {};
  (d.wrong || []).forEach((id: string) => { const q = (st.content.questions as Row[]).find(x => x.id === id); if (q?.hint) hints[id] = q.hint; });
  return {
    paper: paperOf(st, s.key + ':' + st.id + ':' + tries),
    tries, passed: !!d.passed, last: d.last || {}, wrong: d.wrong || [], hints,
  };
}

export const publicPrelabContent = (c: Row) => ({ intro: c.intro });

// ======================= 學生 API =======================

async function loadPrelab(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const e = await studentExp(req, s, a.expId);
  const st = prelabStep(e);
  if (!st) fail('這個實驗沒有課前檢核');
  const att = await openAttempt(req, s, e, false, true);
  return { s, e, st: st!, att };
}

/** 等待組員時每幾秒問一次：組員通過狀況；整組通過就解鎖 */
export async function prelabStatus(req: Req, me: Me, a: Row) {
  const { s, e, att } = await loadPrelab(req, me, a);
  const group = await prelabView(req, e, s, att);
  return { group, doneStepIds: att.done_steps || [] };
}

/** 交卷：全對才通過；錯的題目標出來、附提示，下一次題目與選項重新打亂 */
export async function prelabSubmit(req: Req, me: Me, a: Row) {
  const { s, e, st, att } = await loadPrelab(req, me, a);
  assertUnlocked(e, st.id, att.done_steps || []);
  const before = stateOf(att, st.id);
  if (before.passed) return { prelab: prelabState(st, s, att), group: await prelabView(req, e, s, att), doneStepIds: att.done_steps || [] };
  const answers = cleanAnswers(st, a.answers || {});
  const missing = (prelabState(st, s, att).paper as Row[]).map((q, i) => (q.id in answers ? 0 : i + 1)).filter(Boolean);
  if (missing.length) fail('還有第 ' + missing.join('、') + ' 題沒作答');
  const cache = { ...(before.fillCache || {}) };
  const wrong = await gradeAll(req, st, answers, cache);
  const wrongCount = { ...(before.wrongCount || {}) };
  wrong.forEach(id => { wrongCount[id] = (wrongCount[id] || 0) + 1; });
  const passed = !wrong.length;
  att.answers = await writeState(req, att.id, st.id, {
    tries: (Number(before.tries) || 0) + 1, passed, ...(passed ? { passedAt: req.iso } : {}), last: answers, wrong, wrongCount, fillCache: cache,
  });
  await req.audit(me, 'prelab.submit', att.id, passed ? 'pass' : 'wrong ' + wrong.length);
  return { prelab: prelabState(st, s, att), group: await prelabView(req, e, s, att), doneStepIds: att.done_steps || [] };
}

/** 學生自選組號（闖關系統本期沒有分組時）；已經解鎖、或組號是老師設的就不能改 */
export async function prelabGroup(req: Req, me: Me, a: Row) {
  const { s, e, st, att } = await loadPrelab(req, me, a);
  const g = await groupCtx(req, e, [s.cls]);
  const cur = g.of(s.key);
  if (cur.source === 'quest' || cur.source === 'teacher') fail('你的組別是老師分的，要換組請找老師');
  if ((att.done_steps || []).includes(st.id)) fail('你們這組已經開始實驗了，要換組請找老師');
  const n = Number(a.group);
  if (!(Number.isInteger(n) && n >= 1 && n <= g.max)) fail('請選擇第 1～' + g.max + ' 組');
  await upsertMember(req, e, s.key, { group_no: String(n), group_by: 'self' });
  await req.audit(me, 'prelab.group', att.id, String(n));
  return { group: await prelabView(req, e, s, att), doneStepIds: att.done_steps || [] };
}

export async function upsertMember(req: Req, e: Exp, key: string, patch: Row) {
  const [old] = await req.db.select('lab_members', { exp_id: e.id, student_key: key });
  const row = { group_no: '', group_by: '', absent: false, approved_at: null, approved_by: '', ...(old || {}), ...patch, org_id: req.orgId, exp_id: e.id, student_key: key, updated_at: req.iso };
  await req.db.upsert('lab_members', [row], ['exp_id', 'student_key']);
}

// ======================= 老師 API =======================

/** 即時監看：各班各組的通過狀況、每人重答次數、需要注意的學生、每題答錯人數。沒有課前檢核、只有整組交時當分組頁用 */
export async function prelabBoard(req: Req, me: Me, a: Row) {
  const e = await ownExp(req, me, a.expId);
  const st = prelabStep(e);
  if (!st && !hasTeamSteps(e)) fail('這個實驗沒有課前檢核或整組交的步驟');
  const classes = a.cls ? [String(a.cls)].filter(c => e.classes.includes(c)) : e.classes;
  const g = await groupCtx(req, e, classes);
  const atts = await req.db.select('lab_attempts', { exp_id: e.id });
  const remind = st ? Number(st.content.remindAfter) || 3 : 0;
  const groups: Row[] = [];
  const ungrouped: Row[] = [];
  const stats: Record<string, { students: number; total: number }> = {};
  for (const cls of classes) {
    const byGroup: Record<string, true> = {};
    req.roster.filter(r => String(r.cls ?? '') === cls).forEach(r => { byGroup[g.of(String(r.id)).group] = true; });
    for (const group of Object.keys(byGroup).sort((x, y) => Number(x) - Number(y) || x.localeCompare(y))) {
      const mates = await matesOf(req, e, st, g, cls, group, atts);
      const rows = mates.map(m => {
        const tries = Number(m.state.tries) || 0;
        Object.entries(m.state.wrongCount || {}).forEach(([qid, n]) => { const x = (stats[qid] ||= { students: 0, total: 0 }); x.students++; x.total += Number(n) || 0; });
        return {
          key: m.key, cls, seat: m.seat, name: m.name, group, source: g.of(m.key).source, absent: m.absent, approved: m.approved,
          passedAuto: !!m.state.passed, passed: m.passed, tries, started: !!m.att, alert: !!st && !m.passed && !m.absent && tries >= remind,
          done: !!st && (m.att?.done_steps || []).includes(st.id),
        };
      });
      if (!group) { ungrouped.push(...rows); continue; }
      groups.push({ cls, group, unlocked: groupStatus(mates, group).unlocked, members: rows });
    }
  }
  return {
    title: e.title, classes: e.classes, hasPrelab: !!st, stepTitle: st?.title || '', remindAfter: remind, max: g.max, groups, ungrouped,
    questions: ((st?.content.questions || []) as Row[]).map((q, i) => ({ no: i + 1, id: q.id, kind: q.kind, stem: q.stem, wrongStudents: stats[q.id]?.students || 0, wrongTotal: stats[q.id]?.total || 0 })),
  };
}

/** 老師改一位學生：核可通過／取消、缺席／出席、換組（空白＝回到闖關系統的分組） */
export async function prelabSetMember(req: Req, me: Me, a: Row) {
  const e = await ownExp(req, me, a.expId);
  if (!prelabStep(e) && !hasTeamSteps(e)) fail('這個實驗沒有課前檢核或整組交的步驟');
  const key = String(a.key || '');
  const s = req.studentByKey(key);
  if (!s || !e.classes.includes(s.cls)) fail('名單裡找不到這位學生');
  const patch: Row = {};
  if (typeof a.approve === 'boolean') Object.assign(patch, a.approve ? { approved_at: req.iso, approved_by: me.email } : { approved_at: null, approved_by: '' });
  if (typeof a.absent === 'boolean') patch.absent = a.absent;
  if (a.group !== undefined) {
    const v = String(a.group ?? '').trim();
    if (v && !/^\d{1,2}$/.test(v)) fail('組號請填數字');
    Object.assign(patch, v ? { group_no: String(Number(v)), group_by: 'teacher' } : { group_no: '', group_by: '' });
  }
  if (!Object.keys(patch).length) fail('沒有要修改的內容');
  await upsertMember(req, e, key, patch);
  // 請假會影響整組照片的分數 → 重算這位學生
  if (typeof a.absent === 'boolean' && hasTeamSteps(e)) {
    const [att] = await req.db.select('lab_attempts', { exp_id: e.id, student_key: key });
    if (att) await recomputeScore(req, att.id);
  }
  await req.audit(me, 'prelab.member', e.id, key + ' ' + JSON.stringify(patch));
  return true;
}

/** 出題指示：只提老師勾選的題型（沒勾的連範例都不要出現，AI 才不會照著出） */
const draftSystem = (kinds: string[]) => {
  const has = (k: string) => kinds.includes(k);
  const NAME: Record<string, string> = { single: 'single 單選', fill: 'fill 填空', order: 'order 排序' };
  const use = (...ks: string[]) => { const ok = ks.filter(has); return (ok.length ? ok : kinds).map(k => NAME[k]).join('或'); };
  return [
  '你是台灣國中自然科老師，要替一個實驗出「課前檢核」題目：學生做實驗前要答對全部題目、整組都通過才能開始實驗。',
  '請出 6～8 題，涵蓋四個面向（每個面向至少 1 題）：',
  '1. 實驗目的：這個實驗要探討什麼（' + use('single') + '）。',
  '2. 變因：操縱變因、控制變因、應變變因各是什麼（' + use('fill', 'single') + '）。',
  '3. 器材與步驟：用什麼器材做什麼（' + use('single') + '），以及步驟的正確順序（' + use('order') + '）。',
  '4. 要記錄的數據：記什麼、每隔多久、單位（' + use('single', 'fill') + '）。',
  '- kind 只能是 ' + kinds.join('、') + (kinds.length < KINDS.length ? '，老師不要其他題型，一題都不要出。' : '。'),
  has('single') && '- single 給 3～4 個 options 與正確答案索引 answer（從 0 起算），accepts、items 給空陣列；題目用問句，不要留空格。錯誤選項要是學生常見的迷思。',
  has('fill') && '- fill 的題目寫成「這個實驗的操縱變因是＿＿＿」；accepts 給 2～5 個可接受的說法（同義詞、常見寫法），options、items 給空陣列、answer 給 0。',
  has('order') && '- order 的 items 是 4～6 個項目，依「正確順序」排列，options、accepts 給空陣列、answer 給 0。',
  '- 每題給 hint：學生答錯時看的提示，指出去哪裡找答案或怎麼想，不可以直接說出答案（30 字內）。',
  '- 全部用繁體中文（台灣用語），國中生看得懂。',
  ].filter(Boolean).join('\n');
};

/** 依實驗內容請 AI 產生課前檢核題目草稿，只出 a.kinds 勾選的題型（沒給＝三種都可以；不存檔，老師在編輯器修改後再儲存） */
export async function prelabDraft(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const kinds = a.kinds === undefined ? KINDS : pickKinds(a.kinds);
  if (!kinds.length) fail('請至少勾選一種題型');
  const d = a.exp || {};
  const parts = ['實驗名稱：' + String(d.title || '（未命名）')];
  if (d.description) parts.push('說明：' + d.description);
  for (const st of (d.steps || []) as Row[]) {
    if (st.type === 'info' && st.content?.text) parts.push('【' + st.title + '】\n' + String(st.content.text).slice(0, 2000));
    if (st.type === 'data') parts.push('數據紀錄表：X 軸「' + (st.content?.xLabel || '') + '」各點 ' + (st.content?.x || []).join('、') + '；Y 軸「' + (st.content?.yLabel || '') + '」；資料線：' + (st.content?.series || []).map((x: Row) => x.name).join('、'));
    if (st.type === 'photo' && st.content?.prompt) parts.push('拍照說明：' + st.content.prompt);
  }
  const { out } = await askAiJson(req, {
    system: draftSystem(kinds), text: parts.join('\n\n'), maxTokens: 6000,
    schema: {
      type: 'object', required: ['questions'], additionalProperties: false,
      properties: {
        questions: {
          type: 'array',
          items: {
            type: 'object', required: ['kind', 'stem', 'options', 'answer', 'accepts', 'items', 'hint'], additionalProperties: false,
            properties: {
              kind: { type: 'string', enum: kinds }, stem: { type: 'string' }, options: { type: 'array', items: { type: 'string' } },
              answer: { type: 'integer' }, accepts: { type: 'array', items: { type: 'string' } }, items: { type: 'array', items: { type: 'string' } }, hint: { type: 'string' },
            },
          },
        },
      },
    },
  });
  const questions = (Array.isArray(out.questions) ? out.questions as Row[] : []).filter(q => kinds.includes(q?.kind));
  if (!questions.length) fail('AI 回覆格式不正確，請再試一次');
  return normalizePrelabContent({ questions }, 'AI 草稿').questions;
}
