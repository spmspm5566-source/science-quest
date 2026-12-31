// 老師 API（舊版 api_teacher*、api_buildPapers、api_setExamDates、api_setPrepMode、課堂練習、平時成績、能力光譜、歷屆統計、升年級）
import { DuplicateError, type Row } from '../_shared/db.ts';
import {
  type Attempt, type Detail, type Question, type Stage,
  DEFAULT_SPEC, GRADE_SCENES, LETTERS, RECITE, ST, clozePlain, clozeStem, STAGES, SPEC_LEVELS, autoOK, avg, examNoOf, gradeOne, genFromTemplate, numList,
  DEFAULT_BASES, DEFAULT_SPANS, DEFAULT_WEIGHTS, REVIEW_BASES, REVIEW_SPANS, REVIEW_STAGES, REVIEW_WEIGHTS, STAGE_NAMES, noTopGradeFor, pick, spectrumOf, srcLabel, stageGrade, taipeiDate, termLabel, termOf, unique, unitGradeFor,
  parseDates,
} from '../_shared/core/index.ts';
import {
  type Req, DEFAULT_CONFIG, ROLES, SCENE, SUMMER_SELF, SUMMER_TAG, clsKey, cmpCls, eliteOnly, fail, gLabel, gKey, inSummer,
  inactiveNote, num, seatKey, termNow, dropBankCache, OPEN_KEY, META_KEY, type OpenCfg, metaKey, parseMeta, parseOpen, unitMetas,
} from './context.ts';
import { type Me, History, checkGroup, commonIds, gradeOf, qFigs, recordsOf, toAttempt, toDetail, unlockCoop, wrongOf } from './student.ts';

/** 截斷題幹前先拿掉底線標記，避免切在 <u> 中間 */
export const noU = (s: string) => s.replace(/<\/?u>/g, '').replace(/\[\[.*?\]\]/g, '（圖）');   // 清單只顯示前 60 字，圖標記換成（圖）

export const LIVE_UNIT = '課堂練習';
const SLOTS = ['原班', '第八節', '菁英班', '未上課'];
export const who = (me: Me) => me.teacherName || '老師';

export function requireTeacher(me: Me) { if (!me.isTeacher) fail('只有老師可以使用這個功能'); }
export async function requireOwner(req: Req, me: Me) {
  requireTeacher(me);
  const [m] = await req.db.select('org_members', { org_id: req.orgId, email: me.email });
  if (m?.role !== 'owner') fail('這個功能只有系統管理者可以使用（會影響全部班級）');
}

// ---------- 班別 ----------
/** 202→2、二菁→2、暑期201→2；認不出來（如 999）→ 0 */
export function gradeOfCls(c: string) {
  c = String(c).replace(/^暑期\s*/, '');
  const m = c.match(/^([1-3])\d\d$/);
  if (m) return Number(m[1]);
  if (c.indexOf('菁') < 1) return 0;
  const k = '一二三'.indexOf(c.charAt(0)), d = '123'.indexOf(c.charAt(0));
  return k >= 0 ? k + 1 : d >= 0 ? d + 1 : 0;
}
const named = (req: Req) => req.roster.filter(r => String(r.name || '').trim());
/** 白天任教的班級（有不是「僅菁英班」學生的班） */
const taughtClasses = (req: Req) => unique(named(req).filter(r => !eliteOnly(r)).map(r => clsKey(r.cls)).filter(Boolean)).sort(cmpCls);
const eliteClasses = (req: Req) => unique(named(req).map(r => clsKey(r.elite_class)).filter(Boolean)).sort(cmpCls);

// ---------- 檢視範圍：「原班|301」「第八節|301」「菁英班|二菁」「暑期輔導|暑期201」「全部」 ----------
export type View = { scene: string; cls: string } | null;
export const viewParse = (view: string): View => { if (!view || view === '全部') return null; const p = view.split('|'); return { scene: p[0], cls: p[1] || '' }; };
/** 作答紀錄落在這個檢視的條件 */
function viewWhere(v: View): Row {
  if (!v) return {};
  if (v.scene === SCENE.ELITE || v.scene === SCENE.SUMMER) return { scene: v.scene, scene_class: v.cls };
  if (v.scene === SCENE.CLASS) return { scene: [SCENE.CLASS, SCENE.HOME], cls: v.cls };
  return { scene: v.scene, cls: v.cls };
}
async function views(req: Req) {
  const [e8a, sua] = await Promise.all([
    req.db.select('quest_attempts', { org_id: req.orgId, scene: SCENE.EIGHTH }, { columns: 'cls' }),
    req.db.select('quest_attempts', { org_id: req.orgId, scene: SCENE.SUMMER }, { columns: 'scene_class' }),
  ]);
  const e8 = new Set([...named(req).filter(r => r.eighth).map(r => clsKey(r.cls)), ...e8a.map(a => clsKey(a.cls))]);
  const v: { key: string; label: string }[] = [];
  taughtClasses(req).forEach(c => {
    v.push({ key: SCENE.CLASS + '|' + c, label: c });
    if (e8.has(c)) v.push({ key: SCENE.EIGHTH + '|' + c, label: c + '（第8節）' });
  });
  eliteClasses(req).forEach(e => v.push({ key: SCENE.ELITE + '|' + e, label: e }));
  unique([...named(req).map(r => clsKey(r.summer_class)), ...sua.map(a => clsKey(a.scene_class))].filter(Boolean)).sort(cmpCls)
    .forEach(c => v.push({ key: SCENE.SUMMER + '|' + c, label: c === SUMMER_SELF ? '暑期自學' : c }));
  v.push({ key: '全部', label: '全部學生・所有場合' });
  return v;
}
/** 沒指定檢視：最近切換的第八節、菁英班；否則第一個班 */
export async function pickView(req: Req, view: unknown) {
  const vs = await views(req);
  let key = String(view || '');
  if (!vs.some(v => v.key === key)) {
    key = '';
    for (const r of req.slots.slice().sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))) {
      const s = req.slotOf(r.cls);
      if (s === SCENE.EIGHTH || s === SCENE.ELITE) { key = s + '|' + clsKey(r.cls); break; }
    }
    if (!key) key = vs[0].key;
  }
  return { views: vs, view: key, v: viewParse(key), label: vs.find(x => x.key === key)?.label || '' };
}
/** 這個檢視下學生的代碼：暑期班用暑期身分 */
export const viewKey = (r: Row, v: View) => r.id + (v?.scene === SCENE.SUMMER ? SUMMER_TAG : '');
export function viewSeat(r: Row, v: View) {
  if (v?.scene === SCENE.ELITE && r.elite_seat) return seatKey(r.elite_seat);
  if (v?.scene === SCENE.SUMMER && r.summer_seat) return seatKey(r.summer_seat);
  return seatKey(r.seat);
}
export function viewGroup(req: Req, r: Row, v: View) {
  const scene = v && (v.scene === SCENE.ELITE || v.scene === SCENE.SUMMER) ? v.scene : SCENE.CLASS;
  const cls = scene === SCENE.CLASS ? clsKey(r.cls) : v!.cls;
  const g = req.groupRows(scene, cls).find(x => x.student_key === viewKey(r, v));
  return { scene, cls, group: g ? String(g.group_no) : '', role: g ? String(g.role || '') : '', gk: g ? gKey(scene, cls, String(g.group_no)) : '' };
}
/** 檢視範圍內的學生；第八節＝名單有標的學生＋曾在這班第八節作答的學生 */
export async function viewStudents(req: Req, v: View, withInactive = false) {
  const roster = named(req).filter(r => withInactive || !inactiveNote(r));
  if (!v) return roster;
  if (v.scene === SCENE.ELITE) return roster.filter(r => clsKey(r.elite_class) === v.cls);
  const did = async () => new Set((await req.db.select('quest_attempts', { org_id: req.orgId, ...viewWhere(v) }, { columns: 'student_key' }))
    .map(a => String(a.student_key).replace(SUMMER_TAG, '')));
  if (v.scene === SCENE.SUMMER) {
    const d = await did();
    return roster.filter(r => (v.cls !== SUMMER_SELF && clsKey(r.summer_class) === v.cls) || d.has(r.id));
  }
  const inCls = roster.filter(r => clsKey(r.cls) === v.cls);
  if (v.scene !== SCENE.EIGHTH) return inCls;
  const d = await did();
  return inCls.filter(r => r.eighth || d.has(r.id));
}
const special = (v: View) => !!v && (v.scene === SCENE.ELITE || v.scene === SCENE.SUMMER);
export const grouped = (v: View) => !!v && v.scene !== SCENE.EIGHTH && !(v.scene === SCENE.SUMMER && v.cls === SUMMER_SELF);
export const groupNum = (g: string) => { const n = Number(String(g).replace(/[第組\s]/g, '')); return g === '' || isNaN(n) ? 9999 : n; };
export function sortStudents(req: Req, list: Row[], v: View) {
  return list.map(r => ({ r, g: viewGroup(req, r, v) })).sort((a, b) =>
    (grouped(v) ? groupNum(a.g.group) - groupNum(b.g.group) : 0)
    || (special(v) ? Number(viewSeat(a.r, v)) - Number(viewSeat(b.r, v)) : 0)
    || cmpCls(clsKey(a.r.cls), clsKey(b.r.cls)) || Number(a.r.seat) - Number(b.r.seat));
}
export function person(req: Req, key: string, v: View) {
  const r = req.rosterOfKey(key);
  if (!r) return { key, group: '', seat: 0, name: key };
  return { key, group: grouped(v) ? viewGroup(req, r, v).group : clsKey(r.cls) + '班', seat: Number(viewSeat(r, v)) || 0, name: String(r.name) };
}
export const misOf = (req: Req, code: string) => {
  if (!code) return null;
  const m = req.bank.mis[code];
  return { code, name: m?.name || code, idea: m?.student_idea || '', correct: m?.correct_idea || '' };
};
const pendingList = (req: Req) => req.roster.filter(r => r.pending_email && !r.email)
  .map(r => ({ cls: clsKey(r.cls), seat: seatKey(r.seat), name: r.name, note: r.note || '', email: r.pending_email, time: r.pending_at }))
  .sort((a, b) => cmpCls(a.cls, b.cls) || Number(a.seat) - Number(b.seat));

