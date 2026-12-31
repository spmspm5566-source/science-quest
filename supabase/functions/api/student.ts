// 學生 API（舊版 api_init、api_bind、api_setGroup、api_start、api_review、api_reveal、api_submit、api_records、api_group、api_coopDone）
import { DuplicateError, type Row } from '../_shared/db.ts';
import { myDisputes } from './disputes.ts';
import {
  type Attempt, type Detail, type Kind, type Question, type Stage, type Status,
  CAN_START, GRADE_SCENES, LETTERS, RECITE, ST, STAGE_NAMES, WB_RE, autoOK, avg, clozeAnswers, clozeFigPerm, clozeGroups, clozePaper, clozePlain, clozeStem, commonPaper, gradeOne, isPractice, nextStatus,
  optionPerm, orderPaper, pool, prepPaper, reciteGrade, reciteSheet, retakePaper, reviewPaper, srcLabel, stageGrade, wordChips, wrongInfo, wrongPaper,
} from '../_shared/core/index.ts';
import {
  type Req, type Stu, ROLES, SCENE, SCENE_ORDER, SUMMER_SELF, UserError, clsKey, cmpCls, fail, gLabel, inactiveNote, isTestSeat, keyWindows, num,
  sceneLabel, seatKey, termNow,
} from './context.ts';

export const REVIEW_UNIT = '綜合複習';
const stageName = (s: string) => STAGE_NAMES[s as Stage] || s;

// ---------- 作答紀錄 ----------
export const toAttempt = (r: Row): Attempt & { sceneClass: string } => ({
  sceneClass: r.scene_class || '', id: r.id, at: Date.parse(r.at), student: r.student_key, unit: r.unit, stage: r.stage, attemptNo: r.attempt_no, kind: r.kind,
  total: r.total, correct: r.correct, revealed: r.revealed, score: r.score, passed: r.passed, mode: r.mode, helper: r.helper,
  statusAfter: r.status_after, scene: r.scene, cls: r.cls, term: r.term,
});
export const toDetail = (r: Row): Detail => ({
  attemptId: r.attempt_id, at: Date.parse(r.at), student: r.student_key, unit: r.unit, stage: r.stage, questionId: r.question_id,
  concept: r.concept, given: r.given, correctAnswer: r.correct_answer, correct: r.is_correct, revealed: r.peeked, misconception: r.misconception,
});

/** 一位學生的作答紀錄、作答明細（一次讀進來） */
export class History {
  atts: (Attempt & { sceneClass: string })[];
  dets: Detail[];
  constructor(atts: (Attempt & { sceneClass: string })[], dets: Detail[]) { this.atts = atts; this.dets = dets; }
  static async load(req: Req, key: string, withDetails = true) {
    const [a, d] = await Promise.all([
      req.db.select('quest_attempts', { org_id: req.orgId, student_key: key }, { order: [['at', 'asc']] }),
      withDetails ? req.db.select('attempt_items', { org_id: req.orgId, student_key: key }, { order: [['id', 'asc']] }) : Promise.resolve([]),
    ]);
    return new History(a.map(toAttempt), d.map(toDetail));
  }
  of(unit: string, stage: string) { return this.atts.filter(a => a.unit === unit && a.stage === stage); }
  detOf(unit: string, stage: string) { return this.dets.filter(d => d.unit === unit && d.stage === stage); }
}

export function wrongOf(req: Req, h: History, unit: string, stage: Stage) {
  const pl = req.bank.bank.filter(q => q.unit === unit && q.stage === stage && autoOK(q));
  const hasSim = (id: string, c: string) => req.bank.templates.some(t => t.unit === unit && t.concept === c) || pl.some(x => x.id !== id && x.concept === c);
  return wrongInfo(h.detOf(unit, stage), req.bank.byId, keyWindows(req.cfg), hasSim);
}
/** 採計分數：原班＋在家自學的正式闖關；原班沒有時改用菁英班（老師 2026-12-07） */
export function countedOf(req: Req, h: History, unit: string, stage: string) {
  const all = h.of(unit, stage).filter(a => !isPractice(a.kind));
  const xs = all.filter(a => GRADE_SCENES.includes(a.scene));
  return gradeOf(stage)(xs.length ? xs : all.filter(a => a.scene === SCENE.ELITE), req.passScore(unit, stage));
}
/** 待共學是因為最近一次正式作答低於共學門檻：第八節也不能跳過，要等組長或老師確認（老師 2026-12-25） */
export function lowLocked(req: Req, h: History, unit: string, stage: string) {
  const last = h.of(unit, stage).filter(a => !isPractice(a.kind)).at(-1);
  return !!last && !last.passed && last.score < req.coopBelow;
}
/** L0 背誦用自己的採計規則（補考及格最高算到及格分），其他關用 stageGrade */
export const gradeOf = (stage: string) => (stage === RECITE ? reciteGrade : stageGrade);

// ---------- 身分 ----------
export interface Me { email: string; isTeacher: boolean; teacherName: string; impersonating: boolean; student: Stu | null }
export function requireStudent(me: Me, allowNoGroup = false): Stu {
  if (!me.student) fail('名單裡找不到 ' + me.email + '：請重新整理，選擇班級與座號完成綁定；名單裡沒有你的話請找老師');
  if (me.student!.needGroup && !allowNoGroup) fail('請先填寫這次分組的組別與角色（重新整理就會出現）');
  return me.student!;
}

