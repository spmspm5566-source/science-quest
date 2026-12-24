// 教師端 API：關卡庫、場次 CRUD、即時進度與錯題分析、重設隊伍。
import type { Row } from '../_shared/db.ts';
import { LETTERS } from '../_shared/core/index.ts';
import { type Me, type Req, fail, requireTeacher } from './context.ts';
import { CATALOG, TOURS, type SessionLevel, catalogById, escapeOK, levelPool, normCode, resolveLevel, tourOf } from './levels.ts';
import { DEFAULT_SETTINGS, normSettings, sessionLevels } from './play.ts';

/** 關卡庫＋各單元可用題數（L1～L5），給老師設定場次用 */
export async function catalog(req: Req, me: Me) {
  requireTeacher(me);
  const bank = await req.bank();
  const count: Record<string, Record<string, number>> = {};
  // 只算初學單元的 L1～L5（大單元複習的 R 關不給密室用）
  bank.list.forEach(q => { if (escapeOK(q) && /^L[1-5]$/.test(q.stage)) { const c = (count[q.unit] ||= {}); c[q.stage] = (c[q.stage] || 0) + 1; } });
  const classes = [...new Set(req.roster.map(r => String(r.cls)))].sort();
  return {
    // 限定觀念的關卡（例：潮汐）另外給各能力層級的可用題數
    levels: CATALOG.map(L => (L.concepts ? {
      ...L, counts: Object.fromEntries(['L1', 'L2', 'L3', 'L4', 'L5'].map(st => [st, levelPool(bank.list, { ...L, stages: [st] }).length])),
      scope: L.concepts.map(c => bank.concepts[c] || c).join('、'),
    } : L)),
    units: bank.units.filter(u => count[u.code]).map(u => ({ code: u.code, name: u.display_name || u.name, counts: count[u.code] })),
    classes, defaults: DEFAULT_SETTINGS, tours: TOURS,
  };
}

function sessionOut(s: Row) {
  return { id: s.id, code: s.code, title: s.title, cls: s.cls, status: s.status, settings: normSettings(s.settings), levels: s.levels, owner: s.owner_email, createdAt: s.created_at };
}

export async function listSessions(req: Req, me: Me) {
  requireTeacher(me);
  const ss = await req.db.select('escape_sessions', { org_id: req.orgId }, { order: [['created_at', 'desc']], limit: 100 });
  return ss.map(sessionOut);
}

function cleanLevels(raw: unknown): SessionLevel[] {
  if (!Array.isArray(raw) || !raw.length) fail('請至少選一個關卡');
  const out = (raw as Row[]).map(l => {
    const d = catalogById[String(l?.id)];
    if (!d) fail('不認得的關卡：' + l?.id);
    const s: SessionLevel = { id: d!.id };
    if (l.fragment !== undefined && String(l.fragment).trim() !== '') s.fragment = String(l.fragment).trim().slice(0, 6);
    if (d!.type === 'quiz') {
      if (Array.isArray(l.units) && l.units.length) s.units = l.units.map(String);
      if (Array.isArray(l.stages) && l.stages.length) s.stages = l.stages.map(String).filter((x: string) => /^L[1-5]$/.test(x));
      if (l.n !== undefined && l.n !== '') s.n = Number(l.n);
    }
    if (d!.type === 'physical') {
      const txt = (k: 'answer' | 'steps' | 'format' | 'hint', max: number) => { const v = String(l[k] ?? '').trim(); if (v) s[k] = v.slice(0, max); };
      txt('answer', 30); txt('steps', 300); txt('format', 60); txt('hint', 200);
    }
    return s;
  });
  return out;
}

/** 新增或修改場次。args.session：{ id?, code, title, cls, settings, levels } */
export async function saveSession(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const x = (a.session || {}) as Row;
  const code = String(x.code || '').trim();
  if (!/^[\w-]{2,20}$/.test(code)) fail('場次代碼要 2～20 個英數字或「-」');
  const levels = cleanLevels(x.levels);
  // 一個場次只用一篇：兩篇的地圖不同，不能混在一起
  const settings = normSettings(x.settings);
  for (const l of levels) {
    const L = catalogById[l.id];
    if (tourOf(L) !== settings.tour) fail('「' + L.title + '」不是' + TOURS.find(t => t.id === settings.tour)!.name + '的關卡');
  }
  // 題目關要抽得到題目
  const bank = await req.bank();
  for (const l of levels) {
    const L = resolveLevel(l)!;
    if (L.type === 'quiz') {
      const n = levelPool(bank.list, L).length;
      if (!n) fail('「' + L.title + '」選的單元與關卡沒有可用的題目');
      if (n < L.n!) fail('「' + L.title + '」只有 ' + n + ' 題可用，題數請設在 ' + n + ' 以內');
    }
    if (L.type === 'physical' && !normCode(L.answer)) fail('「' + L.title + '」是實體關，請填這次道具的密碼');
  }
  const row = {
    org_id: req.orgId, code, title: String(x.title || '').trim().slice(0, 60), cls: String(x.cls || '').trim(),
    settings, levels, updated_at: req.iso,
  };
  const [dup] = await req.db.select('escape_sessions', { org_id: req.orgId, code });
  if (x.id) {
    const [old] = await req.db.select('escape_sessions', { id: x.id, org_id: req.orgId });
    if (!old) fail('找不到這個場次');
    if (dup && dup.id !== x.id) fail('場次代碼「' + code + '」已經用過了');
    await req.db.update('escape_sessions', { id: x.id }, row);
    return x.id;
  }
  if (dup) fail('場次代碼「' + code + '」已經用過了');
  await req.db.insert('escape_sessions', [{ ...row, owner_email: me.email, status: 'open', created_at: req.iso }]);
  const [s] = await req.db.select('escape_sessions', { org_id: req.orgId, code });
  return s.id;
}

