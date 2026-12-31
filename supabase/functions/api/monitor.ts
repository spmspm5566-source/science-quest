// 課堂即時監看（規格 docs/課堂即時監看.md，2026-12-20 老師訪談定案）
// 老師：開始／結束監看、每 10 秒讀狀態（關卡分布、錯題排行、個人狀態、小組、提醒）、全班停筆看這題、處理求助、課堂紀錄。
// 學生：classCheck（每 10 秒，順便回報作答進度）、停筆畫面的題目、🙋 求助；同組已過關的組長／準組長／助教可以處理求助。
import type { Row } from '../_shared/db.ts';
import { type Question, type Stage, LETTERS, ST, STAGE_NAMES, clozeStem, isPractice, srcLabel } from '../_shared/core/index.ts';
import { type Req, type Stu, SCENE, fail, gLabel, num, polled } from './context.ts';
import type { Me } from './student.ts';
import {
  type View, gradeOfCls, grouped, groupNum, liveFor, liveRowOf, noU, person, pickView, requireTeacher, sortStudents, viewKey, viewParse, viewSeat, viewStudents, who,
} from './teacher.ts';

const stageName = (s: string) => STAGE_NAMES[s as Stage] || s;
const minutes = (ms: number) => Math.max(0, Math.floor(ms / 60_000));
/** 停筆已結束的時段（存在 pause.done），加上進行中的那一段到 now；qid 空白＝目前沒有停筆 */
type Span = [string, string];
const pauseSpans = (p: Row | null, now: string): Span[] => [...((p?.done || []) as Span[]), ...(p?.qid ? [[p.at, now] as Span] : [])];
/** from～to 之間有多少毫秒在停筆（不算進「卡住」） */
const pausedMs = (spans: Span[], from: number, to: number) =>
  spans.reduce((s, [a, b]) => s + Math.max(0, Math.min(to, Date.parse(b)) - Math.max(from, Date.parse(a))), 0);
/** 平板超過這麼久沒有回報（每 10 秒一次）就當離線 */
const OFFLINE_MS = 60_000;

/** 學生是不是在這場監看的範圍（場合＋班別） */
function inView(s: Stu, v: View) {
  if (!v) return false;
  if (v.scene === SCENE.CLASS) return s.cls === v.cls && (s.scene === SCENE.CLASS || s.scene === SCENE.HOME);
  if (v.scene === SCENE.EIGHTH) return s.scene === SCENE.EIGHTH && s.cls === v.cls;
  return s.scene === v.scene && s.sceneCls === v.cls;
}
const openMonitors = (req: Req) => req.db.select('monitor_sessions', { org_id: req.orgId, ended_at: null }, { order: [['started_at', 'desc']] });
/** 學生目前所在的監看（沒結束、在本節課有效時數內） */
async function monitorFor(req: Req, s: Stu, rows?: Row[]) {
  rows ||= await openMonitors(req);
  const limit = num(req.cfg, '本節課有效時數') * 3600_000;
  return rows.find(r => req.now - Date.parse(r.started_at) < limit && inView(s, viewParse(r.view))) || null;
}
async function sessionRow(req: Req, id: unknown) {
  const [row] = await req.db.select('monitor_sessions', { org_id: req.orgId, id: String(id || '') });
  return row || fail('找不到這場課堂監看，請重新整理');
}

// ======================= 學生端 =======================
/** 停筆例外（老師 2026-12-20）：已通過這題所在的關卡，而且寫過這題、最近一次答對（沒看答案） */
async function exemptOf(req: Req, s: Stu, qid: string) {
  await req.needBank();
  await req.needQuestions([qid]);
  const q = req.bank.byId[qid];
  if (!q) return false;
  await req.progressOf([s.key]);
  if (req.statusMap(s.key, q.unit)[q.stage] !== ST.PASS) return false;
  const [last] = await req.db.select('attempt_items', { org_id: req.orgId, student_key: s.key, question_id: qid }, { order: [['id', 'desc']], limit: 1 });
  return !!last && last.is_correct && !last.peeked;
}
const canHelpRole = (req: Req, role: string) => req.isCoopRole(role) || req.isProxyRole(role);

