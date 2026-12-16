// L0 背誦（2026-12-16 老師決定）：學習單填充。每一格是一題（form＝cloze），題幹是整句，{{答案}} 標出句子裡所有格子。
// 學生先看整份背誦內容，再考從全部格子抽出的 20 或 25 格；70 分及格，補考通過最高採計 70 分。
import type { Attempt, Question } from './types.ts';
import { ST } from './types.ts';
import { shuffle } from './util.ts';
import type { StageGrade } from './grading.ts';

export const CLOZE_RE = /\{\{(.+?)\}\}/g;
/** 格子 {{答案}} 或圖 [[月相:新月,眉月,…]]（2026-12-16 月相排序題，圖由前端畫，依序標 A、B、C…） */
const PART_RE = /\{\{(.+?)\}\}|\[\[(.+?)\]\]/g;

/** 句子拆成文字、格子、圖：{ t } 或 { k（第幾格，0 起算）, ans（第一種寫法） } 或 { fig } */
export type ClozePart = { t: string } | { k: number; ans: string } | { fig: string };
export function clozeParts(stem: string): ClozePart[] {
  const out: ClozePart[] = [];
  let last = 0, k = 0;
  for (const m of stem.matchAll(PART_RE)) {
    if (m.index! > last) out.push({ t: stem.slice(last, m.index) });
    out.push(m[1] !== undefined ? { k: k++, ans: m[1].split('|')[0].trim() } : { fig: m[2].trim() });
    last = m.index! + m[0].length;
  }
  if (last < stem.length) out.push({ t: stem.slice(last) });
  return out;
}
/** 這題是句子裡第幾格（ID 最後一段，1 起算 → 0 起算） */
export const clozeIdx = (q: Question) => Number(q.id.split('-').pop()) - 1;
export const clozeAnswers = (q: Question) => q.answer.split('|').map(x => x.trim()).filter(Boolean);
/** 句子裡這一格空著、其他格填好答案（錯題回顧用） */
export function clozeStem(q: Question): string {
  const i = clozeIdx(q);
  return clozeParts(q.stem).map(p => ('t' in p ? p.t : 'fig' in p ? '（看圖）' : p.k === i ? '（　　）' : p.ans)).join('');
}

/** 比對用：去空白、全形英數轉半形、大小寫不分 */
export function normAns(s: string): string {
  return String(s ?? '')
    .replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[\s　]/g, '').replace(/[。．，,、；;]+$/, '').toLowerCase()
    .replace(/台/g, '臺');
}
/** 答對：和任一種寫法相同；也接受連著格子前後一個字一起寫（例如「{{公}}轉」寫「公轉」） */
export function clozeCorrect(q: Question, given: string): boolean {
  const g = normAns(given);
  if (!g) return false;
  const parts = clozeParts(q.stem), i = parts.findIndex(p => 'k' in p && p.k === clozeIdx(q));
  const before = i > 0 && 't' in parts[i - 1] ? normAns((parts[i - 1] as { t: string }).t).slice(-1) : '';
  const after = i >= 0 && i + 1 < parts.length && 't' in parts[i + 1] ? normAns((parts[i + 1] as { t: string }).t).slice(0, 1) : '';
  const letters = (x: string) => x.replace(/[^a-z]/g, '');
  return clozeAnswers(q).map(normAns).some(a => g === a ||
    (/^[a-z]{3,}$/.test(a) && letters(g) === a) ||   // 代號排序（例如 DBFACE）：可寫 D→B→F…、d,b,f…
    (!!after && g === a + after) || (!!before && g === before + a));
}

/**
 * 背誦考卷：從這個單元所有格子抽 n 格。上次答錯的格子先放（最多一半），其餘隨機、盡量分散到不同句子；
 * 照學習單順序排（同一句的格子排在一起）。
 */
export function clozePaper(pool: Question[], n: number, prefer: string[] = []): string[] {
  const ids = new Set<string>();
  shuffle(prefer.filter(id => pool.some(q => q.id === id))).slice(0, Math.floor(n / 2)).forEach(id => ids.add(id));
  const bySent: Record<string, Question[]> = {};
  shuffle(pool).forEach(q => (bySent[q.dupGroup || q.id] ||= []).push(q));
  const sents = shuffle(Object.values(bySent));
  for (let round = 0; ids.size < n && sents.some(s => s.length > round); round++) {
    for (const s of sents) { if (ids.size >= n) break; if (s[round]) ids.add(s[round].id); }
  }
  const order = new Map(pool.map((q, i) => [q.id, i]));
  return [...ids].sort((a, b) => order.get(a)! - order.get(b)!);
}

/** 作答頁：抽到的格子依句子分組；沒抽到的格子直接顯示答案 */
/** 句子在段落裡的編號（ID 0702-B102 → 2） */
export const sentNo = (sid: string) => Number((sid.match(/-B\d(\d\d)$/) || [])[1]) || 0;
export interface ClozeGroup { head: string; sid: string; no: number; parts: ({ t: string } | { qid: string } | { a: string } | { fig: string })[] }
export function clozeGroups(ids: string[], byId: Record<string, Question>, pool: Question[]): ClozeGroup[] {
  const out: ClozeGroup[] = [];
  const asked = new Set(ids);
  for (const id of ids) {
    const q = byId[id], sid = q.dupGroup || q.id;
    if (out.some(g => g.sid === sid)) continue;
    const sibs = pool.filter(x => (x.dupGroup || x.id) === sid);
    out.push({
      head: q.groupText, sid, no: sentNo(sid),
      parts: clozeParts(q.stem).map(p => {
        if ('t' in p) return { t: p.t };
        if ('fig' in p) return { fig: p.fig };
        const s = sibs.find(x => clozeIdx(x) === p.k);
        return s && asked.has(s.id) ? { qid: s.id } : { a: p.ans };
      }),
    });
  }
  return out;
}
/** 背誦頁：整份學習單（依段落） */
export function reciteSheet(pool: Question[]) {
  const seen = new Set<string>();
  return pool.filter(q => { const s = q.dupGroup || q.id; if (seen.has(s)) return false; seen.add(s); return true; })
    .map(q => ({ head: q.groupText, no: sentNo(q.dupGroup || q.id), parts: clozeParts(q.stem).map(p => ('t' in p ? { t: p.t } : 'fig' in p ? { fig: p.fig } : { a: p.ans })) }));
}

/**
 * 背誦採計分數（老師 2026-12-16）：第 1 次就及格＝第 1 次分數；補考才及格＝最高算到及格分（70）；
 * 還沒及格＝目前最高分（要補考）。
 */
export function reciteGrade(xs: Pick<Attempt, 'at' | 'score' | 'passed' | 'statusAfter'>[], passLine: number): StageGrade | null {
  xs = xs.slice().sort((a, b) => a.at - b.at);
  if (!xs.length) return null;
  const pi = xs.findIndex(a => a.statusAfter === ST.PASS);
  if (pi === 0) return { score: xs[0].score, passed: true, n: 1, rule: '第 1 次就及格，採計 ' + xs[0].score + ' 分' };
  if (pi > 0) {
    const v = Math.min(xs[pi].score, passLine);
    return { score: v, passed: true, n: pi + 1, rule: '第 ' + (pi + 1) + ' 次（補考）及格' + (xs[pi].score > passLine ? '（' + xs[pi].score + ' 分），最高算到 ' + passLine + ' 分' : '，採計 ' + v + ' 分') };
  }
  const best = Math.max(...xs.map(a => a.score || 0));
  return { score: best, passed: false, n: xs.length, rule: '還沒及格（最高 ' + best + ' 分），要補考' };
}
