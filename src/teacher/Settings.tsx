// 設定（系統管理者才能存）、老師名單、畢業生彙總
import { useEffect, useState } from 'react';
import { call } from '../api.ts';
import { Btn, Card, ErrorBox, Input, Loading, Muted, errMsg, useLoad, useUi } from '../ui.tsx';

const AUTO = ['名單學年度', '目前分組期間'];

export function Settings() {
  const { ask, toast } = useUi();
  const s = useLoad(() => call('getSettings'), []);
  const tl = useLoad(() => call('teachers'), []);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  useEffect(() => { if (s.data) setVals(Object.fromEntries(s.data.items.map((x: any) => [x.key, x.value]))); }, [s.data]);
  if (s.error && !s.data) return <ErrorBox error={s.error} retry={s.reload} />;
  if (!s.data) return <Loading />;

  const save = async () => {
    // 只送改過的欄位：避免蓋掉別的分頁剛存的值（例如平時成績頁的段考日期）
    const orig: Record<string, string> = Object.fromEntries(s.data.items.map((x: any) => [x.key, x.value]));
    const changed = Object.fromEntries(Object.entries(vals).filter(([k, v]) => v !== orig[k]));
    if (!Object.keys(changed).length) { toast('沒有修改'); return; }
    try { const r = await call('saveSettings', { values: changed }); toast('已儲存 ' + r.saved + ' 項設定'); s.reload(); } catch (e) { toast(errMsg(e)); }
  };
  const team = async (p: Promise<unknown>, msg: string) => { try { await p; toast(msg); tl.reload(); } catch (e) { toast(errMsg(e)); } };

  return <>
    <Card title="系統設定" right={<Btn small onClick={save}>儲存設定</Btn>}>
      <Muted className="mb-3">空白＝用預設值（灰字）。只有系統管理者可以儲存；「名單學年度」「目前分組期間」由系統自動維護。</Muted>
      <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        {s.data.items.map((x: any) => (
          <label key={x.key} className="block">
            <span className="mb-1 block text-sm text-muted">{x.key}</span>
            <Input value={vals[x.key] ?? ''} placeholder={x.default || '（空白）'} disabled={AUTO.includes(x.key)}
              onChange={e => setVals(v => ({ ...v, [x.key]: e.target.value }))} />
          </label>
        ))}
      </div>
    </Card>

    <Card title="老師名單">
      {tl.error ? <ErrorBox error={tl.error} /> : !tl.data ? <Loading /> : (
        <div className="mb-3">
          {tl.data.map((m: any) => (
            <div key={m.email} className="flex flex-wrap items-center gap-2 border-t border-line py-2 first:border-0">
              <span className="min-w-0 flex-1 truncate">{m.name || '（未填姓名）'} <span className="text-sm text-muted">{m.email}</span></span>
              <span className="text-sm text-muted">{m.role === 'owner' ? '系統管理者' : '老師'}</span>
              {m.role !== 'owner' && <Btn small kind="danger" onClick={async () => { if (await ask('移除老師 ' + m.email + '？', '移除', true)) team(call('removeTeacher', { email: m.email }), '已移除'); }}>移除</Btn>}
            </div>
          ))}
        </div>
      )}
      <form className="grid gap-2 sm:grid-cols-[1fr_10rem_auto]" onSubmit={e => { e.preventDefault(); team(call('addTeacher', { email, name }), '已加入 ' + email).then(() => { setEmail(''); setName(''); }); }}>
        <Input type="email" placeholder="老師的學校 email" value={email} onChange={e => setEmail(e.target.value)} />
        <Input placeholder="姓名" value={name} onChange={e => setName(e.target.value)} />
        <Btn type="submit" disabled={!email.trim()}>加入老師</Btn>
      </form>
    </Card>

    <Guests />

    <Card title="畢業生彙總">
      <Muted className="mb-2">每年 7/1 起第一次打開系統會自動升年級（三年級畢業）。畢業生的逐題作答會彙總成各題統計（歷屆統計還看得到），然後從主資料刪除。只有系統管理者可以操作。</Muted>
      <Btn small kind="warn" onClick={async () => {
        if (!(await ask('彙總畢業生的作答？逐題紀錄會刪除，只留各題統計，不能復原。', '彙總', true))) return;
        try { const r = await call('archiveGraduates'); toast(r.count ? `已彙總 ${r.count} 位畢業生（${r.years} 年）` : r.msg); } catch (e) { toast(errMsg(e)); }
      }}>彙總畢業生</Btn>
    </Card>
  </>;
}

/** 校外測試帳號：gmail 等非學校帳號，加進來後可以登入，但只能綁測試班（名單備註有「測試」）的座號 */
function Guests() {
  const { ask, toast } = useUi();
  const g = useLoad(() => call('guests'), []);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const run = async (p: Promise<unknown>, msg: string) => { try { await p; toast(msg); g.reload(); return true; } catch (e) { toast(errMsg(e)); return false; } };
  return (
    <Card title="校外測試帳號">
      <Muted className="mb-2">請校外的人幫忙測試：把他的 Google 帳號（例如 gmail）加進來，他就能用自己的帳號登入：第一次要先同意「校外測試須知」（測試版本、不涉及商業或公開使用、不截圖轉傳），畫面會有他帳號的浮水印；題目和本校一樣全部開放（含出版社題庫，須知裡請他不要讓學生使用、不要抄錄轉用）；只能選測試班（399）的座號，申請後一樣要在「本節課」確認。測完按「移除」，他就不能再登入，綁定的座號也會一起解除。只有系統管理者可以加入、移除。</Muted>
      {g.error ? <ErrorBox error={g.error} /> : !g.data ? <Loading /> : (
        <div className="mb-3">
          {!g.data.length && <Muted>目前沒有校外測試帳號。</Muted>}
          {g.data.map((m: any) => (
            <div key={m.email} className="flex flex-wrap items-center gap-2 border-t border-line py-2 first:border-0">
              <span className="min-w-0 flex-1 truncate">{m.name || '（未填姓名）'} <span className="text-sm text-muted">{m.email}</span></span>
              <span className="text-sm text-muted">{m.agreedAt ? '已同意須知 ' + new Date(m.agreedAt).toLocaleString('zh-TW', { hour12: false }) : '還沒同意須知'}</span>
              <Btn small kind="danger" onClick={async () => { if (await ask('移除測試帳號 ' + m.email + '？他將不能再登入，綁定的測試座號也會解除。', '移除', true)) run(call('removeGuest', { email: m.email }), '已移除'); }}>移除</Btn>
            </div>
          ))}
        </div>
      )}
      <form className="grid gap-2 sm:grid-cols-[1fr_10rem_auto]" onSubmit={async e => { e.preventDefault(); if (await run(call('addGuest', { email, name }), '已加入 ' + email)) { setEmail(''); setName(''); } }}>
        <Input type="email" placeholder="測試者的 Google 帳號（gmail）" value={email} onChange={e => setEmail(e.target.value)} />
        <Input placeholder="姓名或備註" value={name} onChange={e => setName(e.target.value)} />
        <Btn type="submit" disabled={!email.trim()}>加入</Btn>
      </form>
    </Card>
  );
}
