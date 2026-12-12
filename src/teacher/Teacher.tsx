// 老師後台：分頁＋共用的「檢視範圍、單元」選擇（切換分頁時保留）
import { createContext, useContext, useState, type ReactNode } from 'react';
import { call } from '../api.ts';
import type { ViewOpt } from '../types.ts';
import { Btn, ErrorBox, Loading, Modal, Select, Tab, useLoad } from '../ui.tsx';
import { RecordsBody } from '../student/Records.tsx';
import { Progress } from './Progress.tsx';
import { Analysis } from './Analysis.tsx';
import { Papers } from './Papers.tsx';
import { Period, RosterTab } from './Roster.tsx';
import { Grades } from './Grades.tsx';
import { Spectrum } from './Spectrum.tsx';
import { History } from './History.tsx';
import { Settings } from './Settings.tsx';

const TABS = [
  ['progress', '闖關進度'], ['analysis', '題目分析'], ['period', '本節課'], ['roster', '名單分組'], ['papers', '組卷練習'],
  ['grades', '平時成績'], ['spectrum', '能力光譜'], ['history', '歷屆統計'], ['settings', '設定'],
] as const;
type TabKey = (typeof TABS)[number][0];

interface TCtx {
  view: string; setView: (v: string) => void; unit: string; setUnit: (u: string) => void;
  openStudent: (key: string) => void; impersonate: (rosterId: string) => void;
}
const Ctx = createContext<TCtx>(null!);
export const useT = () => useContext(Ctx);

export function Teacher({ shell, onImpersonate }: { shell: (tabs: ReactNode, body: ReactNode) => ReactNode; onImpersonate: (id: string) => void }) {
  const [tab, setTab] = useState<TabKey>(() => (sessionStorage.getItem('t-tab') as TabKey) || 'progress');
  const [view, setView] = useState(() => sessionStorage.getItem('t-view') || '');
  const [unit, setUnit] = useState(() => sessionStorage.getItem('t-unit') || '');
  const [student, setStudent] = useState('');
  const keep = (k: string, v: string) => sessionStorage.setItem(k, v);
  const ctx: TCtx = {
    view, setView: v => { setView(v); keep('t-view', v); },
    unit, setUnit: u => { setUnit(u); keep('t-unit', u); },
    openStudent: setStudent, impersonate: onImpersonate,
  };
  const tabs = TABS.map(([k, n]) => <Tab key={k} on={tab === k} onClick={() => { setTab(k); keep('t-tab', k); window.scrollTo(0, 0); }}>{n}</Tab>);
  const body = {
    progress: <Progress />, analysis: <Analysis />, period: <Period />, roster: <RosterTab />, papers: <Papers />,
    grades: <Grades />, spectrum: <Spectrum />, history: <History />, settings: <Settings />,
  }[tab];
  return (
    <Ctx.Provider value={ctx}>
      {shell(tabs, body)}
      {student && <StudentModal k={student} onClose={() => setStudent('')} onImpersonate={onImpersonate} />}
    </Ctx.Provider>
  );
}

/** 檢視範圍（班級／場合）與單元選單；views、units 來自各 API 回傳 */
export function ViewBar({ views, view, units, unit, allUnits, right }: {
  views?: ViewOpt[]; view?: string; units?: { unit: string; name: string }[]; unit?: string; allUnits?: string; right?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {views && <Select value={view || ''} onChange={t.setView} options={views.map(v => ({ value: v.key, label: v.label }))} />}
      {units && <Select className="min-w-0 max-w-full" value={unit || ''} onChange={t.setUnit}
        options={[...(allUnits ? [{ value: '', label: allUnits }] : []), ...units.map(u => ({ value: u.unit, label: u.name }))]} />}
      {right && <div className="ml-auto flex flex-wrap gap-2">{right}</div>}
    </div>
  );
}

function StudentModal({ k, onClose, onImpersonate }: { k: string; onClose: () => void; onImpersonate: (id: string) => void }) {
  const r = useLoad(() => call('teacherStudent', { key: k }), [k]);
  const d = r.data;
  return (
    <Modal wide onClose={onClose} title={d ? `${d.cls} 班 ${d.seat} 號 ${d.name}${d.group ? '・' + d.group : ''}` : '學生紀錄'}
      footer={<><Btn kind="plain" onClick={onClose}>關閉</Btn><Btn kind="ghost" onClick={() => { onClose(); onImpersonate(k.replace(/#summer$/, '')); }}>以這位學生的身分開啟</Btn></>}>
      {r.error ? <ErrorBox error={r.error} retry={r.reload} /> : !d ? <Loading /> : <RecordsBody d={d} />}
    </Modal>
  );
}
