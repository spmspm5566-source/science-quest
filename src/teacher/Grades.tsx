// 平時成績：依段考區間算每個小單元的平時成績；段考／複習考日期設定；複製到 Excel
import { useState } from 'react';
import { call } from '../api.ts';
import { Btn, Card, ErrorBox, Input, Loading, Muted, Select, copyTsv, errMsg, stageName, useLoad, useUi } from '../ui.tsx';
import { ViewBar, useT } from './Teacher.tsx';

export function Grades() {
  const t = useT();
  const { toast } = useUi();
  const [term, setTerm] = useState('');
  const [exam, setExam] = useState('');
  const r = useLoad(() => call('grades', { view: t.view, term, examNo: exam }), [t.view, term, exam]);
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  if (d.elite) return <Card><ViewBar views={d.views} view={d.view} /><Muted>菁英班不算平時成績（菁英班成績會在學生原班沒有成績時補上）。請選原班。</Muted></Card>;
  const units: { unit: string; name: string }[] = d.units;
  const reviews: { unit: string; name: string }[] = d.reviews || [];
  const recites: { unit: string; name: string; pass: number }[] = d.recites || [];
  const copy = async () => {
    try {
      await copyTsv([['班級', '座號', '姓名', ...recites.map(u => '背誦：' + u.name), ...units.map(u => u.name), ...reviews.map(u => '複習：' + u.name)],
        ...d.rows.map((x: any) => [x.cls, x.seat, x.name, ...recites.map(u => x.cscores[u.unit]), ...units.map(u => x.scores[u.unit]), ...reviews.map(u => x.rscores[u.unit])])]);
      toast('已複製，可以直接貼到 Excel 或成績系統');
    } catch { toast('瀏覽器不允許複製，請改用電腦版'); }
  };
  return <>
    <Card>
      <ViewBar views={d.views} view={d.view} right={<Btn small kind="ghost" onClick={copy}>複製到 Excel</Btn>} />
      <div className="flex flex-wrap gap-2">
        <Select label="學期" value={d.term} onChange={v => { setTerm(v); setExam(''); }} options={d.terms.map((x: string) => ({ value: x, label: x }))} />
        <Select label="區間" value={String(d.exam)} onChange={setExam} options={d.exams.map((e: any) => ({ value: String(e.no), label: e.label }))} />
      </div>
      <Muted className="mt-2">每個小單元一筆平時成績＝保底分＋級距 × 表現比例。各關保底 {d.bases.join('、')}、級距 {d.spans.join('、')}；表現權重（{d.stages.map((s: string, i: number) => stageName(s) + ' ' + d.perf[i]).join('、')}）。滑過或點分數可以看算法。</Muted>
      {d.noTop?.units.length > 0 && <Muted className="mt-1">{stageName('L5')}沒有題目、或題目太少只供練習的單元，最後一關是{stageName('L3')}，通過可得 {d.noTop.base}～100 分：{d.noTop.units.join('、')}。</Muted>}
      {recites.length > 0 && <Muted className="mt-1">📖 背誦另成一筆平時成績：第 1 次及格＝原分數；補考才及格，最高算到該單元的及格分（{[...new Set(recites.map(r => r.pass))].join('、')} 分）；還沒及格顯示目前最高分（紅字，要補考）。</Muted>}
      {d.lowerReview && <Muted className="mt-1">📘 三年級做二年級的單元，分數列在後面的「複習成績」，不算進平時成績；算法和小單元平時成績相同。</Muted>}
      {reviews.some(u => !u.unit.startsWith('low')) && <Muted className="mt-1">📘 大單元複習另成一筆「複習成績」，不算進上面的小單元平時成績：各關保底 {d.reviewRule.bases.join('、')}、級距 {d.reviewRule.spans.join('、')}、表現權重 {d.reviewRule.names.map((n: string, i: number) => n + ' ' + d.reviewRule.perf[i]).join('、')}（設定頁可改「複習成績保底」「複習成績級距」「複習表現權重」）。綜合複習改成自由練習、不計分。</Muted>}
    </Card>
    <Card title={`成績（${d.rows.length} 人）`}>
      {units.length || reviews.length || recites.length ? (
        <div className="max-h-[75vh] overflow-auto"><table className="tbl">
          <thead><tr><th className="sticky-col">座號・姓名</th>{recites.map(u => <th key={'c' + u.unit} className="bg-amber-50">📖 背誦 {u.name}</th>)}{units.map(u => <th key={u.unit}>{u.name}</th>)}{reviews.map(u => <th key={u.unit} className="bg-indigo-50">📘 {u.name}</th>)}</tr></thead>
          <tbody>{d.rows.map((x: any) => (
            <tr key={x.cls + x.seat}>
              <td className="sticky-col whitespace-nowrap">{x.cls}-{x.seat} {x.name}</td>
              {recites.map(u => { const v = x.cscores[u.unit]; return <td key={'c' + u.unit} title={x.cdetail[u.unit]} onClick={() => x.cdetail[u.unit] && toast(x.name + '：' + x.cdetail[u.unit])} className={'cursor-help bg-amber-50/40' + (v != null && v < u.pass ? ' font-bold text-bad' : '')}>{v ?? '—'}</td>; })}
              {units.map(u => <td key={u.unit} title={x.detail[u.unit]} onClick={() => x.detail[u.unit] && toast(x.name + '：' + x.detail[u.unit])} className="cursor-help">{x.scores[u.unit] ?? '—'}</td>)}
              {reviews.map(u => <td key={u.unit} title={x.rdetail[u.unit]} onClick={() => x.rdetail[u.unit] && toast(x.name + '：' + x.rdetail[u.unit])} className="cursor-help bg-indigo-50/40">{x.rscores[u.unit] ?? '—'}</td>)}
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Muted>這個區間還沒有正式闖關成績。</Muted>}
    </Card>
    <DatesCard key={'e' + d.term + d.dates.join()} title="段考日期" kind="段考" term={d.term} range={d.termRange} dates={d.dates} onSaved={r.reload} />
    <DatesCard key={'r' + d.term + d.reviewDates.join()} title="複習考日期" kind="複習考" term={d.term} range={d.termRange} dates={d.reviewDates} onSaved={r.reload}
      note="模擬複習考的日期只影響錯題加強（考前 14 天～考後 7 天答錯的題目標 🔥 優先出），不影響平時成績。" />
  </>;
}

function DatesCard({ title, kind, term, range, dates, onSaved, note }: { title: string; kind: string; term: string; range: string[]; dates: string[]; onSaved: () => void; note?: string }) {
  const { toast } = useUi();
  const [text, setText] = useState(dates.join(', '));
  const save = async () => {
    try {
      await call('setExamDates', { kind, term, list: text.split(/[,，、\s]+/).filter(Boolean) });
      toast(title + '已儲存'); onSaved();
    } catch (e) { toast(errMsg(e)); }
  };
  return (
    <Card title={`${title}（${term} 學期）`}>
      <Muted className="mb-2">{note || '段考日期決定平時成績的區間，也讓考前 14 天～考後 2 天答錯的題目在錯題加強標 ⚡ 優先出。'} 日期格式 2026-10-15，多個用逗號分開；範圍 {range[0]}～{range[1]}。</Muted>
      <div className="flex gap-2"><Input value={text} onChange={e => setText(e.target.value)} placeholder="2026-10-15, 2026-12-20" /><Btn onClick={save}>儲存</Btn></div>
    </Card>
  );
}