// ---------- 題目呈現 ----------
type Active = Row;
function bankWith(req: Req, act: Active): Record<string, Question> {
  const gen = act.generated || {};
  return Object.keys(gen).length ? { ...req.bank.byId, ...gen } : req.bank.byId;
}
/** 卷子裡的題目都要在：寫到一半單元被關閉，仍然可以看提示、交卷 */
async function needPaper(req: Req, act: Active) {
  await req.needQuestions((act.question_ids as string[]).filter(id => !(act.generated || {})[id]));
}
async function conceptFigs(req: Req, code: string) {
  const names = req.bank.concepts[code]?.figures || [];
  if (!names.length) return [];
  const map = await req.ctx.images(names);
  return names.map(n => map[n]).filter(Boolean);
}
export async function qFigs(req: Req, q: Question) {
  const names = q.explanationImages;
  const map = names.length ? await req.ctx.images(names) : {};
  return names.map(n => map[n]).filter(Boolean).concat(await conceptFigs(req, q.concept));
}
function answerText(q: Question, perm: number[]) {
  if (q.form === 'numeric') return q.answer;
  if (q.form === 'word_bank') return (q.wordAnswers || []).join('；');
  if (q.form === 'short') return q.answer;
  if (q.form === 'cloze') return clozeAnswers(q, perm)[0] || '';
  return LETTERS[perm.indexOf((LETTERS as readonly string[]).indexOf(q.answer.trim()))] || q.answer;
}
/**
 * 詳解裡的選項代號「(C)」改成學生畫面上的代號（選項有洗牌，稽核 CTRL-02）。
 * 只換括號裡的單一字母；沒括號的 A、B 多半是圖上的標記（A 球、A 點），不動。
 */
export function remapLetters(text: string, q: Question, perm: number[]) {
  if (q.form !== 'single' || !perm.length || perm.every((v, i) => v === i)) return text;
  return text.replace(/([（(])\s*([A-D])\s*([）)])/g, (all, l: string, x: string, r: string) => {
    const pos = perm.indexOf((LETTERS as readonly string[]).indexOf(x));
    return pos >= 0 ? l + LETTERS[pos] + r : all;
  });
}
/** 單選題在結果頁的樣子：畫面上的選項順序（含圖）、學生選的位置、正解位置 */
function choiceView(q: Question, raw: unknown, perm: number[]) {
  if (q.form !== 'single' || !perm.length) return {};
  const pos = raw === undefined || raw === null || raw === '' ? -1 : Number(raw);
  return {
    options: perm.map(i => ({ text: q.options[i]?.text || '', imgs: q.options[i]?.images || [] })),
    yourPos: pos >= 0 && pos < perm.length ? pos : -1,
    rightPos: perm.indexOf((LETTERS as readonly string[]).indexOf(q.answer.trim())),
  };
}
async function revealInfo(req: Req, q: Question, perm: number[]) {
  return { answer: answerText(q, perm), detail: remapLetters(clozePlain(q.explanation), q, perm) || '（這題沒有詳解）', concept: req.conceptName(q.concept), figs: await qFigs(req, q), from: fromOf(req, q) };
}
async function hintInfo(req: Req, q: Question) {
  return { hint: true, concept: req.conceptName(q.concept), figs: await conceptFigs(req, q.concept), from: fromOf(req, q) };
}
/** 大單元複習的題目出自哪一節（答錯時提示「回 7-2 看觀念」） */
const fromOf = (req: Req, q: Question) => {
  if (!req.isReview(q.unit)) return '';
  const pt = req.pointOf(q.unit, [q.concept, ...(q.concepts || [])].filter(Boolean), q.origUnit);
  const sec = q.origUnit ? req.unitName(q.origUnit) : '';
  return pt && sec ? `${pt}（${sec}）` : pt || sec;
};
/** 第 1 次與練習可以看答案；重新作答只能看提示 */
const canSeeAnswer = (act: Active) => act.stage !== RECITE && (act.attempt_no === 1 || isPractice(act.kind));
/** 背誦考試不能看答案，也沒有提示 */
const canHintOf = (act: Active) => act.stage !== RECITE && !canSeeAnswer(act);

async function paperView(req: Req, act: Active, stu: Stu | null, h?: History) {
  const bank = bankWith(req, act);
  const perms = act.option_orders || {};
  const imgNames: string[] = [];
  const items = (act.question_ids as string[]).map(id => {
    const q = bank[id];
    const it: Row = {
      qid: id, form: q.form, stem: q.stem, src: srcLabel(q), stemImgs: q.stemImages, groupText: q.groupText, groupImgs: q.groupImages, options: [],
    };
    if (q.form === 'word_bank') { it.chips = perms[id] || []; it.segs = q.stem.split(WB_RE); it.stem = ''; }
    if (q.form === 'single') it.options = (perms[id] || []).map((i: number) => ({ text: q.options[i]?.text || '', imgs: q.options[i]?.images || [] }));
    imgNames.push(...it.stemImgs, ...it.groupImgs, ...it.options.flatMap((o: Row) => o.imgs));
    return it;
  });
  const show = canSeeAnswer(act);
  const revealed: Record<string, unknown> = {};
  for (const id of act.revealed as string[]) revealed[id] = show ? await revealInfo(req, bank[id], perms[id] || []) : await hintInfo(req, bank[id]);
  const practice = isPractice(act.kind);
  const cloze = act.stage === RECITE ? clozeGroups(act.question_ids, bank, pool(req.bank.bank, act.unit, RECITE), perms, act.id) : undefined;
  return {
    attemptId: act.id, unit: act.unit, unitName: act.unit === REVIEW_UNIT ? REVIEW_UNIT : req.unitName(act.unit), stage: act.stage,
    attemptNo: act.attempt_no, kind: act.kind as Kind, practice, practiceOnly: act.kind === 'prep' && req.practiceOnly(act.unit, act.stage), canReveal: show, canHint: canHintOf(act), revealed, cloze,
    eighth: stu?.scene === SCENE.EIGHTH,
    failsBefore: practice || !h ? 0 : h.of(act.unit, act.stage).filter(a => !isPractice(a.kind) && !a.passed).length,
    items, images: await req.ctx.images(imgNames), passScore: req.passScore(act.unit, act.stage), coopBelow: req.coopBelow,
  };
}

