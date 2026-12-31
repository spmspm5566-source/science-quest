// API 入口：驗證身分 → 找場域 → 依 action 分派。和 Supabase 無關的部分都在這裡，測試直接呼叫 handle()。
import type { Row } from '../_shared/db.ts';
import { IdentityError, findOrg } from '../_shared/identity.ts';
import { type Ctx, Req, UserError, fail, polled } from './context.ts';
import * as S from './student.ts';
import * as T from './teacher.ts';
import * as D from './disputes.ts';
import * as M from './monitor.ts';

/** 校外測試須知（老師 2026-12-16）：改內容要換版本，已同意的人不用重新同意（版本記在 guest_testers） */
export const GUEST_NOTICE_VERSION = '2026-12-16b';   // b：開放出版社題庫（老師 2026-12-16）；版本不同要重新同意
export const GUEST_NOTICE = [
  '這是「自然科差異化闖關」的測試版本，只開放給受邀的老師做教學研究與功能測試，不涉及任何商業行為，也不對外公開。',
  '題目包含出版社題庫與課本圖片，著作權屬原出版社，只能用於這次測試；請勿讓學生使用，也不要另外抄錄、印製或轉作他用。',
  '系統畫面與題目內容請勿截圖、錄影、轉傳或公開；畫面上的浮水印會標示您的帳號。',
  '您的作答紀錄只用來改進系統，測試結束後老師會移除您的帳號與綁定。',
  '有任何問題請聯絡邀請您測試的老師。',
];

export interface Call { action: string; args?: Row; as?: string }

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** 依登入的 email 找場域：規則在 _shared/identity.ts（實驗評量系統共用） */
async function orgOf(req: Req, email: string) {
  let id;
  try { id = await findOrg(req.db, email); } catch (e) { if (e instanceof IdentityError) fail(e.message); throw e; }
  if (id.guest) { req.guest = true; req.guestRow = id.guest; }
  return { orgId: id.orgId, teacher: id.teacher, guest: !!id.guest };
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
  dispute: D.dispute, records: (req, me) => S.records(req, me), group: (req, me) => S.group(req, me), coopDone: S.coopDone,
  liveCheck: (req, me) => T.liveCheck(req, me), liveStart: (req, me) => T.liveStart(req, me), liveSubmit: T.liveSubmit,
  classCheck: M.classCheck, classPauseQ: (req, me) => M.classPauseQ(req, me), classHelp: M.classHelp, helpResolve: M.helpResolve,
};

/** 老師端：每個函式自己檢查 requireTeacher／requireOwner */
const TEACHER: Record<string, (req: Req, me: S.Me, a: Row) => Promise<unknown>> = {
  dashboard: T.dashboard, teacherCoop: T.teacherCoop, teacherItem: T.teacherItem, teacherVariant: T.teacherVariant,
  teacherPush: T.teacherPush, teacherLive: T.teacherLive, teacherEndLive: T.teacherEndLive, teacherStudent: T.teacherStudent,
  rebuildPaper: T.rebuildPaper, buildPapers: T.buildPapers, setPrepMode: T.setPrepMode, setReviewOpen: T.setReviewOpen, openHome: (req, me) => T.openHome(req, me), setUnitOpen: T.setUnitOpen, setUnitDone: T.setUnitDone, setExamDates: T.setExamDates,
  teacherRoster: T.teacherRoster, setSlot: T.setSlot, newPeriod: (req, me) => T.newPeriod(req, me), setStudentGroup: T.setStudentGroup,
  saveRoster: T.saveRoster, unbind: T.unbind, approve: T.approve, approveAll: (req, me) => T.approveAll(req, me),
  grades: T.grades, spectrum: T.spectrum, history: T.history, archiveGraduates: (req, me) => T.archiveGraduates(req, me),
  getSettings: (req, me) => T.getSettings(req, me), saveSettings: T.saveSettings,
  monitorHome: M.monitorHome, monitorStart: M.monitorStart, monitorState: M.monitorState, monitorEnd: M.monitorEnd, monitorPause: M.monitorPause,
  monitorDelete: M.monitorDelete,
  teacherDisputes: D.teacherDisputes, decideDispute: D.decideDispute,
  guests: (req, me) => T.guests(req, me), addGuest: T.addGuest, removeGuest: T.removeGuest,
  teachers: (req, me) => T.teachers(req, me), addTeacher: T.addTeacher, removeTeacher: T.removeTeacher,
};

