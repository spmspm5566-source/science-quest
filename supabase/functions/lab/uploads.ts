// 照片上傳與人工批改。由 GAS 版 Upload.gs 移植；照片改由雲端硬碟中繼站存放（見 relay.ts）。
//
// 照片步驟 content：{ prompt, photoCount 1~3, maxRetries 0~3, gradingMode 'manual'|'ai'|'ai_review',
//   strictness 'strict'|'normal'|'lenient', referenceData 標準答案數據（只給 AI／老師）, rubric [{ name, check, points }],
//   compare 手繪關係圖：學生上傳這一步之前，網頁不顯示電腦依數據畫的圖；上傳後和照片並排對照,
//   team 整組交一份（見 group.ts：上傳存在小組共用紀錄，老師批一次套用全組） }
// lab_uploads 一列＝某步驟的第 round 次；grade_status：pending 待批改／draft 老師已批未發佈／published 學生看得到
// 批改結果：{ items:[{ name, result, comment, score, points }], comment, score, max, gradedBy, gradedAt }
import type { Row } from '../_shared/db.ts';
import { AI_MODES, RESULT_OPTIONS, STRICTNESS_TEXT, type Me, type Req, fail, requireStudent, requireTeacher } from './context.ts';
import { type Exp, type Step, assertUnlocked, loadExp, markDone, openAttempt, ownExp, recomputeScore, studentExp } from './experiments.ts';
import { aiGradeUpload } from './ai.ts';
import { sign, verify, viewTicket, type RelayFile } from './relay.ts';
import { dataCharts } from './data.ts';
import { answersForUpload, byPatch, canSeeAtt, isTeamKey, isTeamStep, parseTeamKey, teamLabel, teamOf, teamPanel, teamTarget, writeTeamAnswers } from './group.ts';

export { RESULT_OPTIONS };
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;   // 中繼站每張上限（瀏覽器會先壓到長邊 1600px，通常 < 1 MB）
const TICKET_MIN = 10;

// ---------- 共用 ----------

export function normalizePhotoContent(c: Row | undefined, label: string) {
  c = c || {};
  const photoCount = Math.round(Number(c.photoCount) || 1);
  if (photoCount < 1 || photoCount > 3) fail(label + '：照片張數要在 1～3 張');
  const r = Math.round(Number(c.maxRetries));
  const maxRetries = isNaN(r) ? 1 : r;
  if (maxRetries < 0 || maxRetries > 3) fail(label + '：可重新上傳次數要在 0～3 次');
  const rubric = (c.rubric || []).map((x: Row) => ({ name: String(x.name || '').trim(), check: String(x.check || '').trim(), points: Math.max(0, Number(x.points) || 0) }));
  if (!rubric.length) fail(label + '：至少需要一個評分項目');
  rubric.forEach((x: Row, i: number) => { if (!x.name) fail(label + '：第 ' + (i + 1) + ' 個評分項目沒有名稱'); });
  return {
    prompt: String(c.prompt || ''), photoCount, maxRetries,
    gradingMode: AI_MODES.includes(c.gradingMode) ? c.gradingMode : 'manual',
    strictness: STRICTNESS_TEXT[c.strictness] ? c.strictness : 'normal',
    referenceData: String(c.referenceData || '').trim(), rubric, team: !!c.team,
    ...(c.compare ? { compare: true } : {}),
  };
}

/** 學生看得到的照片步驟設定（不含檢查內容、標準答案數據） */
export const publicPhotoContent = (c: Row) => ({
  prompt: c.prompt, photoCount: c.photoCount, maxRetries: c.maxRetries, gradingMode: c.gradingMode, team: !!c.team, compare: !!c.compare,
  rubric: (c.rubric || []).map((r: Row) => ({ name: r.name, points: r.points })),
});

export const rubricMax = (rubric: Row[]) => (rubric || []).reduce((s, r) => s + Number(r.points || 0), 0);

/** 依規準把老師的選擇整理成正式批改結果並算分 */
export function buildGrade(rubric: Row[], input: Row, grader: string, at: string) {
  const items = rubric.map((r, i) => {
    const it = (input.items || [])[i] || {};
    const result = String(it.result || '');
    if (!RESULT_OPTIONS.includes(result)) fail('「' + r.name + '」還沒選擇結果');
    return { name: r.name, result, comment: String(it.comment || '').trim(), points: r.points, score: result === '正確' ? r.points : 0 };
  });
  return { items, comment: String(input.comment || '').trim(), score: items.reduce((s, x) => s + x.score, 0), max: rubricMax(rubric), gradedBy: grader, gradedAt: at };
}

