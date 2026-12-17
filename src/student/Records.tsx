// 我的紀錄（學生）／個別學生紀錄（老師後台共用）
import { call } from '../api.ts';
import { Card, ErrorBox, H3, Loading, Muted, RateBar, fmtTime, stageName, useLoad } from '../ui.tsx';

const KIND: Record<string, string> = { A: '共同卷', personal: '個人卷', practice: '重複練習', wrong: '錯題加強', review: '綜合複習', live: '課堂練習', prep: '練習（不計分）' };
const MODE: Record<string, string> = { solo: '獨立', helped: '被協助', practice: '練習' };

export function Records() {
  const r = useLoad(() => call('records'), []);
  if (r.error) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  return <Card title="我的紀錄"><RecordsBody d={r.data} /></Card>;
}

export function RecordsBody({ d }: { d: any }) {
  const stageRows = (d.stageAvg as any[]).filter(x => x.count);
  return <>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Kpi label="總平均" value={d.totalAvg ?? '—'} />
      <Kpi label="作答次數" value={d.attempts.length} />
      <Kpi label="已過關" value={(d.stageAvg as any[]).filter(x => x.status === '已過關').length + ' 關'} />
    </div>

    {d.sceneAvg.length > 0 && <>
      <H3>各場合成績（分開統計，第八節不列入平時成績）</H3>
      <div className="flex flex-wrap gap-2">{d.sceneAvg.map((s: any) => <Kpi key={s.label} label={s.label + `（${s.count} 次）`} value={s.avg ?? '—'} />)}</div>
    </>}

    {d.disputes?.length > 0 && <>
      <H3>我提出的疑義</H3>
      {d.disputes.map((x: any) => <DisputeCard key={x.id} x={x} />)}
    </>}

    <H3>各關平均</H3>
    {stageRows.length ? (
      <div className="overflow-x-auto"><table className="tbl">
        <thead><tr><th>單元</th><th>關卡</th><th>狀態</th><th>次數</th><th>平均</th></tr></thead>
        <tbody>{stageRows.map(x => <tr key={x.unit + x.stage}><td>{x.name}</td><td>{stageName(x.stage)}</td><td>{x.status}</td><td>{x.count}</td><td>{x.avg}</td></tr>)}</tbody>
      </table></div>
    ) : <Muted>還沒有作答紀錄</Muted>}

    {d.topMis.length > 0 && <>
      <H3>我常出現的迷思</H3>
      {d.topMis.map((m: any) => (
        <div key={m.code} className="my-2 rounded-lg bg-red-50 px-3 py-2 text-[15px] leading-relaxed">
          <b>{m.name}</b>（{m.count} 次）{m.idea && <div>可能以為：{m.idea}</div>}{m.correct && <div>正確觀念：{m.correct}</div>}
        </div>
      ))}
    </>}

    {d.weakConcepts.length > 0 && <>
      <H3>需要加強的觀念</H3>
      {d.weakConcepts.map((c: any) => <RateBar key={c.code} label={c.name} n={c.wrong} total={c.total} />)}
    </>}

    <H3>每一次作答</H3>
    {d.attempts.length ? (
      <div className="max-h-[70vh] overflow-auto"><table className="tbl">
        <thead><tr><th>時間</th><th>單元・關卡</th><th>卷別</th><th>分數</th><th>方式</th><th>場合</th></tr></thead>
        <tbody>{[...d.attempts].reverse().map((a: any, i: number) => (
          <tr key={i}>
            <td className="whitespace-nowrap">{fmtTime(a.time)}</td>
            <td>{a.name}・{stageName(a.stage)}{a.no ? <span className="text-muted">（第 {a.no} 次）</span> : null}</td>
            <td className="whitespace-nowrap">{KIND[a.kind] || a.kind}</td>
            <td className={a.passed ? 'font-bold text-st-pass' : 'text-bad'}>{a.score}{a.revealed ? <span className="text-xs text-muted">（看 {a.revealed} 題）</span> : null}</td>
            <td className="whitespace-nowrap">{MODE[a.mode] || a.mode}{a.helper ? '：' + a.helper : ''}</td>
            <td className="whitespace-nowrap">{a.scene}</td>
          </tr>
        ))}</tbody>
      </table></div>
    ) : <Muted>還沒有作答紀錄</Muted>}
  </>;
}

const DISPUTE_COLOR: Record<string, string> = { pending: 'border-st-coop bg-amber-50', accepted: 'border-st-pass bg-green-50', rejected: 'border-slate-400 bg-slate-50' };
/** 答案疑義的結果（審核中／算對／維持原判＋老師說明） */
export function DisputeCard({ x }: { x: any }) {
  return (
    <div className={'my-2 rounded-r-xl border-l-4 px-3 py-2 text-[15px] leading-relaxed ' + (DISPUTE_COLOR[x.status] || '')}>
      <div className="flex flex-wrap items-center gap-x-2"><b>{x.statusLabel}</b><span className="text-sm text-muted">{x.unitName}・{stageName(x.stage)}・{fmtTime(x.at)}</span></div>
      {x.stem && <div className="stem mt-1">{x.stem}</div>}
      <div>我的答案：{x.given || '（未作答）'}；原本的正確答案：{x.rightAnswer}</div>
      <div className="text-muted">我的理由：{x.reason}</div>
      {x.reply && <div>老師說明：{x.reply}</div>}
    </div>
  );
}

export function Kpi({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return <div className="min-w-32 rounded-xl border border-line px-3 py-2"><b className="block text-2xl">{value}</b><span className="text-sm text-muted">{label}</span></div>;
}
