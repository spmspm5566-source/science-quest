// 密室逃脫 API 入口：驗證身分 → 找場域 → 依 action 分派。和 Supabase 無關，測試直接呼叫 handle()。
// 身分規則和闖關系統共用（_shared/identity.ts）；名單、題庫只讀，綁定座號、老師確認都在闖關系統做。
import type { Row } from '../_shared/db.ts';
import { IdentityError, findOrg, normEmail, rosterRowOf } from '../_shared/identity.ts';
import { type Ctx, type Me, Req, UserError, fail } from './context.ts';
import * as P from './play.ts';
import * as T from './teacher.ts';

export interface Call { action: string; args?: Row; as?: string }
type Fn = (req: Req, me: Me, a: Row) => Promise<unknown>;

const ACTIONS: Record<string, Fn> = {
  // 學生（老師本人也可以試玩）
  join: P.join, state: P.state, question: P.question, answer: P.answer, hint: P.hint, circuit: P.circuit, physical: P.physical, setAvatar: P.setAvatar,
  // 老師
  catalog: T.catalog, listSessions: T.listSessions, saveSession: T.saveSession, setSessionStatus: T.setSessionStatus,
  deleteSession: T.deleteSession, resetTeam: T.resetTeam, progress: T.progress,
};

function init(req: Req, me: Me) {
  return {
    orgName: req.orgName,
    me: { email: me.email, isTeacher: me.isTeacher, isOwner: me.isOwner, teacherName: me.teacherName, impersonating: me.impersonating, student: me.student },
  };
}

/** email＝Supabase Auth 驗證過的帳號。回傳 { ok, data } 或 { ok:false, error } */
export async function handle(ctx: Ctx, email: string, call: Call): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const real = normEmail(email);
    if (!real) fail('請先用學校的 Google 帳號登入');
    const req = new Req(ctx);
    let id;
    try { id = await findOrg(req.db, real); } catch (e) { if (e instanceof IdentityError) fail(e.message); throw e; }
    if (id!.guest && !id!.guest.agreed_at) fail('校外測試帳號請先到闖關系統閱讀並同意測試須知');
    await req.load(id!.orgId);
    const teacher = id!.teacher;
    let row: Row | undefined, impersonating = false;
    if (call.as && teacher) { row = req.roster.find(r => r.id === call.as); impersonating = true; if (!row) fail('名單裡找不到這位學生'); }
    else row = rosterRowOf(req.roster, real);
    const me: Me = {
      email: real, isTeacher: !!teacher && !impersonating, isOwner: teacher?.role === 'owner' && !impersonating,
      teacherName: String(teacher?.name || ''), impersonating, student: row ? req.studentOf(row) : null,
    };
    const a = call.args || {};
    let data: unknown;
    if (call.action === 'init') data = init(req, me);
    else if (ACTIONS[call.action]) data = await ACTIONS[call.action](req, me, a);
    else fail('不認得的操作：' + call.action);
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: '系統發生錯誤，請稍後再試（' + (e instanceof Error ? e.message : String(e)) + '）' };
  }
}