function newActive(req: Req, key: string, unit: string, stage: string, no: number, kind: Kind, ids: string[], gen: Record<string, Question> = {}): Active {
  const bank = { ...req.bank.byId, ...gen };
  const perms: Record<string, unknown> = {};
  ids.forEach(id => {
    const q = bank[id];
    if (q.form === 'single') perms[id] = optionPerm(q);
    else if (q.form === 'word_bank') perms[id] = wordChips(q, req.bank.bank);
    else if (q.form === 'cloze') { const p = clozeFigPerm(q); if (p) perms[id] = p; }   // 月相排序題：代號每次打亂
  });
  return {
    id: crypto.randomUUID(), org_id: req.orgId, student_key: key, unit, stage, attempt_no: no, kind, question_ids: ids,
    option_orders: perms, revealed: [], generated: gen, created_at: req.iso,
  };
}
/** 寫入新卷；同一關同時開了兩次（重複按）就用先寫入的那份 */
async function saveActive(req: Req, act: Active): Promise<Active> {
  try { await req.db.insert('active_attempts', [act]); return act; } catch (e) {
    if (!(e instanceof DuplicateError)) throw e;
    const [old] = await req.db.select('active_attempts', { org_id: req.orgId, student_key: act.student_key, unit: act.unit, stage: act.stage });
    if (!old) throw e;
    return old;
  }
}

// ======================= API =======================

export async function init(req: Req, me: Me, real: string) {
  const out: Row = {
    me: { email: me.email, isTeacher: me.isTeacher, impersonating: me.impersonating, teacherName: me.teacherName, student: me.student },
    term: termNow(req.now),
  };
  const s = me.student;
  if (!s && !me.isTeacher && !me.impersonating) {
    const pr = req.roster.find(r => r.pending_email === real && !r.email);
    if (pr) out.pending = { cls: clsKey(pr.cls), seat: seatKey(pr.seat), name: pr.name };
    else {
      const [grad] = await req.db.select('roster', { org_id: req.orgId, email: real });
      if (grad?.graduated) out.graduated = grad.graduated;
      else out.bind = bindOptions(req);
    }
  }
  if (!s) return out;
  if (!me.impersonating) await markSeen(req, s);
  out.roles = ROLES; out.groupMax = num(req.cfg, '組別上限'); out.period = req.period; out.eighthSkip = req.eighthSkip(s); out.coopBelow = req.coopBelow;
  if (s.needGroup) return out;

  await req.loadHomeAndPrep();
  const units = req.unitsFor(req.gradeOf(s));
  const mates = s.gk ? req.groupMembers(s.gk) : [];
  await req.progressOf([s.key, ...mates.map(m => m.key)]);
  const [h, active] = await Promise.all([
    History.load(req, s.key), req.db.select('active_attempts', { org_id: req.orgId, student_key: s.key }),
  ]);
  const canCoop = !!s.gk && req.canCoop(s, mates);
  // 數錯題要看題目：只讀有錯題、而且有過關關卡的單元
  await req.addUnits(units.filter(u => h.dets.some(d => d.unit === u && !d.correct) && Object.values(req.statusMap(s.key, u)).includes(ST.PASS)));
  const coopers = (unit: string, st: Stage) => mates.filter(m => req.canCoop(m, mates) && req.statusMap(m.key, unit)[st] === ST.PASS).map(m => m.name);
  out.units = units.map(u => {
    const sm = req.statusMap(s.key, u);
    return {
      unit: u, name: req.unitName(u), term: req.unitTerm(u), done: req.atHome(s) ? req.homeDone(s, u) : null,
      kind: req.unitKind(u), members: req.reviewScope(u),
      stages: req.stagesOf(u).map(st => {
        const mine = h.of(u, st), act = active.find(a => a.unit === u && a.stage === st);
        const wi = sm[st] === ST.PASS && st !== RECITE ? wrongOf(req, h, u, st) : [];
        return {
          stage: st, status: sm[st], pass: req.passScore(u, st), attempts: mine.length, practices: mine.filter(a => isPractice(a.kind)).length,
          wrongCount: wi.length, wrongExam: wi.filter(x => x.key === 'EXAM').length, wrongReview: wi.filter(x => x.key === 'REVIEW').length,
          activeKind: act ? act.kind : '', inProgress: !!act,
          best: mine.length ? Math.max(...mine.map(a => a.score)) : null, avg: avg(mine.map(a => a.score)),
          counted: countedOf(req, h, u, st),
          coopBy: sm[st] === ST.COOP ? coopers(u, st) : [], coopLow: sm[st] === ST.COOP && lowLocked(req, h, u, st),
          homeBlocked: !!req.homeBlock(s, u, st), prep: st !== RECITE && req.prepOn(s, u, st), practiceOnly: req.practiceOnly(u, st),
        };
      }),
    };
  });
  const ra = active.find(a => a.kind === 'review');
  out.review = { active: ra ? ra.stage : '', units: out.units.filter((u: Row) => u.kind !== 'review').map((u: Row) => ({ unit: u.unit, name: u.name, passed: u.stages.filter((x: Row) => x.status === ST.PASS).map((x: Row) => x.stage) })) };
  out.live = null;   // 課堂練習在老師端完成後加入
  out.groupMates = mates.filter(m => m.key !== s.key).map(m => m.name);
  out.canCoop = canCoop;
  out.coopTodo = [];
  if (canCoop) units.forEach(u => {
    const mine = req.statusMap(s.key, u);
    req.scoredStages(u).forEach(st => {
      if (mine[st] !== ST.PASS) return;
      const n = mates.filter(m => req.statusMap(m.key, u)[st] === ST.COOP).length;
      if (n) out.coopTodo.push({ unit: u, name: req.unitName(u), stage: st, n });
    });
  });
  return out;
}

/** 記下學生今天登入過（判斷組長、準組長缺席用），一天只寫一次 */
async function markSeen(req: Req, s: Stu) {
  if (req.seenToday(s.key)) return;
  const r = req.rosterOfKey(s.key);
  if (!r) return;
  r.last_seen = req.iso;
  await req.db.update('roster', { id: r.id }, { last_seen: req.iso });
}

