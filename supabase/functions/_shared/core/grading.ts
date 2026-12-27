// 計分、過關狀態、採計分數、平時成績（舊版 gradeSubmit_、statusMap_、stageGrade_、unitGrade_）
import type { Attempt, Kind, Question, Stage, Status } from './types.ts';
import { LETTERS, RECITE, ST, STAGE_NAMES, STAGES, isPractice } from './types.ts';
import { clozeAnswers, clozeCorrect } from './cloze.ts';

// ---------- 關卡狀態 ----------
/** 各關狀態：有進度紀錄用紀錄，否則第一關或前一關已過關＝可作答，其餘未解鎖 */
export function statusMap(stages: Stage[], progress: Partial<Record<Stage, Status>>): Partial<Record<Stage, Status>> {
  const out: Partial<Record<Stage, Status>> = {};
  stages.forEach((s, i) => {
    if (progress[s]) out[s] = progress[s];
    else if (i === 0 || out[stages[i - 1]] === ST.PASS) out[s] = ST.READY;
    else out[s] = ST.LOCKED;
  });
  return out;
}
export const CAN_START: Status[] = [ST.READY, ST.RETRY, ST.SOLO];

/**
 * 交卷後的狀態。第一次沒過→可再作答（自己看詳解再作答）；之後再沒過→待共學；
 * 分數太低（low，預設低於 60 分，多半是亂猜）→第一次就待共學，組長或老師確認後才能再作答（老師 2026-12-25）；
 * 背誦、第八節也適用這條（老師 2026-12-25），其餘照舊：60 分以上沒過一律可再作答、不共學；及格但被協助→待獨立作答。
 */
export function nextStatus(o: { kind: Kind; passed: boolean; mode: 'solo' | 'helped' | 'practice'; priorFails: number; eighth: boolean; low?: boolean; current?: Status; stage?: string }): Status | '' {
  if (o.kind === 'review') return '';
  if (o.kind === 'prep') return o.current ?? '';
  if (isPractice(o.kind)) return ST.PASS;
  if (o.passed) return o.mode === 'solo' ? ST.PASS : ST.SOLO;
  if (o.low) return ST.COOP;
  // L0 背誦、第八節：不到及格但沒有低於共學門檻，直接補考（老師 2026-12-16）
  if (o.eighth || o.stage === RECITE) return ST.RETRY;
  return o.priorFails === 0 ? ST.RETRY : ST.COOP;
}

// ---------- 單題計分 ----------
export interface Graded { correct: boolean; given: string; givenText: string; rightText: string; misconception: string }

/** raw：單選＝畫面上的位置 0～3；數字＝字串；詞庫＝各格選的詞 */
export function gradeOne(q: Question, raw: unknown, perm: number[] = []): Graded {
  if (q.form === 'numeric') {
    const given = raw == null ? '' : String(raw).trim();
    const x = parseFloat(given.replace(/[，,]/g, ''));
    const ok = given !== '' && !isNaN(x) && Math.abs(x - Number(q.answer)) <= (q.tolerance || 0) + 1e-9;
    return { correct: ok, given, givenText: given || '（未作答）', rightText: q.answer, misconception: '' };
  }
  if (q.form === 'word_bank') {
    const want = q.wordAnswers || [];
    const arr = Array.isArray(raw) ? raw.map(x => String(x ?? '').trim()) : [];
    const given = arr.some(Boolean) ? arr.join('；') : '';
    const ok = want.length > 0 && want.every((w, i) => arr[i] === w);
    return { correct: ok, given, givenText: given || '（未作答）', rightText: want.join('；'), misconception: '' };
  }
  if (q.form === 'cloze') {
    const given = raw == null ? '' : String(raw).trim();
    return { correct: clozeCorrect(q, given, perm), given, givenText: given || '（未作答）', rightText: clozeAnswers(q, perm).join(' 或 '), misconception: '' };
  }
  if (q.form === 'short') {
    // 簡答題不自動計分（目前只用在老師講解）；完全相同才算對
    const given = raw == null ? '' : String(raw).trim();
    return { correct: given !== '' && given === q.answer.trim(), given, givenText: given || '（未作答）', rightText: q.answer, misconception: '' };
  }
  const pos = raw === undefined || raw === null || raw === '' ? -1 : Number(raw);
  const orig = pos >= 0 && pos < perm.length ? perm[pos] : -1;
  const given = orig >= 0 ? LETTERS[orig] : '';
  const ok = given !== '' && given === q.answer.trim();
  const ai = (LETTERS as readonly string[]).indexOf(q.answer.trim());
  const optText = (i: number) => '(' + LETTERS[perm.indexOf(i)] + ') ' + (q.options[i]?.text || '（圖片選項）');
  return {
    correct: ok, given,
    givenText: orig >= 0 ? optText(orig) : '（未作答）',
    rightText: ai >= 0 ? optText(ai) : q.answer,
    misconception: !ok && orig >= 0 ? q.options[orig]?.misconception || '' : '',
  };
}

