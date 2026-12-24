// 學生端 API：加入場次、讀狀態、拿題目、作答、提示、接線關回報。
// 計時、計分、進度都以伺服器的 escape_teams 為準；題目正解不送到平板，答對後才給詳解。
import { DuplicateError, type Row } from '../_shared/db.ts';
import type { Question } from '../_shared/core/index.ts';
import { type Me, type Req, fail, playerOf } from './context.ts';
import {
  type LevelDef, type SessionLevel, type Tour, circuitPoints, drawLevel, gradeInput, inputSpec, isSimLevel, letterAt, normCode, optionPerm, physicalPoints, quizPoints, resolveLevel, withKings,
} from './levels.ts';

/** tour＝台南篇／世界篇（舊場次沒設定＝台南篇）；king＝府城科學趣每站加「關卡王」在地情境題（沒設定＝開） */
export interface Settings { minutes: number; penalty: number; cooldown: number; input: boolean; reason: boolean; king: boolean; tour: Tour }
export const DEFAULT_SETTINGS: Settings = { minutes: 30, penalty: 30, cooldown: 0, input: false, reason: false, king: true, tour: 'tainan' };
export function normSettings(s: Row = {}): Settings {
  const n = (v: unknown, d: number, lo: number, hi: number) => { const x = Number(v); return isNaN(x) ? d : Math.max(lo, Math.min(hi, Math.round(x))); };
  return {
    minutes: n(s.minutes, 30, 1, 240), penalty: n(s.penalty, 30, 0, 600), cooldown: n(s.cooldown, 0, 0, 120),
    input: s.input === true || s.input === 1 || s.input === '1', reason: s.reason === true || s.reason === 1 || s.reason === '1',
    king: !(s.king === false || s.king === 0 || s.king === '0'),
    tour: s.tour === 'world' ? 'world' : 'tainan',
  };
}
export const REASON_MIN = 8;

/** 場次的關卡（含自動加上的關卡王）；學生端與教師端進度都用這個，關卡索引 li 才會一致 */
export const sessionLevels = (s: Row): LevelDef[] =>
  withKings(((s.levels || []) as SessionLevel[]).map(resolveLevel).filter((l): l is LevelDef => !!l), normSettings(s.settings).king);

async function sessionByCode(req: Req, code: string) {
  const c = String(code || '').trim();
  if (!c) fail('請輸入場次代碼');
  const [s] = await req.db.select('escape_sessions', { org_id: req.orgId, code: c });
  if (!s) fail('找不到場次「' + c + '」，請確認代碼');
  return s!;
}

const timeLeft = (req: Req, t: Row) => Math.max(0, Math.round((Date.parse(t.ends_at) - req.now) / 1000));

async function logEv(req: Req, t: Row, who: string, event: string, d: Row = {}) {
  await req.db.insert('escape_events', [{
    org_id: req.orgId, session_id: t.session_id, team_id: t.id, student_key: who, at: req.iso, event,
    level: d.level ?? '', qid: d.qid ?? '', tag: d.tag ?? '', answer: String(d.answer ?? '').slice(0, 300),
    correct: d.correct ?? null, reason: String(d.reason ?? '').slice(0, 500), time_left: timeLeft(req, t), score: t.score,
  }]);
}

async function saveTeam(req: Req, t: Row, patch: Row) {
  Object.assign(t, patch, { updated_at: req.iso });
  await req.db.update('escape_teams', { id: t.id }, { ...patch, updated_at: req.iso });
}

/** 時間到了就結束這隊（每次讀隊伍都檢查） */
async function checkTimeout(req: Req, t: Row, who: string) {
  if (t.status === 'playing' && Date.parse(t.ends_at) <= req.now) {
    await saveTeam(req, t, { status: 'timeout' });
    await logEv(req, t, who, 'timeout');
  }
}

/** 已破關後老師又加關卡：時間還沒到就讓這隊繼續玩新加的關卡 */
async function reopenIfMore(req: Req, t: Row, levels: LevelDef[]) {
  if (t.status === 'finish' && t.li < levels.length && Date.parse(t.ends_at) > req.now) await saveTeam(req, t, { status: 'playing', qi: 0 });
}

