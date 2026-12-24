// 趨勢線與偏離點：規則和網頁 web/src/charts.tsx 的 fitLine、outliers 相同（學生看到被圈起來的點＝診斷的可疑點），改一邊要一起改另一邊。
export type Pt = [number, number];

/** 最小平方法直線 y = a + b x；給 x0 時直線一定從 (x0, 0) 出發（變化量用） */
export function fitLine(pts: Pt[], x0?: number) {
  const n = pts.length;
  if (n < 2) return null;
  if (x0 !== undefined) {
    const d = pts.reduce((t, p) => t + (p[0] - x0) ** 2, 0);
    if (!d) return null;
    const b = pts.reduce((t, p) => t + (p[0] - x0) * p[1], 0) / d;
    return { a: -b * x0, b };
  }
  const mx = pts.reduce((t, p) => t + p[0], 0) / n, my = pts.reduce((t, p) => t + p[1], 0) / n;
  const sxx = pts.reduce((t, p) => t + (p[0] - mx) ** 2, 0);
  if (!sxx) return null;
  const b = pts.reduce((t, p) => t + (p[0] - mx) * (p[1] - my), 0) / sxx;
  return { a: my - b * mx, b };
}

/** 每個點離「其他點畫的直線」多遠；太遠回傳差距（正＝偏高、負＝偏低），正常回傳 0。至少 4 個點才判斷 */
export function outliers(pts: Pt[], yRange: number, x0?: number): number[] {
  if (pts.length < 4) return pts.map(() => 0);
  return pts.map((p, i) => {
    const rest = pts.filter((_, k) => k !== i);
    const f = fitLine(rest, x0);
    if (!f) return 0;
    const res = rest.map(q => q[1] - (f.a + f.b * q[0]));
    const sd = rest.length > 2 ? Math.sqrt(res.reduce((t, r) => t + r * r, 0) / (rest.length - 2)) : 0;
    const off = p[1] - (f.a + f.b * p[0]);
    return Math.abs(off) > Math.max(3 * sd, 0.08 * (yRange || 1)) ? off : 0;
  });
}
