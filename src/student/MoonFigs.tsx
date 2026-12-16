// 背誦題的月相圖（2026-12-16）：學習單句子裡的 [[月相:新月,眉月,…]] 由這裡畫出，依序標 A、B、C…
// [[軌道:太陽在右／左]]＝月球公轉位置圖（甲乙丙丁）；[[公轉:地軸向右上／左上]]＝地球公轉位置圖（ABCD）。
// 月相畫法：北半球面向南方看（左東右西），上半月右邊（西）亮、下半月左邊（東）亮。

/** 月相在一個月裡的位置（0＝新月、0.5＝滿月） */
const PHASE: Record<string, number> = {
  新月: 0, 朔: 0, 眉月: 0.12, 上弦月: 0.25, 盈凸月: 0.37, 滿月: 0.5, 望: 0.5, 虧凸月: 0.63, 下弦月: 0.75, 殘月: 0.88,
};

function Moon({ k, size = 52 }: { k: number; size?: number }) {
  const r = 20, c = 24, top = `${c} ${c - r}`, bot = `${c} ${c + r}`;
  const rx = Math.abs(Math.cos(2 * Math.PI * k)) * r;
  let lit = '';
  if (Math.abs(k - 0.5) < 0.01) lit = `M ${top} A ${r} ${r} 0 1 1 ${bot} A ${r} ${r} 0 1 1 ${top} Z`;
  else if (k > 0.01 && k < 0.5) {   // 上半月：右邊亮
    lit = `M ${top} A ${r} ${r} 0 0 1 ${bot} A ${rx} ${r} 0 0 ${k < 0.25 ? 0 : 1} ${top} Z`;
  } else if (k > 0.5 && k < 0.99) {   // 下半月：左邊亮
    lit = `M ${top} A ${r} ${r} 0 0 0 ${bot} A ${rx} ${r} 0 0 ${k > 0.75 ? 1 : 0} ${top} Z`;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <circle cx={c} cy={c} r={r} fill="#334155" stroke="#94a3b8" strokeWidth="1" />
      {lit && <path d={lit} fill="#fde68a" />}
    </svg>
  );
}

/** 半邊亮的球：亮的一側朝太陽（side＝1 太陽在右、-1 在左） */
function Ball({ x, y, r, side, lit, dark }: { x: number; y: number; r: number; side: 1 | -1; lit: string; dark: string }) {
  return <>
    <circle cx={x} cy={y} r={r} fill={dark} stroke="#94a3b8" strokeWidth="0.8" />
    <path d={`M ${x} ${y - r} A ${r} ${r} 0 0 ${side === 1 ? 1 : 0} ${x} ${y + r} Z`} fill={lit} />
  </>;
}

/** 月球繞地球公轉圖（由北極上空往下看，不標方向）：太陽在右或左；四個位置固定標 甲（上）乙（左）丙（下）丁（右） */
function Orbit({ sunRight }: { sunRight: boolean }) {
  const cx = 130, cy = 85, R = 52, side = sunRight ? 1 : -1;
  const pos: [string, number, number][] = [['甲', 0, -1], ['乙', -1, 0], ['丙', 0, 1], ['丁', 1, 0]];
  const sx = sunRight ? 246 : 14;
  return (
    <svg width="100%" viewBox="0 0 260 170" style={{ maxWidth: 360 }} aria-hidden="true">
      <circle cx={cx} cy={cy} r={R} fill="none" stroke="#94a3b8" strokeDasharray="4 3" />
      {/* 不畫公轉方向箭頭（老師 2026-12-16：學生要自己知道逆時鐘） */}
      {[0.22, 0.78].map(f => (
        <line key={f} x1={sunRight ? 226 : 34} x2={sunRight ? 196 : 64} y1={170 * f} y2={170 * f} stroke="#f59e0b" strokeWidth="1.4" markerEnd="url(#ray)" />
      ))}
      <defs><marker id="ray" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#f59e0b" /></marker></defs>
      <circle cx={sx} cy={cy} r={12} fill="#fbbf24" />
      <text x={sx} y={cy + 28} textAnchor="middle" fontSize="11" fill="#b45309" fontWeight="bold">太陽</text>
      <Ball x={cx} y={cy} r={15} side={side} lit="#7dd3fc" dark="#1e3a5f" />
      <text x={cx} y={cy + 4} textAnchor="middle" fontSize="9" fill="#fff" fontWeight="bold">地球</text>
      {pos.map(([n, dx, dy]) => (
        <g key={n}>
          <Ball x={cx + dx * R} y={cy + dy * R} r={8} side={side} lit="#fde68a" dark="#334155" />
          <text x={cx + dx * (R + 18)} y={cy + dy * (R + 16) + 5} textAnchor="middle" fontSize="14" fontWeight="bold" fill="#2563eb">{n}</text>
        </g>
      ))}
    </svg>
  );
}

