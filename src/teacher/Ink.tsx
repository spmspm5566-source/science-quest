// 講解畫面手寫工具（從舊版 Index.html 移植，老師 2026-12-06 要求的功能）：
// 筆（紅藍綠＋粗細滑桿）、螢光筆、直線／矩形／三角形／圓形、自動圖形（手畫停筆後拉成直線、圓、三角形、矩形）、
// 紅色雷射筆（按住才有軌跡，放開 0.25 秒淡出）、橡皮擦（範圍可調，碰到的筆畫整條擦掉）、匯入圖片（可移動、縮放、刪除，可在圖上寫字）、復原、清除。
// 筆跡依 page 分頁保存（原題、類題、白板各一頁），換頁時自動切換；關掉講解畫面就清空。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx, useUi } from '../ui.tsx';

type P = [number, number];
type Tool = 'pen' | 'hl' | 'line' | 'rect' | 'tri' | 'circle' | 'laser' | 'eraser' | 'move';
interface Stroke { tool: Tool; color: string; width: number; pts: P[]; start?: P }
interface ImgObj { img: true; el: HTMLImageElement; x: number; y: number; w: number; h: number; pts: P[]; width: 0 }
type Item = Stroke | ImgObj;
const isImg = (x: Item): x is ImgObj => 'img' in x;

const COLORS: [string, string][] = [['#e11d48', '紅'], ['#2563eb', '藍'], ['#16a34a', '綠']];
const HL = '#facc15';
const SHAPES: Tool[] = ['line', 'rect', 'tri', 'circle'];
const RANGE: Record<string, [number, number, string]> = { pen: [2, 24, '筆的粗細'], hl: [10, 50, '螢光筆粗細'], eraser: [10, 120, '橡皮擦範圍'], laser: [4, 20, '雷射筆粗細'] };
const kindOf = (t: Tool) => (SHAPES.includes(t) ? 'pen' : t);
/** 工具設定跨講解畫面保留（同一次開網頁） */
const S = { tool: 'pen' as Tool, color: '#e11d48', w: { pen: 5, hl: 22, eraser: 36, laser: 8 } as Record<string, number>, auto: true };

// ---------- 圖形 ----------
const circle = (cx: number, cy: number, rx: number, ry: number): P[] => Array.from({ length: 73 }, (_, i) => { const a = i / 72 * Math.PI * 2; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] as P; });
function shape(tool: Tool, a: P, b: P): P[] {
  const [x1, y1] = a, [x2, y2] = b;
  if (tool === 'line') return [a, b];
  if (tool === 'rect') return [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];
  if (tool === 'tri') return [[(x1 + x2) / 2, Math.min(y1, y2)], [x2, Math.max(y1, y2)], [x1, Math.max(y1, y2)], [(x1 + x2) / 2, Math.min(y1, y2)]];
  const r = Math.hypot(x2 - x1, y2 - y1);
  return circle(x1, y1, r, r);
}
function distSeg(p: P, a: P, b: P) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}
function rdp(pts: P[], eps: number): P[] {
  if (pts.length < 3) return pts.slice();
  let k = 0, dmax = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = distSeg(pts[i], pts[0], pts[pts.length - 1]); if (d > dmax) { dmax = d; k = i; } }
  if (dmax <= eps) return [pts[0], pts[pts.length - 1]];
  return rdp(pts.slice(0, k + 1), eps).slice(0, -1).concat(rdp(pts.slice(k), eps));
}
function snapLine(a: P, b: P): P[] {
  const ang = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI);
  if (ang < 6 || ang > 174) return [a, [b[0], a[1]]];
  if (Math.abs(ang - 90) < 6) return [a, [a[0], b[1]]];
  return [a, b];
}
/** 手畫停筆後判斷形狀；不像任何圖形（例如寫字）回傳 null 保留原筆跡；框的對角線 < 50 像素不轉換 */
function recognize(pts: P[]): P[] | null {
  if (pts.length < 4) return null;
  let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), diag = Math.hypot(x1 - x0, y1 - y0);
  if (diag < 50) return null;
  const a = pts[0], b = pts[pts.length - 1], gap = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (gap > 50 && gap / len > 0.7 && Math.max(...pts.map(p => distSeg(p, a, b))) < Math.max(10, gap * 0.07)) return snapLine(a, b);
  if (gap > Math.max(30, diag * 0.28) || len < diag * 1.6) return null;
  const ring = pts.concat([a]);
  const far = ring.reduce((best, p, i) => (Math.hypot(p[0] - a[0], p[1] - a[1]) > Math.hypot(ring[best][0] - a[0], ring[best][1] - a[1]) ? i : best), 0);
  const eps = diag * 0.09;
  let poly = rdp(ring.slice(0, far + 1), eps).slice(0, -1).concat(rdp(ring.slice(far), eps)).slice(0, -1);
  poly = poly.filter((p, i) => { const q = poly[(i + 1) % poly.length]; return poly.length <= 3 || Math.hypot(p[0] - q[0], p[1] - q[1]) > diag * 0.15; });
  for (let changed = true; changed && poly.length > 3;) {
    changed = false;
    for (let i = 0; i < poly.length; i++) {
      const Pp = poly[(i + poly.length - 1) % poly.length], Q = poly[i], R = poly[(i + 1) % poly.length];
      let t = Math.abs(Math.atan2(R[1] - Q[1], R[0] - Q[0]) - Math.atan2(Q[1] - Pp[1], Q[0] - Pp[0])) * 180 / Math.PI; if (t > 180) t = 360 - t;
      if (t < 25) { poly.splice(i, 1); changed = true; break; }
    }
  }
  const cx_ = (x0 + x1) / 2, cy_ = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
  const dev = pts.map(p => Math.abs(Math.hypot((p[0] - cx_) / (rx || 1), (p[1] - cy_) / (ry || 1)) - 1));
  const devAvg = dev.reduce((s, d) => s + d, 0) / dev.length;
  const circ = () => (Math.max(rx, ry) / Math.max(1, Math.min(rx, ry)) < 1.3 ? circle(cx_, cy_, (rx + ry) / 2, (rx + ry) / 2) : circle(cx_, cy_, rx, ry));
  if (devAvg < 0.08) return circ();
  if (poly.length === 3) return poly.concat([poly[0]]);
  if (poly.length === 4) {
    const axis = poly.every((p, i) => { const q = poly[(i + 1) % 4]; const g = Math.abs(Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI) % 90; return g < 15 || g > 75; });
    return axis ? [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] : poly.concat([poly[0]]);
  }
  if (devAvg < 0.12) return circ();
  return null;
}

