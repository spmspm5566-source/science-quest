// L0 背誦（2026-12-16 老師決定）：學習單填充。每一格是一題（form＝cloze），題幹是整句，{{答案}} 標出句子裡所有格子。
// 學生先看整份背誦內容，再考從全部格子抽出的 20 或 25 格；及格分數看各單元設定（第 7 章、二上第 6 章都是 90，老師 2026-12-30），補考通過最高採計到及格分。
import type { Attempt, Question } from './types.ts';
import { ST } from './types.ts';
import { shuffle } from './util.ts';
import type { StageGrade } from './grading.ts';
import { choiceSet, keepOrder } from './clozeChoices.ts';

export const CLOZE_RE = /\{\{(.+?)\}\}/g;
/** 格子 {{答案}} 或圖 [[月相:…]]、[[軌道:…]]、[[公轉:…]]（圖由前端畫） */
const PART_RE = /\{\{(.+?)\}\}|\[\[(.+?)\]\]/g;
const LET = 'ABCDEFGHIJKL';
/**
 * 月相排序題（老師 2026-12-16）：[[月相:新月,眉月,…]] 照正確順序寫，格子寫 {{@順序}}；
 * 每次考試圖上的代號重新打亂（排列存在考卷的 option_orders），答案依當次排列算。
 */
export const ORDER_KEY = '@順序';

/**
 * 同一句的不同問法（老師 2026-12-16）：相依的格子（例如上弦西亮／下弦東亮）只考一種問法，補考換另一種。
 * 這種句子的 dupGroup 是「句子~問法」，背誦頁用 explanation 放完整句子。
 */
export const sentOf = (q: Pick<Question, 'dupGroup' | 'id'>) => (q.dupGroup || q.id).split('~')[0];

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

function hashStr(s: string) {
  let h = 2166136261;
  for (const c of s) { h ^= c.codePointAt(0)!; h = Math.imul(h, 16777619); }
  return h >>> 0;
}
/** 固定的打亂順序（背誦頁、錯題回顧用；同一句每次一樣） */
function seededPerm(n: number, seed: string, any = false) {
  let a = hashStr(seed) || 1;
  const rnd = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const p = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  if (!any && n > 1 && p.every((x, i) => x === i)) p.push(p.shift()!);
  return p;
}
function orderNames(stem: string): string[] | null {
  const m = stem.match(/\[\[月相:(.+?)\]\]/);
  return m && stem.includes('{{' + ORDER_KEY + '}}') ? m[1].split(/[,，、]/).map(x => x.trim()).filter(Boolean) : null;
}
/** 新考卷：排序題給一個隨機排列（不會剛好是正確順序） */
export function clozeFigPerm(q: Question): number[] | undefined {
  const names = orderNames(q.stem);
  if (!names) return undefined;
  let p: number[];
  do { p = shuffle([...names.keys()]); } while (names.length > 1 && p.every((x, i) => x === i));
  return p;
}
/** 套用代號排列：圖上第 i 個代號畫 names[perm[i]]；{{@順序}} 換成正確順序的代號 */
export function clozeResolve(stem: string, perm?: unknown, seed = stem): string {
  const names = orderNames(stem);
  if (!names) return stem;
  const p = Array.isArray(perm) && perm.length === names.length ? perm as number[] : seededPerm(names.length, seed);
  const ans = names.map((_, j) => LET[p.indexOf(j)]).join('');
  return stem.replace(/\[\[月相:.+?\]\]/, '[[月相:' + p.map(i => names[i]).join(',') + ']]').replace('{{' + ORDER_KEY + '}}', '{{' + ans + '}}');
}
const stemOf = (q: Question, perm?: unknown) => clozeResolve(q.stem, perm, sentOf(q));

/** 詳解顯示用：完整句子的 {{答案|其他寫法}} 換成第一種寫法，不讓學生看到符號 */
export const clozePlain = (t: string) => (t || '').replace(CLOZE_RE, (_, x: string) => x.split('|')[0].trim());