// ---------- 階段採計分數 ----------
const RETAKE_RATE: Record<number, number> = { 3: 0.9, 4: 0.8, 5: 0.7 };
export const PASS_FLOOR = 60;
export const retakeRate = (k: number) => (k <= 2 ? 1 : RETAKE_RATE[k] || RETAKE_RATE[5]);
/** 第 k 次作答過關、那次得 v 分時的採計分數 */
export function passedScore(k: number, v: number, passLine: number): number {
  if (k === 1) return v;
  return Math.max(Math.round(Math.min(v, passLine) * retakeRate(k)), Math.min(PASS_FLOOR, passLine));
}
export interface StageGrade { score: number; passed: boolean; n: number; rule: string }
/**
 * 第 1 次過關→第 1 次分數；第 2 次過關→最高算到及格分；第 3、4、5 次以後→及格分打 9、8、7 折（最低 60）。
 * 還沒過關：各次平均，但不超過下一次過關可得的分數。
 */
export function stageGrade(xs: Pick<Attempt, 'at' | 'score' | 'statusAfter'>[], passLine: number): StageGrade | null {
  xs = xs.slice().sort((a, b) => a.at - b.at);
  if (!xs.length) return null;
  const sc = xs.map(a => a.score || 0);
  const pi = xs.findIndex(a => a.statusAfter === ST.PASS);
  const pct = (k: number) => { const r = retakeRate(k); return r === 1 ? '' : (r * 10) + ' 折'; };
  if (pi === 0) return { score: sc[0], passed: true, n: 1, rule: '第 1 次就過關，採計 ' + sc[0] + ' 分' };
  if (pi >= 1) {
    const k = pi + 1, v = passedScore(k, sc[pi], passLine), base = Math.min(sc[pi], passLine);
    const rule = k === 2 ? (sc[pi] > passLine ? '第 2 次過關（' + sc[pi] + ' 分），最高算到及格 ' + passLine + ' 分' : '第 2 次過關，採計 ' + v + ' 分')
      : '第 ' + k + ' 次過關，' + base + ' 分打 ' + pct(k) + (Math.round(base * retakeRate(k)) < v ? '，過關最低 ' + v + ' 分' : '＝' + v + ' 分');
    return { score: v, passed: true, n: k, rule };
  }
  const k = sc.length + 1, a = Math.round(sc.reduce((t, x) => t + x, 0) / sc.length);
  const top = passedScore(k, passLine, passLine), v = Math.min(a, top);
  return { score: v, passed: false, n: sc.length, rule: '還沒過關，暫時採計 ' + sc.length + ' 次平均 ' + a + ' 分' + (a > top ? '（不超過下一次過關可得的 ' + top + ' 分）' : '') };
}

// ---------- 平時成績 ----------
export const DEFAULT_BASES = [70, 76, 82, 88, 92];
export const DEFAULT_SPANS = [5, 5, 5, 3, 8];
export const DEFAULT_WEIGHTS = [1.5, 2.5, 3, 3, 3];
/** 設定值「70,76,82,88,92」→ 和預設一樣多的數；個數不夠（舊 4 關設定）用預設 */
export function numList(raw: unknown, d: number[]): number[] {
  const w = String(raw ?? '').split(/[,，、\s]+/).filter(x => x !== '').map(Number);
  if (w.length < d.length) return d.slice();
  return d.map((x, i) => (isNaN(w[i]) ? x : w[i]));
}
/** 大單元複習成績（另成一筆，不算進平時成績；2026-12-13）：R1～R3 保底、級距、權重 */
export const REVIEW_BASES = [70, 80, 90];
export const REVIEW_SPANS = [9, 9, 10];
export const REVIEW_WEIGHTS = [2, 3, 3];
/**
 * 一個小單元的平時成績＝保底分＋級距×表現比例（老師 2026-12-11 定 5 關）。
 * gs＝單元各關（依序，沒有實驗關的單元不含 L4）的 stageGrade；names＝對應關卡。
 * 第一關還沒過：暫定分×保底第一關%。
 */
