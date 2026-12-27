// 組卷與練習開關：每關的共同卷（一次組卷、重新組卷）、練習中／挑戰中
import { useState } from 'react';
import { call } from '../api.ts';
import { Btn, Card, ErrorBox, Loading, Muted, cx, errMsg, fmtTime, stageName, useUi, Rich } from '../ui.tsx';
import { ViewBar } from './Teacher.tsx';
import { useDashboard } from './Progress.tsx';

export function Papers() {
  const { ask, toast } = useUi();
  const r = useDashboard();
  const [list, setList] = useState<{ stage: string; items: any[] } | null>(null);
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  const cls = d.prepModes[0]?.cls || '全部';
  const run = async (fn: () => Promise<unknown>, msg?: string) => { try { await fn(); if (msg) toast(msg); r.reload(); } catch (e) { toast(errMsg(e)); } };

  const buildAll = async (unit: string, rebuild: boolean) => {
    const scope = unit ? '「' + d.unitName + '」' : '所有單元';
    const m = rebuild ? `把${scope}的共同卷全部重新組卷？之後第一次作答的學生會拿到新卷（已開始作答的不受影響）。` : `替${scope}中還沒建立的共同卷一次組好？已建立的會保留。`;
    if (!(await ask(m, rebuild ? '全部重新組卷' : '一次組卷', rebuild))) return;
    run(async () => { const x = await call('buildPapers', { unit, rebuild }); toast(`新組 ${x.built} 關、保留 ${x.kept} 關`); });
  };
  const rebuild = async (stage: string, exists: boolean) => {
    if (exists && !(await ask(`重新組「${stageName(stage)}」的共同卷？`, '重新組卷'))) return;
    run(async () => setList({ stage, items: await call('rebuildPaper', { unit: d.unit, stage }) }));
  };
  const mode = (stage: string, m: string) => run(() => call('setPrepMode', { cls, unit: d.unit, stage, mode: m }), (stage ? stageName(stage) : '全部關卡') + ' 改成「' + m + '」');

  return <>
    <Card>
      <ViewBar views={d.views} view={d.view} units={d.units} unit={d.unit} />
    </Card>
    <Card title="練習中／挑戰中" right={<span className="text-sm text-muted">套用範圍：{cls === '全部' ? '全部班級' : cls + ' 班'}</span>}>
      <Muted className="mb-3">「練習中」：學生可以一直練習（不計分、不影響過關、不用共同卷的題目，還沒解鎖的關也能練）。切回「挑戰中」才開始正式計分。選「全部學生」範圍時會清掉各班自己的設定。</Muted>
      <div className="mb-3 flex flex-wrap gap-2">
        <Btn small kind="warn" onClick={() => mode('', '練習中')}>這個單元全部改練習中</Btn>
        <Btn small kind="ghost" onClick={() => mode('', '挑戰中')}>這個單元全部改挑戰中</Btn>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {d.prepModes.map((p: any) => (
          <div key={p.stage} className="rounded-xl border border-line p-3">
            <b>{stageName(p.stage)}</b>{p.practiceOnly && <div className="text-xs text-amber-800">題目較少，切到挑戰中也只練習、不記分</div>}
            <div className="mt-2 grid grid-cols-2 gap-1">
              {['練習中', '挑戰中'].map(m => (
                <button key={m} type="button" onClick={() => p.mode !== m && mode(p.stage, m)}
                  className={cx('min-h-10 rounded-lg border-2 text-sm', p.mode === m ? (m === '練習中' ? 'border-amber-500 bg-amber-50 font-bold text-amber-800' : 'border-brand bg-brand-soft font-bold text-brand') : 'border-line text-muted')}>{m}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Card>
    <Card title="共同卷">
      <Muted className="mb-3">每一關的第一次作答，全班都用同一份「共同卷」（題目相同、順序和選項會打亂）。第一位學生進入時系統會自動組卷，老師也可以在這裡重新組卷；已經開始作答的學生不受影響。共同卷不分班級。</Muted>
      <div className="mb-3 flex flex-wrap gap-2">
        <Btn small onClick={() => buildAll(d.unit, false)}>本單元各關一次組卷</Btn>
        <Btn small kind="ghost" onClick={() => buildAll('', false)}>所有單元一次組卷</Btn>
        <Btn small kind="danger" onClick={() => buildAll('', true)}>所有單元全部重新組卷</Btn>
      </div>
      <div className="overflow-x-auto"><table className="tbl">
        <thead><tr><th>關卡</th><th>題庫題數</th><th>共同卷</th><th></th></tr></thead>
        <tbody>{d.papers.map((p: any) => (
          <tr key={p.stage}>
            <td>{stageName(p.stage)}</td><td>{p.pool}</td>
            <td>{p.exists ? <>已建立<br /><span className="text-xs text-muted">{p.builder}・{fmtTime(p.time)}</span></> : <span className="text-muted">尚未建立</span>}</td>
            <td>{p.practiceOnly ? <span className="text-sm text-muted">只練習、不記分，不用共同卷</span> : <Btn small kind="ghost" onClick={() => rebuild(p.stage, p.exists)}>{p.exists ? '重新組卷' : '立即組卷'}</Btn>}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {list && <div className="mt-4">
        <h3 className="mb-2 font-bold">{stageName(list.stage)} 新的共同卷（{list.items.length} 題）</h3>
        <ol className="list-decimal pl-6 text-[15px]">{list.items.map(x => <li key={x.qid} className="my-1"><Rich text={x.stem} />… <span className="text-xs text-muted">{x.concept}</span></li>)}</ol>
      </div>}
    </Card>
  </>;
}