// ======================= 闖關進度（老師後台首頁） =======================
export async function dashboard(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const pv = await pickView(req, a.view), v = pv.v;
  const units = req.recordUnits(v ? gradeOfCls(v.cls) : 0);
  const unit = units.includes(String(a.unit)) ? String(a.unit) : units[0] || '';
  await req.addUnits([unit]);
  const stages = req.stagesOf(unit);
  const g = v ? gradeOfCls(v.cls) : 0;
  const reviewUnits = req.bank.units.filter(u => u.kind === 'review' && (!g || u.grade <= g) && req.allStagesOf(u.code).length).map(u => ({
    unit: u.code, name: req.unitName(u.code), members: req.reviewScope(u.code),
    stages: req.allStagesOf(u.code).map(st => ({ stage: st, open: req.stagesOf(u.code).includes(st) })),
  }));
  const all = await viewStudents(req, v);
  const students = sortStudents(req, all.filter(r => r.email), v);
  const keys = students.map(x => viewKey(x.r, v));
  await req.progressOf(keys);
  await req.loadHomeAndPrep();
  const atts = (await req.db.select('quest_attempts', { org_id: req.orgId, unit, ...viewWhere(v) }, { order: [['at', 'asc']] })).map(toAttempt);
  const ids = new Set(atts.map(x => x.id));
  const det = (await req.db.select('attempt_items', { org_id: req.orgId, unit, ...(v ? { student_key: keys } : {}) }))
    .filter(d => !v || ids.has(d.attempt_id)).map(toDetail);
  /** 只練習的高層次：練習分數不顯示、不列平均 */
  const scored = (st: string, l: Attempt[]) => (req.practiceOnly(unit, st) ? l.filter(x => x.kind !== 'prep') : l);
  const progress = students.map(({ r, g }) => {
    const k = viewKey(r, v), sm = req.statusMap(k, unit);
    const cells: Row = {};
    stages.forEach(st => {
      const xs = atts.filter(x => x.student === k && x.stage === st).sort((p, q) => p.attemptNo - q.attemptNo);
      cells[st] = {
        status: sm[st], attempts: xs.length, last: (l => (l.length ? l[l.length - 1].score : null))(scored(st, xs)),
        assisted: xs.filter(x => x.mode === 'helped').length, practices: xs.filter(x => ['practice', 'wrong', 'review', 'live', 'prep'].includes(x.kind)).length,
      };
    });
    return { key: k, rosterId: r.id, cls: clsKey(r.cls) + (special(v) ? '-' + seatKey(r.seat) : ''), group: g.group, gk: g.gk, seat: viewSeat(r, v),
      name: r.name, note: r.note || '', role: g.role, cells };
  });
  const conc: Record<string, Row> = {}, mis: Record<string, Row> = {}, item: Record<string, Row> = {};
  det.forEach(d => {
    if (d.concept) { const c = (conc[d.concept] ||= { code: d.concept, name: req.conceptName(d.concept), total: 0, wrong: 0 }); c.total++; if (!d.correct) c.wrong++; }
    if (d.misconception) { const m = (mis[d.misconception] ||= { ...misOf(req, d.misconception), count: 0, students: new Set() }); m.count++; m.students.add(d.student); }
    const it = (item[d.questionId] ||= { qid: d.questionId, total: 0, wrong: 0 });
    it.total++; if (!d.correct) it.wrong++;
  });
  const [papers, coopLog] = await Promise.all([
    req.db.select('common_papers', { org_id: req.orgId, unit }),
    req.db.select('coop_logs', { org_id: req.orgId, unit, ...(v ? { scene: v.scene, scene_class: v.cls } : {}) }, { order: [['at', 'desc']], limit: 15 }),
  ]);
  const unbound = all.filter(r => !r.email).map(r => clsKey(r.cls) + '-' + seatKey(r.seat) + ' ' + r.name);
  const inactive = (await viewStudents(req, v, true)).filter(inactiveNote).map(r => clsKey(r.cls) + '-' + seatKey(r.seat) + ' ' + r.name + '（' + inactiveNote(r) + '）');
  const gks = unique(progress.map(p => p.gk).filter(Boolean));
  const pendingCoop: Row[] = [];
  if (v?.scene !== SCENE.EIGHTH) {
    const mates = gks.flatMap(gk => req.groupMembers(gk));
    await req.progressOf(mates.map(m => m.key));
    gks.forEach(gk => req.scoredStages(unit).forEach(st => {
      const waiting = progress.filter(p => p.gk === gk && p.cells[st].status === ST.COOP).map(p => p.name);
      if (waiting.length) pendingCoop.push({ gk, group: gLabel(gk), stage: st, names: waiting,
        confirmers: (ms => ms.filter(m => req.canCoop(m, ms) && req.statusMap(m.key, unit)[st] === ST.PASS).map(m => m.name))(req.groupMembers(gk)) });
    }));
  }
  // 沒有組別的學生（第八節、暑期自學…）沒有組長能確認：逐人列出，由老師確認（老師 2026-12-25）
  progress.filter(p => !p.gk).forEach(p => req.scoredStages(unit).forEach(st => {
    if (p.cells[st].status === ST.COOP) pendingCoop.push({ gk: SOLO_KEY + p.key, group: p.cls.split('-')[0] + '班 ' + p.seat + '號', stage: st, names: [p.name], confirmers: [] });
  }));
  const prepCls = v ? v.cls : '全部';
  return {
    reviewUnits,
    units: req.recordOpts(v ? gradeOfCls(v.cls) : 0), unit, unitName: req.unitName(unit), stages, views: pv.views, view: pv.view,
    viewLabel: pv.label, grouped: grouped(v), scene: v ? v.scene : '全部', progress, inactive, unbound, pendingBind: pendingList(req).length,
    stageSummary: stages.map(st => {
      const xs = atts.filter(x => x.stage === st);
      return {
        stage: st, passed: progress.filter(p => p.cells[st].status === ST.PASS).length, students: progress.length, practiceOnly: req.practiceOnly(unit, st),
        waitingCoop: progress.filter(p => p.cells[st].status === ST.COOP).length, avg: avg(scored(st, xs).map(x => x.score)), attempts: xs.length,
        firstAvg: avg(xs.filter(x => x.attemptNo === 1 && x.kind !== 'prep').map(x => x.score)),
      };
    }),
    concepts: Object.values(conc).sort((p, q) => q.wrong / q.total - p.wrong / p.total),
    misconceptions: Object.values(mis).map(m => ({ ...m, students: m.students.size }) as Row).sort((p, q) => q.count - p.count),
    items: Object.values(item).filter(x => x.wrong > 0 && req.bank.byId[x.qid]).map(x => {
      const q = req.bank.byId[x.qid];
      return { ...x, stage: q.stage, stem: noU(q.form === 'cloze' ? clozeStem(q) : q.stem).slice(0, 60), concept: req.conceptName(q.concept) } as Row;
    }).sort((p, q) => q.wrong / q.total - p.wrong / p.total || q.total - p.total).slice(0, 20),
    prepModes: stages.map(st => ({ stage: st, practiceOnly: req.practiceOnly(unit, st), cls: prepCls, mode: prepModeOf(req, prepCls, unit, st) })),
    papers: stages.map(st => {
      const p = papers.find(x => x.stage === st);
      return { stage: st, practiceOnly: req.practiceOnly(unit, st), exists: !!p, builder: p?.created_by || '', time: p?.created_at || '', pool: req.bank.bank.filter(q => q.unit === unit && q.stage === st && autoOK(q)).length };
    }),
    pendingCoop,
    coopLog: coopLog.map(c => ({ time: c.at, group: gLabel(c.group_key), stage: c.stage, by: c.confirmer_name, names: c.unlocked_names })),
  };
}
function prepModeOf(req: Req, cls: string, unit: string, stage: string) {
  const fake = { sceneCls: cls, cls } as any;
  return req.prepOn(fake, unit, stage) ? '練習中' : '挑戰中';
}

/** 老師確認共學（組內沒有已過關的組長、準組長時） */
const SOLO_KEY = 'student|';
export async function teacherCoop(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const gk = String(a.gk || '');
  if (!gk.includes('|')) fail('請重新整理老師後台再確認');
  if (gk.startsWith(SOLO_KEY)) {
    const key = gk.slice(SOLO_KEY.length), unit = String(a.unit), stage = String(a.stage) as Stage;
    const r = req.rosterOfKey(key) || fail('名單裡找不到這位學生，請重新整理');
    await req.progressOf([key]);
    if (req.statusMap(key, unit)[stage] !== ST.COOP) fail(r.name + '在「' + (STAGE_NAMES[stage] || stage) + '」不需要共學確認，請重新整理');
    await req.setStatus(key, unit, stage, ST.RETRY);
    const v = viewParse(String(a.view || ''));
    await req.db.insert('coop_logs', [{
      org_id: req.orgId, at: req.iso, group_key: gk, unit, stage, confirmer_key: 'teacher:' + me.email, confirmer_name: '老師（' + who(me) + '）',
      unlocked: 1, unlocked_names: r.name, scene: v?.scene || SCENE.CLASS, scene_class: v?.cls || clsKey(r.cls),
    }]);
    return { count: 1, names: [r.name] };
  }
  const names = await unlockCoop(req, gk, String(a.unit), String(a.stage) as Stage, 'teacher:' + me.email, '老師（' + who(me) + '）');
  return { count: names.length, names };
}

