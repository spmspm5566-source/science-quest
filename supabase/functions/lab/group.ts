// 整組交：照片上傳、數據紀錄步驟可設 content.team = true（推論、題目一律每人各自作答）；AI 老師診斷跟著它看的數據步驟。
// 每組一份共用的作答紀錄 lab_attempts（student_key = 'group:<班級>:<組號>'）：照片（lab_uploads）、數據（answers['data:<stepId>']）都存在這份，
// 組內任一人上傳、重拍、修改，全組看到同一份；最後是誰交的記在 answers['by:<stepId>'] = { key, name, at }。
// 組員自己的作答紀錄：整組步驟完成後，組員下次進來（openAttempt／getExp）自動標成完成；最後每人各自送出。
// 給分：老師批一次（共用紀錄的上傳）套用全組；可對個人改分＋原因 answers['adj:<stepId>'] = { 學生key: { score, reason, by, at } }；
// 老師在分組頁標「請假」（lab_members.absent）的組員，整組步驟不給分。
// 分組規則和課前檢核相同（prelab.ts groupCtx：lab_members 優先，沒有就讀闖關系統本期原班分組，再沒有就學生自選）。
import type { Row } from '../_shared/db.ts';
import { type Me, type Req, type Student, fail, requireStudent } from './context.ts';
import { type Exp, type Step, markDone, openAttempt, recomputeScore, studentExp } from './experiments.ts';
import { type GroupCtx, groupCtx, prelabStep, upsertMember } from './prelab.ts';
import { ownUpload } from './uploads.ts';

export const GROUP_PREFIX = 'group:';
export const isTeamStep = (st: Step | undefined | null) => !!st && (st.type === 'photo' || st.type === 'data' || st.type === 'diagnose') && !!st.content?.team;
export const hasTeamSteps = (e: Exp) => e.steps.some(isTeamStep);
export const teamKey = (cls: string, group: string) => GROUP_PREFIX + cls + ':' + group;
export const isTeamKey = (k: unknown) => String(k || '').startsWith(GROUP_PREFIX);
export function parseTeamKey(k: string) {
  const [cls, group] = k.slice(GROUP_PREFIX.length).split(':');
  return { cls: cls || '', group: group || '' };
}
export const teamLabel = (group: string) => '第 ' + group + ' 組';

export interface Team { g: GroupCtx; group: string; source: string; key: string }

/** 這位學生在這個實驗的組別（沒有就 group、key 空白） */
export async function teamOf(req: Req, e: Exp, s: Student): Promise<Team> {
  const g = await groupCtx(req, e, [s.cls]);
  const { group, source } = g.of(s.key);
  return { g, group, source, key: group ? teamKey(s.cls, group) : '' };
}

async function findTeamAtt(req: Req, e: Exp, key: string) {
  const [a] = await req.db.select('lab_attempts', { exp_id: e.id, student_key: key });
  return a || null;
}

/** 取得（create＝true 時沒有就建立）某組的共用作答紀錄 */
export async function teamAttempt(req: Req, e: Exp, key: string, create = true) {
  let att = await findTeamAtt(req, e, key);
  if (!att && create) {
    try { await req.db.insert('lab_attempts', [{ org_id: req.orgId, exp_id: e.id, student_key: key }]); } catch { /* 組員同時建立 */ }
    att = await findTeamAtt(req, e, key);
  }
  return att;
}

/** 某組現在的組員（依座號） */
export function teamMembers(req: Req, g: GroupCtx, cls: string, group: string) {
  return req.roster.filter(r => String(r.cls ?? '') === cls && g.of(String(r.id)).group === group)
    .map(r => ({ key: String(r.id), seat: String(r.seat ?? ''), name: String(r.name ?? ''), absent: !!g.member(String(r.id))?.absent }))
    .sort((x, y) => Number(x.seat) - Number(y.seat));
}

/** 共用紀錄裡已完成的整組步驟 → 標到組員自己的紀錄（已送出的不動） */
export async function syncTeamDone(req: Req, e: Exp, att: Row | null, tatt: Row | null) {
  if (!att) return [];
  if (!tatt || att.status === 'submitted') return att.done_steps || [];
  for (const st of e.steps) {
    if (isTeamStep(st) && (tatt.done_steps || []).includes(st.id) && !(att.done_steps || []).includes(st.id)) await markDone(req, att, st.id);
  }
  return att.done_steps || [];
}

/** openAttempt 用：有整組步驟時，把組裡已完成的整組步驟同步到自己的紀錄 */
export async function syncOnOpen(req: Req, e: Exp, s: Student, att: Row) {
  if (!hasTeamSteps(e) || att.status === 'submitted') return;
  const t = await teamOf(req, e, s);
  if (t.key) await syncTeamDone(req, e, att, await teamAttempt(req, e, t.key, false));
}