/** 這隊各題目關的題目（開始時抽好；之後老師加關卡就補抽） */
async function ensureQuestions(req: Req, t: Row, levels: LevelDef[]) {
  const qs: Record<string, string[]> = { ...(t.questions || {}) }, perms: Record<string, number[]> = { ...(t.perms || {}) };
  let changed = false;
  const bank = await req.bank();
  for (const L of levels) {
    if (L.type !== 'quiz' || qs[L.id]?.length) continue;
    const picked = L.fixed ? L.fixed.map(id => bank.byId[id]).filter(Boolean) : drawLevel(bank.list, L, Object.values(qs).flat().map(id => bank.byId[id]).filter(Boolean));
    if (!picked.length) fail('「' + L.title + '」在題庫裡找不到可用的題目，請老師檢查這關的單元與關卡設定');
    qs[L.id] = picked.map(q => q.id);
    picked.forEach(q => { if (q.form === 'single') perms[q.id] = optionPerm(q); });
    changed = true;
  }
  if (changed) await saveTeam(req, t, { questions: qs, perms });
}

/** 目前這關要做幾題／幾個任務 */
const levelSize = (t: Row, L: LevelDef) => (L.type === 'quiz' ? (t.questions?.[L.id] || []).length : L.type === 'physical' ? 1 : (L.tasks || []).length);

/** 公開的關卡資訊（碎片只給已取得的） */
function levelInfo(L: LevelDef, t: Row, i: number) {
  return {
    id: L.id, type: L.type, chapter: L.chapter, region: L.region, title: L.title, npc: L.npc, loc: L.loc || '', king: !!L.king,
    size: levelSize(t, L), tasks: isSimLevel(L.type) ? L.tasks : undefined, fragment: i < t.li ? L.fragment : undefined,
    // 實體關只給說明與格式，密碼（answer）不送到平板
    steps: L.type === 'physical' ? L.steps || '' : undefined, format: L.type === 'physical' ? L.format || '' : undefined,
  };
}

/** 結束時間：時間到＝ends_at；破關＝finish 事件的時間（結果頁的用時要停在這一刻，不能跟著現在走） */
async function endedAtOf(req: Req, t: Row): Promise<number | null> {
  if (t.status === 'playing') return null;
  if (t.status === 'timeout') return Date.parse(t.ends_at);
  const [e] = await req.db.select('escape_events', { team_id: t.id, event: 'finish' }, { order: [['at', 'desc']], limit: 1 });
  return new Date(e ? e.at : t.updated_at).getTime();
}

function stateOf(req: Req, s: Row, t: Row, endedAt: number | null = null) {
  const levels = sessionLevels(s);
  return {
    session: { code: s.code, title: s.title, settings: normSettings(s.settings), open: s.status === 'open' },
    team: {
      id: t.id, name: t.name, mode: t.mode, status: t.status, li: t.li, qi: t.qi, score: t.score, frags: t.frags || [],
      endsAt: Date.parse(t.ends_at), timeLeft: timeLeft(req, t), hinted: t.hinted || [], endedAt, avatar: t.avatar || '',
    },
    levels: levels.map((L, i) => levelInfo(L, t, i)),
    now: req.now,
  };
}

async function teamOf(req: Req, me: Me, teamId: string) {
  const p = playerOf(me);
  const [t] = await req.db.select('escape_teams', { id: String(teamId || ''), org_id: req.orgId });
  if (!t) fail('找不到這一隊，請重新加入場次');
  if (!(t!.members || []).includes(p.key) && !me.isTeacher) fail('你不在這一隊，請重新加入場次');
  const [s] = await req.db.select('escape_sessions', { id: t!.session_id });
  const levels = sessionLevels(s!);
  await reopenIfMore(req, t!, levels);
  await checkTimeout(req, t!, p.key);
  return { t: t!, s: s!, p, levels };
}