/** 這題是句子裡第幾格（ID 最後一段，1 起算 → 0 起算） */
export const clozeIdx = (q: Question) => Number(q.id.split('-').pop()) - 1;
export function clozeAnswers(q: Question, perm?: unknown): string[] {
  if (q.answer.trim() !== ORDER_KEY) return q.answer.split('|').map(x => x.trim()).filter(Boolean);
  const p = clozeParts(stemOf(q, perm)).find(x => 'k' in x && x.k === clozeIdx(q)) as { ans: string } | undefined;
  return p ? [p.ans] : [];
}
/**
 * 這一格的選項（老師 2026-12-30：改成點選）；沒設計過選項的回 undefined（維持打字）。
 * seed＝考卷 ID：同一份考卷裡同一組選項順序一樣，換一份考卷再打亂。
 */
export function clozeChoices(q: Question, perm?: unknown, seed = ''): string[] | undefined {
  const ans = clozeAnswers(q, perm)[0];
  if (!ans) return undefined;
  let set: string[] | undefined;
  if (q.answer.trim() === ORDER_KEY) {
    // 月相排序：正確順序＋倒過來＋上下弦對調＋眉月殘月對調
    if (ans.length === 6) set = [[0, 1, 2, 3, 4, 5], [0, 5, 4, 3, 2, 1], [0, 1, 4, 3, 2, 5], [0, 5, 2, 3, 4, 1]].map(o => o.map(i => ans[i]).join(''));
  } else set = choiceSet(q.unit, sentOf(q), ans, q.stem, q.id);
  if (!set) return undefined;
  if (keepOrder(set) && q.answer.trim() !== ORDER_KEY) return set;
  return seededPerm(set.length, seed + set.join(), true).map(i => set![i]);
}
/** 句子裡這一格空著、其他格填好答案（錯題回顧用） */
export function clozeStem(q: Question, perm?: unknown): string {
  const i = clozeIdx(q);
  return clozeParts(stemOf(q, perm)).map(p => ('t' in p ? p.t : 'fig' in p ? '（看圖）' : p.k === i ? '（　　）' : p.ans)).join('');
}

/** 比對用：去空白、全形英數轉半形、大小寫不分 */
export function normAns(s: string): string {
  return String(s ?? '')
    .replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[\s　]/g, '').replace(/[。．，,、；;]+$/, '').toLowerCase()
    .replace(/台/g, '臺').replace(/迴歸/g, '回歸');
}
/** 「偏南」也接受「南」、「更偏南」也接受「更南」（2026-12-30 老師決定）；「東偏南」這種方位不放寬 */
const withoutLean = (a: string) => (/^更?偏[東西南北]$/.test(a) ? [a, a.replace('偏', '')] : [a]);
/** 答對：和任一種寫法相同；也接受連著格子前後一個字一起寫（例如「{{公}}轉」寫「公轉」） */
export function clozeCorrect(q: Question, given: string, perm?: unknown): boolean {
  const g = normAns(given);
  if (!g) return false;
  const parts = clozeParts(stemOf(q, perm)), i = parts.findIndex(p => 'k' in p && p.k === clozeIdx(q));
  const before = i > 0 && 't' in parts[i - 1] ? normAns((parts[i - 1] as { t: string }).t).slice(-1) : '';
  const after = i >= 0 && i + 1 < parts.length && 't' in parts[i + 1] ? normAns((parts[i + 1] as { t: string }).t).slice(0, 1) : '';
  const letters = (x: string) => x.replace(/[^a-z]/g, '');
  return clozeAnswers(q, perm).map(normAns).flatMap(withoutLean).some(a => g === a ||
    (q.stem.includes('[[') && /^[a-z]{3,}$/.test(a) && letters(g) === a) ||   // 看圖的代號排序（例如 DBFACE）：可寫 D→B→F…、d,b,f…
    (!!after && g === a + after) || (!!before && g === before + a));
}

/**
 * 背誦考卷：從這個單元所有格子抽 n 格。上次答錯的格子先放（最多一半），其餘隨機、盡量分散到不同句子；
 * 照學習單順序排（同一句的格子排在一起）。
 * 有多種問法的句子只考一種、選到就整組考；上次那種問法有錯，這次換另一種問法。
 */