/**
 * 學生每 10 秒問一次：課堂練習、停筆、自己的求助、要我幫忙的組員。
 * 作答中帶 attemptId＋answered：記下平板還在線上、寫到第幾題（changed＝題數有變才更新最後作答時間）。
 */
export async function classCheck(req: Req, me: Me, a: Row) {
  const s = me.student || fail('請先完成綁定');
  // 全班共用 3 秒內讀過的「有沒有課堂練習、監看」
  const [liveRow, mons] = await Promise.all([
    polled(req.ctx, 'live:' + req.orgId, 3_000, () => liveRowOf(req)), polled(req.ctx, 'mon:' + req.orgId, 3_000, () => openMonitors(req)),
  ]);
  const lr = await liveFor(req, s.key, liveRow);
  const live = lr ? { liveId: lr.id, unit: lr.unit } : null;
  const mon = await monitorFor(req, s, mons);
  if (!mon) return { live, monitor: null, pause: null, help: null, helpQueue: [] };   // 沒開監看不用記進度
  if (a.attemptId && !me.impersonating) {
    const patch: Row = { seen_at: req.iso };
    if (a.answered !== undefined) { patch.answered = Math.max(0, Math.round(Number(a.answered) || 0)); if (a.changed) patch.answered_at = req.iso; }
    await req.db.update('active_attempts', { org_id: req.orgId, id: String(a.attemptId), student_key: s.key }, patch);
  }
  const helps = await req.db.select('help_requests', { org_id: req.orgId, monitor_id: mon.id, resolved_at: null }, { order: [['at', 'asc']] });
  const mine = helps.find(h => h.student_key === s.key);
  let helpQueue: Row[] = [];
  if (s.gk && canHelpRole(req, s.role)) {
    const mates = req.groupMembers(s.gk).filter(m => m.key !== s.key);
    const theirs = helps.filter(h => mates.some(m => m.key === h.student_key));
    if (theirs.length) {
      await req.needBank();
      await req.progressOf([s.key]);
      helpQueue = theirs.filter(h => !h.stage || req.statusMap(s.key, h.unit)[h.stage as Stage] === ST.PASS).map(h => {
        const m = mates.find(x => x.key === h.student_key)!;
        return { id: h.id, name: m.name, seat: m.seat, stage: h.stage, stageName: stageName(h.stage), at: h.at };
      });
    }
  }
  const pause = mon.pause?.qid ? { at: mon.pause.at, qid: mon.pause.qid, exempt: await exemptOf(req, s, mon.pause.qid) } : null;
  return { live, monitor: { id: mon.id }, pause, help: mine ? { id: mine.id, at: mine.at } : null, helpQueue };
}

/** 停筆畫面的題目：和老師投影一樣的選項順序，不給答案 */
export async function classPauseQ(req: Req, me: Me) {
  const s = me.student || fail('請先完成綁定');
  const mon = await monitorFor(req, s);
  const qid = mon?.pause?.qid || fail('老師已經結束講解了');
  await req.needQuestions([qid]);
  const q = req.bank.byId[qid] || fail('題庫找不到這題');
  const options = q.form === 'single' ? q.options.map((o, i) => ({ letter: LETTERS[i], text: o.text, imgs: o.images })) : [];
  return {
    at: mon!.pause.at, qid, form: q.form, stem: q.form === 'cloze' ? clozeStem(q) : q.stem, src: srcLabel(q), stemImgs: q.stemImages,
    groupText: q.groupText, groupImgs: q.groupImages, options, exempt: await exemptOf(req, s, qid),
    images: await req.ctx.images([...q.stemImages, ...q.groupImages, ...options.flatMap(o => o.imgs)]),
  };
}

