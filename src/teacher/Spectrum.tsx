// 能力光譜：每位學生 L1～L5 的正確率、趨勢與建議（學生看不到）
import { call } from '../api.ts';
import { Card, ErrorBox, Loading, Muted, cx, useLoad } from '../ui.tsx';
import { Kpi } from '../student/Records.tsx';
import { ViewBar, useT } from './Teacher.tsx';

const TREND: Record<string, string> = { up: '↑', down: '↓', flat: '→', '': '' };
const CELL: Record<string, string> = { ok: 'bg-green-100 text-green-900', weak: 'bg-red-100 text-red-900', few: 'bg-slate-100 text-slate-500' };

function Cell({ c }: { c: any }) {
  return (
    <span className={cx('inline-block min-w-14 rounded-md px-1.5 py-0.5 text-center text-sm', CELL[c.st])} title={`${c.ok}/${c.n} 題`}>
      {c.rate == null ? '—' : c.rate + '%'}<span className="ml-0.5">{TREND[c.trend]}</span>{c.key ? '⚡' : ''}
    </span>
  );
}

export function Spectrum() {
  const t = useT();
  const r = useLoad(() => call('spectrum', { view: t.view, unit: t.unit }), [t.view, t.unit]);
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  return <>
    <Card>
      <ViewBar views={d.views} view={d.view} units={d.units} unit={d.unit} allUnits="全部單元" />
      <Muted>最近 {d.cfg.days} 天、沒看答案的作答（不含練習期）。每層至少 {d.cfg.min} 題才判斷；門檻 {d.cfg.cut.join('、')}%。綠＝穩健、紅＝需加強、灰＝題數不足；↑↓ 是近期與前期比較；⚡＝重複答錯、還沒答對的題目 ≥ {d.cfg.keyMax} 題。</Muted>
      <div className="mt-3 flex flex-wrap gap-2">
        {Object.entries(d.count).map(([k, n]) => <Kpi key={k} label={k} value={n as number} />)}
      </div>
    </Card>
    <Card title="全班合計">
      <div className="flex flex-wrap gap-3">
        {d.levels.map((l: any, i: number) => <div key={l.key} className="text-center"><div className="text-xs text-muted">{l.key} {l.name}</div><Cell c={d.overall[i]} /></div>)}
      </div>
    </Card>
    <Card title={`每位學生（${d.rows.length} 人）`}>
      <div className="max-h-[75vh] overflow-auto"><table className="tbl">
        <thead><tr><th className="sticky-col">學生</th>{d.levels.map((l: any) => <th key={l.key} title={l.hint}>{l.key}<div className="text-xs font-normal text-muted">{l.name}</div></th>)}<th>建議</th></tr></thead>
        <tbody>{d.rows.map((x: any) => (
          <tr key={x.key}>
            <td className="sticky-col whitespace-nowrap"><button type="button" className="text-brand" onClick={() => t.openStudent(x.key)}>{d.multiCls ? x.cls + ' ' : ''}{x.seat} {x.name}</button></td>
            {x.cells.map((c: any, i: number) => <td key={i}><Cell c={c} /></td>)}
            <td className="min-w-48 text-sm"><b>{x.focus.label}</b>{x.focus.rx && <div className="text-muted">{x.focus.rx}</div>}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </Card>
  </>;
}