// ---------- 一題的作答分布（講解用） ----------
function fullQuestion(q: Question) {
  const options = q.form === 'single' ? q.options.map((o, i) => ({ letter: LETTERS[i], text: o.text, imgs: o.images, correct: LETTERS[i] === q.answer.trim() })) : [];
  return {
    qid: q.id, unit: q.unit, stage: q.stage, form: q.form, groupText: q.groupText, groupImgs: q.groupImages, stem: q.stem, src: srcLabel(q),
    stemImgs: q.stemImages, options, answer: q.form === 'word_bank' ? (q.wordAnswers || []).join('；') : q.answer, detail: q.explanation || '（這題沒有詳解）',
  };
}
async function withImages(req: Req, q: Question, extra: Row) {
  const base = fullQuestion(q);
  const names = [...base.stemImgs, ...base.groupImgs, ...base.options.flatMap(o => o.imgs)];
  return { ...base, ...extra, concept: req.conceptName(q.concept), figs: await qFigs(req, q), images: await req.ctx.images(names) };
}
export async function teacherItem(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const q = req.bank.byId[String(a.qid)] || fail('題庫找不到 ' + a.qid);
  const v = viewParse(String(a.view || ''));
  let det = (await req.db.select('attempt_items', { org_id: req.orgId, question_id: q.id }, { order: [['id', 'asc']] })).map(toDetail);
  if (v) {
    const ids = new Set((await req.db.select('quest_attempts', { org_id: req.orgId, unit: [q.unit, LIVE_UNIT], ...viewWhere(v) }, { columns: 'id' })).map(x => x.id));
    det = det.filter(d => ids.has(d.attemptId));
  }
  if (a.since) det = det.filter(d => d.at >= Date.parse(String(a.since)));   // 課堂監看：只算這節課
  const people = (keys: string[]) => unique(keys).map(k => person(req, k, v));
  const options = q.form === 'single' ? q.options.map((o, i) => {
    const L = LETTERS[i], right = L === q.answer.trim(), picked = det.filter(d => d.given === L);
    return { letter: L, text: o.text, imgs: o.images, correct: right, count: picked.length, mis: right ? null : misOf(req, o.misconception), names: right ? [] : people(picked.map(d => d.student)) };
  }) : [];
  const numWrong: Record<string, number> = {};
  if (q.form !== 'single') det.filter(d => !d.correct && d.given !== '').forEach(d => { numWrong[d.given] = (numWrong[d.given] || 0) + 1; });
  const last: Record<string, Detail> = {};
  det.forEach(d => { last[d.student] = d; });
  return withImages(req, q, {
    options,
    total: det.length, wrong: det.filter(d => !d.correct).length, revealed: det.filter(d => d.revealed).length,
    blank: det.filter(d => d.given === '' && !d.revealed).length,
    numWrong: Object.entries(numWrong).map(([value, count]) => ({ value, count })).sort((x, y) => y.count - x.count),
    stillWrong: people(Object.keys(last).filter(k => !last[k].correct)),
  });
}

/** 講解後當場出類題：同觀念題目，有類題範本時一半機會出公式變換題。只回傳題目，不記成績。 */
export async function teacherVariant(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const q = req.bank.byId[String(a.qid)] || fail('題庫找不到 ' + a.qid);
  const ex = [...((a.exclude || []) as unknown[]).map(String), q.id];
  const cands = req.bank.bank.filter(x => x.unit === q.unit && x.concept === q.concept && autoOK(x) && x.form !== 'word_bank'
    && !ex.includes(x.id) && !(q.dupGroup && x.dupGroup === q.dupGroup));
  const score = (x: Question) => (x.stage === q.stage ? 2 : 0) + (x.types.some(t => q.types.includes(t)) ? 1 : 0);
  const best = cands.length ? Math.max(...cands.map(score)) : 0;
  const tpls = req.bank.templates.filter(t => t.unit === q.unit && t.concept === q.concept);
  let x: Question, gen = false;
  if (tpls.length && (!cands.length || Math.random() < 0.5)) { x = genFromTemplate(pick(tpls), q.unit, q.stage); gen = true; }
  else if (cands.length) x = pick(cands.filter(c => score(c) === best));
  else return fail('這個觀念（' + req.conceptName(q.concept) + '）目前沒有其他類題，可以加類題範本，或補同觀念的題目');
  return withImages(req, x, { generated: gen, left: cands.length - (gen ? 0 : 1), hasTemplate: tpls.length > 0, raw: gen ? x : null });
}

// ======================= 課堂練習（老師派題到平板） =======================
interface LiveTarget { all: boolean; keys: string[] }
const liveTarget = (row: Row): LiveTarget => { try { return JSON.parse(row.target); } catch { return { all: true, keys: [] }; } };
const liveQ = (req: Req, row: Row): Question => row.custom || req.bank.byId[row.question_id];

export async function teacherPush(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const raw = a.raw as Question | null;
  if (!raw && !req.bank.byId[String(a.qid)]) fail('題庫找不到 ' + a.qid);
  let keys: string[];
  if (a.target === '全班') {
    const v = viewParse(String(a.view || ''));
    keys = (await viewStudents(req, v)).filter(r => r.email).map(r => viewKey(r, v));
  } else keys = ((a.target || []) as unknown[]).map(String);
  if (!keys.length) fail('沒有可以派題的學生（學生要先登入綁定）');
  await req.db.update('live_sessions', { org_id: req.orgId, status: '進行中' }, { status: '已結束' });
  const id = crypto.randomUUID();
  await req.db.insert('live_sessions', [{
    id, org_id: req.orgId, at: req.iso, unit: String(a.unit || (raw || req.bank.byId[String(a.qid)]).unit), orig_question_id: String(a.origQid || a.qid || ''),
    question_id: raw ? raw.id : String(a.qid), custom: raw || null, target: JSON.stringify({ all: a.target === '全班', keys }), status: '進行中', created_by: who(me),
  }]);
  return teacherLive(req, me, { id });
}
export async function teacherLive(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const [row] = await req.db.select('live_sessions', { org_id: req.orgId, id: String(a.id) });
  if (!row) fail('找不到這次課堂練習');
  if (!row.custom) await req.needQuestions([row.question_id]);
  const q = liveQ(req, row), tg = liveTarget(row);
  const atts = await req.db.select('quest_attempts', { org_id: req.orgId, live_id: row.id });
  const items = atts.length ? await req.db.select('attempt_items', { org_id: req.orgId, attempt_id: atts.map(x => x.id) }) : [];
  const done = new Set(items.map(d => d.student_key));
  const counts: Record<string, number> = {};
  items.forEach(d => { const k = d.given || '（未作答）'; counts[k] = (counts[k] || 0) + 1; });
  return {
    liveId: row.id, status: row.status, target: tg.all ? '全班' : '指定學生', total: tg.keys.length, answered: items.length,
    correct: items.filter(d => d.is_correct).length, answer: q.answer, counts,
    wrongNames: items.filter(d => !d.is_correct).map(d => person(req, d.student_key, null)),
    waiting: tg.keys.filter(k => !done.has(k)).map(k => person(req, k, null)),
  };
}
export async function teacherEndLive(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  await req.db.update('live_sessions', { org_id: req.orgId, id: String(a.id), status: '進行中' }, { status: '已結束' });
  return teacherLive(req, me, a);
}
/** 學生：目前派給我、我還沒作答的課堂練習（地圖每 10 秒問一次，只讀兩張小表） */
export async function liveRowOf(req: Req): Promise<Row | null> {
  const [row] = await req.db.select('live_sessions', { org_id: req.orgId, status: '進行中' }, { order: [['at', 'desc']], limit: 1 });
  return row || null;
}
export async function liveFor(req: Req, key: string, row?: Row | null) {
  if (row === undefined) row = await liveRowOf(req);
  if (!row) return null;
  const base = key.replace(SUMMER_TAG, '');
  if (!liveTarget(row).keys.some(k => k === key || k === base)) return null;
  const [done] = await req.db.select('quest_attempts', { org_id: req.orgId, live_id: row.id, student_key: key }, { columns: 'id' });
  return done ? null : row;
}
export async function liveCheck(req: Req, me: Me) {
  const s = me.student || fail('請先完成綁定');
  const row = await liveFor(req, s.key);
  return row ? { liveId: row.id, unit: row.unit } : null;
}
export async function liveStart(req: Req, me: Me) {
  const s = me.student || fail('請先完成綁定');
  const row = await liveFor(req, s.key) || fail('目前沒有課堂練習，或你已經作答過了');
  if (!row.custom) await req.needQuestions([row.question_id]);
  const q = liveQ(req, row);
  // 課堂練習不打亂選項，和老師投影的順序一致
  const options = q.form === 'single' ? q.options.map((o, i) => ({ letter: LETTERS[i], text: o.text, imgs: o.images })) : [];
  return {
    liveId: row.id, unit: row.unit, form: q.form, stem: q.stem, src: srcLabel(q), stemImgs: q.stemImages, groupText: q.groupText, groupImgs: q.groupImages, options,
    images: await req.ctx.images([...q.stemImages, ...q.groupImages, ...options.flatMap(o => o.imgs)]),
  };
}
/** 一題，答對 100、答錯 0；成績記在作答紀錄（單元＝課堂練習），明細記回原單元與關卡 */
export async function liveSubmit(req: Req, me: Me, a: Row) {
  const s = me.student || fail('請先完成綁定');
  const [row] = await req.db.select('live_sessions', { org_id: req.orgId, id: String(a.liveId) });
  if (!row) fail('找不到這次課堂練習');
  if (row.status !== '進行中') fail('老師已經結束這次課堂練習了');
  const base = s.key.replace(SUMMER_TAG, '');
  if (!liveTarget(row).keys.some(k => k === s.key || k === base)) fail('這題沒有派給你');
  if (!row.custom) await req.needQuestions([row.question_id]);
  const q = liveQ(req, row);
  const pos = q.form === 'single' ? (LETTERS as readonly string[]).indexOf(String(a.answer)) : -1;
  const g = gradeOne(q, q.form === 'single' ? (pos >= 0 ? pos : '') : a.answer, q.options.map((_, i) => i));
  const aid = crypto.randomUUID();
  const h = await History.load(req, s.key, false);
  try {
    await req.db.insert('quest_attempts', [{
      id: aid, org_id: req.orgId, at: req.iso, student_key: s.key, roster_id: s.rosterId, name: s.name, group_no: s.group, seat: s.seat,
      unit: LIVE_UNIT, stage: req.unitName(row.unit) + '・' + req.conceptName(q.concept), attempt_no: h.atts.filter(x => x.unit === LIVE_UNIT).length + 1,
      kind: 'live', total: 1, correct: g.correct ? 1 : 0, revealed: 0, score: g.correct ? 100 : 0, passed: g.correct, mode: 'practice', helper: '',
      status_after: '', scene: s.scene, scene_class: s.scene === SCENE.ELITE || s.scene === SCENE.SUMMER ? s.sceneCls : '', cls: s.cls, term: termNow(req.now),
      live_id: row.id,
    }]);
  } catch (e) {
    if (e instanceof DuplicateError) fail('你已經作答過了');
    throw e;
  }
  await req.db.insert('attempt_items', [{
    attempt_id: aid, org_id: req.orgId, at: req.iso, student_key: s.key, unit: q.unit, stage: q.stage, question_id: q.id, concept: q.concept,
    given: g.given, correct_answer: q.answer, is_correct: g.correct, peeked: false, misconception: g.misconception,
  }]);
  return { ok: g.correct, given: g.given, answer: q.answer, detail: clozePlain(q.explanation), concept: req.conceptName(q.concept), figs: await qFigs(req, q), misconception: misOf(req, g.misconception) };
}