/**
 * 地球繞太陽公轉圖（7-2，老師 2026-12-16）：由北極上空斜看，四個位置固定標 A（後）B（左）C（前）D（右），不標公轉方向。
 * [[公轉:地軸向右上:甲乙丙丁]] 可換代號（選擇題用甲乙丙丁，免得和選項 A～D 混淆）。
 * 地軸向右上（tiltRight）時夏至在 B、冬至在 D；向左上時夏至在 D、冬至在 B（逆時鐘：D→A→B→C）。
 */
function Revolution({ tiltRight, labels = 'ABCD' }: { tiltRight: boolean; labels?: string }) {
  const cx = 130, cy = 100, rx = 100, ry = 50, r = 13, L = 22, side = tiltRight ? -1 : 1;
  const L4 = [...labels].length === 4 ? [...labels] : [...'ABCD'];
  const tx = Math.sin(23.5 * Math.PI / 180) * L * (tiltRight ? 1 : -1), ty = Math.cos(23.5 * Math.PI / 180) * L;
  const pos: [string, number, number, number, number][] = [
    [L4[0], cx, cy - ry, cx + side * 28, cy - ry + 5], [L4[1], cx - rx, cy, cx - rx - 24, cy + 5],
    [L4[2], cx, cy + ry, cx, cy + ry + 32], [L4[3], cx + rx, cy, cx + rx + 24, cy + 5]];
  return (
    <svg width="100%" viewBox="0 0 260 195" style={{ maxWidth: 380 }} aria-hidden="true">
      <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="none" stroke="#94a3b8" strokeDasharray="4 3" />
      <circle cx={cx} cy={cy} r={16} fill="#fbbf24" />
      <text x={cx} y={cy + 4} textAnchor="middle" fontSize="10" fill="#92400e" fontWeight="bold">太陽</text>
      {pos.map(([n, x, y, lx, ly]) => {
        const ang = Math.atan2(cy - y, cx - x) * 180 / Math.PI;
        return (
          <g key={n}>
            <circle cx={x} cy={y} r={r} fill="#1e3a5f" stroke="#94a3b8" strokeWidth="0.8" />
            <path d={`M ${x} ${y - r} A ${r} ${r} 0 0 1 ${x} ${y + r} Z`} fill="#7dd3fc" transform={`rotate(${ang} ${x} ${y})`} />
            <line x1={x - tx} y1={y + ty} x2={x + tx} y2={y - ty} stroke="#dc2626" strokeWidth="1.6" />
            <text x={x + tx * 1.25} y={y - ty * 1.12} textAnchor="middle" fontSize="8" fill="#dc2626" fontWeight="bold">北</text>
            <text x={lx} y={ly} textAnchor="middle" fontSize="14" fontWeight="bold" fill="#2563eb">{n}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function ClozeFig({ spec }: { spec: string }) {
  const [kind, list = '', labels] = spec.split(':');
  if (kind === '軌道') return (
    <span className="my-1 block rounded-lg border border-line bg-slate-50 p-2 text-center">
      <span className="flex justify-center"><Orbit sunRight={!list.includes('左')} /></span>
      <span className="block text-xs text-slate-500">（由北極上空往下看）</span>
    </span>
  );
  if (kind === '公轉') return (
    <span className="my-1 block rounded-lg border border-line bg-slate-50 p-2 text-center">
      <span className="flex justify-center"><Revolution tiltRight={!list.includes('左')} labels={labels} /></span>
      <span className="block text-xs text-slate-500">（由北極上空斜看；紅線是地軸）</span>
    </span>
  );
  if (kind !== '月相') return <span className="text-bad">（圖：{spec}）</span>;
  const names = list.split(/[,，、]/).map(x => x.trim()).filter(Boolean);
  return (
    <span className="my-1 block rounded-lg border border-line bg-slate-50 p-2">
      <span className="flex flex-wrap justify-center gap-2">
        {names.map((n, i) => (
          <span key={i} className="flex flex-col items-center leading-tight">
            <Moon k={PHASE[n] ?? 0} />
            <b className="text-brand">{String.fromCharCode(65 + i)}</b>
          </span>
        ))}
      </span>
      <span className="block text-center text-xs text-slate-500">（北半球面向南方看：左邊是東、右邊是西）</span>
    </span>
  );
}
