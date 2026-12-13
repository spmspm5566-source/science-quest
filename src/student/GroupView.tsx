// 本組：組員各關狀態；組長、準組長（今天都缺席時由助教）按「本組共學完成」解鎖待共學的組員
import { useState } from 'react';
import { call } from '../api.ts';
import { Btn, Card, Chip, ErrorBox, Loading, Muted, Select, errMsg, stageName, useLoad, useUi } from '../ui.tsx';

export function GroupView({ onChanged }: { onChanged: () => void }) {
  const { ask, toast } = useUi();
  const g = useLoad(() => call('group'), []);
  const [unit, setUnit] = useState('');
  if (g.error) return <ErrorBox error={g.error} retry={g.reload} />;
  if (!g.data) return <Loading />;
  const d = g.data;
  const units: { unit: string; name: string; stages: string[] }[] = d.units;
  // 預設：有人待共學的單元，否則第一個有作答的單元
  const coopUnit = units.find(u => d.members.some((m: any) => u.stages.some(st => m.status[u.unit]?.[st] === '待共學')));
  const cur = units.find(u => u.unit === unit) || coopUnit || units[0];
  if (!cur) return <Card title={d.groupLabel}><Muted>沒有單元</Muted></Card>;

  const done = async (stage: string) => {
    const names = d.members.filter((m: any) => m.status[cur.unit]?.[stage] === '待共學').map((m: any) => m.name);
    if (!(await ask(<>確認本組已經一起討論完「{cur.name}・{stageName(stage)}」？<br />會解鎖：{names.join('、')}</>, '本組共學完成'))) return;
    try { const r = await call('coopDone', { unit: cur.unit, stage }); toast('已解鎖 ' + r.names.join('、')); g.reload(); onChanged(); } catch (e) { toast(errMsg(e)); }
  };

  return (
    <Card title={`${d.groupLabel || '第 ' + d.group + ' 組'}`}>
      <Select className="mb-3 w-full" value={cur.unit} onChange={setUnit} options={units.map(u => ({ value: u.unit, label: u.name }))} />
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead><tr><th className="sticky-col">組員</th>{cur.stages.map(st => <th key={st}>{stageName(st)}</th>)}</tr></thead>
          <tbody>
            {d.members.map((m: any) => (
              <tr key={m.seat + m.name}>
                <td className="sticky-col whitespace-nowrap">{m.seat} {m.name}<div className="text-xs text-muted">{m.role}</div></td>
                {cur.stages.map(st => <td key={st}><Chip status={m.status[cur.unit]?.[st] || ''} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 className="mb-2 mt-4 font-bold">共學確認</h3>
      {cur.stages.map(st => {
        const waiting = d.members.filter((m: any) => m.status[cur.unit]?.[st] === '待共學');
        if (!waiting.length) return null;
        const c = d.confirm[cur.unit]?.[st] || { me: false, anyone: [] };
        return (
          <div key={st} className="my-2 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <span className="flex-1"><b>{stageName(st)}</b>：{waiting.map((m: any) => m.name).join('、')} 待共學</span>
            {d.canCoop && c.me ? <Btn small kind="warn" onClick={() => done(st)}>本組共學完成</Btn>
              : <span className="text-sm text-muted">{c.anyone.length ? '共學後請 ' + c.anyone.join('、') + ' 按確認' : '組內還沒有能確認的人（已過關的組長、準組長，或他們缺席時的助教），共學後請老師確認'}</span>}
          </div>
        );
      })}
      {!cur.stages.some(st => d.members.some((m: any) => m.status[cur.unit]?.[st] === '待共學')) && <Muted>這個單元目前沒有組員待共學。</Muted>}
    </Card>
  );
}