// ---------- 個別學生 ----------
export async function teacherStudent(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const key = String(a.key || '');
  const r = req.rosterOfKey(key) || fail('名單裡找不到這位學生');
  const g = viewGroup(req, r, null);
  return { name: r.name, cls: clsKey(r.cls), seat: seatKey(r.seat), group: g.gk ? gLabel(g.gk) : '', ...(await recordsOf(req, { key, cls: clsKey(r.cls) })) };
}

// ======================= 組卷、練習開關、單元進度、段考日期 =======================
export async function rebuildPaper(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const unit = String(a.unit), stage = String(a.stage) as Stage;
  if (!req.stagesOf(unit).includes(stage) || stage === RECITE) fail('沒有這個關卡的共同卷');
  if (req.practiceOnly(unit, stage)) fail('這個單元的高層次題目太少，只供練習、不記分，不用組共同卷');
  await req.db.delete('common_papers', { org_id: req.orgId, unit, stage });
  const ids = await commonIds(req, unit, stage, req.perPaper(unit, stage), who(me) + '（重組）');
  return ids.map(id => ({ qid: id, stem: noU(req.bank.byId[id].stem).slice(0, 50), concept: req.conceptName(req.bank.byId[id].concept) }));
}
/** 一次組卷：unit 空白＝所有單元；rebuild＝true 全部重組（已開始作答的學生不受影響） */
export async function buildPapers(req: Req, me: Me, a: Row) {
  if (a.rebuild) await requireOwner(req, me); else requireTeacher(me);
  const units = a.unit ? [String(a.unit)] : req.unitsFor(0);
  if (a.rebuild) await req.db.delete('common_papers', { org_id: req.orgId, unit: units });
  await req.addUnits(units);
  const has = new Set((await req.db.select('common_papers', { org_id: req.orgId, unit: units })).map(p => p.unit + '|' + p.stage));
  const by = who(me) + (a.rebuild ? '（全部重組）' : '（一次組卷）');
  let built = 0, kept = 0;
  for (const u of units) for (const st of req.scoredStages(u)) {
    if (st === RECITE) continue;   // 背誦每次隨機抽格子，沒有共同卷
    if (has.has(u + '|' + st)) { kept++; continue; }
    await commonIds(req, u, st, req.perPaper(u, st), by);
    built++;
  }
  return { built, kept, empty: 0, units: units.length };
}
/** 練習中／挑戰中。cls＝班別或「全部」（全部會清掉各班自己的設定）；stage 空白＝這個單元所有關 */
/** 大單元複習開放／關閉（複習期由老師開；只改本校的設定，匯入題庫不會蓋掉） */
export async function setReviewOpen(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const unit = String(a.unit);
  if (!req.isReview(unit)) fail('這不是大單元複習：' + unit);
  const all = req.allStagesOf(unit);
  const stages = a.stage ? [String(a.stage) as Stage].filter(st => all.includes(st)) : all;
  if (!stages.length) fail('沒有這個關卡');
  const open = !!a.open;
  const base = req.bank.stageRows.filter(r => r.unit === unit && r.org_id === null);
  await req.db.delete('unit_stages', { org_id: req.orgId, unit, stage: stages });
  await req.db.insert('unit_stages', stages.map(st => {
    const b = base.find(r => r.stage === st);
    return { org_id: req.orgId, unit, stage: st, ord: b?.ord ?? all.indexOf(st) + 1, pass_score: b?.pass_score ?? null, per_paper: b?.per_paper ?? null, open };
  }));
  dropBankCache();
  return { unit, stages, open };
}

// ======================= 單元開放（老師 2026-12-31） =======================
/** 開放中的題目超過這個數就提醒 */
export const OPEN_WARN = 12000;
const OPEN_GRADES = [2, 3];
/** 老師第一次用這一頁：把目前的預設（unit_stages）轉成依年級的清單 */
const openNow = (req: Req): OpenCfg => req.openCfg || { open: Object.fromEntries(OPEN_GRADES.map(g => [g, req.unitsFor(g).filter(u => !req.isReview(u))])), past: [] };
/** 舊綱題（04OL）不是一般單元，不列在這一頁 */
const canOpen = (u: { code: string; kind?: string }) => u.kind !== 'review' && !u.code.endsWith('OL');
export async function openHome(req: Req, me: Me) {
  requireTeacher(me);
  const n: Record<string, number> = Object.fromEntries((await req.db.select('unit_question_counts')).map(r => [r.unit, Number(r.n)]));
  const c = openNow(req);
  if (req.openCfg) {   // 題庫改過（題數不同）的單元，關卡清單跟著更新
    const m = parseMeta(req.cfg);
    await saveMeta(req, unique([...Object.values(c.open).flat(), ...c.past]).filter(u => n[u] !== m[u]?.count));
  }
  const units = req.bank.units.filter(u => canOpen(u) && n[u.code]).map(u => {
    const name = req.unitName(u.code), m = name.match(/(\d+)-\d/);
    const key = u.code.startsWith('8-') ? u.code.slice(0, 4) : u.code.slice(0, 2);
    return { unit: u.code, name, term: req.unitTerm(u.code), grade: u.grade, n: n[u.code], chapter: key,
      chapterName: m ? '第 ' + m[1] + ' 章' : name.replace(/^[一二三][上下]/, '').split('-')[0],
      open: OPEN_GRADES.filter(g => (c.open[g] || []).includes(u.code)) };
  });
  const on = units.filter(u => u.open.length);
  return { grades: OPEN_GRADES, units, total: on.reduce((s, u) => s + u.n, 0), warn: OPEN_WARN };
}
/** 某年級一次開放／關閉幾個單元（單一單元、整章、整冊）。關閉只是不能再開始作答，紀錄和成績都保留 */
async function saveMeta(req: Req, units: string[]) {
  if (!units.length) return;
  const m = await unitMetas(req.db, req.cfg, units), n = Object.fromEntries((await req.db.select('unit_question_counts', { unit: units })).map(r => [r.unit, Number(r.n)]));
  units.forEach(u => { m[u].count = n[u] || 0; });
  const [now] = await req.db.select('settings', { org_id: req.orgId, key: META_KEY });
  const merged = { ...parseMeta({ ...req.cfg, [META_KEY]: now?.value || '' }), ...m };
  await setConfig(req, META_KEY, JSON.stringify({ k: metaKey(req.cfg), units: merged }));
}
export async function setUnitOpen(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const grade = Number(a.grade), open = !!a.open, list = unique(((a.units || []) as unknown[]).map(String));
  if (!OPEN_GRADES.includes(grade)) fail('年級不正確');
  if (!list.length) fail('請選擇單元');
  for (const u of list) {
    const row = req.bank.units.find(x => x.code === u);
    if (!row || !canOpen(row)) fail('沒有這個單元：' + u);
    if (row!.grade > grade) fail('「' + req.unitName(u) + '」是' + '零一二三'[row!.grade] + '年級的單元，不能開放給' + '零一二三'[grade] + '年級');
  }
  const cur = openNow(req), known = parseMeta(req.cfg);
  await saveMeta(req, unique([...Object.values(cur.open).flat(), ...cur.past, ...list]).filter(u => !known[u]));   // 先備好關卡清單再開放
  for (let i = 0; i < 4; i++) {
    const [saved] = await req.db.select('settings', { org_id: req.orgId, key: OPEN_KEY });
    const c = (saved && parseOpen(saved.value)) || openNow(req);
    const before = c.open[grade] || [];
    const next: OpenCfg = {
      open: { ...c.open, [grade]: open ? unique([...before, ...list]) : before.filter(u => !list.includes(u)) },
      past: unique([...c.past, ...Object.values(c.open).flat(), ...(open ? list : [])]).sort(),
    };
    const value = JSON.stringify(next), description = crypto.randomUUID();   // description 當版本號
    // 兩位老師同時按：只有根據最新設定改的那一次會寫進去，另一次重來
    let ok: boolean;
    if (saved) ok = (await req.db.update('settings', { org_id: req.orgId, key: OPEN_KEY, description: saved.description }, { value, description })) > 0;
    else try { await req.db.insert('settings', [{ org_id: req.orgId, key: OPEN_KEY, value, description }]); ok = true; } catch (e) { if (!(e instanceof DuplicateError)) throw e; ok = false; }
    if (ok) { dropBankCache(); return { grade, open, units: list }; }
  }
  return fail('剛剛有別的老師也在改，請重新整理後再試一次');
}