// ---------- 綁定座號 ----------
function bindOptions(req: Req) {
  const by: Record<string, string[]> = {};
  req.roster.forEach(r => {
    const c = clsKey(r.cls);
    if (!c || r.email || r.pending_email || inactiveNote(r) || !String(r.name || '').trim() || (req.guest && !isTestSeat(r))) return;
    (by[c] ||= []).push(seatKey(r.seat));
  });
  return Object.keys(by).sort(cmpCls).map(c => ({ cls: c, seats: by[c].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)) }));
}
async function checkBind(req: Req, real: string, cls: unknown, seat: unknown) {
  if (req.roster.some(r => r.email === real)) fail('你的帳號已經綁定過了，請重新整理');
  if (req.roster.some(r => r.pending_email === real)) fail('你已經送出申請了，請等老師確認（重新整理可以看到）');
  const [grad] = await req.db.select('roster', { org_id: req.orgId, email: real });
  if (grad?.graduated) fail('你已經畢業了（' + grad.graduated + '），系統不能再登入');
  const r = req.roster.find(x => clsKey(x.cls) === clsKey(cls) && seatKey(x.seat) === seatKey(seat));
  if (!r || !String(r.name || '').trim()) fail('名單裡沒有 ' + cls + ' 班 ' + seat + ' 號，請確認班級和座號');
  if (inactiveNote(r!)) fail('這個座號目前不能登入，請找老師');
  if (req.guest && !isTestSeat(r!)) fail('校外測試帳號只能選測試班的座號');
  if (r!.email) fail('這個座號已經被綁定了；如果不是你綁的，請找老師解除');
  if (r!.pending_email) fail('這個座號已經有人申請、正在等老師確認；如果不是你，請找老師');
  return r!;
}
export async function bindLookup(req: Req, real: string, a: Row) {
  const r = await checkBind(req, real, a.cls, a.seat);
  return { cls: clsKey(r.cls), seat: seatKey(r.seat), name: r.name };
}
/** 學生確認姓名後送出申請；老師在後台按「確認」才綁定（老師 2026-12-06） */
export async function bind(req: Req, real: string, a: Row) {
  const r = await checkBind(req, real, a.cls, a.seat);
  const n = await req.db.update('roster', { id: r.id, email: null, pending_email: null }, { pending_email: real, pending_at: req.iso });
  if (!n) fail('這個座號剛剛被別人申請了，請重新整理');
  return { name: r.name, pending: true };
}
export async function cancelBind(req: Req, real: string) {
  const r = req.roster.find(x => x.pending_email === real && !x.email);
  if (!r) fail('沒有等待確認的申請');
  await req.db.update('roster', { id: r!.id }, { pending_email: null, pending_at: null });
  return true;
}

// ---------- 分組 ----------
export function checkGroup(req: Req, group: unknown, role: unknown) {
  const max = num(req.cfg, '組別上限');
  const g = String(group ?? '').trim().replace(/[第組\s]/g, '');
  if (!g) fail('請選擇組別');
  if (/^\d+$/.test(g) && (Number(g) < 1 || Number(g) > max)) fail('組別要在 1～' + max + ' 之間');
  if (!ROLES.includes(String(role))) fail('角色要是：' + ROLES.join('、'));
  return /^\d+$/.test(g) ? String(Number(g)) : g;
}
export async function setGroup(req: Req, me: Me, a: Row) {
  const s = requireStudent(me, true);
  if (s.scene === SCENE.EIGHTH) fail('第八節不分組，不用填組別');
  if (s.scene === SCENE.SUMMER && s.sceneCls === SUMMER_SELF) fail('暑期自學不分組，不用填組別');
  if (!s.needGroup) fail('這次分組已經填過了（' + gLabel(s.gk) + '），要修改請找老師');
  const g = checkGroup(req, a.group, a.role);
  await req.db.insert('groups', [{ org_id: req.orgId, period: req.period, scene: s.groupScene, cls: s.sceneCls, student_key: s.key, group_no: g, role: String(a.role), at: req.iso }]);
  return { group: g, role: String(a.role) };
}

// ---------- 開始作答 ----------
export async function commonIds(req: Req, unit: string, stage: Stage, n: number, who: string) {
  const [row] = await req.db.select('common_papers', { org_id: req.orgId, unit, stage });
  const r = commonPaper(req.bank.bank, req.bank.byId, unit, stage, n, row ? row.question_ids : null);
  if (!r.changed) return r.ids;
  if (row) { await req.db.update('common_papers', { org_id: req.orgId, unit, stage }, { question_ids: r.ids }); return r.ids; }
  try {
    await req.db.insert('common_papers', [{ org_id: req.orgId, unit, stage, question_ids: r.ids, created_at: req.iso, created_by: who }]);
    return r.ids;
  } catch (e) {
    if (!(e instanceof DuplicateError)) throw e;   // 兩人同時建共同卷：用先建好的那份
    const [again] = await req.db.select('common_papers', { org_id: req.orgId, unit, stage });
    return again.question_ids as string[];
  }
}