/** 🙋 我需要幫忙（cancel＝自己取消）：記下目前在寫的關卡，同組已過關的組長、助教才收得到 */
export async function classHelp(req: Req, me: Me, a: Row) {
  const s = me.student || fail('請先完成綁定');
  const mon = await monitorFor(req, s) || fail('老師目前沒有開啟課堂監看');
  const [open] = await req.db.select('help_requests', { org_id: req.orgId, monitor_id: mon.id, student_key: s.key, resolved_at: null });
  if (a.cancel) {
    if (open) await req.db.update('help_requests', { id: open.id }, { resolved_at: req.iso, resolved_by: '自己取消' });
    return { help: null };
  }
  if (open) return { help: { id: open.id, at: open.at } };
  const [act] = await req.db.select('active_attempts', { org_id: req.orgId, student_key: s.key, unit: mon.unit }, { order: [['created_at', 'desc']], limit: 1 });
  await req.progressOf([s.key]);
  const sm = req.statusMap(s.key, mon.unit);
  const stage = act?.stage || req.scoredStages(mon.unit).find(st => sm[st] !== ST.PASS) || '';
  const id = crypto.randomUUID();
  await req.db.insert('help_requests', [{ id, org_id: req.orgId, monitor_id: mon.id, student_key: s.key, unit: mon.unit, stage, at: req.iso }]);
  return { help: { id, at: req.iso } };
}

/** 求助「已處理」：老師，或同組已通過那一關的組長／準組長／助教 */
export async function helpResolve(req: Req, me: Me, a: Row) {
  const [h] = await req.db.select('help_requests', { org_id: req.orgId, id: String(a.id || '') });
  if (!h) fail('找不到這則求助');
  if (h.resolved_at) return { ok: true };
  let by: string;
  if (me.isTeacher) by = '老師（' + who(me) + '）';
  else {
    const s = me.student || fail('請先完成綁定');
    const mates = s.gk ? req.groupMembers(s.gk) : [];
    if (!mates.some(m => m.key === h.student_key) || h.student_key === s.key) fail('只能處理同組組員的求助');
    if (!canHelpRole(req, s.role)) fail('只有組長、準組長、助教可以處理組員的求助');
    await req.progressOf([s.key]);
    if (h.stage && req.statusMap(s.key, h.unit)[h.stage as Stage] !== ST.PASS) fail('你還沒通過「' + stageName(h.stage) + '」，這則求助請老師處理');
    by = s.name;
  }
  await req.db.update('help_requests', { id: h.id }, { resolved_at: req.iso, resolved_by: by });
  return { ok: true };
}

// ======================= 老師端 =======================
type State = 'doing' | 'pass' | 'fail' | 'coop' | 'idle';

