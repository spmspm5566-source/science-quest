// 實驗（老師編輯）與作答（學生）。由 GAS 版 Experiment.gs 移植。
//
// steps（lab_experiments.steps，jsonb）每一步：{ id, type, title, content, questions? }
//   info   說明頁   content = { text }
//   quiz   題目頁   content = { intro, chart }   chart = { title, xLabel, yLabel, x:[], series:[{ name, values:[], color }] } 或 null
//   photo  照片上傳 content 見 uploads.ts normalizePhotoContent
//   reflect 實驗推論 content 見 reflect.ts（不計分）
//   data   數據紀錄 content 見 data.ts（不計分）
//   diagnose AI 老師診斷 content 見 diagnose.ts（不計分；要放在數據紀錄後面）
//   prelab 課前檢核 content 見 prelab.ts（不計分；整組通過才解鎖後面步驟；每個實驗最多一個）
//   photo、data 可設 content.team＝true：整組交一份（見 group.ts）
// 題目：{ id, type:'single', stem, options:[], answer: 正解索引, explanation, points }
import type { Row } from '../_shared/db.ts';
import { type Me, type Req, type Student, fail, newId, requireStudent, requireTeacher } from './context.ts';
import { normalizePhotoContent, photoPageResult, studentRounds, uploadRule, publicPhotoContent } from './uploads.ts';
import { TEMPLATES } from './templates.ts';
import { normalizeReflectContent, reflectState } from './reflect.ts';
import { dataState, normalizeDataContent } from './data.ts';
import { diagnoseState, linkDiagnose, normalizeDiagnoseContent } from './diagnose.ts';
import { hintView, withoutHints } from './hint.ts';
import { groupCtx, normalizePrelabContent, prelabState, prelabView, publicPrelabContent } from './prelab.ts';
import { isTeamKey, isTeamStep, hasTeamSteps, syncOnOpen, syncTeamDone, teamBy, teamInputs, teamKey, teamMemberAtts, teamViewOf } from './group.ts';

export const STEP_TYPES = ['info', 'quiz', 'photo', 'reflect', 'data', 'prelab', 'diagnose'];
export const STATUSES = ['draft', 'open', 'closed'];

export interface Question { id: string; type: 'single'; stem: string; options: string[]; answer: number; explanation: string; points: number }
export interface Step { id: string; type: 'info' | 'quiz' | 'photo' | 'reflect' | 'data' | 'prelab' | 'diagnose'; title: string; content: Row; questions: Question[] }
export interface Exp {
  id: string; org_id: string; owner_email: string; title: string; tag: string; description: string; status: string;
  open_from: string; open_to: string; unlock_mode: string; classes: string[]; steps: Step[]; config: Row;
}

// ======================= 共用 =======================

export async function loadExp(req: Req, expId: unknown): Promise<Exp> {
  const id = String(expId || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) fail('找不到實驗');
  const [e] = await req.db.select<Exp>('lab_experiments', { id, org_id: req.orgId });
  if (!e) fail('找不到實驗');
  e.steps = (e.steps || []).map(s => ({ ...s, questions: s.questions || [] }));
  return e;
}

/** 老師只能動自己的實驗；系統管理者可以動全部 */
export async function ownExp(req: Req, me: Me, expId: unknown) {
  requireTeacher(me);
  const e = await loadExp(req, expId);
  if (!me.isOwner && e.owner_email !== me.email) fail('這不是你的實驗');
  return e;
}

export function isOpenNow(req: Req, e: Exp) {
  if (e.status !== 'open') return false;
  const now = req.taipei;
  if (e.open_from && now < e.open_from.replace('T', ' ')) return false;
  if (e.open_to && now > e.open_to.replace('T', ' ')) return false;
  return true;
}