export async function start(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const unit = String(a.unit), stage = String(a.stage) as Stage, wantKind = String(a.kind || '');
  if (req.isClosed(unit, req.gradeOf(s))) fail('「' + req.unitName(unit) + '」目前沒有開放，請重新整理闖關地圖');
  await req.addUnits([unit]);
  if (!req.stagesOf(unit).includes(stage)) fail('沒有這個關卡：' + req.unitName(unit) + ' ' + stageName(stage));
  const h = await History.load(req, s.key);
  const [old] = await req.db.select('active_attempts', { org_id: req.orgId, student_key: s.key, unit, stage });
  if (old) return paperView(req, old, s, h);
  await req.loadHomeAndPrep();
  const hb = req.homeBlock(s, unit, stage);
  if (hb) fail(hb);
  const n = req.perPaper(unit, stage);
  const mine = h.of(unit, stage);
  if (stage === RECITE) return startRecite(req, s, unit, n, h);
  await req.progressOf([s.key]);
  const status = req.statusMap(s.key, unit)[stage]!;
  // 高層次題目太少：只練習、不記分；要先過前面的關卡（以前已經過關的照舊重複練習）
  const only = req.practiceOnly(unit, stage) && status !== ST.PASS;
  if (req.prepOn(s, unit, stage) || (only && status !== ST.LOCKED)) {
    // 練習中：不用共同卷的題目（保留給正式挑戰），不看關卡是否解鎖；只練習的關卡沒有正式挑戰，全部題目都能出
    const keep = req.practiceOnly(unit, stage) ? [] : await commonIds(req, unit, stage, n, '系統（練習期）');
    const ids = prepPaper(req.bank.bank, unit, stage, n, keep);
    if (!ids.length) fail('這一關的題目不夠練習（題目都在正式挑戰卷裡），請找老師');
    const no = mine.filter(x => x.kind === 'prep').length + 1;
    return paperView(req, await saveActive(req, newActive(req, s.key, unit, stage, no, 'prep', orderPaper(ids, req.bank.byId))), s, h);
  }
  const practice = status === ST.PASS;
  if (!practice && !CAN_START.includes(status) && !(status === ST.COOP && req.eighthSkip(s) && !lowLocked(req, h, unit, stage))) {
    fail(status === ST.COOP ? (s.gk ? '這一關要先完成共學，請組長按「本組共學完成」後再作答' : '這一關要先共學，請老師確認後再作答') : '這一關目前是「' + status + '」，還不能作答');
  }
  const no = mine.filter(x => x.kind !== 'prep').length + 1;
  let act: Active;
  if (practice && wantKind === 'wrong') {
    const w = wrongPaper(req.bank.bank, req.bank.byId, unit, stage, wrongOf(req, h, unit, stage), req.bank.templates);
    if (!w.ids.length) fail('這一關目前沒有需要加強的錯題，可以改按「重複練習」');
    act = newActive(req, s.key, unit, stage, no, 'wrong', orderPaper(w.ids, { ...req.bank.byId, ...w.gen }), w.gen);
  } else {
    const ids = no === 1 && !practice ? await commonIds(req, unit, stage, n, s.name)
      : retakePaper(req.bank.bank, unit, stage, n, h.detOf(unit, stage), mine, num(req.cfg, '錯題上限比例'));
    act = newActive(req, s.key, unit, stage, no, practice ? 'practice' : no === 1 ? 'A' : 'personal', orderPaper(ids, req.bank.byId));
  }
  return paperView(req, await saveActive(req, act), s, h);
}

/** L0 背誦：每次隨機抽 n 格（上次錯的先放）；第一關，不用共同卷、不分練習期 */
async function startRecite(req: Req, s: Stu, unit: string, n: number, h: History) {
  await req.progressOf([s.key]);
  const status = req.statusMap(s.key, unit)[RECITE]!;
  const practice = status === ST.PASS;
  if (!practice && !CAN_START.includes(status)) fail(status === ST.COOP ? '背誦低於 ' + req.coopBelow + ' 分，要先背熟並完成共學，請組長或老師確認後再補考' : '背誦目前是「' + status + '」，還不能作答');
  const mine = h.of(unit, RECITE), no = mine.length + 1;
  const last = mine[mine.length - 1];
  const wrongLast = last ? h.dets.filter(d => d.attemptId === last.id && !d.correct).map(d => d.questionId) : [];
  const ids = clozePaper(pool(req.bank.bank, unit, RECITE), n, wrongLast);
  if (!ids.length) fail('這個單元還沒有背誦內容');
  return paperView(req, await saveActive(req, newActive(req, s.key, unit, RECITE, no, practice ? 'practice' : 'personal', ids)), s, h);
}

/** 背誦內容（整份學習單，答案標出來）：單元有 L0 就可以看 */
export async function recite(req: Req, me: Me, a: Row) {
  const s = requireStudent(me, true);
  const unit = String(a.unit);
  if (req.isClosed(unit, req.gradeOf(s))) fail('「' + req.unitName(unit) + '」目前沒有開放');
  await req.addUnits([unit]);
  const qs = pool(req.bank.bank, unit, RECITE);
  if (!qs.length || !req.stagesOf(unit).includes(RECITE)) fail('這個單元沒有背誦內容');
  const sheet = reciteSheet(qs);
  return { unit, unitName: req.unitName(unit), blanks: sheet.reduce((n, g) => n + g.parts.filter(p => 'a' in p).length, 0), perPaper: req.perPaper(unit, RECITE), pass: req.passScore(unit, RECITE), sheet };
}

/** 綜合複習：自選單元、階段（或全部）、題數 5～50，只出已過關階段 */
export async function review(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const [old] = await req.db.select('active_attempts', { org_id: req.orgId, student_key: s.key, kind: 'review' });
  if (old) { await needPaper(req, old); return paperView(req, old, s); }
  const all = req.unitsFor(req.gradeOf(s)).filter(u => !req.isReview(u));
  const units = ((a.units || []) as unknown[]).map(String).filter(u => all.includes(u));
  if (!units.length) fail('請至少選一個單元');
  await req.addUnits(units);
  const stage = String(a.stage || '全部');
  const n = Math.max(5, Math.min(50, Math.round(Number(a.n) || 20)));
  await req.progressOf([s.key]);
  const pairs: [string, Stage][] = [];
  units.forEach(u => {
    const sm = req.statusMap(s.key, u);
    // 背誦（L0）是整份學習單的填空格，不能單獨混進綜合複習（稽核 CTRL-01）
    req.stagesOf(u).forEach(st => { if (st !== RECITE && (stage === '全部' || stage === st) && sm[st] === ST.PASS) pairs.push([u, st]); });
  });
  if (!pairs.length) fail('選的單元' + (stage === '全部' ? '' : '在「' + stageName(stage) + '」') + '還沒有已過關的階段；綜合複習只出已過關階段的題目');
  const h = await History.load(req, s.key);
  // 錯題多的單元多出幾題（老師 2026-12-17）：各組還沒消除的錯題，權重高的在前
  const wrong = pairs.map(([u, st]) => wrongOf(req, h, u, st).slice().sort((x, y) => y.w - x.w).map(x => x.id));
  const ids = reviewPaper(req.bank.bank, pairs, n, wrong);
  const label = units.map(u => req.unitName(u)).join('、') + '｜' + (stage === '全部' ? '各階段混合' : stageName(stage));
  const no = h.atts.filter(x => x.unit === REVIEW_UNIT).length + 1;
  return paperView(req, await saveActive(req, newActive(req, s.key, REVIEW_UNIT, label, no, 'review', orderPaper(ids, req.bank.byId))), s);
}