export async function setPrepMode(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const mode = String(a.mode);
  if (mode !== '練習中' && mode !== '挑戰中') fail('模式只能是「練習中」或「挑戰中」');
  const cls = clsKey(a.cls) || '全部', unit = String(a.unit);
  const stages = a.stage ? [String(a.stage)] : req.stagesOf(unit);
  if (cls === '全部') await req.db.delete('prep_modes', { org_id: req.orgId, unit, stage: stages });
  await req.db.upsert('prep_modes', stages.map(st => ({ org_id: req.orgId, cls, unit, stage: st, mode, updated_at: req.iso, updated_by: who(me) })), ['org_id', 'cls', 'unit', 'stage']);
  return stages.map(st => ({ stage: st, mode }));
}
export async function setUnitDone(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const cls = clsKey(a.cls) || '全部', unit = String(a.unit);
  if (!req.unitsFor(0).includes(unit)) fail('沒有這個單元：' + unit);
  await req.db.upsert('unit_done', [{ org_id: req.orgId, cls, unit, done: !!a.done, updated_at: req.iso, updated_by: who(me) }], ['org_id', 'cls', 'unit']);
  return { cls, unit, done: !!a.done };
}
function unitDoneGroups(req: Req) {
  const cls = [...taughtClasses(req), ...eliteClasses(req)];
  const by: Record<number, string[]> = {};
  cls.forEach(c => { (by[gradeOfCls(c)] ||= []).push(c); });
  return Object.keys(by).map(Number).sort((x, y) => (x || 9) - (y || 9)).map(g => {
    const units = req.bank.units.filter(u => u.grade === g && !req.isReview(u.code) && req.openFor(u.code, g)).map(u => u.code);
    return { grade: g, classes: by[g], units: units.map(u => req.unitOpt(u)),
      done: Object.fromEntries(by[g].map(c => [c, Object.fromEntries(units.map(u => [u, req.unitDone(c, u)]))])) };
  }).filter(x => x.units.length);
}
/** 總複習在家不受單元進度限制（2026-12-17 老師決定：開放就能做）：列出已開放的大單元與看得到的班級（年級≥大單元年級） */
function reviewHomeList(req: Req) {
  const cls = [...taughtClasses(req), ...eliteClasses(req)];
  return req.bank.units.filter(u => req.isReview(u.code) && req.stagesOf(u.code).length).map(u => ({
    ...req.unitOpt(u.code), classes: cls.filter(c => gradeOfCls(c) >= u.grade),
  })).filter(x => x.classes.length);
}
export function termRange(label: string): [string, string] {
  const p = label.split('-').map(Number), Y = p[0] + 1911;
  return p[1] === 1 ? [Y + '-07-01', (Y + 1) + '-01-31'] : [(Y + 1) + '-02-01', (Y + 1) + '-06-30'];
}
async function setConfig(req: Req, key: string, value: string) {
  await req.db.upsert('settings', [{ org_id: req.orgId, key, value }], ['org_id', 'key']);
  req.cfg[key] = value || DEFAULT_CONFIG[key] || '';
}
/** 段考／複習考日期（每學期分開設定：只換掉這個學期範圍內的日期） */
export async function setExamDates(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const key = a.kind === '複習考' ? '複習考日期' : '段考日期';
  let dates = unique(((a.list || []) as unknown[]).map(x => String(x || '').trim()).filter(Boolean)).sort();
  dates.forEach(d => { if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) fail('日期格式不正確：' + d); });
  const term = String(a.term || '');
  if (/^\d+-[12]$/.test(term)) {
    const rg = termRange(term);
    dates.forEach(d => { if (d < rg[0] || d > rg[1]) fail(d + ' 不在 ' + term + ' 學期（' + rg[0] + '～' + rg[1] + '）裡'); });
    dates = unique([...parseDates(req.cfg[key]).filter(d => d < rg[0] || d > rg[1]), ...dates]).sort();
  }
  await setConfig(req, key, dates.join(','));
  return dates;
}

// ======================= 名單、本節課、分組、綁定 =======================
export async function teacherRoster(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const pv = await pickView(req, a.view), v = pv.v;
  await req.loadHomeAndPrep();
  const slotInfo = (cls: string) => {
    const r = req.slots.find(p => clsKey(p.cls) === cls), s = req.slotOf(cls);
    return { cls, slot: s, time: s && r ? r.updated_at : '', eighthN: named(req).filter(x => clsKey(x.cls) === cls && x.eighth && !inactiveNote(x)).length };
  };
  const list = v?.scene === SCENE.EIGHTH ? named(req).filter(r => clsKey(r.cls) === v.cls) : await viewStudents(req, v, true);
  const grads = (await req.db.select('roster', { org_id: req.orgId, graduated: { neq: '' } }, { columns: 'id,email,summarized' }));
  return {
    views: pv.views, view: pv.view, pending: pendingList(req), period: req.period, term: termNow(req.now),
    gradCount: grads.length, gradToArchive: grads.filter(r => r.email && !r.summarized).length,
    unitDone: unitDoneGroups(req), reviewHome: reviewHomeList(req), hours: num(req.cfg, '本節課有效時數'), roles: ROLES, groupMax: num(req.cfg, '組別上限'),
    classes: taughtClasses(req).map(slotInfo), elites: eliteClasses(req).map(slotInfo),
    students: list.map(r => {
      const g = viewGroup(req, r, v);
      return { id: r.id, cls: clsKey(r.cls), seat: seatKey(r.seat), name: r.name, email: r.email || '', note: r.note || '',
        pendingEmail: r.pending_email && !r.email ? r.pending_email : '', elite: clsKey(r.elite_class), eliteSeat: seatKey(r.elite_seat), eighth: !!r.eighth,
        scene: g.scene, gcls: g.cls, group: g.group, role: g.role, summer: clsKey(r.summer_class), summerSeat: seatKey(r.summer_seat), key: viewKey(r, v),
        prefGroup: r.pre_group || '', prefRole: r.pre_role || '' };
    }).sort((x, y) => (v?.scene === SCENE.ELITE ? Number(x.eliteSeat) - Number(y.eliteSeat) : v?.scene === SCENE.SUMMER ? Number(x.summerSeat) - Number(y.summerSeat) : 0)
      || cmpCls(x.cls, y.cls) || Number(x.seat) - Number(y.seat)),
    summers: unique(named(req).map(r => clsKey(r.summer_class)).filter(Boolean)).sort(cmpCls), inSummer: inSummer(req.cfg, req.now), summerRange: req.cfg['暑期輔導期間'],
  };
}
export async function setSlot(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const cls = clsKey(a.cls), slot = String(a.slot);
  if (!SLOTS.includes(slot)) fail('時段要是：' + SLOTS.join('、'));
  await req.db.upsert('class_slots', [{ org_id: req.orgId, cls, slot, updated_at: req.iso, updated_by: who(me) }], ['org_id', 'cls']);
  return { cls, slot };
}
/** 段考後重新分組：分組期間 +1，學生下次登入重新填組別與角色（舊分組保留） */
export async function newPeriod(req: Req, me: Me) {
  await requireOwner(req, me);
  const next = String((Number(req.period) || 1) + 1);
  await setConfig(req, '目前分組期間', next);
  return { period: next };
}
async function upsertGroup(req: Req, key: string, scene: string, cls: string, group: string, role: string) {
  const n = await req.db.update('groups', { org_id: req.orgId, period: req.period, scene, cls, student_key: key }, { group_no: group, role, at: req.iso });
  if (!n) await req.db.insert('groups', [{ org_id: req.orgId, period: req.period, scene, cls, student_key: key, group_no: group, role, at: req.iso }]);
}
/** 老師修改學生在某場合這次分組的組別與角色。key＝roster.id */
export async function setStudentGroup(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const r = req.rosterOfKey(String(a.key || ''));
  if (!r?.email) fail('這位學生還沒綁定帳號，等學生登入後才能分組');
  const scene = String(a.scene), cls = clsKey(a.cls);
  if (scene !== SCENE.CLASS && scene !== SCENE.ELITE && !(scene === SCENE.SUMMER && cls !== SUMMER_SELF)) fail('只有原班、菁英班、暑期班需要分組');
  const g = checkGroup(req, a.group, a.role);
  await upsertGroup(req, r!.id + (scene === SCENE.SUMMER ? SUMMER_TAG : ''), scene, cls, g, String(a.role));
  return { group: g, role: String(a.role) };
}
/** 一次存多筆：[{ cls, seat, name, note, elite, eliteSeat, eighth, summer?, summerSeat?, prefGroup?, prefRole? }]；班級、座號不能改 */
export async function saveRoster(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const list = (a.list || []) as Row[];
  const maxSeat: Record<string, number> = {}, maxSummer: Record<string, number> = {};
  req.roster.forEach(r => {
    const e = clsKey(r.elite_class); if (e) maxSeat[e] = Math.max(maxSeat[e] || 0, Number(r.elite_seat) || 0);
    const s = clsKey(r.summer_class); if (s) maxSummer[s] = Math.max(maxSummer[s] || 0, Number(r.summer_seat) || 0);
  });
  list.forEach(x => { const e = String(x.elite || '').trim(); if (e) maxSeat[e] = Math.max(maxSeat[e] || 0, Number(x.eliteSeat) || 0); });
  let n = 0;
  for (const x of list) {
    const r = req.roster.find(y => clsKey(y.cls) === clsKey(x.cls) && seatKey(y.seat) === seatKey(x.seat));
    const label = x.cls + ' 班 ' + x.seat + ' 號';
    if (!r) fail('名單裡沒有 ' + label);
    const name = String(x.name ?? r!.name).trim();
    if (!name) fail(label + '的姓名不能空白');
    const elite = String(x.elite || '').trim();
    let es = String(x.eliteSeat ?? '').trim();
    if (elite && !es) { maxSeat[elite] = (maxSeat[elite] || 0) + 1; es = String(maxSeat[elite]); }
    if (es && !/^\d+$/.test(es)) fail(label + '的菁英座號要填數字');
    if (es && !elite) fail(label + '有菁英座號，請一併填菁英班');
    const patch: Row = { name, note: String(x.note || '').trim(), elite_class: elite, elite_seat: elite ? es : '', eighth: !!x.eighth };
    if (x.summer !== undefined) {
      let su = String(x.summer || '').trim().replace(/\s+/g, '');
      if (/^\d{3}$/.test(su)) su = '暑期' + su;
      let ss = String(x.summerSeat ?? '').trim();
      if (ss && !/^\d+$/.test(ss)) fail(label + '的暑期座號要填數字');
      if (su && !ss) { maxSummer[su] = (maxSummer[su] || 0) + 1; ss = String(maxSummer[su]); }
      patch.summer_class = su; patch.summer_seat = su ? ss : '';
    }
    if (x.prefGroup !== undefined) {
      const pg = String(x.prefGroup || '').trim(), pr = String(x.prefRole || '').trim() || (pg ? '組員' : '');
      patch.pre_group = pg ? checkGroup(req, pg, pr) : '';
      patch.pre_role = pg ? pr : '';
    }
    await req.db.update('roster', { id: r!.id }, patch);
    n++;
  }
  return { saved: n };
}
const rosterAt = (req: Req, cls: unknown, seat: unknown) => req.roster.find(r => clsKey(r.cls) === clsKey(cls) && seatKey(r.seat) === seatKey(seat));
/** 解除綁定（學生選錯座號時）。作答紀錄跟著座號（roster.id），不會刪除。 */
export async function unbind(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const r = rosterAt(req, a.cls, a.seat) || fail('名單裡沒有 ' + a.cls + ' 班 ' + a.seat + ' 號');
  if (!r.email) fail('這個座號還沒綁定');
  await req.db.update('roster', { id: r.id }, { email: null, user_id: null });
  return { was: r.email };
}
async function approveRow(req: Req, r: Row) {
  const e = r.pending_email;
  if (req.roster.some(x => x.email === e)) fail(e + ' 已經綁定在別的座號，請先解除那一個');
  await req.db.update('roster', { id: r.id }, { email: e, pending_email: null, pending_at: null });
  r.email = e; r.pending_email = null;
  const pg = String(r.pre_group || '').trim();
  if (pg && !req.groupRows(SCENE.CLASS, clsKey(r.cls)).some(g => g.student_key === r.id)) {
    try { await upsertGroup(req, r.id, SCENE.CLASS, clsKey(r.cls), checkGroup(req, pg, r.pre_role || '組員'), r.pre_role || '組員'); } catch { /* 預排組別不合法就略過 */ }
  }
}
/** 老師確認（ok）或退回學生的第一次登入申請 */
export async function approve(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const r = rosterAt(req, a.cls, a.seat);
  if (!r?.pending_email) fail('這個座號沒有等待確認的申請，請重新整理');
  const e = r!.pending_email;
  if (a.ok) { if (r!.email) fail('這個座號已經綁定了'); await approveRow(req, r!); }
  else await req.db.update('roster', { id: r!.id }, { pending_email: null, pending_at: null });
  return { email: e, ok: !!a.ok };
}
export async function approveAll(req: Req, me: Me) {
  requireTeacher(me);
  let n = 0;
  for (const r of req.roster.filter(x => x.pending_email && !x.email)) {
    if (req.roster.some(x => x.email === r.pending_email)) continue;
    await approveRow(req, r); n++;
  }
  return { count: n };
}