/** 這一步能不能再上傳，以及原因 */
export function uploadRule(content: Row, rounds: Row[]) {
  const maxRounds = 1 + Number(content.maxRetries || 0);
  const last = rounds[rounds.length - 1];
  if (!last) return { canUpload: true, replace: false, roundsLeft: maxRounds, reason: '' };
  if (last.grade_status !== 'published') return { canUpload: true, replace: true, roundsLeft: maxRounds - rounds.length, reason: '老師還沒批改，可以換照片（會取代這次上傳）。' };
  const res = last.final_result;
  if (res && res.score >= res.max) return { canUpload: false, replace: false, roundsLeft: 0, reason: '已經全部正確，不需要再上傳。' };
  if (rounds.length >= maxRounds) return { canUpload: false, replace: false, roundsLeft: 0, reason: '已用完上傳次數。' };
  return { canUpload: true, replace: false, roundsLeft: maxRounds - rounds.length, reason: '' };
}

export const studentRounds = (rounds: Row[]) => rounds.map(u => ({
  uploadId: u.id, round: u.round, uploadedAt: u.uploaded_at, photoCount: (u.files || []).length,
  status: u.grade_status === 'published' ? 'published' : 'pending',
  aiMode: u.grading_mode === 'ai' || u.grading_mode === 'ai_review',
  result: u.grade_status === 'published' ? publicGrade(u.final_result) : null,
  retake: retakeHint(u),
}));

/**
 * AI 看不清楚照片（有項目「無法判讀」）而老師還沒動手批改 → 馬上告訴學生請重拍（只給 AI 的評語，不給分數）。
 * 老師還沒批改前學生本來就能換照片，所以重拍會取代這次上傳。
 */
export function retakeHint(u: Row) {
  const ai = u.ai_result;
  if (u.grade_status !== 'pending' || !ai?.ok) return null;
  const bad = (ai.items || []).filter((x: Row) => x.result === '無法判讀');
  if (!bad.length) return null;
  return { message: String(ai.overall || '照片看不清楚，請重新拍照上傳。'), items: bad.map((x: Row) => ({ name: x.name, comment: x.comment })) };
}

/** 給學生看的批改結果：不帶老師 email，只說是 AI 還是老師 */
const publicGrade = (r: Row | null) => r && { ...r, gradedBy: r.gradedBy === 'AI' ? 'AI' : 'teacher' };

/** 取最新一次「已發佈」的批改；沒有就看有沒有待批改 */
export function photoPageResult(st: Step, rounds: Row[]) {
  const max = rubricMax(st.content.rubric);
  const pub = rounds.filter(u => u.grade_status === 'published');
  const last = pub[pub.length - 1];
  if (last) {
    const r = last.final_result || {};
    return { status: 'published', score: Number(r.score || 0), max, round: last.round, items: r.items || [], comment: r.comment || '', gradedBy: r.gradedBy === 'AI' ? 'AI' : 'teacher', waitingNewer: rounds.length > pub.length };
  }
  return { status: rounds.length ? 'pending' : 'none', score: 0, max, round: 0, items: [], comment: '', waitingNewer: false };
}

const roundsOf = (req: Req, attemptId: string, stepId: string) =>
  req.db.select('lab_uploads', { attempt_id: attemptId, step_id: stepId }, { order: [['round', 'asc']] });