interface Cur { stroke?: Stroke; erase?: boolean; saved?: boolean; laser?: boolean; move?: { mode: 'drag' | 'resize'; start: P; orig: { x: number; y: number; w: number; h: number } } }

/** 包住講解內容；on＝畫筆開著（可以在內容上寫），page 換了就換一頁筆跡 */
export function InkLayer({ page, on, onOff, children }: { page: string; on: boolean; onOff: () => void; children: ReactNode }) {
  const { toast } = useUi();
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const st = useRef({ pages: {} as Record<string, Item[]>, undo: {} as Record<string, Item[][]>, cur: null as Cur | null, hover: null as P | null,
    laser: null as { pts: P[]; alpha: number } | null, fade: 0, sel: null as ImgObj | null, w: 0, h: 0, r: 1 });
  const [, force] = useState(0);
  const pageRef = useRef(page);
  pageRef.current = page;
  const onRef = useRef(on);
  onRef.current = on;

  const list = () => (st.current.pages[pageRef.current] ||= []);
  const snapshot = () => { const u = (st.current.undo[pageRef.current] ||= []); u.push(list().slice()); if (u.length > 50) u.shift(); };

  const redraw = () => {
    const c = cv.current, I = st.current; if (!c) return;
    const g = c.getContext('2d')!;
    g.setTransform(I.r, 0, 0, I.r, 0, 0); g.clearRect(0, 0, c.width, c.height);
    const path = (pts: P[]) => { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); };
    const items: Item[] = list().concat(I.cur?.stroke ? [I.cur.stroke] : []);
    items.forEach(x => {
      if (isImg(x)) {
        if (x.el.complete) g.drawImage(x.el, x.x, x.y, x.w, x.h);
        if (x === I.sel && S.tool === 'move') {
          g.save(); g.strokeStyle = '#2563eb'; g.setLineDash([6, 4]); g.lineWidth = 2; g.strokeRect(x.x, x.y, x.w, x.h); g.setLineDash([]);
          g.fillStyle = '#2563eb'; g.fillRect(x.x + x.w - 12, x.y + x.h - 12, 24, 24);
          g.fillStyle = '#e11d48'; g.beginPath(); g.arc(x.x + x.w, x.y, 14, 0, 7); g.fill();
          g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath();
          g.moveTo(x.x + x.w - 5, x.y - 5); g.lineTo(x.x + x.w + 5, x.y + 5); g.moveTo(x.x + x.w + 5, x.y - 5); g.lineTo(x.x + x.w - 5, x.y + 5); g.stroke();
          g.restore();
        }
        return;
      }
      g.save(); g.lineCap = x.tool === 'hl' ? 'butt' : 'round'; g.lineJoin = 'round';
      g.strokeStyle = x.color; g.lineWidth = x.width; g.globalAlpha = x.tool === 'hl' ? 0.35 : 1;
      path(x.pts); g.stroke(); g.restore();
    });
    if (I.laser) {
      const w = S.w.laser;
      g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.globalAlpha = I.laser.alpha;
      g.shadowColor = '#ff0000'; g.shadowBlur = w * 2; g.strokeStyle = 'rgba(255,0,0,.85)'; g.lineWidth = w; path(I.laser.pts); g.stroke();
      g.shadowBlur = 0; g.strokeStyle = 'rgba(255,220,220,.9)'; g.lineWidth = Math.max(1.5, w / 3); path(I.laser.pts); g.stroke();
      const e = I.laser.pts[I.laser.pts.length - 1];
      g.fillStyle = '#ff2020'; g.shadowColor = '#ff0000'; g.shadowBlur = w * 2; g.beginPath(); g.arc(e[0], e[1], w * 0.9, 0, 7); g.fill();
      g.restore();
    }
    if (S.tool === 'eraser' && I.hover && onRef.current) {
      g.save(); g.strokeStyle = '#64748b'; g.setLineDash([5, 4]); g.lineWidth = 1.5; g.fillStyle = 'rgba(148,163,184,.15)';
      g.beginPath(); g.arc(I.hover[0], I.hover[1], S.w.eraser / 2, 0, 7); g.fill(); g.stroke(); g.restore();
    }
  };

  // 畫布大小跟著內容（含捲動高度）
  useEffect(() => {
    const b = box.current, c = cv.current; if (!b || !c) return;
    const fit = () => {
      const w = b.offsetWidth, h = b.scrollHeight, r = window.devicePixelRatio || 1, I = st.current;
      if (I.w === w && I.h === h && I.r === r) return;
      I.w = w; I.h = h; I.r = r;
      c.width = w * r; c.height = h * r; c.style.width = w + 'px'; c.style.height = h + 'px';
      redraw();
    };
    const ro = new ResizeObserver(fit); ro.observe(b);
    fit();
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { st.current.sel = null; }, [page]);
  useEffect(() => { redraw(); });   // 換頁、開關畫筆、換工具都重畫
  useEffect(() => () => clearInterval(st.current.fade), []);

  const pos = (e: React.PointerEvent): P => { const b = cv.current!.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const erase = (p: P) => {
    const I = st.current, r = S.w.eraser / 2, l = list();
    const hit = (x: Stroke) => x.pts.some((a, i) => distSeg(p, a, x.pts[i + 1] || a) < r + x.width / 2);
    const left = l.filter(x => isImg(x) || !hit(x));   // 圖片不會被擦掉（用「移動圖片」的 ✕ 刪除）
    if (left.length !== l.length) {
      if (I.cur && !I.cur.saved) { snapshot(); I.cur.saved = true; }   // 一次擦拭只記一步復原
      I.pages[pageRef.current] = left;
    }
    redraw();
  };
  const moveStart = (p: P) => {
    const I = st.current, l = list();
    const sel = I.sel && l.includes(I.sel) ? I.sel : null;
    if (sel && Math.hypot(p[0] - (sel.x + sel.w), p[1] - sel.y) < 18) { snapshot(); I.pages[pageRef.current] = l.filter(x => x !== sel); I.sel = null; redraw(); return; }
    let hit: ImgObj | null = null, mode: 'drag' | 'resize' = 'drag';
    if (sel && Math.abs(p[0] - (sel.x + sel.w)) < 20 && Math.abs(p[1] - (sel.y + sel.h)) < 20) { hit = sel; mode = 'resize'; }
    else for (let i = l.length - 1; i >= 0; i--) { const o = l[i]; if (isImg(o) && p[0] >= o.x && p[0] <= o.x + o.w && p[1] >= o.y && p[1] <= o.y + o.h) { hit = o; break; } }
    if (!hit) { I.sel = null; redraw(); return; }
    snapshot();
    const copy = { ...hit };   // 換成新物件，復原時才回得到移動前的位置
    I.pages[pageRef.current] = l.map(x => (x === hit ? copy : x));
    I.sel = copy;
    I.cur = { move: { mode, start: p, orig: { x: copy.x, y: copy.y, w: copy.w, h: copy.h } } };
    redraw();
  };
  const down = (e: React.PointerEvent) => {
    if (!onRef.current) return;
    e.preventDefault(); try { cv.current!.setPointerCapture(e.pointerId); } catch { /* 舊瀏覽器 */ }
    const p = pos(e), T = S.tool, I = st.current;
    I.hover = p;
    if (T === 'move') return moveStart(p);
    if (T === 'eraser') { I.cur = { erase: true, saved: false }; return erase(p); }
    if (T === 'laser') { clearInterval(I.fade); I.laser = { pts: [p, p], alpha: 1 }; I.cur = { laser: true }; return redraw(); }
    snapshot();
    I.cur = { stroke: { tool: T, color: T === 'hl' ? HL : S.color, width: S.w[kindOf(T)], pts: [p, p], start: p } };
    redraw();
  };
  const move = (e: React.PointerEvent) => {
    const I = st.current, c = I.cur, p = pos(e);
    I.hover = p;
    if (!c) { if (S.tool === 'eraser' && onRef.current) redraw(); return; }
    e.preventDefault();
    if (c.move && I.sel) {
      const dx = p[0] - c.move.start[0], dy = p[1] - c.move.start[1], o = I.sel, g = c.move.orig;
      if (c.move.mode === 'resize') { const w = Math.max(40, g.w + dx); o.w = w; o.h = w * g.h / g.w; } else { o.x = g.x + dx; o.y = g.y + dy; }
      return redraw();
    }
    if (c.erase) return erase(p);
    if (c.laser && I.laser) { I.laser.pts.push(p); if (I.laser.pts.length > 400) I.laser.pts.shift(); return redraw(); }
    if (c.stroke) { if (SHAPES.includes(c.stroke.tool)) c.stroke.pts = shape(c.stroke.tool, c.stroke.start!, p); else c.stroke.pts.push(p); }
    redraw();
  };
  const up = () => {
    const I = st.current, c = I.cur; if (!c) return;
    I.cur = null;
    if (c.laser) {   // 放開：0.25 秒淡出（用計時器，畫面在背景也一定會消失）
      const t0 = Date.now();
      clearInterval(I.fade);
      I.fade = window.setInterval(() => {
        if (!I.laser || I.cur) { clearInterval(I.fade); return; }
        I.laser.alpha = Math.max(0, 1 - (Date.now() - t0) / 250);
        if (I.laser.alpha <= 0) { I.laser = null; clearInterval(I.fade); }
        redraw();
      }, 30);
      return;
    }
    if (c.stroke) {
      const s = c.stroke;
      if (s.tool === 'pen' && S.auto) { const fixed = recognize(s.pts); if (fixed) s.pts = fixed; }
      delete s.start;
      list().push(s);
    }
    redraw();
  };

  const setTool = (t: Tool) => { S.tool = t; force(x => x + 1); };
  const undo = () => { const u = st.current.undo[page]; if (u?.length) { st.current.pages[page] = u.pop()!; redraw(); } };
  const clear = () => { if (list().length) { snapshot(); st.current.pages[page] = []; redraw(); } };
  const pickImage = () => {
    const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*';
    f.onchange = () => {
      const file = f.files?.[0]; if (!file) return;
      const raw = new Image();
      raw.onload = () => {
        const k = Math.min(1, 1600 / Math.max(raw.width, raw.height));   // 大照片先縮小，避免平板記憶體不足
        const c = document.createElement('canvas'); c.width = Math.round(raw.width * k); c.height = Math.round(raw.height * k);
        c.getContext('2d')!.drawImage(raw, 0, 0, c.width, c.height);
        const el = new Image();
        el.onload = () => {
          const I = st.current, b = box.current!;
          const sc = b.closest('.overflow-y-auto') as HTMLElement | null;
          const top = Math.max(0, (sc ? sc.scrollTop : 0) + 40);
          const s = Math.min(1, I.w * 0.6 / c.width, Math.max(200, window.innerHeight * 0.5) / c.height);
          const w = c.width * s, h = c.height * s;
          const obj: ImgObj = { img: true, el, x: (I.w - w) / 2, y: Math.min(top, Math.max(0, I.h - h - 10)), w, h, pts: [], width: 0 };
          snapshot(); list().push(obj); I.sel = obj; S.tool = 'move'; force(x => x + 1);
          toast('已匯入圖片：拖曳可移動，拖右下角藍色方塊縮放，按右上角 ✕ 刪除；換成筆就能在圖上寫字');
        };
        el.src = c.toDataURL('image/jpeg', 0.9);
      };
      raw.onerror = () => toast('這個檔案無法當成圖片開啟');
      raw.src = URL.createObjectURL(file);
    };
    f.click();
  };

  const T = S.tool, K = kindOf(T), rg = RANGE[K] || RANGE.pen;
  const colorful = T === 'pen' || SHAPES.includes(T);
  const b = (active: boolean, label: ReactNode, fn: () => void, title?: string) => (
    <button type="button" title={title} onClick={fn}
      className={cx('min-h-10 whitespace-nowrap rounded-lg border px-2.5 text-sm', active ? 'border-brand bg-brand text-white' : 'border-line bg-white')}>{label}</button>
  );
  return <>
    <div ref={box} className="relative">
      {children}
      <canvas ref={cv} className={cx('absolute left-0 top-0 z-[2]', on ? 'cursor-crosshair touch-none' : 'pointer-events-none')}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
        onPointerLeave={() => { st.current.hover = null; if (!st.current.cur) redraw(); }} />
    </div>
    {on && (
      <div className="sticky bottom-0 z-10 -mx-4 mt-3 flex flex-wrap items-center gap-1.5 border-t border-line bg-white/95 px-3 py-2 backdrop-blur">
        {b(T === 'pen', '✏️ 筆', () => setTool('pen'))}{b(T === 'hl', '🖍️ 螢光', () => setTool('hl'))}{b(T === 'line', '📏 直線', () => setTool('line'))}
        {b(T === 'rect', '▭', () => setTool('rect'), '矩形：從一角拖到對角')}{b(T === 'tri', '△', () => setTool('tri'), '三角形：拖出外框')}{b(T === 'circle', '◯', () => setTool('circle'), '圓形：從圓心往外拖')}
        {b(S.auto, '✨ 自動圖形', () => { S.auto = !S.auto; if (S.auto) S.tool = 'pen'; force(x => x + 1); toast(S.auto ? '自動圖形已開啟：手畫直線、圓、三角形、矩形，停筆後會自動拉正' : '自動圖形已關閉：筆跡保持手寫原樣'); }, '手畫停筆後自動變成直線、圓形、三角形或矩形')}
        {b(T === 'laser', '🔴 雷射筆', () => setTool('laser'), '按住時顯示紅色軌跡，放開就消失')}
        {b(T === 'eraser', '🧽 橡皮擦', () => setTool('eraser'), '碰到的筆畫整條擦掉')}
        {b(false, '🖼️ 匯入圖片', pickImage, '從平板相簿、相機或檔案匯入圖片')}{b(T === 'move', '✋ 移動圖片', () => setTool('move'), '拖曳移動、右下角縮放、右上角刪除')}
        <span className="mx-1 h-6 w-px bg-line" />
        {COLORS.map(([c, n]) => (
          <button key={c} type="button" title={n} onClick={() => { if (!SHAPES.includes(S.tool)) S.tool = 'pen'; S.color = c; force(x => x + 1); }}
            className={cx('h-8 w-8 rounded-full border-2', colorful && S.color === c ? 'border-slate-800 ring-2 ring-offset-1' : 'border-white')} style={{ background: c }} />
        ))}
        {T !== 'move' && <label className="flex items-center gap-1.5 text-sm text-muted" title={rg[2]}>
          <span>{rg[2]}</span>
          <input type="range" min={rg[0]} max={rg[1]} value={S.w[K]} onChange={e => { S.w[K] = Number(e.target.value); force(x => x + 1); }} />
          <i className="inline-block rounded-full" style={{ width: Math.min(S.w[K], 40), height: Math.min(S.w[K], 40),
            background: T === 'eraser' ? 'transparent' : T === 'hl' ? HL : T === 'laser' ? '#ff2020' : S.color, border: T === 'eraser' ? '2px dashed #cbd5e1' : 0 }} />
        </label>}
        <span className="mx-1 h-6 w-px bg-line" />
        {b(false, '↶ 復原', undo)}{b(false, '🗑️ 清除', clear)}{b(false, '✕ 收起畫筆', onOff)}
      </div>
    )}
  </>;
}