/** 監看的完整狀態（每 10 秒讀一次；結束時存成課堂紀錄） */
async function stateOf(req: Req, row: Row) {
  const v = viewParse(row.view), unit = String(row.unit), since = String(row.started_at), sinceMs = Date.parse(since);
  await req.addUnits([unit]);   // 單元後來關閉了，課堂紀錄仍要看得到
  const stages = req.stagesOf(unit);
  const students = sortStudents(req, (await viewStudents(req, v)).filter(r => r.email), v);
  const keys = students.map(x => viewKey(x.r, v));
  await req.progressOf(keys);
  const [atts, acts, helps] = await Promise.all([
    req.db.select('quest_attempts', { org_id: req.orgId, unit, student_key: keys, at: { gte: since } }, { order: [['at', 'asc']] }),
    req.db.select('active_attempts', { org_id: req.orgId, unit, student_key: keys }),
    req.db.select('help_requests', { org_id: req.orgId, monitor_id: row.id }, { order: [['at', 'asc']] }),
  ]);
  const items = atts.length ? await req.db.select('attempt_items', { org_id: req.orgId, attempt_id: atts.map(x => x.id) }) : [];
  const stuckMin = num(req.cfg, '監看卡住分鐘'), guessSec = num(req.cfg, '監看亂猜秒數'), coopMin = num(req.cfg, '監看待共學分鐘');
  const at = (x: unknown) => (x ? Date.parse(String(x)) : 0);
  const spans = pauseSpans(row.pause, req.iso);

  // ---------- 每位學生 ----------
  const people: Row[] = students.map(({ r, g }) => {
    const key = viewKey(r, v), sm = req.statusMap(key, unit);
    const p = { key, name: String(r.name), seat: Number(viewSeat(r, v)) || 0, group: grouped(v) ? g.group : '', role: g.role, gk: g.gk };
    const mine = atts.filter(x => x.student_key === key);
    // 這節課有動過的卷才算作答中（之前留下沒交的卷不算，學生回來繼續寫就會更新）
    const act = acts.filter(x => x.student_key === key && Math.max(at(x.seen_at), at(x.created_at)) >= sinceMs)
      .sort((x, y) => Math.max(at(y.seen_at), at(y.created_at)) - Math.max(at(x.seen_at), at(x.created_at)))[0];
    let state: State, stage: string;
    const extra: Row = {};
    if (act) {
      state = 'doing'; stage = act.stage;
      const lastMove = Math.max(at(act.answered_at), at(act.created_at), sinceMs);
      Object.assign(extra, {
        answered: act.answered || 0, total: (act.question_ids || []).length, idle: minutes(req.now - lastMove - pausedMs(spans, lastMove, req.now)),   // 停筆聽講的時間不算
        // 剛開卷還沒回報第一次：從開卷時間算起，不要馬上報離線
        online: req.now - Math.max(at(act.seen_at), at(act.created_at)) < OFFLINE_MS, practice: isPractice(act.kind),
      });
    } else if (mine.length) {
      const last = mine[mine.length - 1];
      stage = last.stage;
      state = sm[stage as Stage] === ST.COOP ? 'coop' : last.passed ? 'pass' : 'fail';
      extra.score = last.score;
    } else {
      const goal = req.scoredStages(unit);   // 只練習的高層次不算在過關進度
      stage = goal.find(st => sm[st] !== ST.PASS) || goal[goal.length - 1] || '';
      state = goal.length && goal.every(st => sm[st] === ST.PASS) ? 'pass' : sm[stage as Stage] === ST.COOP ? 'coop' : 'idle';
    }
    const passedStages = stages.filter(st => sm[st] === ST.PASS).length;
    return { ...p, state, stage, passedStages, passedNow: new Set(mine.filter(x => !isPractice(x.kind) && x.status_after === ST.PASS).map(x => x.stage)).size, ...extra };
  });
  const byKey = Object.fromEntries(people.map(p => [p.key, p]));
  const who4 = (key: string) => { const p = byKey[key] || person(req, key, v); return { key, name: p.name, seat: p.seat, group: grouped(v) ? (p.group || '') : '' }; };

  // ---------- 關卡分布 ----------
  const stageDist = stages.map(st => ({
    stage: st, doing: people.filter(p => p.state === 'doing' && p.stage === st).length,
    passed: keys.filter(k => req.statusMap(k, unit)[st] === ST.PASS).length,
    passedNow: new Set(atts.filter(x => x.stage === st && !isPractice(x.kind) && x.status_after === ST.PASS).map(x => x.student_key)).size,
    coop: keys.filter(k => req.statusMap(k, unit)[st] === ST.COOP).length,
  }));

  // ---------- 錯題排行：依題目合併（不分卷），作答 3 人以上才上榜 ----------
  const byQ: Record<string, { qid: string; stage: string; total: number; wrong: number; students: Set<string> }> = {};
  items.forEach(d => {
    const x = (byQ[d.question_id] ||= { qid: d.question_id, stage: d.stage, total: 0, wrong: 0, students: new Set() });
    x.total++; x.students.add(d.student_key); if (!d.is_correct) x.wrong++;
  });
  const ranking = Object.values(byQ).filter(x => x.students.size >= 3 && x.wrong > 0 && req.bank.byId[x.qid]).map(x => {
    const q: Question = req.bank.byId[x.qid];
    return { qid: x.qid, stage: x.stage, total: x.total, wrong: x.wrong, people: x.students.size, rate: Math.round(x.wrong / x.total * 100),
      stem: noU(q.form === 'cloze' ? clozeStem(q) : q.stem).slice(0, 60), concept: req.conceptName(q.concept) };
  }).sort((p, q) => q.rate - p.rate || q.total - p.total).slice(0, 30);

  // ---------- 提醒 ----------
  const alerts: Row[] = [];
  helps.filter(h => !h.resolved_at).forEach(h => alerts.push({ type: 'help', id: h.id, at: h.at, ...who4(h.student_key), text: '需要幫忙' + (h.stage ? '（' + stageName(h.stage) + '）' : '') }));
  people.forEach(p => {
    if (p.state === 'doing') {
      if (!p.online) alerts.push({ type: 'offline', ...who4(p.key), text: '平板離線或離開作答頁（' + stageName(p.stage) + '，寫到 ' + p.answered + '/' + p.total + ' 題）' });
      else if (p.idle >= stuckMin) alerts.push({ type: 'stuck', ...who4(p.key), text: p.idle + ' 分鐘沒有作答（' + stageName(p.stage) + '，寫到 ' + p.answered + '/' + p.total + ' 題）' });
    }
  });
  const lastOf: Record<string, Row> = {};
  atts.filter(x => !isPractice(x.kind)).forEach(x => { lastOf[x.student_key + '|' + x.stage] = x; });
  Object.values(lastOf).forEach(x => {
    if (x.passed) return;
    if (x.duration_s != null && x.total && x.duration_s / x.total < guessSec)
      alerts.push({ type: 'guess', at: x.at, ...who4(x.student_key), text: stageName(x.stage) + ' 平均每題 ' + Math.round(x.duration_s / x.total) + ' 秒就交卷，' + x.score + ' 分' });
    if (x.attempt_no >= 2) alerts.push({ type: 'fail', at: x.at, ...who4(x.student_key), text: stageName(x.stage) + ' 第 ' + x.attempt_no + ' 次沒過（' + x.score + ' 分）' });
    if (x.status_after === ST.COOP && req.statusMap(x.student_key, unit)[x.stage as Stage] === ST.COOP && minutes(req.now - at(x.at)) >= coopMin)
      alerts.push({ type: 'coop', at: x.at, ...who4(x.student_key), text: stageName(x.stage) + ' 待共學 ' + minutes(req.now - at(x.at)) + ' 分鐘，還沒有人確認' });
  });
  const ORDER = ['help', 'stuck', 'offline', 'guess', 'fail', 'coop'];
  alerts.sort((p, q) => ORDER.indexOf(p.type) - ORDER.indexOf(q.type) || String(p.at || '').localeCompare(String(q.at || '')));

  // ---------- 小組 ----------
  const groups = grouped(v) ? Object.values(people.reduce((acc: Record<string, Row>, p) => {
    if (!p.gk) return acc;
    (acc[p.gk] ||= { gk: p.gk, group: p.group, label: gLabel(p.gk), members: [] }).members.push(p);
    return acc;
  }, {})).map((g: Row): Row => {
    const n = g.members.length * Math.max(1, stages.length);
    const done = g.members.reduce((s: number, m: Row) => s + m.passedStages, 0);
    return { ...g, rate: Math.round(done / n * 100), passedNow: g.members.reduce((s: number, m: Row) => s + m.passedNow, 0),
      members: g.members.map((m: Row) => ({ key: m.key, name: m.name, seat: m.seat, role: m.role, state: m.state, stage: m.stage })) };
  }).sort((p, q) => groupNum(p.group) - groupNum(q.group)) : [];

  const pq = row.pause?.qid ? req.bank.byId[row.pause.qid] : null;
  return {
    id: row.id, view: row.view, label: row.label, unit, unitName: req.unitName(unit), stages, startedAt: since, endedAt: row.ended_at || null,
    grouped: grouped(v), now: req.iso,
    pause: pq ? { qid: pq.id, at: row.pause.at, stem: noU(pq.form === 'cloze' ? clozeStem(pq) : pq.stem).slice(0, 40) } : null,
    students: people.map(p => { const { gk: _gk, ...rest } = p; return rest; }), stageDist, ranking, alerts, groups,
    helpTotal: helps.length,
  };
}