// ======================= 平時成績 =======================
export async function grades(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const pv = await pickView(req, a.view), v = pv.v;
  if (v?.scene === SCENE.ELITE) return { elite: true, views: pv.views, view: pv.view };
  const cur = termNow(req.now);
  const termRows = await req.db.select('quest_attempts', { org_id: req.orgId }, { columns: 'term' });
  const terms = unique([cur, ...termRows.map(r => r.term)].filter(t => /^\d+-[12]$/.test(t)))
    .sort((x, y) => { const p = x.split('-').map(Number), q = y.split('-').map(Number); return q[0] - p[0] || q[1] - p[1]; });
  const term = terms.includes(String(a.term)) ? String(a.term) : cur;
  const range = termRange(term);
  const dates = parseDates(req.cfg['段考日期']).filter(d => d >= range[0] && d <= range[1]);
  const exams = dates.map((d, i) => ({ no: i + 1, label: '第 ' + (i + 1) + ' 次段考（～' + d + '）' }));
  exams.push({ no: dates.length + 1, label: dates.length ? '第 ' + (dates.length + 1) + ' 次段考（' + dates[dates.length - 1] + ' 之後）' : '全部（還沒設定段考日期）' });
  const examNo = Number(a.examNo) || (exams.find(e => e.no === examNoOf(taipeiDate(req.now), dates)) || exams[exams.length - 1]).no;
  const bases = numList(req.cfg['平時成績保底'], DEFAULT_BASES), spans = numList(req.cfg['平時成績級距'], DEFAULT_SPANS), perf = numList(req.cfg['表現權重'], DEFAULT_WEIGHTS);
  const studs = (await viewStudents(req, v ? { scene: SCENE.CLASS, cls: v.cls } : null)).filter(r => r.email && !eliteOnly(r))
    .sort((x, y) => cmpCls(clsKey(x.cls), clsKey(y.cls)) || Number(x.seat) - Number(y.seat));
  const atts = (await req.db.select('quest_attempts', { org_id: req.orgId, term, scene: [...GRADE_SCENES, SCENE.ELITE], student_key: studs.map(r => r.id) })).map(toAttempt)
    .filter(x => examNoOf(taipeiDate(x.at), dates) === examNo && !['practice', 'wrong', 'live', 'prep'].includes(x.kind) && !(x.scene === SCENE.ELITE && x.kind === 'review'));
  const mine: Record<string, Attempt[]> = {}, elite: Record<string, Attempt[]> = {};
  atts.forEach(x => { ((x.scene === SCENE.ELITE ? elite : mine)[x.student] ||= []).push(x); });
  const used = new Set(atts.map(x => x.unit));
  // 三年級做二年級的單元（複習）另成一筆複習成績，不混進平時成績（老師 2026-12-31）
  const gradeByKey: Record<string, number> = Object.fromEntries(studs.map(r => [r.id, gradeOfCls(clsKey(r.cls))]));
  const isLower = (g: number, u: string) => g > 0 && req.unitGrade(u) < g;
  const usedAs = (lower: boolean) => new Set(atts.filter(x => isLower(gradeByKey[x.student] || 0, x.unit) === lower).map(x => x.unit));
  const normal = usedAs(false), lower = usedAs(true);
  // 關閉的單元也要算：成績不因為關閉而消失
  await req.needMeta([...used]);
  const played = req.bank.units.filter(u => used.has(u.code) && u.kind !== 'review' && req.stagesOf(u.code).length).sort((x, y) => x.ord - y.ord).map(u => u.code);
  const units = played.filter(u => normal.has(u)), lowers = played.filter(u => lower.has(u));
  const reviews = req.bank.units.filter(u => u.kind === 'review' && used.has(u.code)).map(u => u.code);
  const rb = numList(req.cfg['複習成績保底'], REVIEW_BASES), rs = numList(req.cfg['複習成績級距'], REVIEW_SPANS), rw = numList(req.cfg['複習表現權重'], REVIEW_WEIGHTS);
  // 沒有單元用到的關卡（例如不設實驗關時的 L4）不列在計分說明
  const lessonSts = STAGES.map((s, i) => ({ s, i })).filter(x => [...req.unitsFor(0), ...played].some(u => !req.isReview(u) && req.stagesOf(u).includes(x.s)));
  /** 一個小單元的成績：背誦一筆、闖關一筆 */
  const lessonScore = (u: string, xs: Attempt[], xe: Attempt[]) => {
    const sts = req.stagesOf(u);
    const by: Partial<Record<Stage, ReturnType<typeof stageGrade>>> = {};
    sts.forEach(st => {
      const pk = (l: Attempt[]) => l.filter(x => x.unit === u && x.stage === st && x.kind !== 'review');
      const own = pk(xs), grade = gradeOf(st);
      if (own.length) { by[st] = grade(own, req.passScore(u, st)); return; }
      const g = grade(pk(xe), req.passScore(u, st));
      by[st] = g ? { ...g, rule: g.rule + '，菁英班成績' } : g;
    });
    // L0 背誦另成一筆（老師 2026-12-16）
    const recite = sts.includes(RECITE) ? by[RECITE] : null;
    // 沒有正式高層次的單元，過應用最高 100 分（以前已經有正式高層次成績的取高的，不會往下掉）
    const g = req.hasScoredTop(u) ? unitGradeFor(sts, by, bases, spans, perf) : noTopGradeFor(sts, by, bases, spans, perf);
    return { recite, g };
  };
  const hasRecite = (u: string, low: boolean) => req.stagesOf(u).includes(RECITE) && atts.some(x => x.unit === u && x.stage === RECITE && isLower(gradeByKey[x.student] || 0, u) === low);
  const LOW = 'low:', LOW0 = 'low0:';
  const rows = studs.map(r => {
    const xs = mine[r.id] || [], xe = elite[r.id] || [], grade = gradeByKey[r.id];
    const scores: Row = {}, detail: Row = {};
    const cscores: Row = {}, cdetail: Row = {};
    const rscores: Row = {}, rdetail: Row = {};
    played.forEach(u => {
      const { recite, g } = lessonScore(u, xs, xe), low = isLower(grade, u);
      const [sc, de, k] = low ? [rscores, rdetail, LOW + u] : [scores, detail, u];
      sc[k] = g ? g.score : null; de[k] = g ? g.detail : '';
      if (req.stagesOf(u).includes(RECITE)) {
        const [cs, cd, ck] = low ? [rscores, rdetail, LOW0 + u] : [cscores, cdetail, u];
        cs[ck] = recite ? recite.score : null; cd[ck] = recite ? recite.rule : '';
      }
    });
    // 大單元複習成績：另成一筆（綜合複習改成自由練習、不計分，2026-12-13）
    reviews.forEach(u => {
      const sts = req.allStagesOf(u);
      const by: Partial<Record<Stage, ReturnType<typeof stageGrade>>> = {};
      sts.forEach(st => {
        const own = xs.filter(x => x.unit === u && x.stage === st);
        by[st] = own.length ? stageGrade(own, req.passScore(u, st)) : null;
      });
      const ug = unitGradeFor(sts, by, rb, rs, rw, REVIEW_STAGES);
      rscores[u] = ug ? ug.score : null;
      rdetail[u] = ug ? ug.detail : '';
    });
    return { cls: clsKey(r.cls), seat: seatKey(r.seat), name: r.name, note: r.note || '', scores, detail, rscores, rdetail, cscores, cdetail };
  });
  return {
    views: pv.views, view: pv.view, exams, exam: examNo, bases: lessonSts.map(x => bases[x.i]), spans: lessonSts.map(x => spans[x.i]), perf: lessonSts.map(x => perf[x.i]), stages: lessonSts.map(x => x.s), units: units.map(u => req.unitOpt(u)), rows,
    noTop: { base: bases[2], units: played.filter(u => !req.hasScoredTop(u) && req.stagesOf(u).includes('L3') && !req.stagesOf(u).includes('L4')).map(u => req.unitName(u)) },
    recites: units.filter(u => hasRecite(u, false)).map(u => ({ unit: u, name: req.unitName(u), pass: req.passScore(u, RECITE) })),
    reviews: [...lowers.flatMap(u => [...(hasRecite(u, true) ? [{ unit: LOW0 + u, name: '背誦 ' + req.unitName(u) }] : []), { unit: LOW + u, name: req.unitName(u) }]), ...reviews.map(u => ({ unit: u, name: req.unitName(u) }))],
    lowerReview: lowers.length > 0, reviewRule: { bases: rb, spans: rs, perf: rw, names: REVIEW_STAGES.map(s => STAGE_NAMES[s]) },
    dates, terms, term, termRange: range, allDates: parseDates(req.cfg['段考日期']),
    reviewDates: parseDates(req.cfg['複習考日期']).filter(d => d >= range[0] && d <= range[1]),
  };
}