// ---------- 看答案／看提示 ----------
export async function reveal(req: Req, me: Me, a: Row) {
  const s = requireStudent(me, true);
  const [act] = await req.db.select('active_attempts', { org_id: req.orgId, student_key: s.key, id: String(a.attemptId) });
  if (!act) fail('找不到這次作答，可能已經交卷了，請重新整理');
  await needPaper(req, act);
  const qid = String(a.qid);
  if (!(act.question_ids as string[]).includes(qid)) fail('這題不在這份卷裡');
  if (!(act.revealed as string[]).includes(qid)) await req.db.update('active_attempts', { id: act.id }, { revealed: [...act.revealed, qid] });
  const q = bankWith(req, act)[qid];
  return canSeeAnswer(act) ? revealInfo(req, q, (act.option_orders || {})[qid] || []) : hintInfo(req, q);
}

// ---------- 交卷 ----------
const MSG: Record<string, string> = {
  [ST.PASS]: '恭喜過關！下一關已經解鎖。',
  lastPass: '恭喜過關！這個單元的關卡全部完成了，可以重複練習或做錯題加強，也可以到下一個單元。',
  [ST.SOLO]: '分數達標了！因為這次有被協助，請再獨立完成一次（會換一份卷）才算過關。',
  [ST.COOP]: '還差一點！請先和小組共學，組長按「本組共學完成」後，再作答一次（錯題會優先出現）。',
  retry: '還差一點！先仔細看下面錯題的答案和說明，想通了再自己作答一次（會換卷，錯題優先出現）。如果第二次還是沒過，就要先進行小組共學。',
  retryEighth: '還差一點！第八節不用共學：先仔細看下面錯題的答案和說明，再換一份卷作答一次（錯題優先出現）。',
  practice: '練習完成！練習不會改變過關狀態，成績會列入紀錄；想再練可以回地圖按「重複練習」或「錯題加強」。',
  wrong: '錯題加強完成！錯題要「答對原題」又「答對一題同觀念的類題」才會移除；還沒移除的，可以再按「錯題加強」。',
  prep: '練習完成！現在是「練習中」：這次不計分、不影響過關。可以一直練習，老師切換成「挑戰中」後才開始正式計分（正式第 1 次會用全班共同卷）。',
  practiceOnly: '練習完成！這個單元的高層次題目比較少，只提供練習：不記分、不影響過關和平時成績，可以一直練習。',
  review: '綜合複習完成！答錯的題目會列入各單元的「錯題加強」。',
  recitePass: '背誦及格！下一關已經解鎖。',
  reciteRetry: '還沒及格：先看下面寫錯的格子，再回「背誦內容」背熟，然後補考（會換一批格子，這次錯的會優先出）。',
};
const MODE: Record<string, 'solo' | 'helped'> = { '獨立完成': 'solo', '被協助': 'helped', solo: 'solo', helped: 'helped' };

export async function submit(req: Req, me: Me, a: Row) {
  const s = requireStudent(me, true);
  const [act] = await req.db.select('active_attempts', { org_id: req.orgId, student_key: s.key, id: String(a.attemptId) });
  const kindOf = act?.kind;
  if (!kindOf) fail('找不到這次作答，可能已經交卷了，請重新整理');
  await needPaper(req, act);
  const practice = isPractice(kindOf);
  let mode: 'solo' | 'helped' | 'practice' = 'practice', helper = '';
  if (!practice) {
    mode = MODE[String(a.mode)] || fail('請選擇「獨立完成」或「被協助」');
    helper = String(a.helper || '').trim();
    if (mode === 'helped' && !helper) fail('選擇「被協助」時，請填寫協助者姓名');
  }
  // 先寫成績，全部寫好才刪「進行中」：中途斷掉考卷也不會不見（2026-12-30）。
  // 成績的主鍵＝這份卷的 id，重複按交卷會撞主鍵被擋下。
  const [saved] = await req.db.select('quest_attempts', { org_id: req.orgId, id: act.id }, { columns: 'id,at' });
  if (saved) {
    if (req.now - Date.parse(saved.at) < 180_000) fail(SUBMITTING);   // 可能是上一次按的還在寫
    await undoSubmit(req, act.id);   // 上次寫到一半就斷掉：清掉重寫
  }
  return gradeAndSave(req, s, act, (a.answers || {}) as Row, mode, helper);
}
const SUBMITTING = '這份卷已經交出或正在處理，請等一下再重新整理看結果';
/** 收回寫到一半的成績（「進行中」還在，可以再交一次） */
async function undoSubmit(req: Req, id: string) {
  await req.db.delete('attempt_items', { org_id: req.orgId, attempt_id: id });
  await req.db.delete('quest_attempts', { org_id: req.orgId, id });
}

