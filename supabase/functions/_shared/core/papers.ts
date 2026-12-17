// 組卷（舊版 pickBalanced_、commonPaper_、retakePaper_、wrongPaper_、api_review）
import type { Attempt, Detail, Question, Stage, Template } from './types.ts';
import { autoOK } from './options.ts';
import { pool } from './bank.ts';
import { genFromTemplate } from './templates.ts';
import { pick, shuffle, unique } from './util.ts';
import type { WrongItem } from './wrong.ts';

/** 舊課綱題（題型含「舊課綱」，只在 L5）每份卷最多幾題（老師 2026-12-14：少量給程度好的學生練習） */
export const OLD_MAX = 2;
export const isOld = (q: Question) => q.types.includes('舊課綱');

/** 已選的題目與用過的同題群組 */
export class Picker {
  chosen: string[] = [];
  usedDup: Record<string, boolean> = {};
  old = 0;
  can(q: Question | undefined): boolean {
    return !!q && !this.chosen.includes(q.id) && !(q.dupGroup && this.usedDup[q.dupGroup])
      && !(isOld(q) && this.old >= OLD_MAX);
  }
  take(q: Question) {
    this.chosen.push(q.id); if (q.dupGroup) this.usedDup[q.dupGroup] = true;
    if (isOld(q)) this.old++;
  }
  /** 依觀念輪流抽題，直到總數 n；大單元複習的引用題先依原單元（節）輪流，各節平均 */
  balanced(candidates: Question[], n: number) {
    const byConcept: Record<string, Question[]> = {};
    shuffle(candidates).forEach(q => { (byConcept[(q.origUnit || '') + '|' + q.concept] ||= []).push(q); });
    const keys = interleave(shuffle(Object.keys(byConcept)));
    let progress = true;
    while (this.chosen.length < n && progress) {
      progress = false;
      for (const k of keys) {
        if (this.chosen.length >= n) break;
        while (byConcept[k].length) {
          const q = byConcept[k].shift()!;
          if (this.can(q)) { this.take(q); progress = true; break; }
        }
      }
    }
  }
}

/** 「節|觀念」依節輪流排：A1 B1 C1 A2 B2…（沒有節的照原順序） */
function interleave(keys: string[]): string[] {
  const by: Record<string, string[]> = {};
  keys.forEach(k => (by[k.split('|')[0]] ||= []).push(k));
  const groups = Object.values(by);
  if (groups.length < 2) return keys;
  const out: string[] = [];
  for (let i = 0; out.length < keys.length; i++) groups.forEach(g => { if (g[i]) out.push(g[i]); });
  return out;
}

/**
 * 全班共同卷（A 卷）。existing＝已建好的題目 ID（沒有就 null）。
 * 回傳要用的題目；changed＝true 表示要寫回（新建或換掉不出的題目）。
 */
export function commonPaper(bank: Question[], byId: Record<string, Question>, unit: string, stage: Stage, n: number,
  existing: string[] | null): { ids: string[]; changed: boolean } {
  if (existing) {
    const ids = existing.filter(id => byId[id]);
    const keep = ids.filter(id => autoOK(byId[id]) && byId[id].stage === stage);
    if (ids.length && keep.length === ids.length) return { ids, changed: false };
    if (keep.length < ids.length) {
      const p = new Picker();
      keep.forEach(id => p.take(byId[id]));
      p.balanced(pool(bank, unit, stage), ids.length);
      if (p.chosen.length) return { ids: p.chosen, changed: true };
    }
  }
  const p = new Picker();
  p.balanced(pool(bank, unit, stage), n);
  if (!p.chosen.length) throw new Error('這一關題庫沒有題目');
  return { ids: p.chosen, changed: true };
}

/** 每個錯的觀念加幾題同觀念新題：放得下就 2 題，否則 1 題（老師 2026-12-06） */
export function sameConceptExtra(wrongTaken: number, conceptCount: number, n: number): number {
  return wrongTaken + conceptCount * 2 <= n ? 2 : 1;
}

/**
 * 重新作答卷：上一次錯題優先（最多 n×錯題上限比例），再補同觀念新題、其他新題，最後才用做過的題目。
 * mine＝這位學生這一關的作答明細；attempts＝這一關的作答紀錄。
 */
export function retakePaper(bank: Question[], unit: string, stage: Stage, n: number,
  mine: Detail[], attempts: Attempt[], wrongRatio = 0.7): string[] {
  const pl = pool(bank, unit, stage);
  const inPool: Record<string, Question> = {};
  pl.forEach(q => { inPool[q.id] = q; });
  const last = attempts.slice().sort((a, b) => a.attemptNo - b.attemptNo).at(-1);
  const lastDetail = last ? mine.filter(d => d.attemptId === last.id) : [];
  const wrong = unique(lastDetail.filter(d => !d.correct).map(d => d.questionId)).filter(id => inPool[id]);
  const seen = unique(mine.map(d => d.questionId));
  const maxWrong = Math.max(1, Math.floor(n * (isNaN(wrongRatio) ? 0.7 : wrongRatio)));
  const p = new Picker();
  shuffle(wrong).forEach(id => { if (p.chosen.length < maxWrong && p.can(inPool[id])) p.take(inPool[id]); });
  const wrongConcepts = unique(wrong.map(id => inPool[id].concept));
  const unseen = pl.filter(q => !seen.includes(q.id));
  const extra = sameConceptExtra(p.chosen.length, wrongConcepts.length, n);
  p.balanced(unseen.filter(q => wrongConcepts.includes(q.concept)), Math.min(n, p.chosen.length + wrongConcepts.length * extra));
  p.balanced(unseen, n);
  p.balanced(pl.filter(q => seen.includes(q.id) && !wrong.includes(q.id)), n);
  p.balanced(pl, n);
  return p.chosen;
}