const safeName = (s: string) => String(s || '未命名').replace(/[\\/:*?"<>|]/g, '_');

// ---------- 學生 ----------

/** 第 1 步：檢查能不能上傳，發給瀏覽器中繼站網址與有時效的上傳憑證 */
export async function uploadStart(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const relay = req.ctx.relay;
  if (!relay.url || !relay.secret) fail('系統還沒設定照片上傳（雲端硬碟中繼站），請告訴老師');
  const e = await studentExp(req, s, a.expId);
  const att = await openAttempt(req, s, e, true);   // 已送出也能補傳（實驗仍開放時）
  const st = att.status === 'submitted' ? e.steps.find(x => x.id === a.stepId) : assertUnlocked(e, a.stepId, att.done_steps || []);
  if (!st || st.type !== 'photo') fail('步驟類型不正確');
  if (Number(a.count) !== st!.content.photoCount) fail('這一步要上傳 ' + st!.content.photoCount + ' 張照片');
  // 整組交：存到小組共用紀錄，檔名用組別
  let target = att, who = [s.cls, s.seat, s.name];
  if (isTeamStep(st)) { const x = await teamTarget(req, e, s); target = x.tatt; who = [s.cls, teamLabel(x.t.group).replace(/ /g, '')]; }
  const rounds = await roundsOf(req, target.id, st!.id);
  const rule = uploadRule(st!.content, rounds);
  if (!rule.canUpload) fail(rule.reason);
  const last = rounds[rounds.length - 1];
  const round = rule.replace ? last.round : rounds.length + 1;
  const id = crypto.randomUUID();
  const exp = req.now + TICKET_MIN * 60_000;
  await req.db.insert('lab_upload_tickets', [{
    id, org_id: req.orgId, attempt_id: target.id, step_id: st!.id, round, replace_id: rule.replace ? last.id : null,
    count: st!.content.photoCount, expires_at: new Date(exp).toISOString(),
  }]);
  const stepNo = e.steps.findIndex(x => x.id === st!.id);  // 和學生畫面一致：步驟從 0 起算
  const n = st!.content.photoCount;
  const base = [...who, '步驟' + stepNo, '第' + round + '次'].map(safeName).join('_');
  const ticket = await sign(relay.secret, {
    op: 'put', t: id, n, exp, max: MAX_IMAGE_BYTES,
    path: [e.title, req.orgName, s.cls].map(safeName),
    names: Array.from({ length: n }, (_, k) => base + (n > 1 ? '_' + (k + 1) : '')),
  });
  return { relayUrl: relay.url, ticket };
}

/** 第 2 步：瀏覽器把中繼站的收據交回來，登記這次上傳（並視設定請 AI 批改） */
export async function uploadFinish(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const secret = req.ctx.relay.secret;
  const tk = await verify<Row>(secret, a.ticket);
  const rc = await verify<Row>(secret, a.receipt);
  if (!tk || tk.op !== 'put' || !rc || rc.t !== tk.t) fail('上傳憑證不正確，請重新上傳');
  const files: RelayFile[] = (rc!.files || []).map((f: Row) => ({ id: String(f.id), mime: String(f.mime) }));
  const [t] = await req.db.select('lab_upload_tickets', { id: tk!.t, org_id: req.orgId });
  if (!t) fail('上傳憑證不正確，請重新上傳');
  if (files.length !== t.count) fail('照片張數不對，請重新上傳');
  if (Date.parse(t.expires_at) + 5 * 60_000 < req.now) fail('上傳逾時，請重新上傳');
  const [att] = await req.db.select('lab_attempts', { id: t.attempt_id });
  if (!att) fail('上傳憑證不正確，請重新上傳');
  const e = await loadExp(req, att.exp_id);
  const team = isTeamKey(att.student_key);
  if (!team && att.student_key !== s.key) fail('上傳憑證不正確，請重新上傳');
  if (team && (await teamOf(req, e, s)).key !== att.student_key) fail('你已經不在這一組了，請重新整理後再上傳');
  if (!(await req.db.update('lab_upload_tickets', { id: t.id, used_at: null }, { used_at: req.iso }))) fail('這次上傳已經登記過了');

  const st = e.steps.find(x => x.id === t.step_id);
  if (!st || st.type !== 'photo') fail('這個步驟已經不是照片上傳');
  const rounds = await roundsOf(req, att.id, t.step_id);
  const last = rounds[rounds.length - 1];
  let uploadId: string;
  const patch = { files, uploaded_at: req.iso, grading_mode: st!.content.gradingMode, ai_result: null, teacher_result: null, final_result: null, grade_status: 'pending' };
  if (t.replace_id) {
    // 取代：那一次必須還是最新、而且老師還沒發佈
    if (!last || last.id !== t.replace_id || last.grade_status === 'published') fail('老師剛剛批改了這次上傳，請重新整理後再上傳');
    await req.db.update('lab_uploads', { id: last.id }, patch);
    try { await req.ctx.relay.trash((last.files || []).map((f: Row) => f.id)); } catch (err) { console.error('trash', err); }
    uploadId = last.id;
    await req.audit(me, 'upload.replace', uploadId, '第 ' + t.round + ' 次');
  } else {
    if (rounds.length + 1 !== t.round) fail('上傳狀態已改變，請重新整理後再上傳');
    uploadId = crypto.randomUUID();
    await req.db.insert('lab_uploads', [{ id: uploadId, org_id: req.orgId, attempt_id: att.id, step_id: t.step_id, round: t.round, ...patch }]);
    await req.audit(me, 'upload.create', uploadId, '第 ' + t.round + ' 次');
  }
  let done = await markDone(req, att, t.step_id);
  if (team) {
    // 小組共用紀錄完成＋記下是誰交的；自己的紀錄也標完成（其他組員下次進來會同步）
    await writeTeamAnswers(req, att.id, byPatch(t.step_id, s, req.iso));
    done = await markDone(req, await openAttempt(req, s, e, true), t.step_id);
  }

  // AI 批改：失敗會留給老師批改，學生不會卡住
  let ai: Row | null = null;
  if (st!.content.gradingMode !== 'manual') ai = await aiGradeUpload(req, uploadId);
  const after = await roundsOf(req, att.id, t.step_id);
  return {
    doneStepIds: done,
    photo: { rounds: studentRounds(after), ...uploadRule(st!.content, after) },
    ai: ai ? { ok: !!ai.ok, published: after.some(u => u.id === uploadId && u.grade_status === 'published'), retake: !!retakeHint(after.find(u => u.id === uploadId) || {}) } : null,
  };
}

/** 看照片：學生只能看自己的，老師看自己實驗的。回傳中繼站網址與 10 分鐘有效的讀檔憑證 */
export async function photoTicket(req: Req, me: Me, a: Row) {
  const u = await uploadById(req, a.uploadId);
  const [att] = await req.db.select('lab_attempts', { id: u.attempt_id });
  if (me.isTeacher) await ownExp(req, me, att.exp_id);
  else if (!me.student || !(await canSeeAtt(req, await loadExp(req, att.exp_id), me.student, att))) fail('找不到這次上傳');
  const ids = (u.files || []).map((f: Row) => f.id);
  return { relayUrl: req.ctx.relay.url, ticket: await viewTicket(req.ctx.relay.secret, ids, req.now), count: ids.length };
}

async function uploadById(req: Req, id: unknown) {
  const uid = String(id || '');
  if (!/^[0-9a-f-]{36}$/i.test(uid)) fail('找不到這筆上傳');
  const [u] = await req.db.select('lab_uploads', { id: uid, org_id: req.orgId });
  if (!u) fail('找不到這筆上傳');
  return u;
}

// ---------- 老師 ----------

export async function ownUpload(req: Req, me: Me, uploadId: unknown) {
  const u = await uploadById(req, uploadId);
  const [att] = await req.db.select('lab_attempts', { id: u.attempt_id });
  const e: Exp = await ownExp(req, me, att.exp_id);
  const st = e.steps.find(x => x.id === u.step_id);
  if (!st || st.type !== 'photo') fail('這個步驟已經不是照片上傳');
  return { u, att, e, st: st! };
}

/** 批改清單：filter = { expId, cls, status: 'todo'（預設，待批改＋未發佈）|'pending'|'draft'|'published'|'all' }；每人每步只列最新一次 */
export async function listUploads(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const f = a.filter || {};
  const exps = (await req.db.select<Exp>('lab_experiments', { org_id: req.orgId })).filter(e => me.isOwner || e.owner_email === me.email);
  const expMap = Object.fromEntries(exps.map(e => [e.id, e]));
  const atts = (await req.db.select('lab_attempts', { exp_id: (f.expId ? [String(f.expId)] : exps.map(e => e.id)).filter(id => expMap[id]) }));
  const attMap = Object.fromEntries(atts.map(x => [x.id, x]));
  const ups = await req.db.select('lab_uploads', { attempt_id: atts.map(x => x.id) });
  const latest: Record<string, Row> = {};
  ups.forEach(u => { const k = u.attempt_id + '|' + u.step_id; if (!latest[k] || u.round > latest[k].round) latest[k] = u; });
  const counts: Record<string, number> = { pending: 0, draft: 0, published: 0 };
  const want = f.status || 'todo';
  const rows: Row[] = [];
  Object.values(latest).forEach(u => {
    const at = attMap[u.attempt_id], e = expMap[at.exp_id];
    const st = e.steps.find(x => x.id === u.step_id);
    if (!st) return;
    const tm = isTeamKey(at.student_key) ? parseTeamKey(at.student_key) : null;
    const stu = tm ? { key: at.student_key, cls: tm.cls, seat: '', name: teamLabel(tm.group) + '（整組）' }
      : req.studentByKey(at.student_key) || { key: at.student_key, cls: '', seat: '', name: '(已不在名單)' };
    if (f.cls && stu.cls !== String(f.cls)) return;
    counts[u.grade_status] = (counts[u.grade_status] || 0) + 1;
    if (want === 'todo' ? u.grade_status === 'published' : want !== 'all' && u.grade_status !== want) return;
    const res = u.grade_status === 'published' ? u.final_result : u.teacher_result;
    const ai = u.ai_result;
    rows.push({
      uploadId: u.id, expId: e.id, expTitle: e.title, stepTitle: st.title, cls: stu.cls, seat: stu.seat, name: stu.name, team: !!tm,
      round: u.round, uploadedAt: u.uploaded_at, gradeStatus: u.grade_status,
      score: res ? res.score : null, max: res ? res.max : null, gradedBy: res?.gradedBy || '',
      ai: ai ? (ai.ok ? { ok: true, score: ai.score, max: ai.max, confidence: ai.confidence, review: !!ai.review } : { ok: false, error: ai.error }) : null,
    });
  });
  rows.sort((x, y) => (x.uploadedAt < y.uploadedAt ? -1 : x.uploadedAt > y.uploadedAt ? 1 : 0));
  return { rows, counts };
}

/** 批改畫面：規準、目前批改、AI 建議、前幾次結果；照片另外用 photoTicket 取 */
export async function getUpload(req: Req, me: Me, a: Row) {
  const x = await ownUpload(req, me, a.uploadId);
  const team = isTeamKey(x.att.student_key) ? await teamPanel(req, x.e, x.att, x.st.id) : null;
  const stu = team ? { key: '', cls: team.cls, seat: '', name: teamLabel(team.group) + '（整組）' }
    : req.studentByKey(x.att.student_key) || { key: '', cls: '', seat: '', name: '(已不在名單)' };
  const rounds = await roundsOf(req, x.att.id, x.u.step_id);
  const ids = (x.u.files || []).map((f: Row) => f.id);
  return {
    uploadId: x.u.id, round: x.u.round, uploadedAt: x.u.uploaded_at, gradeStatus: x.u.grade_status,
    expTitle: x.e.title, stepTitle: x.st.title, prompt: x.st.content.prompt, student: stu,
    rubric: x.st.content.rubric, resultOptions: RESULT_OPTIONS, gradingMode: x.st.content.gradingMode,
    result: x.u.teacher_result || (x.u.grade_status === 'published' ? x.u.final_result : null),
    ai: x.u.ai_result,
    previous: rounds.filter(r => r.round < x.u.round).map(r => ({ round: r.round, result: r.final_result || r.teacher_result })),
    fileIds: ids,
    data: dataCharts(x.e, await answersForUpload(req, x.att, x.st.id)),
    team,
    photos: { relayUrl: req.ctx.relay.url, ticket: await viewTicket(req.ctx.relay.secret, ids, req.now), count: ids.length },
  };
}

/** 儲存批改；publish＝true 直接發佈給學生 */
export async function gradeUpload(req: Req, me: Me, a: Row) {
  const x = await ownUpload(req, me, a.uploadId);
  const grade = buildGrade(x.st.content.rubric, a.input || {}, me.teacherName || me.email, req.iso);
  const patch: Row = { teacher_result: grade, grade_status: a.publish ? 'published' : 'draft' };
  if (a.publish) patch.final_result = grade;
  // 學生剛好換了照片（老師看到的是舊照片）→ 要重看
  if (a.files !== undefined && JSON.stringify(a.files) !== JSON.stringify((x.u.files || []).map((f: Row) => f.id))) fail('學生剛剛換了照片，請重新打開這筆再批改');
  await req.db.update('lab_uploads', { id: x.u.id }, patch);
  if (a.publish) await recomputeScore(req, x.att.id);
  await req.audit(me, a.publish ? 'upload.publish' : 'upload.grade', x.u.id, grade.score + '/' + grade.max);
  return { gradeStatus: patch.grade_status, score: grade.score, max: grade.max };
}

/** 批次發佈已批改（draft）的上傳，回傳發佈筆數 */
export async function publishUploads(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  let n = 0;
  const touched = new Set<string>();
  for (const id of (a.uploadIds || []).slice(0, 500)) {
    const x = await ownUpload(req, me, id);
    if (x.u.grade_status !== 'draft' || !x.u.teacher_result) continue;
    n += await req.db.update('lab_uploads', { id: x.u.id, grade_status: 'draft' }, { final_result: x.u.teacher_result, grade_status: 'published' });
    touched.add(x.att.id);
  }
  for (const id of touched) await recomputeScore(req, id);
  await req.audit(me, 'upload.publishMany', '', n + ' 筆');
  return n;
}
