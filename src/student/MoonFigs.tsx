// 背誦題的月相圖（2026-12-16）：學習單句子裡的 [[月相:新月,眉月,…]] 由這裡畫出，依序標 A、B、C…
// 畫法：北半球面向南方看（左東右西），上半月右邊（西）亮、下半月左邊（東）亮。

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

export function ClozeFig({ spec }: { spec: string }) {
  const [kind, list = ''] = spec.split(':');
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
