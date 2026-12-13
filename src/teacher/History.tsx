// 歷屆統計：某單元各題答錯率、選項分布、迷思分布（含已畢業彙總）
import { useState } from 'react';
import { call } from '../api.ts';
import { Card, ErrorBox, Loading, Muted, Select, cx, stageName, useLoad, Rich } from '../ui.tsx';
import { ViewBar, useT } from './Teacher.tsx';

export function History() {
  const t = useT();
  const [cohort, setCohort] = useState('');
  const r = useLoad(() => call('history', { unit: t.unit, cohort: cohort || null }), [t.unit, cohort]);
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  return <>
    <Card>
      <ViewBar units={d.units} unit={d.unit} right={
        <Select value={d.cohort} onChange={setCohort} options={[{ value: '', label: '全部屆別' }, ...d.cohorts.map((c: any) => ({ value: String(c.year), label: c.label }))]} />} />
      <Muted>各屆學生在這個單元的作答統計（畢業生彙總後只留統計）。{d.archived.length ? '已彙總：' + d.archived.join('、') + ' 年畢業。' : ''}</Muted>
    </Card>
    <Card title={`各題答錯率（${d.items.length} 題）`}>
      {d.items.length ? d.items.map((x: any) => (
        <details key={x.qid} className="border-t border-line py-2 first:border-0">
          <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-2">
            <b className={cx('w-14', x.rate >= 50 ? 'text-bad' : '')}>{x.rate}%</b>
            <span className="min-w-0 flex-1"><Rich text={x.stem} /></span>
            <span className="text-xs text-muted">{stageName(x.stage)}・{x.concept}・{x.n} 次</span>
          </summary>
          <div className="mt-2 pl-16 text-sm">
            {x.options.map((o: any) => (
              <div key={o.letter} className="my-1 flex items-center gap-2">
                <span className={cx('w-40 truncate', o.correct && 'font-bold text-st-pass')}>({o.letter}) <Rich text={o.text} /></span>
                <div className="h-2.5 flex-1 overflow-hidden rounded bg-slate-100"><div className={cx('h-full', o.correct ? 'bg-st-pass' : 'bg-brand')} style={{ width: (x.n ? o.count / x.n * 100 : 0) + '%' }} /></div>
                <span className="w-10 text-right">{o.count}</span>
              </div>
            ))}
            <Muted>看答案 {x.rev}・未作答 {x.unanswered}・{x.qid}</Muted>
          </div>
        </details>
      )) : <Muted>這個單元還沒有作答資料。</Muted>}
    </Card>
    {d.misconceptions.length > 0 && (
      <Card title="迷思概念">
        {d.misconceptions.map((m: any) => <p key={m.code} className="my-1 text-[15px]"><b>{m.name}</b>：{m.count} 次{m.correct && <span className="text-muted">　正確觀念：{m.correct}</span>}</p>)}
      </Card>
    )}
  </>;
}