/** 有課前檢核時：實驗「開放中」但還沒到開放時間，也可以先做課前檢核（過了結束時間就不行） */
export function isPreOpen(req: Req, e: Exp) {
  if (e.status !== 'open' || !e.steps.some(s => s.type === 'prelab')) return false;
  return !e.open_to || req.taipei <= e.open_to.replace('T', ' ');
}

// ======================= 計分 =======================

export interface Result {
  pages: Row[]; photos: Row[]; waiting: number; total: number; max: number; change: number | null; changeLabel: string; comment: string;
  flat: Record<string, { correct: boolean; score: number }>;
}

/**
 * 成績與分析。change：config.compareFrom／compareTo 指定兩個題目頁「答對題數」的差；沒指定取前兩個題目頁。
 * 照片步驟取最新一次已發佈的批改。
 */
export function buildResult(e: Exp, answers: Row, uploads: Row[], adj: Record<string, { score: number; reason: string }> = {}): Result {
  const flat: Result['flat'] = {};
  let total = 0, max = 0;
  const pages = e.steps.filter(st => st.type === 'quiz').map(st => {
    let score = 0, pmax = 0, correctCount = 0;
    const items = st.questions.map((q, i) => {
      const chosen = answers[q.id];
      const correct = chosen !== null && chosen !== undefined && Number(chosen) === Number(q.answer);
      const sc = correct ? q.points : 0;
      score += sc; pmax += q.points; if (correct) correctCount++;
      flat[q.id] = { correct, score: sc };
      return { no: i + 1, stem: q.stem, options: q.options, chosen: chosen ?? null, answer: q.answer, correct, explanation: q.explanation };
    });
    total += score; max += pmax;
    return { stepId: st.id, title: st.title, score, max: pmax, correctCount, count: st.questions.length, items };
  });

  const photos = e.steps.filter(st => st.type === 'photo').map(st => {
    const rounds = uploads.filter(u => u.step_id === st.id).sort((x, y) => x.round - y.round);
    let r: ReturnType<typeof photoPageResult> & { adjusted?: string } = photoPageResult(st, rounds);
    // 整組交：老師對這位組員個別改分、或請假不給分
    const a = adj[st.id];
    if (a && r.status === 'published') r = { ...r, score: Math.max(0, Math.min(r.max, a.score)), adjusted: a.reason || '老師調整' };
    total += r.score; max += r.max;
    return { stepId: st.id, title: st.title, ...r };
  });
  const waiting = photos.filter(p => p.status !== 'published' || p.waitingNewer).length;

  const cfg = e.config || {};
  let from = pages.find(p => p.stepId === cfg.compareFrom), to = pages.find(p => p.stepId === cfg.compareTo);
  if (!from || !to) { from = pages[0]; to = pages[1]; }
  const change = from && to ? to.correctCount - from.correctCount : null;

  const gradedMax = max - photos.filter(p => p.status !== 'published').reduce((t, p) => t + p.max, 0);
  const rate = gradedMax ? total / gradedMax : 0;
  let comment = rate === 1 ? '全部答對，觀念非常紮實！'
    : rate >= 0.8 ? '表現很好，再看一下答錯題目的解析。'
    : rate >= 0.5 ? '大致理解，建議對照解析把錯的觀念補起來。'
    : '有幾個觀念還不清楚，請仔細看解析，必要時問老師。';
  if (waiting) comment += '（照片還在等老師批改，批改後總分會更新。）';
  return { pages, photos, waiting, total, max, change, changeLabel: from && to ? from.title + ' → ' + to.title : '', comment, flat };
}

/** 依目前作答與已發佈的照片批改重算總分（只對已送出的作答）；小組共用紀錄就重算每位組員 */
export async function recomputeScore(req: Req, attemptId: string): Promise<number | null> {
  const [att] = await req.db.select('lab_attempts', { id: attemptId });
  if (!att) return null;
  const e = await loadExp(req, att.exp_id);
  if (isTeamKey(att.student_key)) {
    for (const m of await teamMemberAtts(req, e, att.student_key)) await recomputeScore(req, m.id);
    return null;
  }
  if (att.status !== 'submitted') return null;
  const inp = await teamInputs(req, e, req.studentByKey(att.student_key), att);
  const r = buildResult(e, inp.answers, inp.uploads, inp.adj);
  await req.db.update('lab_attempts', { id: attemptId }, { total_score: r.total });
  return r.total;
}