/** 寫入共用紀錄的 answers（重新讀一次再寫，避免蓋掉組員同時存的） */
export async function writeTeamAnswers(req: Req, attId: string, patch: (answers: Row) => Row) {
  const [cur] = await req.db.select('lab_attempts', { id: attId });
  const answers = patch({ ...(cur?.answers || {}) });
  await req.db.update('lab_attempts', { id: attId }, { answers });
  return answers;
}
export const byPatch = (stepId: string, s: Student, at: string) => (a: Row) => ({ ...a, ['by:' + stepId]: { key: s.key, name: s.name, at } });

/** 整組步驟要寫到哪一份紀錄：沒有組別就請學生先選 */
export async function teamTarget(req: Req, e: Exp, s: Student) {
  const t = await teamOf(req, e, s);
  if (!t.key) fail('這一步是整組交一份，請先在上方選擇你的組別');
  const tatt = await teamAttempt(req, e, t.key);
  if (!tatt) fail('建立小組紀錄失敗，請再試一次');
  return { t, tatt: tatt! };
}

export interface TeamInputs { answers: Row; uploads: Row[]; adj: Record<string, { score: number; reason: string }>; team: Team | null; tatt: Row | null }

/**
 * 算分、顯示、AI 用的資料：組員自己的作答＋所屬組共用紀錄裡整組步驟的數據與照片；
 * 請假的組員整組照片步驟 0 分，老師個別改分的照改分。
 */
export async function teamInputs(req: Req, e: Exp, s: Student | null, att: Row | null): Promise<TeamInputs> {
  const own = att ? await req.db.select('lab_uploads', { attempt_id: att.id }, { order: [['round', 'asc']] }) : [];
  if (!s || !hasTeamSteps(e)) return { answers: att?.answers || {}, uploads: own, adj: {}, team: null, tatt: null };
  const team = await teamOf(req, e, s);
  const tatt = team.key ? await teamAttempt(req, e, team.key, false) : null;
  const ids = new Set(e.steps.filter(isTeamStep).map(st => st.id));
  const answers: Row = { ...(att?.answers || {}) };
  for (const st of e.steps.filter(x => isTeamStep(x) && x.type !== 'photo')) {
    for (const k of [st.type + ':' + st.id, 'hint:' + st.id]) {
      const v = tatt?.answers?.[k];
      if (v) answers[k] = v; else delete answers[k];
    }
  }
  const uploads = own.filter(u => !ids.has(u.step_id));
  if (tatt) uploads.push(...(await req.db.select('lab_uploads', { attempt_id: tatt.id }, { order: [['round', 'asc']] })).filter(u => ids.has(u.step_id)));
  const adj: TeamInputs['adj'] = {};
  const absent = !!team.g.member(s.key)?.absent;
  for (const st of e.steps.filter(x => isTeamStep(x) && x.type === 'photo')) {
    const a = tatt?.answers?.['adj:' + st.id]?.[s.key];
    if (absent) adj[st.id] = { score: 0, reason: '請假' };
    else if (a) adj[st.id] = { score: Number(a.score) || 0, reason: String(a.reason || '') };
  }
  return { answers, uploads, adj, team, tatt };
}

/** 學生畫面上方的「我的組」：組員、能不能自己選組 */
export function teamViewOf(e: Exp, s: Student, att: Row | null, inp: TeamInputs, req: Req) {
  if (!inp.team) return null;
  const t = inp.team;
  const pre = prelabStep(e);
  const canChoose = (t.source === 'self' || !t.source) && !(pre && (att?.done_steps || []).includes(pre.id)) && att?.status !== 'submitted';
  return {
    group: t.group, source: t.source, canChoose, max: t.g.max,
    members: t.group ? teamMembers(req, t.g, s.cls, t.group).map(m => ({ name: m.name, seat: m.seat, me: m.key === s.key, absent: m.absent })) : [],
  };
}

/** 學生看到的「最後由誰交」 */
export const teamBy = (tatt: Row | null, stepId: string) => {
  const b = tatt?.answers?.['by:' + stepId];
  return b ? { name: String(b.name || ''), at: String(b.at || '') } : null;
};

/** 某組共用紀錄的組員作答紀錄（重算分數用） */
export async function teamMemberAtts(req: Req, e: Exp, key: string) {
  const { cls, group } = parseTeamKey(key);
  const g = await groupCtx(req, e, [cls]);
  const keys = teamMembers(req, g, cls, group).map(m => m.key);
  return keys.length ? req.db.select('lab_attempts', { exp_id: e.id, student_key: keys }) : [];
}