export function clozePaper(pool: Question[], n: number, prefer: string[] = []): string[] {
  const wrong = new Set(prefer);
  const bySent: Record<string, Record<string, Question[]>> = {};
  pool.forEach(q => ((bySent[sentOf(q)] ||= {})[q.dupGroup || q.id] ||= []).push(q));
  const allowed: Question[] = [], must: string[] = [];
  for (const vs of Object.values(bySent)) {
    const keys = Object.keys(vs);
    if (keys.length === 1) { allowed.push(...vs[keys[0]]); continue; }
    const bad = keys.filter(k => vs[k].some(q => wrong.has(q.id)));
    const other = keys.filter(k => !bad.includes(k));
    const pick = shuffle(other.length ? other : keys)[0];
    allowed.push(...vs[pick]);
    if (bad.length && !bad.includes(pick)) must.push(shuffle(vs[pick])[0].id);
  }
  const okIds = new Set(allowed.map(q => q.id));
  const ids = new Set<string>();
  const byVar: Record<string, Question[]> = {};
  shuffle(allowed).forEach(q => (byVar[q.dupGroup || q.id] ||= []).push(q));
  const byId = new Map(allowed.map(q => [q.id, q]));
  // 選到一種問法就整組都考（沒考的格子會直接顯示答案，同一種問法裡會互相洩題）
  const add = (id: string) => {
    const q = byId.get(id)!, g = q.dupGroup || q.id;
    if (!g.includes('~')) { ids.add(id); return; }
    const rest = byVar[g].filter(x => !ids.has(x.id));
    if (ids.size + rest.length <= n) rest.forEach(x => ids.add(x.id));
  };
  const half = Math.floor(n / 2);
  for (const id of [...must, ...shuffle(prefer.filter(id => okIds.has(id) && !must.includes(id)))]) { if (ids.size >= half) break; add(id); }
  const sents = shuffle(Object.values(byVar));
  for (let round = 0; ids.size < n && sents.some(s => s.length > round); round++) {
    for (const s of sents) {
      if (ids.size >= n) break;
      if ((s[0].dupGroup || '').includes('~')) { if (round === 0) add(s[0].id); }
      else if (s[round]) ids.add(s[round].id);
    }
  }
  const order = new Map(pool.map((q, i) => [q.id, i]));
  return [...ids].sort((a, b) => order.get(a)! - order.get(b)!);
}

/** 句子在段落裡的編號（ID 0702-B102 → 2） */
export const sentNo = (sid: string) => Number((sid.match(/-B\d(\d\d)$/) || [])[1]) || 0;
export interface ClozeGroup { head: string; sid: string; no: number; parts: ({ t: string } | { qid: string; choices?: string[] } | { a: string } | { fig: string })[] }
/** 作答頁：抽到的格子依句子分組；沒抽到的格子直接顯示答案；perms＝這份考卷的代號排列 */
export function clozeGroups(ids: string[], byId: Record<string, Question>, pool: Question[], perms: Record<string, unknown> = {}, seed = ''): ClozeGroup[] {
  const out: ClozeGroup[] = [];
  const asked = new Set(ids);
  for (const id of ids) {
    const q = byId[id], sid = q.dupGroup || q.id;
    if (out.some(g => g.sid === sid)) continue;
    const sibs = pool.filter(x => (x.dupGroup || x.id) === sid);
    const perm = sibs.map(x => perms[x.id]).find(Boolean);
    out.push({
      head: q.groupText, sid, no: sentNo(sentOf(q)),
      parts: clozeParts(stemOf(q, perm)).map(p => {
        if ('t' in p) return { t: p.t };
        if ('fig' in p) return { fig: p.fig };
        const s = sibs.find(x => clozeIdx(x) === p.k);
        return s && asked.has(s.id) ? { qid: s.id, choices: clozeChoices(s, perms[s.id] ?? perm, seed) } : { a: p.ans };
      }),
    });
  }
  return out;
}
/** 背誦頁：整份學習單（依段落；有多種問法的句子顯示完整句子） */
export function reciteSheet(pool: Question[]) {
  const seen = new Set<string>();
  return pool.filter(q => { const s = sentOf(q); if (seen.has(s)) return false; seen.add(s); return true; })
    .map(q => {
      const full = q.dupGroup.includes('~') && q.explanation.includes('{{') ? q.explanation : q.stem;
      return { head: q.groupText, no: sentNo(sentOf(q)), parts: clozeParts(clozeResolve(full, undefined, sentOf(q))).map(p => ('t' in p ? { t: p.t } : 'fig' in p ? { fig: p.fig } : { a: p.ans })) };
    });
}

/**
 * 背誦採計分數（老師 2026-12-16）：第 1 次就及格＝第 1 次分數；補考才及格＝最高算到及格分；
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