export function unitGrade(gs: (StageGrade | null)[], bases: number[], spans: number[], w: number[], names: Stage[] = [...STAGES]) {
  let k = 0;
  while (k < gs.length && gs[k]?.passed) k++;
  if (!k) {
    if (!gs[0]) return null;
    const v = Math.round(gs[0].score * bases[0] / 100 * 10) / 10;
    return { score: v, detail: STAGE_NAMES[names[0]] + '還沒過關：暫定 ' + gs[0].score + ' 分 × ' + bases[0] + '%＝' + v };
  }
  const q = gs.slice(0, k).map(g => Math.max(0, Math.min(1, (g!.score - 60) / 40)));
  const ws = w.slice(0, k), sw = ws.reduce((t, x) => t + x, 0);
  const ratio = sw ? q.reduce((t, x, i) => t + x * ws[i], 0) / sw : 0;
  const v = Math.round((bases[k - 1] + spans[k - 1] * ratio) * 10) / 10;
  return {
    score: v, base: bases[k - 1], k,
    detail: '通過' + STAGE_NAMES[names[k - 1]] + '：保底 ' + bases[k - 1] + '＋' + spans[k - 1] + '×表現 ' + Math.round(ratio * 100) + '%＝' + v + '｜'
      + gs.map((g, i) => STAGE_NAMES[names[i]] + (g ? ' ' + g.score + ' 分（' + g.rule + '）' + (i < k ? '→表現 ' + Math.round(q[i] * 100) + '%' : '') : ' 未作答')).join('；'),
  };
}
/** 第幾次段考（1 起算）：日期 ≤ 第 k 次段考日就歸第 k 次 */
export function examNoOf(date: string, dates: string[]): number {
  for (let i = 0; i < dates.length; i++) if (date <= dates[i]) return i + 1;
  return dates.length + 1;
}
/** 依單元實際有的關卡（例如沒有 L4）挑出對應的保底、級距、權重再算平時成績 */
export function unitGradeFor(present: Stage[], byStage: Partial<Record<Stage, StageGrade | null>>,
  bases = DEFAULT_BASES, spans = DEFAULT_SPANS, w = DEFAULT_WEIGHTS, order: readonly Stage[] = STAGES) {
  const sts = order.filter(s => present.includes(s));
  const ix = sts.map(s => order.indexOf(s));
  const gs = sts.map(s => byStage[s] ?? null);
  const pickI = (a: number[]) => ix.map(i => a[i]);
  return gs.some(Boolean) ? unitGrade(gs, pickI(bases), pickI(spans), pickI(w), sts) : null;
}
/**
 * 沒有正式高層次的單元（沒有題目，或題目太少只練習）：應用是最後一關，過應用＝保底～100 分（預設 82～100；老師 2026-12-27）。
 * 以前留有正式高層次成績的，兩種算法取高的，不會往下掉。
 */
export function noTopGradeFor(present: Stage[], byStage: Partial<Record<Stage, StageGrade | null>>,
  bases = DEFAULT_BASES, spans = DEFAULT_SPANS, w = DEFAULT_WEIGHTS) {
  const i = Math.max(...present.filter(s => s !== 'L5').map(s => (STAGES as readonly Stage[]).indexOf(s)));   // 最後一關；應用以前就結束的單元不拉高
  const top = unitGradeFor(present.filter(s => s !== 'L5'), byStage, bases, spans.map((x, k) => (k === i && i >= STAGES.indexOf('L3') ? 100 - bases[i] : x)), w);
  const old = byStage.L5 ? unitGradeFor(present, byStage, bases, spans, w) : null;
  return old && (!top || old.score > top.score) ? old : top;
}