// ======================= 能力光譜 =======================
export async function spectrum(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const pv = await pickView(req, a.view), v = pv.v;
  const units = req.recordUnits(v ? gradeOfCls(v.cls) : 0);
  const unit = units.includes(String(a.unit)) ? String(a.unit) : '';
  const c = req.cfg;
  const nums = String(c['光譜門檻'] || '').split(/[,，、\s]+/).map(Number);
  const pos = (x: unknown, d: number) => { const n = Number(x); return !x || isNaN(n) || n <= 0 ? d : n; };
  const cfg = { cut: DEFAULT_SPEC.cut.map((x, i) => (isNaN(nums[i]) ? x : nums[i])), min: pos(c['光譜最少題數'], 10), days: pos(c['光譜採計天數'], 60), keyMax: pos(c['光譜關鍵錯題數'], 5) };
  const from = req.now - cfg.days * 86400_000, split = req.now - cfg.days * 86400_000 / 2;
  const studs = (await viewStudents(req, v)).filter(r => r.email)
    .sort((x, y) => (special(v) ? Number(viewSeat(x, v)) - Number(viewSeat(y, v)) : 0) || cmpCls(clsKey(x.cls), clsKey(y.cls)) || Number(x.seat) - Number(y.seat));
  const keys = studs.map(r => viewKey(r, v));
  const okUnits = unit ? [unit] : units;
  const [dets, prep] = await Promise.all([
    req.db.select('attempt_items', { org_id: req.orgId, student_key: keys, unit: okUnits }, { order: [['id', 'asc']] }),
    req.db.select('quest_attempts', { org_id: req.orgId, kind: 'prep', student_key: keys }, { columns: 'id' }),
  ]);
  await req.addUnits(unique(dets.map(d => String(d.unit))));   // 光譜要看每一題的層次
  const prepIds = new Set(prep.map(x => x.id));
  const by: Record<string, Detail[]> = {}, allMine: Record<string, Detail[]> = {};
  dets.map(toDetail).forEach(d => {
    (allMine[d.student] ||= []).push(d);
    if (d.revealed || prepIds.has(d.attemptId) || d.at < from) return;
    (by[d.student] ||= []).push(d);
  });
  const rows = studs.map(r => {
    const k = viewKey(r, v), h = new History([], allMine[k] || []);
    const pairs = unique((allMine[k] || []).map(d => d.unit + '|' + d.stage));
    const keyWrong = pairs.reduce((n, p) => { const [u, st] = p.split('|'); return n + wrongOf(req, h, u, st as Stage).filter(x => x.key).length; }, 0);
    const sp = spectrumOf(by[k] || [], cfg, req.bank.byId, split, keyWrong);
    return { key: k, cls: clsKey(r.cls) + (special(v) ? '-' + seatKey(r.seat) : ''), seat: viewSeat(r, v), name: r.name, group: viewGroup(req, r, v).group, cells: sp.cells, focus: sp.focus, keyWrong };
  });
  const overall = spectrumOf(Object.values(by).flat(), { ...cfg, min: 1 }, req.bank.byId, split);
  const count: Record<string, number> = {};
  rows.forEach(x => { const kk = x.focus.st === 'top' ? '穩健' : x.focus.label; count[kk] = (count[kk] || 0) + 1; });
  return { views: pv.views, view: pv.view, units: req.recordOpts(v ? gradeOfCls(v.cls) : 0), unit, cfg, levels: SPEC_LEVELS, rows, overall: overall.cells, count,
    multiCls: !v || special(v), special: special(v), scene: v ? v.scene : '全部' };
}