/** email＝已驗證的登入帳號（Supabase Auth）。回傳 { ok, data } 或 { ok:false, error } */
export async function handle(ctx: Ctx, email: string, call: Call): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const real = norm(email);
    if (!real) fail('請先用學校的 Google 帳號登入');
    const req = new Req(ctx);
    // 每 10 秒的 classCheck：走省資源的路（校外測試帳號要檢查須知，照一般流程）
    if (call.action === 'classCheck') {
      const id = await polled(ctx, 'who:' + real, ctx.pollCacheMs || 0, () => orgOf(req, real));
      if (!req.guest && !id.guest) {
        await req.load(id.orgId, true);
        return { ok: true, data: await M.classCheck(req, await meOf(req, real, id.teacher, call.as), call.args || {}) };
      }
    }
    const { orgId, teacher } = await orgOf(req, real);
    await req.load(orgId);
    if (await T.ensureSchoolYear(req)) await req.load(orgId);   // 7/1 升年級後重讀名單
    const a = call.args || {};
    let data: unknown;
    // 校外測試帳號：第一次登入要先同意測試須知，同意前什麼都不能做
    if (req.guest && (!req.guestRow!.agreed_at || req.guestRow!.notice_version !== GUEST_NOTICE_VERSION)) {   // 須知改版要重新同意
      if (call.action === 'guestAgree') {
        if (a.notice !== GUEST_NOTICE_VERSION) fail('測試須知已更新，請重新整理後再同意');
        await req.db.update('guest_testers', { email: real }, { agreed_at: req.iso, notice_version: GUEST_NOTICE_VERSION });
        return { ok: true, data: true };
      }
      if (call.action === 'init') return { ok: true, data: { guestNotice: { version: GUEST_NOTICE_VERSION, items: GUEST_NOTICE }, me: { email: real } } };
      fail('請先閱讀並同意測試須知（重新整理就會出現）');
    }
    if (call.action === 'bindLookup') data = await S.bindLookup(req, real, a);
    else if (call.action === 'bind') data = await S.bind(req, real, a);
    else if (call.action === 'cancelBind') data = await S.cancelBind(req, real);
    else {
      const me = await meOf(req, real, teacher, call.as);
      if (call.action === 'init') {
        const d = await S.init(req, me, real) as Row;
        if (req.guest) (d.me as Row).guest = true;
        if (d.units && me.student) { const lr = await T.liveFor(req, me.student.key); d.live = lr ? { liveId: lr.id, unit: lr.unit } : null; }
        data = d;
      } else if (STUDENT[call.action]) data = await STUDENT[call.action](req, me, a);
      else if (TEACHER[call.action]) {
        // 老師看已關閉單元的紀錄、講解舊題：平常沒載入，先補讀那個單元
        if (me.isTeacher && call.action !== 'setUnitOpen') { if (a.unit) await req.addUnits([String(a.unit)]); if (a.qid) await req.needQuestions([String(a.qid)]); }
        data = await TEACHER[call.action](req, me, a);
      }
      else fail('不認得的操作：' + call.action);
    }
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.message };
    console.error(e);
    if (/time(d )?-?out|TimeoutError|aborted/i.test(e instanceof Error ? e.name + e.message : String(e))) return { ok: false, error: '現在使用的人很多，伺服器來不及回應。請等 10 秒再試一次（寫過的答案都還在）' };
    return { ok: false, error: '系統發生錯誤，請稍後再試（' + (e instanceof Error ? e.message : String(e)) + '）' };
  }
}