function summaryOf(st: Awaited<ReturnType<typeof stateOf>>) {
  const count: Record<string, number> = {};
  st.alerts.forEach(x => { count[x.type] = (count[x.type] || 0) + 1; });
  return {
    students: st.students.length, stageDist: st.stageDist, ranking: st.ranking.slice(0, 10), alerts: count, helpTotal: st.helpTotal,
    groups: st.groups.map(g => ({ group: g.group, label: g.label, rate: g.rate, passedNow: g.passedNow })),
    passedNow: st.students.reduce((s, p) => s + p.passedNow, 0),
  };
}

/** 監看頁打開時：班級、單元選單、進行中的監看、最近的課堂紀錄 */
export async function monitorHome(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const pv = await pickView(req, a.view);
  const views = pv.views.filter(x => x.key !== '全部');
  const view = pv.view === '全部' ? views[0]?.key || '' : pv.view;
  const v = viewParse(view);
  const units = req.unitsFor(v ? gradeOfCls(v.cls) : 0);
  const limit = num(req.cfg, '本節課有效時數') * 3600_000;
  const rows = await req.db.select('monitor_sessions', { org_id: req.orgId }, { order: [['started_at', 'desc']], limit: 60 });
  const open = rows.filter(r => !r.ended_at), ended = rows.filter(r => r.ended_at);
  const brief = (r: Row) => ({ id: r.id, view: r.view, label: r.label, unit: r.unit, unitName: req.unitName(r.unit), startedAt: r.started_at, endedAt: r.ended_at, by: r.created_by });
  return {
    views, view, units: units.map(u => req.unitOpt(u)), unit: units.includes(String(a.unit)) ? String(a.unit) : units[0] || '',
    open: open.map(r => ({ ...brief(r), stale: req.now - Date.parse(r.started_at) >= limit })),
    history: ended.map(r => ({ ...brief(r), summary: r.summary })),
  };
}