// ======================= 升年級、畢業生彙總、歷屆統計 =======================
const schoolYearOf = (now: number) => termOf(taipeiDate(now)).year;
/** 每年 7/1 起第一次有人打開：1、2 年級班級＋100、一菁→二菁、二菁→三菁，三年級畢業；清空單元進度、練習開關、本節課 */
export async function ensureSchoolYear(req: Req): Promise<boolean> {
  const cur = schoolYearOf(req.now);
  const raw = req.cfg['名單學年度'];
  const stored = Number(raw) || 0;
  if (stored >= cur) return false;
  if (!stored) { await setConfig(req, '名單學年度', String(cur)); return false; }
  // 只有搶到「把學年度從舊值改成新值」的那一個請求做升級，避免兩人同時打開升兩次
  const won = await req.db.update('settings', { org_id: req.orgId, key: '名單學年度', value: String(raw) }, { value: String(cur) });
  if (!won) return false;
  for (let y = stored; y < cur; y++) {
    const rows = await req.db.select('roster', { org_id: req.orgId, graduated: '' });
    for (const r of rows) {
      const m = clsKey(r.cls).match(/^([1-3])(\d\d)$/);
      if (m && m[1] === '3') {
        const label = (y + 1) + '/6畢業' + clsKey(r.cls) + '班';
        await req.db.update('roster', { id: r.id }, { graduated: label, note: [String(r.note || '').trim(), label].filter(Boolean).join('、') });
        continue;
      }
      const e = clsKey(r.elite_class), k = '一二'.indexOf(e.charAt(0));
      await req.db.update('roster', { id: r.id }, {
        cls: m ? String(Number(m[1]) + 1) + m[2] : r.cls, elite_class: k >= 0 && e.slice(1) === '菁' ? '二三'.charAt(k) + '菁' : r.elite_class,
        eighth: false, pre_group: '', pre_role: '',
      });
    }
  }
  for (const t of ['unit_done', 'prep_modes', 'class_slots']) await req.db.delete(t, { org_id: req.orgId });
  return true;
}
const gradYear = (label: string) => { const n = parseInt(String(label || ''), 10); return isNaN(n) ? 0 : n; };
const gradYearOfCls = (req: Req, cls: string) => { const g = gradeOfCls(cls), y = Number(req.cfg['名單學年度']) || schoolYearOf(req.now); return g ? y + 4 - g : 0; };
function aggDetails(dets: Detail[], yearOf: (d: Detail) => number) {
  const out: Record<string, Row> = {};
  dets.forEach(d => {
    const y = yearOf(d), o = (out[y + '|' + d.questionId] ||= { year: y, qid: d.questionId, unit: d.unit, stage: d.stage, concept: d.concept, n: 0, wrong: 0, rev: 0, opt: {}, mis: {} });
    o.n++; if (!d.correct) o.wrong++; if (d.revealed) o.rev++;
    const k = d.given.trim() || '（未作答）'; o.opt[k] = (o.opt[k] || 0) + 1;
    if (d.misconception) o.mis[d.misconception] = (o.mis[d.misconception] || 0) + 1;
  });
  return Object.values(out);
}
/** 畢業生的作答彙總成各題統計，逐題紀錄從主資料刪除（老師 2026-12-08 決定只留統計） */
export async function archiveGraduates(req: Req, me: Me) {
  await requireOwner(req, me);
  const grads = (await req.db.select('roster', { org_id: req.orgId, graduated: { neq: '' } })).filter(r => r.email && !r.summarized);
  if (!grads.length) return { count: 0, msg: '沒有需要彙總的畢業生' };
  const keys = grads.flatMap(r => [r.id, r.id + SUMMER_TAG]);
  const yearOf: Record<string, number> = {};
  grads.forEach(r => { yearOf[r.id] = gradYear(r.graduated); });
  const dets = (await req.db.select('attempt_items', { org_id: req.orgId, student_key: keys })).map(toDetail);
  const agg = aggDetails(dets, d => yearOf[d.student.replace(SUMMER_TAG, '')]);
  await req.db.insert('history_stats', agg.map(o => ({
    org_id: req.orgId, grad_year: o.year, question_id: o.qid, unit: o.unit, stage: o.stage, concept: o.concept,
    answered: o.n, wrong: o.wrong, peeked: o.rev, option_dist: o.opt, misconception_dist: o.mis, at: req.iso,
  })));
  const moved: Record<string, number> = {};
  for (const t of ['attempt_items', 'quest_attempts', 'progress', 'groups', 'active_attempts']) {
    let n = 0;
    for (let i = 0; i < keys.length; i += 100) n += (await req.db.delete(t, { org_id: req.orgId, student_key: keys.slice(i, i + 100) })).length;
    if (n) moved[t] = n;
  }
  await req.db.update('roster', { id: grads.map(r => r.id) }, { summarized: '已彙總 ' + req.iso });
  return { count: grads.length, years: unique(grads.map(r => gradYear(r.graduated))).sort().join('、'), moved, stats: agg.length };
}
/** 歷屆題目統計：某單元各題答錯率、選項分布、迷思分布。cohort＝畢業年（空白＝全部） */
export async function history(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const units = req.recordUnits(0);
  const unit = units.includes(String(a.unit)) ? String(a.unit) : units[0] || '';
  await req.addUnits([unit]);
  const grads = await req.db.select('roster', { org_id: req.orgId, graduated: { neq: '' } }, { columns: 'id,graduated' });
  const gy: Record<string, number> = Object.fromEntries(grads.map(r => [r.id, gradYear(r.graduated)]));
  const yearOfKey = (k: string) => { const id = k.replace(SUMMER_TAG, ''), r = req.rosterOfKey(id); return r ? gradYearOfCls(req, clsKey(r.cls)) : gy[id] || 0; };
  const live = aggDetails((await req.db.select('attempt_items', { org_id: req.orgId, unit })).map(toDetail), d => yearOfKey(d.student));
  const hist = (await req.db.select('history_stats', { org_id: req.orgId, unit })).map(r => ({
    year: r.grad_year, qid: r.question_id, unit, stage: r.stage, concept: r.concept, n: r.answered, wrong: r.wrong, rev: r.peeked, opt: r.option_dist || {}, mis: r.misconception_dist || {},
  }));
  const all = [...live, ...hist];
  const cur = new Set(req.roster.map(r => gradYearOfCls(req, clsKey(r.cls))));
  const cohorts = unique(all.map(o => o.year)).sort((x, y) => y - x).map(y => ({ year: y, label: y ? y + ' 年畢業' + (cur.has(y) ? '（在學）' : '') : '其他' }));
  const cohort = a.cohort == null ? '' : String(a.cohort);
  const chosen = cohort === '' ? all : all.filter(o => String(o.year) === cohort);
  const byQ: Record<string, Row> = {}, misAll: Record<string, number> = {};
  chosen.forEach(o => {
    const q = (byQ[o.qid] ||= { qid: o.qid, stage: o.stage, concept: o.concept, n: 0, wrong: 0, rev: 0, opt: {}, mis: {} });
    q.n += o.n; q.wrong += o.wrong; q.rev += o.rev;
    Object.entries(o.opt as Record<string, number>).forEach(([k, n]) => { q.opt[k] = (q.opt[k] || 0) + n; });
    Object.entries(o.mis as Record<string, number>).forEach(([k, n]) => { q.mis[k] = (q.mis[k] || 0) + n; misAll[k] = (misAll[k] || 0) + n; });
  });
  const items = Object.values(byQ).map(x => {
    const q = req.bank.byId[x.qid], ans = q?.answer.trim() || '';
    const options = q?.form === 'single'
      ? q.options.map((o, i) => ({ letter: LETTERS[i], text: (o.text || '（圖片）').slice(0, 30), count: x.opt[LETTERS[i]] || 0, correct: LETTERS[i] === ans, mis: LETTERS[i] === ans ? '' : o.misconception }))
      : Object.keys(x.opt).sort((p, r) => x.opt[r] - x.opt[p]).slice(0, 5).map(k => ({ letter: k, text: '', count: x.opt[k], correct: k === ans, mis: '' }));
    return { qid: x.qid, stage: x.stage || q?.stage || '', concept: req.conceptName(x.concept || q?.concept || ''), stem: noU(q ? (q.form === 'cloze' ? clozeStem(q) : q.stem) : '（題庫已沒有這題）').slice(0, 60),
      n: x.n, wrong: x.wrong, rev: x.rev, rate: x.n ? Math.round(x.wrong / x.n * 100) : 0, options, unanswered: x.opt['（未作答）'] || 0 };
  }).sort((p, q) => q.rate - p.rate || q.n - p.n);
  return {
    units: req.recordOpts(0), unit, cohorts, cohort, items,
    misconceptions: Object.entries(misAll).map(([code, count]) => ({ ...misOf(req, code)!, count })).sort((p, q) => q.count - p.count),
    archived: unique(hist.map(h => h.year)).sort(),
  };
}

// ======================= 設定、老師名單 =======================
export async function getSettings(req: Req, me: Me) {
  requireTeacher(me);
  const rows = await req.db.select('settings', { org_id: req.orgId });
  const saved = Object.fromEntries(rows.map(r => [r.key, r.value]));
  return { items: Object.keys(DEFAULT_CONFIG).map(k => ({ key: k, value: saved[k] ?? '', default: DEFAULT_CONFIG[k] })), term: termLabel(termOf(taipeiDate(req.now))) };
}
const AUTO_KEYS = ['名單學年度', '目前分組期間'];
export async function saveSettings(req: Req, me: Me, a: Row) {
  await requireOwner(req, me);
  const items = Object.entries((a.values || {}) as Record<string, unknown>).filter(([k]) => k in DEFAULT_CONFIG && !AUTO_KEYS.includes(k));
  await req.db.upsert('settings', items.map(([key, value]) => ({ org_id: req.orgId, key, value: String(value ?? '').trim() })), ['org_id', 'key']);
  dropBankCache();   // 詞庫填空、實驗關會改變題庫整理結果
  return { saved: items.length };
}
export async function teachers(req: Req, me: Me) {
  requireTeacher(me);
  return (await req.db.select('org_members', { org_id: req.orgId })).map(m => ({ email: m.email, name: m.name, role: m.role }));
}
export async function addTeacher(req: Req, me: Me, a: Row) {
  await requireOwner(req, me);
  const email = String(a.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) fail('email 格式不正確');
  await req.db.upsert('org_members', [{ org_id: req.orgId, email, name: String(a.name || '').trim(), role: 'teacher' }], ['org_id', 'email']);
  return teachers(req, me);
}
export async function removeTeacher(req: Req, me: Me, a: Row) {
  await requireOwner(req, me);
  const email = String(a.email || '').trim().toLowerCase();
  if (email === me.email) fail('不能移除自己');
  const [m] = await req.db.select('org_members', { org_id: req.orgId, email });
  if (m?.role === 'owner') fail('不能移除系統管理者');
  await req.db.delete('org_members', { org_id: req.orgId, email });
  return teachers(req, me);
}


// ======================= 校外測試帳號（2026-12-16） =======================
export async function guests(req: Req, me: Me) {
  requireTeacher(me);
  return (await req.db.select('guest_testers', { org_id: req.orgId }, { order: [['added_at', 'asc']] })).map(g => ({ email: g.email, name: g.name, addedAt: g.added_at, agreedAt: g.agreed_at || null }));
}
export async function addGuest(req: Req, me: Me, a: Row) {
  await requireOwner(req, me);
  const email = String(a.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('email 格式不正確');
  const domain = email.split('@')[1];
  const [o] = await req.db.select('organizations', { id: req.orgId });
  if (o?.email_domain === domain) fail('學校帳號不用加，直接登入就可以');
  if ((await req.db.select('org_members', { email })).length) fail('這是老師帳號，不能當測試帳號');
  const [other] = await req.db.select('guest_testers', { email });
  if (other && other.org_id !== req.orgId) fail('這個帳號已經是別的學校的測試帳號');
  await req.db.upsert('guest_testers', [{ email, org_id: req.orgId, name: String(a.name || '').trim(), added_at: req.iso, added_by: me.email }], ['email']);
  return guests(req, me);
}
/** 移除後就不能登入；綁定的測試座號一起解除 */
export async function removeGuest(req: Req, me: Me, a: Row) {
  await requireOwner(req, me);
  const email = String(a.email || '').trim().toLowerCase();
  await req.db.delete('guest_testers', { org_id: req.orgId, email });
  await req.db.update('roster', { org_id: req.orgId, email }, { email: null });
  await req.db.update('roster', { org_id: req.orgId, pending_email: email }, { pending_email: null, pending_at: null });
  return guests(req, me);
}