/** 給 AI、老師批改看的數據：整組照片用共用紀錄的數據；數據步驟是每人各自的，就用上傳者自己的 */
export async function answersForUpload(req: Req, att: Row, stepId: string) {
  if (!isTeamKey(att.student_key)) return att.answers || {};
  const by = att.answers?.['by:' + stepId];
  const [ua] = by?.key ? await req.db.select('lab_attempts', { exp_id: att.exp_id, student_key: String(by.key) }) : [];
  return { ...(ua?.answers || {}), ...(att.answers || {}) };
}

/** 看得到這份上傳嗎（學生）：自己的，或自己現在所屬組的 */
export async function canSeeAtt(req: Req, e: Exp, s: Student, att: Row) {
  if (att.student_key === s.key) return true;
  if (!isTeamKey(att.student_key)) return false;
  return (await teamOf(req, e, s)).key === att.student_key;
}

// ======================= 學生 API =======================

/** 學生自選組別（沒有闖關分組、老師也沒分時）；課前檢核已解鎖、已送出、或組別是老師分的就不能改 */
export async function teamGroup(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const e = await studentExp(req, s, a.expId);
  if (!hasTeamSteps(e)) fail('這個實驗沒有整組交的步驟');
  const att = await openAttempt(req, s, e, false, true);
  const t = await teamOf(req, e, s);
  if (t.source === 'quest' || t.source === 'teacher') fail('你的組別是老師分的，要換組請找老師');
  const pre = prelabStep(e);
  if (pre && (att.done_steps || []).includes(pre.id)) fail('你們這組已經開始實驗了，要換組請找老師');
  const n = Number(a.group);
  if (!(Number.isInteger(n) && n >= 1 && n <= t.g.max)) fail('請選擇第 1～' + t.g.max + ' 組');
  await upsertMember(req, e, s.key, { group_no: String(n), group_by: 'self' });
  await req.audit(me, 'team.group', att.id, String(n));
  return true;
}

// ======================= 老師 API =======================

/** 批改畫面的組員清單：請假、個別改分 */
export async function teamPanel(req: Req, e: Exp, att: Row, stepId: string) {
  const { cls, group } = parseTeamKey(att.student_key);
  const g = await groupCtx(req, e, [cls]);
  const adj = att.answers?.['adj:' + stepId] || {};
  return {
    cls, group, by: teamBy(att, stepId),
    members: teamMembers(req, g, cls, group).map(m => ({ ...m, adj: adj[m.key] ? { score: Number(adj[m.key].score), reason: String(adj[m.key].reason || '') } : null })),
  };
}

/** 老師對整組照片的某位組員改分（score 空白＝取消，回到全組同分）；要寫原因 */
export async function teamAdjust(req: Req, me: Me, a: Row) {
  const x = await ownUpload(req, me, a.uploadId);
  if (!isTeamKey(x.att.student_key)) fail('這不是整組交的照片');
  const key = String(a.key || '');
  const panel = await teamPanel(req, x.e, x.att, x.st.id);
  if (!panel.members.some(m => m.key === key)) fail('這位學生不在這一組');
  const clear = a.score === null || a.score === undefined || String(a.score).trim() === '';
  let entry: Row | null = null;
  if (!clear) {
    const max = (x.st.content.rubric || []).reduce((t: number, r: Row) => t + Number(r.points || 0), 0);
    const score = Number(a.score);
    if (!Number.isFinite(score) || score < 0 || score > max) fail('分數要在 0～' + max + ' 之間');
    const reason = String(a.reason || '').trim().slice(0, 100);
    if (!reason) fail('請寫改分的原因（例如：沒有參與拍照與紀錄）');
    entry = { score, reason, by: me.teacherName || me.email, at: req.iso };
  }
  await writeTeamAnswers(req, x.att.id, ans => {
    const cur = { ...(ans['adj:' + x.st.id] || {}) };
    if (entry) cur[key] = entry; else delete cur[key];
    return { ...ans, ['adj:' + x.st.id]: cur };
  });
  const [m] = await req.db.select('lab_attempts', { exp_id: x.e.id, student_key: key });
  if (m) await recomputeScore(req, m.id);
  await req.audit(me, 'team.adjust', x.u.id, key + ' ' + (entry ? entry.score + ' ' + entry.reason : '取消'));
  const [fresh] = await req.db.select('lab_attempts', { id: x.att.id });
  return (await teamPanel(req, x.e, fresh, x.st.id)).members;
}