async function mySession(req: Req, id: unknown) {
  const [s] = await req.db.select('escape_sessions', { id: String(id || ''), org_id: req.orgId });
  if (!s) fail('找不到這個場次');
  return s!;
}

export async function setSessionStatus(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  await mySession(req, a.id);
  if (!['open', 'closed'].includes(a.status)) fail('狀態不正確');
  await req.db.update('escape_sessions', { id: a.id }, { status: a.status, updated_at: req.iso });
  return true;
}

export async function deleteSession(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  await mySession(req, a.id);
  await req.db.delete('escape_sessions', { id: a.id });   // 隊伍、紀錄跟著刪（on delete cascade）
  return true;
}

/** 重設一隊（例如組名打錯、題目被停用）：刪掉隊伍與紀錄，學生重新加入 */
export async function resetTeam(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const [t] = await req.db.select('escape_teams', { id: String(a.teamId || ''), org_id: req.orgId });
  if (!t) fail('找不到這一隊');
  await req.db.delete('escape_teams', { id: t!.id });
  return true;
}

/** 即時進度＋錯題分析（每 5 秒輪詢）。args.id＝場次 id */
export async function progress(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const s = await mySession(req, a.id);
  const [teams, evs] = await Promise.all([
    req.db.select('escape_teams', { session_id: s.id }),
    req.db.select('escape_events', { session_id: s.id }, { order: [['at', 'asc']] }),
  ]);
  const levels = sessionLevels(s);
  const bank = await req.bank();
  const nameOf = (key: string) => req.studentByKey(key)?.name || (key.startsWith('T:') ? '老師' : '');
  const per: Record<string, { attempts: number; wrong: number; hints: number }> = {};
  const qs: Record<string, Row> = {};
  for (const e of evs) {
    const g = (per[e.team_id] ||= { attempts: 0, wrong: 0, hints: 0 });
    if (e.event === 'hint') g.hints++;
    if (e.event !== 'attempt') continue;
    g.attempts++; if (!e.correct) g.wrong++;
    const q = (qs[e.qid] ||= { qid: e.qid, tag: e.tag, level: e.level, attempts: 0, wrong: 0, answers: {} as Record<string, number>, reasons: [] as Row[] });
    q.attempts++;
    const team = teams.find(t => t.id === e.team_id);
    if (!e.correct) { q.wrong++; const k = String(e.answer).slice(0, 60); q.answers[k] = (q.answers[k] || 0) + 1; }
    if (e.reason) q.reasons.push({ team: team?.name || '', ok: !!e.correct, text: e.reason });
  }
  // 老師看得到題目與正解（課後檢討用）
  Object.values(qs).forEach(q => {
    const PL = levels.find(L => L?.type === 'physical' && L.id === q.qid);
    if (PL) { q.stem = '實體關：' + PL.title + (PL.steps ? '（' + PL.steps + '）' : ''); q.right = PL.answer || ''; return; }
    const b = bank.byId[q.qid];
    if (!b) return;
    q.stem = b.stem; q.unit = b.unit;
    const ai = (LETTERS as readonly string[]).indexOf(b.answer.trim());
    q.right = b.form === 'numeric' ? b.answer : ai >= 0 ? b.answer + '. ' + (b.options[ai]?.text || '（圖片選項）') : b.answer;
  });
  return {
    session: sessionOut(s),
    levels: levels.map(L => ({ id: L.id, title: L.title, type: L.type, region: L.region, loc: L.loc || '', king: !!L.king })),
    teams: teams.map(t => ({
      id: t.id, name: t.name, cls: t.cls, mode: t.mode, status: t.status, li: t.li, qi: t.qi, score: t.score, frags: t.frags || [], avatar: t.avatar || '',
      level: levels[t.li]?.title || '', cleared: t.li, timeLeft: t.status === 'playing' ? Math.max(0, Math.round((Date.parse(t.ends_at) - req.now) / 1000)) : null,
      members: (t.members || []).map(nameOf).filter(Boolean), ...(per[t.id] || { attempts: 0, wrong: 0, hints: 0 }),
    })),
    questions: Object.values(qs),
    now: req.now,
  };
}
