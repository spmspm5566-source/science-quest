// 錯題優先（老師 2026-12-31 修正，取代 2026-12-11 的考期加權）
//
// 不看日期：從二年級開始，答錯的題目都一直列為錯題優先，段考、複習考前的練習都適用。
// 答錯之後（那份卷裡的其他作答不算），看同單元同關卡「原題或同觀念類題」的作答：
//   答對 1 題 → 減輕比重（權重減半）；連續答對 2 題 → 取消；中間又答錯 → 重新計算。
// 權重：答錯 1 次 60、2 次 80、3 次以上 100。
import type { Detail, Question } from './types.ts';
import { autoOK } from './options.ts';

export const WRONG_BASE = 60, WRONG_STEP = 20, WRONG_TOP = 100;
/** 連續答對幾題就取消 */
export const WRONG_CLEAR = 2;

/** times＝還沒取消期間答錯幾次；light＝已答對 1 題、比重減輕 */
export interface WrongItem { id: string; w: number; times: number; light: boolean; t: number }

/** 還沒取消的錯題，權重高的在前。mine＝這位學生在這一關的作答明細（依時間先後） */
export function wrongInfo(mine: Detail[], bank: Record<string, Question>): WrongItem[] {
  const st = new Map<string, { run: number; times: number; c: string; aid: string; t: number }>();
  mine.forEach(d => {
    const id = d.questionId, c = d.concept || '';
    st.forEach((x, k) => {
      if (x.aid === d.attemptId || !(k === id || (c && x.c === c))) return;
      if (!d.correct) x.run = 0;
      else if (++x.run >= WRONG_CLEAR) st.delete(k);
    });
    if (!d.correct) st.set(id, { run: 0, times: (st.get(id)?.times || 0) + 1, c, aid: d.attemptId, t: d.at });
  });
  return [...st].filter(([id]) => autoOK(bank[id])).map(([id, s]) => {
    const w = Math.min(WRONG_TOP, WRONG_BASE + WRONG_STEP * (s.times - 1));
    return { id, w: s.run ? w / 2 : w, times: s.times, light: s.run > 0, t: s.t };
  }).sort((a, b) => b.w - a.w || b.t - a.t);
}
