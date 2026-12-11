// 錯題消退與考期加權（舊版 wrongInfo_、keyWindowOf_，老師 2026-12-11 決定）
//
// 消退：最後一次答錯後，要「答對原題 1 次」＋「答對同觀念另一題 1 次」才移除；
//   同觀念沒有別題也沒有類題範本時，原題答對 2 次。答錯那份卷裡的作答不算；再錯重算。
// 加權（依最後答錯日）：複習考期（考前 14～考後 7 天）100 🔥、段考期（考前 14～考後 2 天）85 ⚡、
//   初學期（這關第一次作答起 7 天內）30、其他 60。
//   🔥⚡ 要同觀念連對 3 次（原題 ≥1、類題 ≥1，🔥 類題 ≥2；同觀念答錯重算）；沒有類題時原題答對 3 次。
import type { Detail, Question } from './types.ts';
import { autoOK } from './options.ts';
import { shiftDate, taipeiDate } from './util.ts';

export const WRONG_W = { REVIEW: 100, EXAM: 85, NORMAL: 60, NEW: 30 } as const;
export type KeyWindow = 'REVIEW' | 'EXAM' | '';

export interface KeyWindows {
  exam: string[];            // 段考日期
  review: string[];          // 複習考日期
  ew: [number, number];      // 段考加權期（考前、考後天數）
  rw: [number, number];      // 複習考加權期
}

export function keyWindowOf(ymd: string, kw: KeyWindows): KeyWindow {
  const hit = (dates: string[], w: [number, number]) => dates.some(x => ymd >= shiftDate(x, -w[0]) && ymd <= shiftDate(x, w[1]));
  return hit(kw.review, kw.rw) ? 'REVIEW' : hit(kw.exam, kw.ew) ? 'EXAM' : '';
}

export interface WrongItem { id: string; w: number; key: KeyWindow; t: number }

/**
 * 還沒消退的錯題，權重高的在前。
 * mine＝這位學生在這一關的作答明細（依時間先後）；hasSim(id, concept)＝同觀念有沒有別題或類題範本可出。
 */
export function wrongInfo(mine: Detail[], bank: Record<string, Question>, kw: KeyWindows,
  hasSim: (id: string, concept: string) => boolean): WrongItem[] {
  const days = mine.map(d => taipeiDate(d.at)).sort();
  const firstDay = days[0] || '';
  const st: Record<string, { self: number; sim: number; run: number; c: string; aid: string; day: string; key: KeyWindow; t: number }> = {};
  mine.forEach(d => {
    const id = d.questionId, c = d.concept || '', aid = d.attemptId;
    if (d.correct) {
      Object.entries(st).forEach(([k, x]) => {
        if (x.aid === aid) return;
        if (k === id) { x.self++; x.run++; }
        else if (c && x.c === c) { x.sim++; x.run++; }
      });
    } else {
      Object.entries(st).forEach(([k, x]) => { if (k !== id && c && x.c === c && x.aid !== aid) x.run = 0; });
      const day = taipeiDate(d.at);
      st[id] = { self: 0, sim: 0, run: 0, c, aid, day, key: keyWindowOf(day, kw), t: d.at };
    }
  });
  return Object.keys(st).filter(id => {
    if (!autoOK(bank[id])) return false;
    const s = st[id];
    if (s.key) {
      const needSim = s.key === 'REVIEW' ? 2 : 1;
      if (s.run >= 3 && s.self >= 1 && s.sim >= needSim) return false;
      if (s.self >= 3 && !hasSim(id, s.c)) return false;
      return true;
    }
    if (s.self >= 1 && s.sim >= 1) return false;
    if (s.self >= 2 && !hasSim(id, s.c)) return false;
    return true;
  }).map(id => {
    const s = st[id];
    const w = s.key === 'REVIEW' ? WRONG_W.REVIEW : s.key === 'EXAM' ? WRONG_W.EXAM
      : firstDay && s.day && s.day <= shiftDate(firstDay, 7) ? WRONG_W.NEW : WRONG_W.NORMAL;
    return { id, w, key: s.key, t: s.t };
  }).sort((a, b) => b.w - a.w || b.t - a.t);
}
