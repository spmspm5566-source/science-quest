// 第一次登入：選班級座號 → 確認姓名送出 → 等老師確認；分組期間開始時填組別與角色
import { useState } from 'react';
import { call } from '../api.ts';
import type { InitData } from '../types.ts';
import { Btn, Card, Muted, cx, errMsg, useUi } from '../ui.tsx';

export function Onboard({ init, reload }: { init: InitData; reload: () => void }) {
  if (init.graduated) return <Card title="恭喜畢業！"><p>你已經畢業了（{init.graduated}），系統不能再登入。謝謝你這幾年的努力！</p></Card>;
  if (init.pending) return <Pending p={init.pending} reload={reload} />;
  if (init.bind) return <Bind options={init.bind} reload={reload} />;
  if (init.me.student?.needGroup) return <GroupForm init={init} reload={reload} />;
  return null;
}

function Pending({ p, reload }: { p: NonNullable<InitData['pending']>; reload: () => void }) {
  const { ask, toast } = useUi();
  return (
    <Card title="已送出，等待老師確認">
      <p className="leading-relaxed">你申請的是 <b>{p.cls} 班 {p.seat} 號 {p.name}</b>。請等老師按「確認」。</p>
      <p className="mt-2 rounded-xl bg-amber-50 p-3 font-bold leading-relaxed text-amber-900">老師確認後，要再按下面的「重新整理」，才能進入闖關系統。</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Btn onClick={reload}>重新整理</Btn>
        <Btn kind="plain" onClick={async () => {
          if (!(await ask('取消這次申請，重新選班級和座號？', '取消申請', true))) return;
          try { await call('cancelBind'); reload(); } catch (e) { toast(errMsg(e)); }
        }}>選錯了，重新選</Btn>
      </div>
    </Card>
  );
}

function Bind({ options, reload }: { options: NonNullable<InitData['bind']>; reload: () => void }) {
  const { toast } = useUi();
  const [cls, setCls] = useState('');
  const [found, setFound] = useState<{ cls: string; seat: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const seats = options.find(o => o.cls === cls)?.seats || [];
  const lookup = async (seat: string) => {
    setBusy(true);
    try { setFound(await call('bindLookup', { cls, seat })); } catch (e) { toast(errMsg(e)); } finally { setBusy(false); }
  };
  const send = async () => {
    setBusy(true);
    try { await call('bind', { cls: found!.cls, seat: found!.seat }); reload(); } catch (e) { toast(errMsg(e)); setBusy(false); }
  };
  return (
    <Card title="第一次登入：請選你的班級和座號">
      {!found && <>
        <Muted>先點班級，再點自己的座號。名單裡沒有你，或座號已經被別人選走，請找老師。</Muted>
        <div className="mt-3 flex flex-wrap gap-2">
          {options.map(o => (
            <button key={o.cls} type="button" onClick={() => setCls(o.cls)}
              className={cx('min-h-12 min-w-20 rounded-xl border-2 px-4 text-lg font-semibold', cls === o.cls ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-white')}>
              {o.cls}
            </button>
          ))}
        </div>
        {cls && <>
          <h3 className="mb-2 mt-5 font-bold">{cls} 班的座號</h3>
          <div className="grid grid-cols-5 gap-2 sm:grid-cols-8 md:grid-cols-10">
            {seats.map(s => <Btn key={s} kind="plain" disabled={busy} className="min-h-12 text-lg" onClick={() => lookup(s)}>{s}</Btn>)}
          </div>
        </>}
      </>}
      {found && <>
        <p className="text-lg leading-relaxed">你是 <b className="text-2xl">{found.cls} 班 {found.seat} 號 {found.name}</b> 嗎？</p>
        <Muted className="mt-1">送出後要等老師確認；老師確認後，再按「重新整理」才能進入闖關系統。</Muted>
        <div className="mt-4 flex flex-wrap gap-2">
          <Btn disabled={busy} onClick={send}>是，送出申請</Btn>
          <Btn kind="plain" onClick={() => setFound(null)}>不是，重新選</Btn>
        </div>
      </>}
    </Card>
  );
}

function GroupForm({ init, reload }: { init: InitData; reload: () => void }) {
  const { toast } = useUi();
  const max = init.groupMax || 10;
  const roles = init.roles || ['組長', '準組長', '助教', '組員'];
  const [group, setGroup] = useState('');
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await call('setGroup', { group, role }); toast('分組已送出'); reload(); } catch (e) { toast(errMsg(e)); setBusy(false); }
  };
  return (
    <Card title="請填寫這次的分組">
      <Muted>這是第 {init.period} 次分組。填好後要修改請找老師。</Muted>
      <h3 className="mb-2 mt-4 font-bold">組別</h3>
      <div className="grid grid-cols-5 gap-2 sm:grid-cols-10">
        {Array.from({ length: max }, (_, i) => String(i + 1)).map(g => (
          <button key={g} type="button" onClick={() => setGroup(g)}
            className={cx('min-h-12 rounded-xl border-2 text-lg font-semibold', group === g ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-white')}>{g}</button>
        ))}
      </div>
      <h3 className="mb-2 mt-4 font-bold">角色</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {roles.map(r => (
          <button key={r} type="button" onClick={() => setRole(r)}
            className={cx('min-h-12 rounded-xl border-2 text-lg', role === r ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-line bg-white')}>{r}</button>
        ))}
      </div>
      <Btn className="mt-5 w-full sm:w-auto" disabled={!group || !role || busy} onClick={send}>送出：第 {group || '?'} 組・{role || '?'}</Btn>
    </Card>
  );
}

