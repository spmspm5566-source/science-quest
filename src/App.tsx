// 外框：登入 → init → 依身分顯示（綁定／等待確認／分組／學生畫面／老師後台）
import { Suspense, lazy, useEffect, useState } from 'react';
import { MOCK, call, currentEmail, getAs, onAuthChange, setAs, signIn, signOut } from './api.ts';
import type { InitData } from './types.ts';
import { Btn, Card, ErrorBox, Input, Loading, Muted, UiProvider, errMsg, useLoad } from './ui.tsx';
import { Onboard } from './student/Onboard.tsx';
import { StudentApp } from './student/StudentApp.tsx';
// 老師後台分開打包：學生的平板、手機不用下載
const Teacher = lazy(() => import('./teacher/Teacher.tsx').then(m => ({ default: m.Teacher })));

export default function App() {
  return <UiProvider><Root /></UiProvider>;
}

function Root() {
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const check = () => currentEmail().then(setEmail, () => setEmail(null));
    check();
    return onAuthChange(check);
  }, []);
  if (email === undefined) return <Shell><Loading /></Shell>;
  if (!email) return <Shell><Login onDone={() => currentEmail().then(setEmail)} /></Shell>;
  return <Main email={email} onLogout={async () => { await signOut(); setEmail(null); }} />;
}

function Shell({ children, who, right, tabs, banner }: { children: React.ReactNode; who?: string; right?: React.ReactNode; tabs?: React.ReactNode; banner?: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="safe-top sticky top-0 z-30 border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
          <h1 className="text-lg font-bold">🔬 自然科闖關</h1>
          {who && <span className="min-w-0 flex-1 truncate text-sm text-muted">{who}</span>}
          <div className="ml-auto">{right}</div>
        </div>
        {banner}
        {tabs && <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{tabs}</nav>}
      </header>
      <main className="mx-auto max-w-6xl px-3 py-4 sm:px-4">{children}</main>
    </div>
  );
}
function Login({ onDone }: { onDone: () => void }) {
  const [err, setErr] = useState('');
  const [accounts, setAccounts] = useState<{ email: string; label: string }[]>([]);
  const [custom, setCustom] = useState('');
  useEffect(() => { if (MOCK) fetch('/__mock/accounts').then(r => r.json()).then(setAccounts, () => {}); }, []);
  const go = async (e?: string) => {
    try { await signIn(e); if (MOCK) onDone(); } catch (x) { setErr(errMsg(x)); }
  };
  return (
    <div className="mx-auto max-w-md">
      <Card title="登入">
        {!MOCK && <>
          <p className="mb-4 leading-relaxed">請用<b>學校的 Google 帳號</b>登入。第一次登入要選自己的班級和座號，老師確認後，再選這次的組別和角色，就能開始闖關。</p>
          <Btn className="w-full" onClick={() => go()}>用 Google 帳號登入</Btn>
        </>}
        {MOCK && <>
          <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">本機假資料模式：資料存在這台電腦的記憶體，重開 dev server 就會重置。選一個帳號登入：</p>
          <div className="grid gap-2">
            {accounts.map(a => <Btn key={a.email} kind="plain" className="justify-start text-left" onClick={() => go(a.email)}>{a.label}<span className="ml-auto text-xs text-muted">{a.email}</span></Btn>)}
          </div>
          <form className="mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); if (custom.trim()) go(custom); }}>
            <Input placeholder="其他 email（例如 s9@school.test）" value={custom} onChange={e => setCustom(e.target.value)} />
            <Btn type="submit" kind="ghost">登入</Btn>
          </form>
        </>}
        {err && <p className="mt-3 text-red-700">{err}</p>}
      </Card>
    </div>
  );
}

function Main({ email, onLogout }: { email: string; onLogout: () => void }) {
  const [asId, setAsId] = useState(getAs());
  const init = useLoad(() => call<InitData>('init'), [asId, email]);
  const impersonate = (id: string | null) => { setAs(id); setAsId(id); window.scrollTo(0, 0); };
  const d = init.data;
  const st = d?.me.student;
  const who = st ? `${st.cls}班 ${st.seat} 號 ${st.name}・${st.sceneLabel || st.scene}${st.group ? '・第 ' + st.group + ' 組' : ''}${st.role ? '（' + st.role + '）' : ''}`
    : d?.me.isTeacher ? '老師' + (d.me.teacherName && d.me.teacherName !== '老師' ? ' ' + d.me.teacherName : '') : email;
  const right = <Btn small kind="plain" onClick={onLogout}>登出</Btn>;
  const banner = asId ? (
    <div className="flex flex-wrap items-center gap-2 bg-amber-100 px-4 py-1.5 text-sm text-amber-900">
      老師測試模式：目前以 {st?.name || '學生'} 的身分操作，作答會寫入這位學生的紀錄。
      <Btn small kind="plain" onClick={() => impersonate(null)}>結束測試</Btn>
    </div>
  ) : null;

  if (!d) {
    return <Shell who={email} right={right} banner={banner}>{init.error ? <><ErrorBox error={init.error} retry={init.reload} />{asId && <Btn className="mt-3" kind="plain" onClick={() => impersonate(null)}>結束測試</Btn>}</> : <Loading />}</Shell>;
  }
  if (d.me.isTeacher && !d.me.impersonating) {
    return <Suspense fallback={<Shell who={who} right={right}><Loading /></Shell>}><Teacher shell={(tabs, body) => <Shell who={who} right={right} tabs={tabs}>{body}</Shell>} onImpersonate={impersonate} /></Suspense>;
  }
  if (!st || st.needGroup) {
    return <Shell who={who} right={right} banner={banner}><Onboard init={d} reload={init.reload} />{!st && !d.bind && !d.pending && !d.graduated && <Muted>（沒有可以顯示的畫面）</Muted>}</Shell>;
  }
  return <StudentApp init={d} reload={init.reload} shell={(tabs, body) => <Shell who={who} right={right} tabs={tabs} banner={banner}>{body}</Shell>} />;
}