export async function monitorStart(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const pv = await pickView(req, a.view);
  if (!pv.v || pv.view !== String(a.view)) fail('請選一個班級');
  const unit = String(a.unit || '');
  if (!req.openFor(unit, gradeOfCls(pv.v!.cls))) fail('請選擇開放中的單元');
  // 同一個班只能有一場：之前沒按結束的先結束並存紀錄
  for (const old of await req.db.select('monitor_sessions', { org_id: req.orgId, view: pv.view, ended_at: null })) await endRow(req, old);
  const id = crypto.randomUUID();
  await req.db.insert('monitor_sessions', [{ id, org_id: req.orgId, view: pv.view, label: pv.label, unit, started_at: req.iso, created_by: who(me) }]);
  return stateOf(req, await sessionRow(req, id));
}

export async function monitorState(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const row = await sessionRow(req, a.id);
  if (row.ended_at) return { ...(await stateOf(req, row)), summary: row.summary };
  return stateOf(req, row);
}

async function endRow(req: Req, row: Row) {
  const st = await stateOf(req, row);
  await req.db.update('monitor_sessions', { id: row.id }, { ended_at: req.iso, pause: null, summary: summaryOf(st) });
  await req.db.update('help_requests', { monitor_id: row.id, resolved_at: null }, { resolved_at: req.iso, resolved_by: '下課自動結束' });
}
export async function monitorEnd(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const row = await sessionRow(req, a.id);
  if (!row.ended_at) await endRow(req, row);
  return monitorState(req, me, a);
}

/** 全班停筆看這題：qid 空白＝繼續作答 */
export async function monitorPause(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const row = await sessionRow(req, a.id);
  if (row.ended_at) fail('這場監看已經結束了');
  const qid = String(a.qid || '');
  if (qid && !req.bank.byId[qid]) fail('題庫找不到 ' + qid);
  await req.db.update('monitor_sessions', { id: row.id }, { pause: { ...(qid ? { qid, at: req.iso } : {}), done: pauseSpans(row.pause, req.iso) } });
  return { pause: qid ? { qid, at: req.iso } : null };
}

/** 課堂紀錄（已結束的監看） */
export async function monitorDelete(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const row = await sessionRow(req, a.id);
  if (!row.ended_at) fail('進行中的監看請先按「結束監看」');
  await req.db.delete('monitor_sessions', { id: row.id });
  return { ok: true };
}