// ======================= 老師 =======================

/** 名單裡的班級（給指派班級用） */
export async function classes(req: Req, me: Me) {
  requireTeacher(me);
  const count: Record<string, number> = {};
  req.roster.forEach(r => { const c = String(r.cls ?? ''); if (c) count[c] = (count[c] || 0) + 1; });
  return Object.keys(count).sort((a, b) => a.localeCompare(b, 'zh-Hant', { numeric: true })).map(cls => ({ cls, count: count[cls] }));
}

export async function listExps(req: Req, me: Me) {
  requireTeacher(me);
  const exps = (await req.db.select<Exp>('lab_experiments', { org_id: req.orgId }, { order: [['created_at', 'desc']] }))
    .filter(e => me.isOwner || e.owner_email === me.email);
  const ids = exps.map(e => e.id);
  const atts = await req.db.select('lab_attempts', { exp_id: ids }, { columns: 'id,exp_id,status,student_key' });
  const ups = await req.db.select('lab_uploads', { attempt_id: atts.map(a => a.id), grade_status: ['pending', 'draft'] }, { columns: 'attempt_id' });
  const expOfAtt = Object.fromEntries(atts.map(a => [a.id, a.exp_id]));
  return exps.map(e => ({
    expId: e.id, title: e.title, tag: e.tag, status: e.status, classes: e.classes, owner: e.owner_email, mine: e.owner_email === me.email,
    started: atts.filter(a => a.exp_id === e.id && !isTeamKey(a.student_key)).length,
    submitted: atts.filter(a => a.exp_id === e.id && a.status === 'submitted').length,
    pending: ups.filter(u => expOfAtt[u.attempt_id] === e.id).length,
    hasPrelab: (e.steps || []).some(s => s.type === 'prelab'),
    hasTeam: hasTeamSteps(e),
    hasDiagnose: (e.steps || []).some(s => s.type === 'diagnose'),
  }));
}

export async function getExpT(req: Req, me: Me, a: Row) {
  const e = await ownExp(req, me, a.expId);
  const [att] = await req.db.select('lab_attempts', { exp_id: e.id }, { limit: 1, columns: 'id' });
  return { ...expOut(e), hasAttempts: !!att };
}

const expOut = (e: Exp) => ({
  expId: e.id, title: e.title, tag: e.tag, description: e.description, status: e.status, openFrom: e.open_from, openTo: e.open_to,
  unlockMode: e.unlock_mode, classes: e.classes, config: e.config, steps: e.steps,
});

const TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})?$/;

/**
 * 說明頁 content = { text, cards?: [{ pic, text, note }] }
 * cards＝流程圖，一格一個步驟；pic 是網頁內建圖的代號（web/src/pics.tsx），空白＝不放圖；note＝⚠️ 提醒
 */
function normalizeInfoContent(c: Row | undefined, label: string) {
  const cards = (Array.isArray(c?.cards) ? c!.cards : []).map((x: Row, k: number) => {
    const text = String(x?.text || '').trim().slice(0, 300);
    if (!text) fail(label + '：流程圖第 ' + (k + 1) + ' 格沒有寫說明');
    return { pic: /^[a-z0-9_]{1,20}$/.test(String(x?.pic || '')) ? String(x.pic) : '', text, note: String(x?.note || '').trim().slice(0, 200) };
  });
  if (cards.length > 12) fail(label + '：流程圖最多 12 格');
  return { text: String(c?.text || ''), ...(cards.length ? { cards } : {}) };
}
/** 說明頁的全部文字（給 AI 出題用） */
export const infoText = (c: Row | undefined) => [String(c?.text || ''), ...((c?.cards || []) as Row[]).map((x, k) => '步驟 ' + (k + 1) + '：' + String(x.text || '') + (x.note ? '（注意：' + x.note + '）' : ''))].filter(Boolean).join('\n').slice(0, 3000);