async function gradeAndSave(req: Req, s: Stu, act: Active, answers: Row, mode: 'solo' | 'helped' | 'practice', helper: string) {
  const kind = act.kind as Kind, unit = act.unit as string, stage = act.stage as string, no = act.attempt_no as number;
  const practice = isPractice(kind), rev = kind === 'review', prep = kind === 'prep';
  const bank = bankWith(req, act), perms = act.option_orders || {}, revealed: string[] = act.revealed || [];
  const ids: string[] = act.question_ids;
  // 作答時看到的題號（背誦＝第幾格，照學習單順序），結果頁用同一個號碼
  const seen = stage === RECITE ? clozeGroups(ids, bank, pool(req.bank.bank, unit, RECITE), perms).flatMap(g => g.parts.flatMap(p => ('qid' in p ? [p.qid] : []))) : ids;
  const show = canSeeAnswer(act);
  let correct = 0;
  const items: Row[] = [], wrong: Row[] = [], imgNames: string[] = [];
  for (const id of ids) {
    const q = bank[id], isRev = revealed.includes(id);
    const g = gradeOne(q, answers[id], perms[id] || []);
    const ok = g.correct && !isRev;
    if (ok) correct++;
    items.push({
      attempt_id: act.id, org_id: req.orgId, at: req.iso, student_key: s.key, unit: q.unit || unit, stage: q.stage || stage, question_id: id,
      concept: q.concept, given: g.given, correct_answer: q.form === 'word_bank' ? (q.wordAnswers || []).join('；') : q.form === 'cloze' ? clozeAnswers(q, perms[id])[0] || '' : q.answer,
      is_correct: ok, peeked: isRev, misconception: g.misconception,
    });
    if (!ok) {
      const m = g.misconception ? req.bank.mis[g.misconception] : null;
      wrong.push({
        no: seen.indexOf(id) + 1, qid: id, stem: q.form === 'cloze' ? clozeStem(q, perms[id]) : q.stem, src: srcLabel(q), groupText: q.groupText, revealed: isRev,
        yourAnswer: isRev ? (show ? '（看過答案，此題不計分）' : '（看過提示，此題不計分）' + (g.given ? '你的答案：' + g.givenText : '')) : g.givenText,
        rightAnswer: g.rightText, concept: req.conceptName(q.concept), from: fromOf(req, q),
        misconception: g.misconception ? { code: g.misconception, name: m?.name || g.misconception, idea: m?.student_idea || '', correct: m?.correct_idea || '' } : null,
        detail: remapLetters(clozePlain(q.explanation), q, perms[id] || []), figs: await qFigs(req, q),
        // 結果頁要看得到題目圖和選項圖（稽核 CTRL-02：圖片選項只顯示「（圖片選項）」）
        stemImgs: q.stemImages, groupImgs: q.groupImages, ...choiceView(q, answers[id], perms[id] || []),
      });
      imgNames.push(...q.stemImages, ...q.groupImages, ...(q.form === 'single' ? q.options.flatMap(o => o.images) : []));
    }
  }
  wrong.sort((x, y) => x.no - y.no);
  const total = ids.length, score = total ? Math.round(correct / total * 100) : 0;
  const pass = req.passScore(unit, stage), passed = score >= pass;
  const h = await History.load(req, s.key, false);
  const priorFails = h.of(unit, stage).filter(x => !isPractice(x.kind) && !x.passed).length;
  await req.progressOf([s.key]);
  const current = rev ? undefined : req.statusMap(s.key, unit)[stage as Stage];
  const next = nextStatus({ kind, passed, mode, priorFails, eighth: s.scene === SCENE.EIGHTH, low: score < req.coopBelow, current, stage }) as Status | '';
  const attempt = {
    id: act.id, org_id: req.orgId, at: req.iso, student_key: s.key, roster_id: s.rosterId, name: s.name, group_no: s.group, seat: s.seat,
    unit, stage, attempt_no: no, kind, total, correct, revealed: revealed.length, score, passed, mode, helper: mode === 'helped' ? helper : '',
    status_after: next, scene: s.scene, scene_class: s.scene === SCENE.ELITE || s.scene === SCENE.SUMMER ? s.sceneCls : '', cls: s.cls, term: termNow(req.now),
    duration_s: act.created_at ? Math.max(0, Math.round((req.now - Date.parse(act.created_at)) / 1000)) : null,   // 判斷交卷太快（課堂監看）
  };
  const images = imgNames.length ? await req.ctx.images(imgNames) : {};
  try { await req.db.insert('quest_attempts', [attempt]); } catch (e) { if (e instanceof DuplicateError) fail(SUBMITTING); throw e; }
  try {
    await req.db.insert('attempt_items', items);
    if (!rev && !prep && next) await req.setStatus(s.key, unit, stage, next);
    await req.db.delete('active_attempts', { org_id: req.orgId, student_key: s.key, id: act.id });
  } catch (e) {
    await undoSubmit(req, act.id).catch(x => console.error('收回成績失敗', x));
    throw e;
  }
  const countable = !(practice || rev || !GRADE_SCENES.includes(s.scene));
  if (countable) h.atts.push({ ...toAttempt({ ...attempt, at: req.iso }) });
  const lowMsg = `這次 ${score} 分，低於 ${req.coopBelow} 分，先不能繼續作答。`;
  const message = next === ST.COOP && score < req.coopBelow
    ? lowMsg + (stage === RECITE ? '請回「背誦內容」背熟，' : '請看懂下面錯題的答案和說明，') + (s.gk ? '和小組共學，再請組長（或老師）確認後才能再挑戰' : '再請老師確認後才能再挑戰') + (stage === RECITE ? '。' : '（錯題會優先出現）。')
    : stage === RECITE && !practice ? (passed ? (next === ST.PASS ? MSG.recitePass : MSG[next]) : MSG.reciteRetry + '補考及格最高採計 ' + req.passScore(unit, RECITE) + ' 分。')
    : practice ? MSG[prep && req.practiceOnly(unit, stage) ? 'practiceOnly' : kind] : next === ST.RETRY ? (s.scene === SCENE.EIGHTH ? MSG.retryEighth : MSG.retry)
    : next === ST.PASS && req.scoredStages(unit).at(-1) === stage ? MSG.lastPass : MSG[next];   // 最後一關沒有下一關（稽核 CTRL-07）
  return {
    attemptId: act.id, unit, stage, attemptNo: no, score, correct, total, pass, passed, mode, practice, kind, status: next, message, wrong, practiceOnly: prep && req.practiceOnly(unit, stage),
    images,
    counted: countable ? countedOf(req, h, unit, stage) : null,
  };
}

