// 答案疑義（2026-12-17 老師決定）：學生交卷後對錯題提出疑義，老師決定「算對」（重新計分）或「維持原判」
import { useState } from 'react';
import { call } from '../api.ts';
import { Btn, Card, ErrorBox, Loading, Muted, Rich, cx, errMsg, fmtTime, stageName, useLoad, useUi } from '../ui.tsx';

const FILTERS = [['pending', '待審'], ['done', '已審'], ['all', '全部']] as const;

export function Disputes({ onCount }: { onCount?: (n: number) => void }) {
  const [status, setStatus] = useState<string>('pending');
  const r = useLoad(async () => { const d = await call<any>('teacherDisputes', { status }); onCount?.(d.pending); return d; }, [status]);
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  return <>
    <Card>
      <div className="flex flex-wrap gap-2">
        {FILTERS.map(([k, n]) => (
          <Btn key={k} small kind={status === k ? 'primary' : 'plain'} onClick={() => setStatus(k)}>{n}{k === 'pending' ? `（${d.pending}）` : ''}</Btn>
        ))}
        <Btn small kind="ghost" onClick={r.reload}>重新整理</Btn>
      </div>
      <Muted className="mt-2">學生交卷後覺得答案有問題、或自己的寫法也該算對，可以對錯題按「提出疑義」。「算對」會把這題改成答對、重新計分；如果因此及格，而且是這一關最新的一次作答，會直接過關。「同樣答案的其他作答也算對」適合答案本身有誤、或某種寫法應該接受的情況。要讓以後的作答也自動接受這種寫法，還需要把它加進題庫的可接受答案。</Muted>
    </Card>
    {!d.list.length ? <Card><Muted>{status === 'pending' ? '目前沒有待審的疑義。' : '沒有資料。'}</Muted></Card>
      : d.list.map((x: any) => <Item key={x.id} x={x} onDone={r.reload} />)}
  </>;
}

function Item({ x, onDone }: { x: any; onDone: () => void }) {
  const { toast, ask } = useUi();
  const [reply, setReply] = useState('');
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const decide = async (accept: boolean) => {
    if (accept && all && !(await ask(<>同一題、答案寫「{x.given}」的作答，共 {x.sameCount + 1} 筆都會改成答對並重新計分。確定嗎？</>, '全部算對'))) return;
    setBusy(true);
    try {
      const r = await call<any>('decideDispute', { id: x.id, accept, all: accept && all, reply });
      toast(accept ? `已算對，重新計分 ${r.regraded} 筆作答` : '已維持原判');
      onDone();
    } catch (e) { toast(errMsg(e)); } finally { setBusy(false); }
  };
  const pending = x.status === 'pending';
  return (
    <Card>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <b>{x.who}</b><span className="text-sm text-muted">{x.unitName}・{stageName(x.stage)}・{fmtTime(x.at)}・{x.qid}</span>
        {!pending && <span className={cx('ml-auto rounded px-2 text-sm font-bold', x.status === 'accepted' ? 'bg-green-100 text-st-pass' : 'bg-slate-100 text-muted')}>{x.statusLabel}{x.regraded ? `（改了 ${x.regraded} 筆）` : ''}</span>}
      </div>
      {x.stem && <div className="stem mt-2 rounded-lg bg-slate-50 px-3 py-2"><Rich text={x.stem} /></div>}
      <div className="mt-2">學生答案：<b className="text-bad">{x.given || '（未作答）'}</b></div>
      <div>原本正確答案：<b className="text-st-pass">{x.rightAnswer}</b></div>
      <div className="mt-1 rounded-lg bg-amber-50 px-3 py-2">學生理由：{x.reason}</div>
      {x.explanation && <details className="mt-1 text-[15px]"><summary className="cursor-pointer text-muted">看詳解</summary><div className="stem"><Rich text={x.explanation} /></div></details>}
      {pending ? <div className="mt-3">
        <textarea className="min-h-16 w-full rounded-xl border border-slate-300 p-2" maxLength={300} value={reply} onChange={e => setReply(e.target.value)} placeholder="給學生的說明（可不填）" />
        {x.sameCount > 0 && (
          <label className="mt-1 flex min-h-11 items-center gap-2">
            <input type="checkbox" className="h-5 w-5" checked={all} onChange={e => setAll(e.target.checked)} />
            算對時，同樣答案的其他 {x.sameCount} 筆作答也一併算對
          </label>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <Btn disabled={busy} onClick={() => decide(true)}>✔ 算對</Btn>
          <Btn kind="plain" disabled={busy} onClick={() => decide(false)}>維持原判</Btn>
        </div>
      </div> : <div className="mt-2 text-sm text-muted">{x.decidedBy}・{fmtTime(x.decidedAt)}{x.reply ? '：' + x.reply : ''}</div>}
    </Card>
  );
}