/** 驗證並整理前端送來的實驗；步驟、題目沿用舊 id（作答紀錄才不會脫鉤），新的就產生 */
export function normalizeExp(d: Row, old?: Exp) {
  const title = String(d.title || '').trim();
  if (!title) fail('請輸入實驗名稱');
  if (!Array.isArray(d.steps) || !d.steps.length) fail('至少需要一個步驟');
  const oldSteps = new Set((old?.steps || []).map(s => s.id));
  const oldQs = new Set((old?.steps || []).flatMap(s => s.questions.map(q => q.id)));
  const usedQ = new Set<string>();
  const steps: Step[] = d.steps.map((st: Row, i: number) => {
    const label = '步驟 ' + i;
    if (!STEP_TYPES.includes(st.type)) fail(label + '：步驟類型不正確');
    if (!String(st.title || '').trim()) fail(label + '：請輸入標題');
    const id = st.id && oldSteps.has(st.id) ? String(st.id) : newId('s');
    const base = { id, type: st.type, title: String(st.title).trim() };
    if (st.type === 'info') return { ...base, content: normalizeInfoContent(st.content, label), questions: [] };
    if (st.type === 'photo') return { ...base, content: normalizePhotoContent(st.content, label), questions: [] };
    if (st.type === 'reflect') return { ...base, content: normalizeReflectContent(st.content, label), questions: [] };
    if (st.type === 'data') return { ...base, content: normalizeDataContent(st.content, label), questions: [] };
    if (st.type === 'prelab') return { ...base, content: normalizePrelabContent(st.content, label), questions: [] };
    if (st.type === 'diagnose') return { ...base, content: normalizeDiagnoseContent(st.content), questions: [] };
    if (!Array.isArray(st.questions) || !st.questions.length) fail(label + '：至少需要一題');
    const questions: Question[] = st.questions.map((q: Row, j: number) => {
      const ql = label + ' 第 ' + (j + 1) + ' 題';
      if (!String(q.stem || '').trim()) fail(ql + '：請輸入題目');
      const options = (q.options || []).map((o: unknown) => String(o ?? '').trim());
      if (options.length < 2 || options.length > 6 || options.some((o: string) => !o)) fail(ql + '：選項要 2～6 個且不可空白');
      const answer = Number(q.answer);
      if (!(Number.isInteger(answer) && answer >= 0 && answer < options.length)) fail(ql + '：請選擇正確答案');
      const qid = q.id && oldQs.has(q.id) && !usedQ.has(q.id) ? String(q.id) : newId('q');
      usedQ.add(qid);
      return { id: qid, type: 'single', stem: String(q.stem).trim(), options, answer, explanation: String(q.explanation || '').trim(), points: Math.max(0, Number(q.points) || 1) };
    });
    const ch = st.content?.chart;
    let chart = null;
    if (ch) {
      const x = (ch.x || []).map(Number);
      if (!x.length || x.some(isNaN)) fail(label + '：參考圖需要 X 軸數值');
      const series = (ch.series || []).map((se: Row) => {
        const values = (se.values || []).map(Number);
        if (values.length !== x.length || values.some(isNaN)) fail(label + '：參考圖「' + (se.name || '') + '」的數值個數要和 X 軸一樣（' + x.length + ' 個）');
        return { name: String(se.name || ''), values, color: /^#[0-9a-f]{6}$/i.test(se.color) ? se.color : '#2563eb' };
      });
      chart = { title: String(ch.title || ''), xLabel: String(ch.xLabel || ''), yLabel: String(ch.yLabel || ''), x, series };
    }
    return { ...base, content: { intro: String(st.content?.intro || ''), chart }, questions };
  });
  if (steps.filter(s => s.type === 'prelab').length > 1) fail('課前檢核每個實驗只能有一個');
  linkDiagnose(steps);
  const openFrom = String(d.openFrom || ''), openTo = String(d.openTo || '');
  if (!TIME.test(openFrom) || !TIME.test(openTo)) fail('開放時段格式不正確');
  const ids = new Set(steps.map(s => s.id));
  const cfg = d.config || {};
  return {
    title, tag: String(d.tag || '').trim(), description: String(d.description || ''),
    status: STATUSES.includes(d.status) ? d.status : 'draft', open_from: openFrom, open_to: openTo,
    unlock_mode: d.unlockMode === 'free' ? 'free' : 'sequential', steps,
    config: { compareFrom: ids.has(cfg.compareFrom) ? cfg.compareFrom : '', compareTo: ids.has(cfg.compareTo) ? cfg.compareTo : '' },
  };
}

export async function saveExp(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const d = a.exp || {};
  const known = new Set(req.roster.map(r => String(r.cls ?? '')));
  const classes = [...new Set<string>((d.classes || []).map(String))].filter(c => known.has(c));
  if (d.expId) {
    const old = await ownExp(req, me, d.expId);
    const row = normalizeExp(d, old);
    await req.db.update('lab_experiments', { id: old.id }, { ...row, classes, updated_at: req.iso });
    await req.audit(me, 'exp.update', old.id, row.title);
    return old.id;
  }
  const row = normalizeExp(d);
  const id = crypto.randomUUID();
  await req.db.insert('lab_experiments', [{ id, org_id: req.orgId, owner_email: me.email, ...row, classes }]);
  await req.audit(me, 'exp.create', id, row.title);
  return id;
}

export async function setStatus(req: Req, me: Me, a: Row) {
  const e = await ownExp(req, me, a.expId);
  if (!STATUSES.includes(a.status)) fail('狀態不正確');
  await req.db.update('lab_experiments', { id: e.id }, { status: a.status, updated_at: req.iso });
  await req.audit(me, 'exp.status', e.id, a.status);
  return true;
}

const cloneSteps = (steps: Step[]) => steps.map(st => ({ type: st.type, title: st.title, content: st.content, questions: st.questions.map(q => ({ ...q, id: undefined })) }));

export async function copyExp(req: Req, me: Me, a: Row) {
  const e = await ownExp(req, me, a.expId);
  return saveExp(req, me, { exp: { title: e.title + '（複本）', tag: e.tag, description: e.description, status: 'draft', unlockMode: e.unlock_mode, classes: [], steps: cloneSteps(e.steps) } });
}

export async function templates(_req: Req, me: Me) {
  requireTeacher(me);
  return Object.entries(TEMPLATES).map(([id, t]) => ({ id, title: t.title, tag: t.tag }));
}

export async function fromTemplate(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const t = TEMPLATES[String(a.id)];
  if (!t) fail('找不到範本');
  return saveExp(req, me, { exp: structuredClone(t) });
}

/** 只有沒人送出過的實驗可以刪除（同時刪掉未送出的草稿與照片） */
export async function deleteExp(req: Req, me: Me, a: Row) {
  const e = await ownExp(req, me, a.expId);
  const atts = await req.db.select('lab_attempts', { exp_id: e.id });
  if (atts.some(x => x.status === 'submitted')) fail('已經有學生送出作答，不能刪除，請改為「關閉」');
  const ups = await req.db.select('lab_uploads', { attempt_id: atts.map(x => x.id) });
  const files = ups.flatMap(u => (u.files || []).map((f: Row) => f.id));
  try { await req.ctx.relay.trash(files); } catch (err) { console.error('trash', err); }
  await req.db.delete('lab_experiments', { id: e.id });   // 作答、上傳、憑證都 on delete cascade
  await req.audit(me, 'exp.delete', e.id, e.title);
  return true;
}

/** 進度與成績：指派班級的每位學生（未開始／作答中／已送出、完成步驟數、總分、待批改照片） */
export async function expProgress(req: Req, me: Me, a: Row) {
  const e = await ownExp(req, me, a.expId);
  const atts = await req.db.select('lab_attempts', { exp_id: e.id });
  const ups = await req.db.select('lab_uploads', { attempt_id: atts.map(x => x.id) }, { columns: 'attempt_id,step_id,round,grade_status' });
  const byKey = Object.fromEntries(atts.map(x => [x.student_key, x]));
  const want = a.cls ? [String(a.cls)] : e.classes;
  // 整組交的照片存在小組共用紀錄：組員各自也算一張待批改（和學生畫面一致）
  const teamIds = new Set(e.steps.filter(isTeamStep).map(st => st.id));
  const g = teamIds.size ? await groupCtx(req, e, want) : null;
  const rows = req.roster.filter(r => want.includes(String(r.cls ?? ''))).map(r => {
    const s = req.studentOf(r), att = byKey[s.key];
    const group = g ? g.of(s.key).group : '';
    const tatt = group ? byKey[teamKey(s.cls, group)] : null;
    const mine = [
      ...(att ? ups.filter(u => u.attempt_id === att.id && !teamIds.has(u.step_id)) : []),
      ...(tatt ? ups.filter(u => u.attempt_id === tatt.id && teamIds.has(u.step_id)) : []),
    ];
    const latest: Record<string, Row> = {};
    mine.forEach(u => { if (!latest[u.step_id] || u.round > latest[u.step_id].round) latest[u.step_id] = u; });
    return {
      ...s, bound: !!r.email, state: att ? att.status : 'not_started', done: att ? (att.done_steps || []).length : 0,
      score: att?.status === 'submitted' ? Number(att.total_score) : null, submittedAt: att?.submitted_at || '',
      pendingPhotos: Object.values(latest).filter(u => u.grade_status !== 'published').length,
    };
  }).sort((x, y) => x.cls.localeCompare(y.cls, 'zh-Hant', { numeric: true }) || Number(x.seat) - Number(y.seat));
  return { title: e.title, totalSteps: e.steps.length, classes: e.classes, rows };
}

// ======================= 學生 =======================

export async function studentExp(req: Req, s: Student, expId: unknown) {
  const e = await loadExp(req, expId);
  if (!e.classes.includes(s.cls)) fail('找不到這個實驗，或沒有指派給你的班級');
  return e;
}
async function findAttempt(req: Req, expId: string, key: string) {
  const [att] = await req.db.select('lab_attempts', { exp_id: expId, student_key: key });
  return att || null;
}

export async function myExps(req: Req, me: Me) {
  const s = requireStudent(me);
  const exps = (await req.db.select<Exp>('lab_experiments', { org_id: req.orgId, status: ['open', 'closed'] }, { order: [['created_at', 'desc']] }))
    .filter(e => (e.classes || []).includes(s.cls));
  const atts = await req.db.select('lab_attempts', { exp_id: exps.map(e => e.id), student_key: s.key });
  return exps.map(e => {
    const att = atts.find(x => x.exp_id === e.id);
    const open = isOpenNow(req, e), pre = !open && isPreOpen(req, e);
    return {
      expId: e.id, title: e.title, tag: e.tag, description: e.description, open, preOnly: pre, openFrom: e.open_from, total: e.steps.length, done: att ? (att.done_steps || []).length : 0,
      state: att?.status === 'submitted' ? 'submitted' : att ? 'in_progress' : 'not_started',
      score: att?.status === 'submitted' ? Number(att.total_score) : null,
    };
  }).filter(x => x.open || x.preOnly || x.state === 'submitted');
}

/** 學生用的實驗資料：不含正解、解析、評分檢查內容、標準答案數據 */
export async function getExp(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const e = await studentExp(req, s, a.expId);
  const att = await findAttempt(req, e.id, s.key);
  const open = isOpenNow(req, e);
  if (!open && !isPreOpen(req, e) && att?.status !== 'submitted') fail('這個實驗目前沒有開放');
  const group = await prelabView(req, e, s, att);   // 整組通過時會順便把課前檢核標成完成
  const inp = await teamInputs(req, e, s, att);      // 整組交的步驟：數據、照片讀小組共用紀錄
  if (att && inp.tatt) att.done_steps = await syncTeamDone(req, e, att, inp.tatt);
  const ups = inp.uploads;
  const answers = inp.answers;
  const out: Row = {
    expId: e.id, title: e.title, tag: e.tag, description: e.description, unlockMode: e.unlock_mode, open, openFrom: e.open_from, group,
    team: teamViewOf(e, s, att, inp, req),
    steps: e.steps.map(st => {
      const base: Row = { id: st.id, type: st.type, title: st.title };
      if (st.type === 'info') return { ...base, content: st.content };
      if (st.type === 'quiz') return { ...base, content: st.content, questions: st.questions.map(q => ({ id: q.id, stem: q.stem, options: q.options, points: q.points })) };
      if (st.type === 'reflect') return { ...base, content: st.content, reflect: reflectState(st, att?.answers || {}), hints: hintView(st, answers) };
      if (st.type === 'data') return { ...base, content: st.content, data: dataState(st, answers), ...(isTeamStep(st) ? { teamBy: teamBy(inp.tatt, st.id) } : {}) };
      if (st.type === 'diagnose') return { ...base, content: st.content, diagnose: diagnoseState(st, answers), hints: hintView(st, answers), ...(isTeamStep(st) ? { teamBy: teamBy(inp.tatt, st.id) } : {}) };
      if (st.type === 'prelab') return { ...base, content: publicPrelabContent(st.content), prelab: prelabState(st, s, att) };
      const rounds = ups.filter(u => u.step_id === st.id);
      const rule = uploadRule(st.content, rounds);
      const team = isTeamStep(st);
      const noGroup = team && !inp.team?.group;
      return {
        ...base, content: publicPhotoContent(st.content),
        photo: { rounds: studentRounds(rounds), ...rule, canUpload: open && rule.canUpload && !noGroup, ...(noGroup ? { reason: '這一步是整組交一份，請先在上方選擇你的組別。' } : {}) },
        ...(team ? { teamBy: teamBy(inp.tatt, st.id) } : {}),
      };
    }),
    doneStepIds: att?.done_steps || [], answers: withoutHints(att?.answers || {}), submitted: att?.status === 'submitted', result: null,
  };
  if (att?.status === 'submitted') {
    const { flat: _f, ...r } = buildResult(e, answers, ups, inp.adj);
    out.result = { ...r, submittedAt: att.submitted_at };
  }
  return out;
}

/** 取得或建立作答紀錄；已送出就丟錯 */
export async function openAttempt(req: Req, s: Student, e: Exp, allowSubmitted = false, pre = false) {
  if (!isOpenNow(req, e) && !(pre && isPreOpen(req, e))) fail(isPreOpen(req, e) ? '實驗還沒開始（' + e.open_from.replace('T', ' ') + ' 開放），現在只能先做課前檢核' : '這個實驗目前沒有開放');
  let att = await findAttempt(req, e.id, s.key);
  if (att?.status === 'submitted' && !allowSubmitted) fail('你已經送出了，不能再修改');
  if (!att) {
    try {
      await req.db.insert('lab_attempts', [{ org_id: req.orgId, exp_id: e.id, student_key: s.key }]);
    } catch { /* 同時開兩個分頁：另一邊已經建好 */ }
    att = await findAttempt(req, e.id, s.key);
  }
  await syncOnOpen(req, e, s, att!);   // 組員已完成的整組步驟算自己也完成
  return att!;
}

/** 依序解鎖時，前面的步驟都要完成 */
export function assertUnlocked(e: Exp, stepId: unknown, done: string[]) {
  const idx = e.steps.findIndex(st => st.id === stepId);
  if (idx < 0) fail('找不到步驟');
  // 課前檢核：自由切換模式也一樣，整組通過前不能做後面的步驟
  const pre = e.steps.findIndex(st => st.type === 'prelab');
  if (pre >= 0 && pre < idx && !done.includes(e.steps[pre].id)) {
    for (let i = 0; i < pre; i++) if (e.unlock_mode === 'sequential' && !done.includes(e.steps[i].id)) fail('請先完成「' + e.steps[i].title + '」');
    fail('全組通過「' + e.steps[pre].title + '」後才能開始實驗');
  }
  if (e.unlock_mode === 'sequential') {
    for (let i = 0; i < idx; i++) if (!done.includes(e.steps[i].id)) fail('請先完成「' + e.steps[i].title + '」');
  }
  return e.steps[idx];
}

export async function markDone(req: Req, att: Row, stepId: string) {
  const done: string[] = att.done_steps || [];
  if (done.includes(stepId)) return done;
  // 重新讀一次再寫，避免兩個請求互相蓋掉
  const [cur] = await req.db.select('lab_attempts', { id: att.id });
  const next = [...new Set([...(cur.done_steps || []), stepId])];
  await req.db.update('lab_attempts', { id: att.id }, { done_steps: next });
  att.done_steps = next;
  return next;
}

export async function completeInfo(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const e = await studentExp(req, s, a.expId);
  // 課前檢核前面的說明頁（例如注意事項），在實驗開放前也可以先看
  const idx = e.steps.findIndex(x => x.id === a.stepId), pre = e.steps.findIndex(x => x.type === 'prelab');
  const att = await openAttempt(req, s, e, false, pre >= 0 && idx >= 0 && idx < pre);
  const st = assertUnlocked(e, a.stepId, att.done_steps || []);
  if (st.type !== 'info') fail('步驟類型不正確');
  return markDone(req, att, st.id);
}

/** 儲存題目作答；complete＝true 時檢查全部作答並標記完成 */
export async function saveAnswers(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const e = await studentExp(req, s, a.expId);
  const att = await openAttempt(req, s, e);
  const st = assertUnlocked(e, a.stepId, att.done_steps || []);
  if (st.type !== 'quiz') fail('步驟類型不正確');
  const answers: Row = { ...(att.answers || {}) };
  const input = a.answers || {};
  st.questions.forEach(q => {
    if (!(q.id in input)) return;
    const v = Number(input[q.id]);
    if (Number.isInteger(v) && v >= 0 && v < q.options.length) answers[q.id] = v;
  });
  await req.db.update('lab_attempts', { id: att.id }, { answers });
  if (a.complete) {
    const missing = st.questions.map((q, i) => (q.id in answers ? 0 : i + 1)).filter(Boolean);
    if (missing.length) fail('還有第 ' + missing.join('、') + ' 題沒作答');
    return markDone(req, att, st.id);
  }
  return att.done_steps || [];
}

/** 送出：計分並回傳分析 */
export async function submit(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const e = await studentExp(req, s, a.expId);
  const att = await openAttempt(req, s, e);
  const done: string[] = att.done_steps || [];
  const notDone = e.steps.filter(st => !done.includes(st.id)).map(st => st.title);
  if (notDone.length) fail('還沒完成：' + notDone.join('、'));
  const inp = await teamInputs(req, e, s, att);
  const { flat: _f, ...r } = buildResult(e, inp.answers, inp.uploads, inp.adj);
  const n = await req.db.update('lab_attempts', { id: att.id, status: 'in_progress' }, { status: 'submitted', submitted_at: req.iso, total_score: r.total });
  if (!n) fail('你已經送出了');
  await req.audit(me, 'attempt.submit', att.id, r.total + '/' + r.max);
  return { ...r, submittedAt: req.iso };
}
