// 實驗評量 API 入口：驗證身分 → 找場域 → 依 action 分派。和 Supabase 無關，測試直接呼叫 handle()。
// 身分規則和闖關系統共用（_shared/identity.ts）；名單只讀，綁定座號、老師確認都在闖關系統做。
import type { Row } from '../_shared/db.ts';
import { IdentityError, findOrg, normEmail, rosterRowOf } from '../_shared/identity.ts';
import { type Ctx, type Me, Req, UserError, fail } from './context.ts';
import * as E from './experiments.ts';
import * as U from './uploads.ts';
import * as A from './ai.ts';
import * as R from './reflect.ts';
import * as D from './data.ts';
import * as DG from './diagnose.ts';
import * as H from './hint.ts';
import * as P from './prelab.ts';
import * as G from './group.ts';

export interface Call { action: string; args?: Row; as?: string }
type Fn = (req: Req, me: Me, a: Row) => Promise<unknown>;

const ACTIONS: Record<string, Fn> = {
  // 學生
  myExps: E.myExps, getExp: E.getExp, completeInfo: E.completeInfo, saveAnswers: E.saveAnswers, submit: E.submit,
  uploadStart: U.uploadStart, uploadFinish: U.uploadFinish, photoTicket: U.photoTicket,
  saveReflect: R.saveReflect, reflectFeedback: R.reflectFeedback, saveData: D.saveData,
  diagnoseRun: DG.diagnoseRun, diagnoseRevise: DG.diagnoseRevise, diagnoseFinish: DG.diagnoseFinish, hintOpen: H.hintOpen,
  prelabStatus: P.prelabStatus, prelabSubmit: P.prelabSubmit, prelabGroup: P.prelabGroup, teamGroup: G.teamGroup,
  // 老師（每個函式自己檢查 requireTeacher／requireOwner）
  classes: E.classes, listExps: E.listExps, getExpT: E.getExpT, saveExp: E.saveExp, setStatus: E.setStatus, copyExp: E.copyExp,
  deleteExp: E.deleteExp, templates: E.templates, fromTemplate: E.fromTemplate, expProgress: E.expProgress,
  listUploads: U.listUploads, getUpload: U.getUpload, gradeUpload: U.gradeUpload, publishUploads: U.publishUploads,
  trialGrade: A.trialGrade, retryAi: A.retryAi, defaultRubric: A.defaultRubric,
  reflectReport: R.reflectReport, reflectDraft: R.reflectDraft, diagnoseReport: DG.diagnoseReport,
  prelabBoard: P.prelabBoard, prelabSetMember: P.prelabSetMember, prelabDraft: P.prelabDraft, teamAdjust: G.teamAdjust,
  // 系統管理者
  getAiSettings: A.getAiSettings, saveAiSettings: A.saveAiSettings, testAi: A.testAi, aiModels: A.aiModels,
};

async function init(req: Req, me: Me) {
  return {
    orgName: req.orgName,
    me: { email: me.email, isTeacher: me.isTeacher, isOwner: me.isOwner, teacherName: me.teacherName, impersonating: me.impersonating, student: me.student },
    // 老師「以學生身分測試」用的名單（只有老師拿得到）
    roster: me.isTeacher || me.impersonating ? req.roster.map(r => ({ id: r.id, cls: r.cls, seat: r.seat, name: r.name })) : undefined,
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
    if (call.action === 'init') data = await init(req, me);
    else if (ACTIONS[call.action]) data = await ACTIONS[call.action](req, me, a);
    else fail('不認得的操作：' + call.action);
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: '系統發生錯誤，請稍後再試（' + (e instanceof Error ? e.message : String(e)) + '）' };
  }
}
