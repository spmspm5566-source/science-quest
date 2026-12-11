// 共用小工具。亂數可以換掉（測試用固定種子）。

let rand: () => number = Math.random;
export function setRandom(fn: () => number) { rand = fn; }
export function random() { return rand(); }

/** 固定種子的亂數（測試用） */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

export function shuffle<T>(a: readonly T[]): T[] {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}
export function pick<T>(a: readonly T[]): T { return a[Math.floor(rand() * a.length)]; }
export function unique<T>(a: readonly T[]): T[] { return a.filter((x, i) => a.indexOf(x) === i); }
export function splitList(s: unknown): string[] {
  return String(s ?? '').split(/[,，、]/).map(x => x.trim()).filter(Boolean);
}
export function avg(a: number[]): number | null {
  return a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 : null;
}

/** 台灣時間的日期字串 yyyy-MM-dd */
export function taipeiDate(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}
/** yyyy-MM-dd 往前後移 n 天 */
export function shiftDate(ymd: string, n: number): string {
  const m = String(ymd).match(/^(\d{4})-(\d\d)-(\d\d)$/);
  if (!m) return '';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n)).toISOString().slice(0, 10);
}
/** 日期清單（逗號、空白分隔，2026/1/5 也可以）→ 排序後的 yyyy-MM-dd */
export function parseDates(raw: unknown): string[] {
  return String(raw ?? '').split(/[,，、\s]+/).map(x => {
    const v = x.trim().replace(/[/.]/g, '-');
    const m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
  }).filter(Boolean).sort();
}
/** 學期：7/1～1/31 第 1 學期、2/1～6/30 第 2 學期，例如 115-1 */
export function termOf(ymd: string): { year: number; sem: 1 | 2 } {
  const [y, m] = ymd.split('-').map(Number);
  const roc = y - 1911;
  if (m >= 7) return { year: roc, sem: 1 };
  if (m === 1) return { year: roc - 1, sem: 1 };
  return { year: roc - 1, sem: 2 };
}
export const termLabel = (t: { year: number; sem: number }) => `${t.year}-${t.sem}`;
