// API 入口：驗證身分 → 找場域 → 依 action 分派。和 Supabase 無關的部分都在這裡，測試直接呼叫 handle()。
import type { Row } from '../_shared/db.ts';
import { type Ctx, Req, UserError, fail } from './context.ts';
import * as S from './student.ts';
import * as T from './teacher.ts';

export interface Call { action: string; args?: Row; as?: string }

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** 依登入的 email 找場域：先看老師名單，再看學校網域 */
async function orgOf(req: Req, email: string) {
  const [m] = await req.db.select('org_members', { email });
  if (m) return { orgId: m.org_id as string, teacher: m };
  const [g] = await req.db.select('guest_testers', { email });
  if (g) { req.guest = true; return { orgId: g.org_id as string, teacher: null }; }
  const domain = email.split('@')[1] || '';
  const [o] = await req.db.select('organizations', { email_domain: domain });
  if (!o) fail('這個帳號（' + email + '）不是學校帳號，請改用學校的 Google 帳號登入（校外測試者請先請老師把這個帳號加進「校外測試帳號」）');
  return { orgId: o.id as string, teacher: null };
}

async function meOf(req: Req, real: string, teacher: Row | null, as?: string): Promise<S.Me> {
  let row: Row | undefined;
  let impersonating = false;
  if (as && teacher) { row = req.roster.find(r => r.id === as); impersonating = true; if (!row) fail('名單裡找不到這位學生'); }
  else row = req.roster.find(r => r.email === real);
  const student = row ? req.student(row) : null;
  return {
    email: real, isTeacher: !!teacher && !impersonating, teacherName: teacher ? String(teacher.name || '') : '', impersonating, student,
  };
}

const STUDENT: Record<string, (req: Req, me: S.Me, a: Row) => Promise<unknown>> = {
  setGroup: S.setGroup, start: S.start, recite: S.recite, review: S.review, reveal: S.reveal, submit: S.submit,
  records: (req, me) => S.records(req, me), group: (req, me) => S.group(req, me), coopDone: S.coopDone,
  liveCheck: (req, me) => T.liveCheck(req, me), liveStart: (req, me) => T.liveStart(req, me), liveSubmit: T.liveSubmit,
};

/** 老師端：每個函式自己檢查 requireTeacher／requireOwner */
const TEACHER: Record<string, (req: Req, me: S.Me, a: Row) => Promise<unknown>> = {
  dashboard: T.dashboard, teacherCoop: T.teacherCoop, teacherItem: T.teacherItem, teacherVariant: T.teacherVariant,
  teacherPush: T.teacherPush, teacherLive: T.teacherLive, teacherEndLive: T.teacherEndLive, teacherStudent: T.teacherStudent,
  rebuildPaper: T.rebuildPaper, buildPapers: T.buildPapers, setPrepMode: T.setPrepMode, setReviewOpen: T.setReviewOpen, setUnitDone: T.setUnitDone, setExamDates: T.setExamDates,
  teacherRoster: T.teacherRoster, setSlot: T.setSlot, newPeriod: (req, me) => T.newPeriod(req, me), setStudentGroup: T.setStudentGroup,
  saveRoster: T.saveRoster, unbind: T.unbind, approve: T.approve, approveAll: (req, me) => T.approveAll(req, me),
  grades: T.grades, spectrum: T.spectrum, history: T.history, archiveGraduates: (req, me) => T.archiveGraduates(req, me),
  getSettings: (req, me) => T.getSettings(req, me), saveSettings: T.saveSettings,
  guests: (req, me) => T.guests(req, me), addGuest: T.addGuest, removeGuest: T.removeGuest,
  teachers: (req, me) => T.teachers(req, me), addTeacher: T.addTeacher, removeTeacher: T.removeTeacher,
};

/** email＝已驗證的登入帳號（Supabase Auth）。回傳 { ok, data } 或 { ok:false, error } */
export async function handle(ctx: Ctx, email: string, call: Call): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const real = norm(email);
    if (!real) fail('請先用學校的 Google 帳號登入');
    const req = new Req(ctx);
    const { orgId, teacher } = await orgOf(req, real);
    await req.load(orgId);
    if (await T.ensureSchoolYear(req)) await req.load(orgId);   // 7/1 升年級後重讀名單
    const a = call.args || {};
    let data: unknown;
    if (call.action === 'bindLookup') data = await S.bindLookup(req, real, a);
    else if (call.action === 'bind') data = await S.bind(req, real, a);
    else if (call.action === 'cancelBind') data = await S.cancelBind(req, real);
    else {
      const me = await meOf(req, real, teacher, call.as);
      if (call.action === 'init') {
        const d = await S.init(req, me, real) as Row;
        if (d.units && me.student) { const lr = await T.liveFor(req, me.student.key); d.live = lr ? { liveId: lr.id, unit: lr.unit } : null; }
        data = d;
      } else if (STUDENT[call.action]) data = await STUDENT[call.action](req, me, a);
      else if (TEACHER[call.action]) data = await TEACHER[call.action](req, me, a);
      else fail('不認得的操作：' + call.action);
    }
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: '系統發生錯誤，請稍後再試（' + (e instanceof Error ? e.message : String(e)) + '）' };
  }
}