// ---------- 加入、讀狀態 ----------
/** args：code 場次代碼、mode group／solo、team 組別名稱（小組模式） */
export async function join(req: Req, me: Me, a: Row) {
  const p = playerOf(me);
  const s = await sessionByCode(req, a.code);
  if (s.status !== 'open') fail('這個場次已經結束');
  if (s.cls && p.cls && s.cls !== p.cls && !me.isTeacher) fail('這個場次是 ' + s.cls + ' 班的');
  const mode = a.mode === 'solo' ? 'solo' : 'group';
  const name = mode === 'solo' ? [p.cls, p.seat && p.seat + '號', p.name].filter(Boolean).join(' ') : String(a.team || '').trim().slice(0, 20);
  if (!name) fail('請填組別名稱');
  const levels = sessionLevels(s);
  if (!levels.length) fail('這個場次還沒有設定關卡');
  let [t] = await req.db.select('escape_teams', { session_id: s.id, name });
  let resumed = !!t;
  if (!t) {
    const st = normSettings(s.settings);
    try {
      await req.db.insert('escape_teams', [{
        org_id: req.orgId, session_id: s.id, name, mode, cls: p.cls, members: [p.key],
        ends_at: new Date(req.now + st.minutes * 60_000).toISOString(), started_at: req.iso, updated_at: req.iso,
      }]);
    } catch (e) { if (!(e instanceof DuplicateError)) throw e; resumed = true; }   // 同組另一台平板剛好同時建立
    [t] = await req.db.select('escape_teams', { session_id: s.id, name });
    if (!resumed) await logEv(req, t, p.key, 'start');
  }
  if (!(t.members || []).includes(p.key)) await saveTeam(req, t, { members: [...(t.members || []), p.key] });
  await reopenIfMore(req, t, levels);
  await checkTimeout(req, t, p.key);
  if (t.status === 'playing') await ensureQuestions(req, t, levels);
  return { ...stateOf(req, s, t, await endedAtOf(req, t)), resumed };
}

export async function state(req: Req, me: Me, a: Row) {
  const { t, s, levels } = await teamOf(req, me, a.teamId);
  if (t.status === 'playing') await ensureQuestions(req, t, levels);
  return stateOf(req, s, t, await endedAtOf(req, t));
}

/** 府城科學趣的角色（和學生端 map.js 的 AVATARS 對應）；同組任一台平板選了就全隊共用，之後可以再換 */
export const AVATARS = ['spoonbill', 'salt', 'caltrop', 'lighthouse', 'mango', 'milkfish'] as const;
/** args：teamId、avatar */
export async function setAvatar(req: Req, me: Me, a: Row) {
  const { t } = await teamOf(req, me, a.teamId);
  const avatar = String(a.avatar || '');
  if (!(AVATARS as readonly string[]).includes(avatar)) fail('沒有這個角色');
  await saveTeam(req, t, { avatar });
  return { avatar };
}

// ---------- 題目關 ----------
function currentQuiz(t: Row, levels: LevelDef[]) {
  if (t.status !== 'playing') fail(t.status === 'timeout' ? '時間到了' : '已經完成所有關卡');
  const L = levels[t.li];
  if (!L || L.type !== 'quiz') fail('目前不是題目關');
  const qid = (t.questions?.[L!.id] || [])[t.qi];
  if (!qid) fail('這一關的題目已經做完');
  return { L: L!, qid: qid as string };
}

async function urls(req: Req, names: string[]): Promise<Record<string, string>> {
  return names.length ? req.ctx.images(names) : {};
}

/** 目前這題：題幹、打亂後的選項（或輸入制）、圖片短期網址；不含正解 */
export async function question(req: Req, me: Me, a: Row) {
  const { t, s, levels } = await teamOf(req, me, a.teamId);
  const { L, qid } = currentQuiz(t, levels);
  const bank = await req.bank();
  const q = bank.byId[qid];
  if (!q) fail('這題已經從題庫移除，請老師重設這一隊');
  const st = normSettings(s.settings);
  const spec = inputSpec(q!, st.input);
  const perm: number[] = t.perms?.[qid] || [];
  const imgs = [...q!.stemImages, ...(spec ? [] : perm.flatMap(i => q!.options[i]?.images || []))];
  const u = await urls(req, imgs);
  return {
    level: L.id, qi: t.qi, total: levelSize(t, L), qid, tag: bank.concepts[q!.concept] || '',
    stem: q!.stem, stemImages: q!.stemImages.map(n => u[n]).filter(Boolean),
    options: spec ? null : perm.map(i => ({ text: q!.options[i]?.text || '', images: (q!.options[i]?.images || []).map(n => u[n]).filter(Boolean) })),
    input: spec ? { unit: spec.unit } : null,
    hinted: (t.hinted || []).includes(qid),
  };
}

function checkReason(st: Settings, reason: unknown) {
  const r = String(reason ?? '').trim();
  if (st.reason && r.length < REASON_MIN) fail('理由至少要 ' + REASON_MIN + ' 個字');
  return r;
}