// ---------- 學習紀錄 ----------
export async function records(req: Req, me: Me) {
  return recordsOf(req, requireStudent(me, true));
}
export async function recordsOf(req: Req, s: Pick<Stu, 'key' | 'cls'>) {
  const h = await History.load(req, s.key);
  await req.progressOf([s.key]);
  const stageAvg: Row[] = [];
  // 已關閉、但自己做過的單元也要列（關閉後成績保留，老師 2026-12-31）
  const g = req.gradeOf(s as Stu), did = new Set(h.atts.map(a => a.unit)), closed = req.closedUnits(g).filter(u => did.has(u));
  await req.needMeta(closed);
  [...req.unitsFor(g), ...closed].forEach(u => {
    const sm = req.statusMap(s.key, u);
    req.stagesOf(u).forEach(st => {
      const xs = h.of(u, st).filter(a => !(a.kind === 'prep' && req.practiceOnly(u, st))).map(a => a.score);   // 只練習的高層次不列平均
      stageAvg.push({ unit: u, name: req.unitName(u), stage: st, status: sm[st], count: xs.length, avg: avg(xs) });
    });
  });
  const misCount: Record<string, number> = {};
  const conc: Record<string, { code: string; name: string; total: number; wrong: number }> = {};
  h.dets.forEach(d => {
    if (d.misconception) misCount[d.misconception] = (misCount[d.misconception] || 0) + 1;
    if (!d.concept) return;   // 背誦格沒有觀念
    const c = (conc[d.concept] ||= { code: d.concept, name: req.conceptName(d.concept), total: 0, wrong: 0 });
    c.total++; if (!d.correct) c.wrong++;
  });
  const scenes: Record<string, { scene: string; label: string; xs: number[] }> = {};
  const labelOf = (a: Attempt & { sceneClass: string }) => sceneLabel(a.scene, clsKey(a.sceneClass || a.cls));
  h.atts.forEach(a => { const k = labelOf(a); (scenes[k] ||= { scene: a.scene, label: k, xs: [] }).xs.push(a.score); });
  const withData = stageAvg.filter(x => x.count);
  return {
    attempts: h.atts.map(a => ({
      time: a.at, unit: a.unit, name: a.unit === REVIEW_UNIT ? REVIEW_UNIT : req.unitName(a.unit), stage: a.stage, no: a.attemptNo, score: a.score,
      passed: a.passed, mode: a.mode, helper: a.helper, revealed: a.revealed, scene: labelOf(a), kind: a.kind,
    })),
    sceneAvg: Object.values(scenes).map(x => ({ scene: x.scene, label: x.label, count: x.xs.length, avg: avg(x.xs) }))
      .sort((a, b) => SCENE_ORDER.indexOf(a.scene) - SCENE_ORDER.indexOf(b.scene) || cmpCls(a.label, b.label)),
    stageAvg,
    totalAvg: avg(withData.map(x => x.avg)),
    topMis: Object.entries(misCount).map(([code, count]) => {
      const m = req.bank.mis[code];
      return { code, name: m?.name || code, idea: m?.student_idea || '', correct: m?.correct_idea || '', count };
    }).sort((a, b) => b.count - a.count).slice(0, 6),
    weakConcepts: Object.values(conc).filter(c => c.wrong).sort((a, b) => b.wrong / b.total - a.wrong / a.total).slice(0, 6),
    disputes: await myDisputes(req, s),
  };
}

// ---------- 本組、共學 ----------
export async function group(req: Req, me: Me) {
  const s = requireStudent(me);
  if (!s.gk) fail('第八節不分組，沒有「本組」頁面');
  const members = req.groupMembers(s.gk);
  await req.progressOf(members.map(m => m.key));
  const units = req.unitsFor(req.gradeOf(s));
  return {
    group: s.group, groupLabel: gLabel(s.gk), canCoop: req.canCoop(s, members),
    units: units.map(u => ({ unit: u, name: req.unitName(u), stages: req.scoredStages(u) })),
    confirm: Object.fromEntries(units.map(u => [u, Object.fromEntries(req.scoredStages(u).map(st => {
      const ok = members.filter(m => req.canCoop(m, members) && req.statusMap(m.key, u)[st] === ST.PASS);
      return [st, { me: ok.some(m => m.key === s.key), anyone: ok.map(m => m.name) }];
    }))])),
    members: members.map(m => ({ name: m.name, seat: m.seat, role: m.role, status: Object.fromEntries(units.map(u => [u, req.statusMap(m.key, u)])) })),
  };
}

/** 解鎖某組某關所有待共學的組員並留紀錄（老師確認也用這個） */
export async function unlockCoop(req: Req, gk: string, unit: string, stage: Stage, byKey: string, byName: string) {
  const members = req.groupMembers(gk);
  await req.progressOf(members.map(m => m.key));
  const names: string[] = [];
  for (const m of members) {
    if (req.statusMap(m.key, unit)[stage] === ST.COOP) { await req.setStatus(m.key, unit, stage, ST.RETRY); names.push(m.name); }
  }
  if (!names.length) fail(gLabel(gk) + '在「' + stageName(stage) + '」沒有需要共學的組員');
  const g = gk.split('|');
  await req.db.insert('coop_logs', [{
    org_id: req.orgId, at: req.iso, group_key: gk, unit, stage, confirmer_key: byKey, confirmer_name: byName,
    unlocked: names.length, unlocked_names: names.join('、'), scene: g[0], scene_class: g[1] || '',
  }]);
  return names;
}
export async function coopDone(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const unit = String(a.unit), stage = String(a.stage) as Stage;
  if (!s.gk) fail('第八節不分組，不用共學');
  if (!req.canCoop(s, req.groupMembers(s.gk))) fail(req.coopRule());
  await req.progressOf([s.key]);
  if (req.statusMap(s.key, unit)[stage] !== ST.PASS) fail('你還沒通過「' + stageName(stage) + '」，要自己先過關才能確認共學；這一關的共學請老師確認');
  const names = await unlockCoop(req, s.gk, unit, stage, s.key, s.name);
  return { count: names.length, names };
}

export { UserError };
