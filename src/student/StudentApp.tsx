// 學生畫面：闖關地圖、作答、交卷結果、我的紀錄、本組；課堂練習每 10 秒檢查一次
import { useState, type ReactNode } from 'react';
import { call } from '../api.ts';
import type { InitData, Paper, SubmitResult } from '../types.ts';
import { Loading, Tab, errMsg, useUi } from '../ui.tsx';
import { MapView } from './MapView.tsx';
import { Quiz, Result } from './Quiz.tsx';
import { Records } from './Records.tsx';
import { GroupView } from './GroupView.tsx';
import { LiveWatcher } from './Live.tsx';
import { Recite } from './Recite.tsx';

type View = 'map' | 'records' | 'group' | 'quiz' | 'result' | 'recite';

export function StudentApp({ init, reload, refreshing, shell }: { init: InitData; reload: () => void; refreshing?: boolean; shell: (tabs: ReactNode, body: ReactNode) => ReactNode }) {
  const { toast, ask } = useUi();
  const [view, setView] = useState<View>('map');
  const [paper, setPaper] = useState<Paper | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [reciteUnit, setReciteUnit] = useState('');
  const st = init.me.student!;

  const go = async (v: View) => {
    if (view === 'quiz' && v !== 'quiz' && !(await ask('作答還沒交卷，確定要離開嗎？已選的答案會保留，之後可以繼續。', '離開'))) return;
    if (v === 'map') reload();
    setView(v);
    window.scrollTo(0, 0);
  };
  const open = async (p: Promise<Paper>) => {
    setBusy(true);
    try { setPaper(await p); setView('quiz'); window.scrollTo(0, 0); } catch (e) { toast(errMsg(e)); } finally { setBusy(false); }
  };
  const startQuiz = (unit: string, stage: string, kind?: string) => open(call<Paper>('start', { unit, stage, kind }));
  const startReview = (units: string[], stage: string, n: number) => open(call<Paper>('review', { units, stage, n }));

  const tabs = <>
    <Tab on={view === 'map' || view === 'quiz' || view === 'result' || view === 'recite'} onClick={() => go('map')}>闖關地圖</Tab>
    <Tab on={view === 'records'} onClick={() => go('records')}>我的紀錄</Tab>
    {st.gk && <Tab on={view === 'group'} onClick={() => go('group')}>本組</Tab>}
  </>;

  let body: ReactNode;
  if (busy) body = <Loading text="準備題目中…" />;
  else if (view === 'quiz' && paper) body = <Quiz paper={paper} onDone={r => { setResult(r); setPaper(null); setView('result'); window.scrollTo(0, 0); }} onLeave={() => go('map')} />;
  else if (view === 'result' && result) body = <Result r={result} onBack={() => go('map')} onAgain={() => startQuiz(result.unit, result.stage)} />;
  else if (view === 'recite' && reciteUnit) body = <Recite unit={reciteUnit} onBack={() => go('map')} onExam={() => startQuiz(reciteUnit, 'L0')} />;
  else if (view === 'records') body = <Records />;
  else if (view === 'group') body = <GroupView onChanged={reload} />;
  // 交卷後回地圖：等最新進度載入完才顯示，不會先看到舊的「未解鎖」（稽核 CTRL-04）
  else if (refreshing) body = <Loading text="更新闖關進度中…" />;
  else body = <MapView init={init} onStart={startQuiz} onReview={startReview} onCoop={() => go('group')} onRecite={u => { setReciteUnit(u); setView('recite'); window.scrollTo(0, 0); }} />;

  return <>
    {shell(tabs, body)}
    <LiveWatcher initial={init.live || null} paused={view === 'quiz'} />
  </>;
}