/** 過了一關或一題後往下走；全部過完就結束 */
async function advance(req: Req, t: Row, levels: LevelDef[], who: string, L: LevelDef, gained: number) {
  const patch: Row = { qi: t.qi + 1, score: t.score + gained };
  let cleared: { fragment: string } | null = null;
  if (patch.qi >= levelSize(t, L)) {
    patch.qi = 0; patch.li = t.li + 1; patch.frags = L.fragment ? [...(t.frags || []), L.fragment] : t.frags || [];   // 關卡王沒有碎片
    cleared = { fragment: L.fragment };
  }
  if (cleared && patch.li >= levels.length) patch.status = 'finish';
  await saveTeam(req, t, patch);
  if (cleared) await logEv(req, t, who, 'levelClear', { level: L.id });
  if (t.status === 'finish') await logEv(req, t, who, 'finish');
  return cleared;
}

async function wrongOnce(req: Req, t: Row, id: string, penalty: number) {
  const wrong = { ...(t.wrong || {}), [id]: ((t.wrong || {})[id] || 0) + 1 };
  await saveTeam(req, t, { wrong, ends_at: new Date(Date.parse(t.ends_at) - penalty * 1000).toISOString() });
}

/** args：teamId、qid（防止兩台平板對不同題）、answer（單選＝畫面位置 0～3；輸入制＝數值字串）、reason */
export async function answer(req: Req, me: Me, a: Row) {
  const { t, s, p, levels } = await teamOf(req, me, a.teamId);
  const { L, qid } = currentQuiz(t, levels);
  if (a.qid && a.qid !== qid) fail('這題已經有隊友答過了，請重新整理');
  const st = normSettings(s.settings);
  const reason = checkReason(st, a.reason);
  const bank = await req.bank();
  const q: Question = bank.byId[qid];
  if (!q) fail('這題已經從題庫移除，請老師重設這一隊');
  const spec = inputSpec(q, st.input);
  let ok: boolean, given: string;
  if (spec) {
    const g = gradeInput(spec, a.answer);
    if (g.given === '' || isNaN(parseFloat(g.given))) fail('請輸入數值');
    ok = g.ok; given = g.given + (spec.unit ? ' ' + spec.unit : '');
  } else {
    const letter = letterAt(t.perms?.[qid] || [], a.answer);
    if (!letter) fail('請先選一個選項');
    ok = letter === q.answer.trim();
    const oi = 'ABCD'.indexOf(letter);
    given = letter + '. ' + (q.options[oi]?.text || '（圖片選項）');
  }
  const tag = bank.concepts[q.concept] || '';
  await logEv(req, t, p.key, 'attempt', { level: L.id, qid, tag, answer: given, correct: ok, reason });
  if (!ok) {
    await wrongOnce(req, t, qid, st.penalty);
    const oi = spec ? -1 : 'ABCD'.indexOf(letterAt(t.perms?.[qid] || [], a.answer));
    return { correct: false, penalty: st.penalty, cooldown: st.cooldown, endsAt: Date.parse(t.ends_at), misconception: oi >= 0 ? q.options[oi]?.misconception || '' : '' };
  }
  const gained = quizPoints((t.wrong || {})[qid] || 0);
  const cleared = await advance(req, t, levels, p.key, L, gained);
  const u = await urls(req, q.explanationImages);
  return {
    correct: true, gained, score: t.score, explanation: q.explanation, explanationImages: q.explanationImages.map(n => u[n]).filter(Boolean),
    cleared, status: t.status, li: t.li, qi: t.qi,
  };
}