export const WRONG_MAX = 10;   // 一次最多處理幾題錯題
export const WRONG_EXTRA = 2;  // 每題錯題再配幾題類題

/** 錯題加強卷：錯題（權重高的先出）＋每題 2 題類題（有類題範本先出 1 題公式變換題）。 */
export function wrongPaper(bank: Question[], byId: Record<string, Question>, unit: string, stage: Stage,
  info: WrongItem[], templates: Template[]): { ids: string[]; gen: Record<string, Question> } {
  const pl = pool(bank, unit, stage);
  const byW: Record<number, string[]> = {};
  info.forEach(x => (byW[x.w] ||= []).push(x.id));
  const wrong = Object.keys(byW).map(Number).sort((a, b) => b - a).flatMap(w => shuffle(byW[w])).slice(0, WRONG_MAX);
  const p = new Picker(), gen: Record<string, Question> = {};
  wrong.forEach(id => { if (p.can(byId[id])) p.take(byId[id]); });
  const addGen = (t: Template) => { const g = genFromTemplate(t, unit, stage); gen[g.id] = g; p.chosen.push(g.id); };
  wrong.forEach(id => {
    const q = byId[id];
    const tpls = templates.filter(t => t.unit === unit && t.concept === q.concept);
    let need = WRONG_EXTRA;
    if (tpls.length) { addGen(pick(tpls)); need--; }
    const same = shuffle(pl.filter(x => x.concept === q.concept))
      .map(x => ({ x, k: x.types.some(tp => q.types.includes(tp)) ? 0 : 1 }))
      .sort((a, b) => a.k - b.k).map(o => o.x);
    same.forEach(x => { if (need > 0 && p.can(x)) { p.take(x); need--; } });
    while (need > 0 && tpls.length) { addGen(pick(tpls)); need--; }
  });
  return { ids: p.chosen, gen };
}

/**
 * 綜合複習題數分配（老師 2026-12-17：錯題多的單元多出幾題）：
 * 權重＝1＋該組還沒消除的錯題數；題數夠時每組至少 1 題，其餘依權重以最大餘數法分配。
 */
export function reviewShares(wrongCounts: number[], n: number): number[] {
  const k = wrongCounts.length;
  if (!k) return [];
  const base = n >= k ? 1 : 0;
  const w = wrongCounts.map(c => 1 + Math.max(0, c));
  const total = w.reduce((a, b) => a + b, 0);
  const rest = n - base * k;
  const raw = w.map(x => rest * x / total);
  const shares = raw.map(x => base + Math.floor(x));
  let left = n - shares.reduce((a, b) => a + b, 0);
  raw.map((x, i) => ({ i, r: x - Math.floor(x), w: w[i] }))
    .sort((a, b) => b.r - a.r || b.w - a.w)
    .forEach(o => { if (left > 0) { shares[o.i]++; left--; } });
  return shares;
}

/**
 * 綜合複習：pairs＝已過關的 [單元, 關卡]；wrong＝各組還沒消除的錯題（權重高的在前，可省略＝平均分配）。
 * 錯題多的組分到較多題；組內先放錯題（最多占該組一半），其餘依觀念輪流抽，最後補滿 n 題。
 */
export function reviewPaper(bank: Question[], pairs: [string, Stage][], n: number, wrong: string[][] = []): string[] {
  const p = new Picker();
  const pools = pairs.map(([u, st]) => pool(bank, u, st));
  const shares = reviewShares(pairs.map((_, i) => (wrong[i] || []).length), n);
  pools.forEach((pl, i) => {
    const target = p.chosen.length + shares[i];
    const inPool: Record<string, Question> = {};
    pl.forEach(q => { inPool[q.id] = q; });
    const maxWrong = p.chosen.length + Math.ceil(shares[i] / 2);
    (wrong[i] || []).forEach(id => { if (p.chosen.length < maxWrong && p.can(inPool[id])) p.take(inPool[id]); });
    p.balanced(pl, target);
  });
  p.balanced(pools.flat(), n);
  return p.chosen;
}

/** 練習中（練習期）：不用共同卷的題目，依觀念輪流抽題 */
export function prepPaper(bank: Question[], unit: string, stage: Stage, n: number, common: string[]): string[] {
  const p = new Picker();
  p.balanced(pool(bank, unit, stage).filter(q => !common.includes(q.id)), n);
  return p.chosen;
}