/** 提示：第一次看扣一半的時間。題目關＝觀念名稱＋刪去一個錯的選項；接線關的提示文字在學生端；實體關＝老師設定的提示 */
export async function hint(req: Req, me: Me, a: Row) {
  const { t, s, p, levels } = await teamOf(req, me, a.teamId);
  if (t.status !== 'playing') fail('遊戲已經結束');
  const L = levels[t.li];
  if (!L) fail('目前沒有關卡');
  const id = L!.type === 'quiz' ? (t.questions?.[L!.id] || [])[t.qi] : L!.type === 'physical' ? L!.id : L!.tasks?.[t.qi]?.id;
  if (!id) fail('目前沒有題目');
  const st = normSettings(s.settings);
  if (!(t.hinted || []).includes(id)) {
    await saveTeam(req, t, { hinted: [...(t.hinted || []), id], ends_at: new Date(Date.parse(t.ends_at) - Math.round(st.penalty / 2) * 1000).toISOString() });
    await logEv(req, t, p.key, 'hint', { level: L!.id, qid: id });
  }
  const out: Row = { endsAt: Date.parse(t.ends_at), text: '' };
  if (L!.type === 'physical') out.text = L!.hint || '仔細看任務卡，或請老師給一點線索。';
  if (L!.type === 'quiz') {
    const bank = await req.bank();
    const q = bank.byId[id!];
    const tag = q ? bank.concepts[q.concept] : '';
    out.text = tag ? '這題考的觀念是「' + tag + '」。' : '回想課本上這個單元的重點。';
    if (q && !inputSpec(q, normSettings(s.settings).input)) {
      const perm: number[] = t.perms?.[id!] || [];
      const right = 'ABCD'.indexOf(q.answer.trim());
      // 固定刪掉同一個錯誤選項（依題號挑，重看提示不會換）
      const wrongPos = perm.map((oi, pos) => (oi !== right ? pos : -1)).filter(x => x >= 0);
      if (wrongPos.length > 1) {
        const k = [...id!].reduce((n, c) => n + c.charCodeAt(0), 0) % wrongPos.length;
        out.remove = wrongPos[k];
        out.text += '（' + 'ABCD'[wrongPos[k]] + '）一定不對。';
      }
    }
  }
  return out;
}

// ---------- 接線關、光路關（學生端模擬器判定，伺服器記錄與計分） ----------
/** args：teamId、taskId、correct、answer（導線清單）、reason */
export async function circuit(req: Req, me: Me, a: Row) {
  const { t, s, p, levels } = await teamOf(req, me, a.teamId);
  if (t.status !== 'playing') fail(t.status === 'timeout' ? '時間到了' : '已經完成所有關卡');
  const L = levels[t.li];
  if (!L || !isSimLevel(L.type)) fail('目前不是接線關或光路關');
  const task = L!.tasks![t.qi];
  if (!task || task.id !== a.taskId) fail('這個任務已經有隊友完成了，請重新整理');
  const st = normSettings(s.settings);
  const reason = checkReason(st, a.reason);
  const ok = a.correct === true;
  await logEv(req, t, p.key, 'attempt', { level: L!.id, qid: task.id, tag: task.tag, answer: a.answer, correct: ok, reason });
  if (!ok) {
    await wrongOnce(req, t, task.id, st.penalty);
    return { correct: false, penalty: st.penalty, cooldown: st.cooldown, endsAt: Date.parse(t.ends_at) };
  }
  const gained = circuitPoints((t.wrong || {})[task.id] || 0);
  const cleared = await advance(req, t, levels, p.key, L!, gained);
  return { correct: true, gained, score: t.score, cleared, status: t.status, li: t.li, qi: t.qi };
}

// ---------- 實體關（學生輸入道具上得到的密碼，伺服器比對） ----------
/** args：teamId、levelId（防止兩台平板對不同關）、answer（密碼）、reason */
export async function physical(req: Req, me: Me, a: Row) {
  const { t, s, p, levels } = await teamOf(req, me, a.teamId);
  if (t.status !== 'playing') fail(t.status === 'timeout' ? '時間到了' : '已經完成所有關卡');
  const L = levels[t.li];
  if (!L || L.type !== 'physical') fail('目前不是實體關');
  if (a.levelId && a.levelId !== L!.id) fail('這一關已經有隊友完成了，請重新整理');
  if (!normCode(L!.answer)) fail('老師還沒設定這一關的密碼，請找老師');
  const given = normCode(a.answer);
  if (!given) fail('請輸入密碼');
  const st = normSettings(s.settings);
  const reason = checkReason(st, a.reason);
  const ok = given === normCode(L!.answer);
  await logEv(req, t, p.key, 'attempt', { level: L!.id, qid: L!.id, tag: L!.title, answer: String(a.answer ?? '').trim(), correct: ok, reason });
  if (!ok) {
    await wrongOnce(req, t, L!.id, st.penalty);
    return { correct: false, penalty: st.penalty, cooldown: st.cooldown, endsAt: Date.parse(t.ends_at) };
  }
  const gained = physicalPoints((t.wrong || {})[L!.id] || 0);
  const cleared = await advance(req, t, levels, p.key, L!, gained);
  return { correct: true, gained, score: t.score, cleared, status: t.status, li: t.li, qi: t.qi };
}
