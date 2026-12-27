// 闖關地圖：選單元 → 各關（L1～L5，預設沒有 L4）或大單元複習 3 關（R1～R3）狀態與按鈕；綜合複習；本組待共學提醒
import { useEffect, useState } from 'react';
import { LESSON_STAGES, REVIEW_STAGES, STAGES } from '../../supabase/functions/_shared/core/types.ts';
import type { InitData, StageInfo, UnitInfo } from '../types.ts';
import { Btn, Card, Chip, Muted, Select, UnitPicker, cx, stBg, stageName } from '../ui.tsx';

const UNIT_KEY = 'map-unit';

export function MapView({ init, onStart, onReview, onCoop, onRecite }: {
  init: InitData; onStart: (unit: string, stage: string, kind?: string) => void; onReview: (units: string[], stage: string, n: number) => void; onCoop: () => void;
  onRecite: (unit: string) => void;
}) {
  const units = init.units || [];
  const firstOpen = units.find(u => u.stages.some(s => s.inProgress || !s.practiceOnly && s.status !== '未解鎖' && s.status !== '已過關')) || units[0];
  const [unit, setUnit] = useState(() => {
    const saved = localStorage.getItem(UNIT_KEY);
    return units.some(u => u.unit === saved) ? saved! : firstOpen?.unit || '';
  });
  useEffect(() => { if (unit) localStorage.setItem(UNIT_KEY, unit); }, [unit]);
  const [showAll, setShowAll] = useState(false);
  const u = units.find(x => x.unit === unit);

  return <>
    {!!init.coopTodo?.length && (
      <Card className="border-l-4 border-st-coop">
        <h3 className="font-bold">本組有人等你帶共學</h3>
        <ul className="my-2 list-disc pl-6">
          {init.coopTodo.map(c => <li key={c.unit + c.stage}>{c.name}・{stageName(c.stage)}：{c.n} 位組員待共學</li>)}
        </ul>
        <Btn small kind="warn" onClick={onCoop}>到「本組」確認共學</Btn>
      </Card>
    )}

    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <UnitPicker className="min-w-0 flex-1" units={units} value={unit} onChange={setUnit} label={x => (x.kind === 'review' ? '📘 ' : '') + x.name} />
        <Btn small kind="plain" onClick={() => setShowAll(v => !v)}>{showAll ? '收起總覽' : '全部單元總覽'}</Btn>
      </div>
      {showAll && <Overview units={units} current={unit} pick={x => { setUnit(x); setShowAll(false); }} />}
    </Card>

    {u && <UnitCard u={u} init={init} onStart={onStart} onRecite={onRecite} />}

    <ReviewCard init={init} onReview={onReview} />
  </>;
}

function Overview({ units, current, pick }: { units: UnitInfo[]; current: string; pick: (u: string) => void }) {
  return (
    <div className="mt-3 grid gap-1">
      {units.map(u => (
        <button key={u.unit} type="button" onClick={() => pick(u.unit)}
          className={cx('flex min-h-11 items-center gap-3 rounded-xl px-3 text-left', u.unit === current ? 'bg-brand-soft' : 'hover:bg-slate-50')}>
          <span className="min-w-0 flex-1 truncate">{u.kind === 'review' && '📘 '}{u.name}</span>
          <span className="flex gap-1">
            {(u.kind === 'review' ? REVIEW_STAGES : LESSON_STAGES.filter(x => x !== 'L4' || units.some(y => y.stages.some(z => z.stage === x)))).map(st => { const s = u.stages.find(x => x.stage === st); return <span key={st} title={s ? stageName(st) + '：' + s.status : ''} className={cx('h-3.5 w-3.5 rounded-full', s ? stBg(s.status) : 'bg-transparent')} />; })}
          </span>
        </button>
      ))}
    </div>
  );
}

function UnitCard({ u, init, onStart, onRecite }: { u: UnitInfo; init: InitData; onStart: (unit: string, stage: string, kind?: string) => void; onRecite: (unit: string) => void }) {
  if (u.kind === 'review') return (
    <Card title={<>📘 {u.name}</>}>
      <Muted className="mb-3">範圍：{u.members?.join('；')}。闖關順序：觀念總整理（各節的基礎、理解題）→ 跨節混合（各節的應用題混在一起）{u.stages.some(s => s.stage === 'R3') ? ' → 整合題組（跨節整合題）' : ''}。答錯的題目會告訴你出自哪個重點、哪一節，可以回那一節看觀念。成績另外記成「複習成績」。</Muted>
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-3">
        {u.stages.map(s => <Tile key={s.stage} unit={u.unit} s={s} eighthSkip={!!init.eighthSkip} onStart={onStart} />)}
      </div>
    </Card>
  );
  return (
    <Card title={<>{u.name}{u.done === true && <span className="ml-2 text-sm font-normal text-st-pass">✓ 老師已上完</span>}{u.done === false && <span className="ml-2 text-sm font-normal text-muted">（課前自學：在家只能做前兩關）</span>}</>}>
      <Muted className="mb-3">闖關順序：{u.stages.some(s => s.stage === 'L0') && '背誦（先看「背誦內容」背熟，再考填充；成績算平時成績）→ '}{u.stages.filter(s => s.stage !== 'L0').map(s => stageName(s.stage) + (s.practiceOnly ? '（題目較少，只練習、不記分）' : '')).join(' → ')}。每一關達到及格分數並「獨立完成」才算過關；{`低於 ${init.coopBelow} 分要先共學，經${init.eighthSkip ? '' : '組長或'}老師確認才能再挑戰；`}已過關的關卡可以重複練習、錯題加強。</Muted>
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {u.stages.map(s => <Tile key={s.stage} unit={u.unit} s={s} eighthSkip={!!init.eighthSkip} onStart={onStart} onRecite={onRecite} />)}
      </div>
    </Card>
  );
}

const KN: Record<string, string> = { practice: '繼續重複練習', wrong: '繼續錯題加強', prep: '繼續練習（不計分）' };

function Tile({ unit, s, eighthSkip, onStart, onRecite }: { unit: string; s: StageInfo; eighthSkip: boolean; onStart: (unit: string, stage: string, kind?: string) => void; onRecite?: (unit: string) => void }) {
  const go = (kind?: string) => onStart(unit, s.stage, kind);
  const only = !!s.practiceOnly && s.status !== '已過關';   // 高層次題目太少：只練習、不記分
  let btn: React.ReactNode;
  const recite = s.stage === 'L0' && onRecite;
  const coopText = s.coopBy.length ? '共學後請 ' + s.coopBy.join('、') + ' 確認' : '共學後請老師確認';
  if (recite && s.homeBlocked && s.status !== '未解鎖') btn = <Btn disabled>🏠 老師上完這個單元後才能在家寫</Btn>;
  else if (recite) btn = (
    <div className="flex flex-col gap-1.5">
      <Btn kind="ghost" onClick={() => onRecite(unit)}>📖 背誦內容</Btn>
      {s.status === '待共學' && !s.inProgress ? <Btn disabled>{coopText}</Btn> : <Btn onClick={() => go()}>{s.inProgress ? '繼續背誦考試' : s.status === '已過關' ? '↻ 再考一次（練習）' : s.status === '可作答' ? '開始背誦考試' : '補考'}</Btn>}
    </div>
  );
  else if (s.inProgress) btn = (
    <div className="flex flex-col gap-1.5">
      <Btn onClick={() => go()}>{KN[s.activeKind] || '繼續作答'}</Btn>
      {/* 一關同時只能有一份卷：有未交的重複練習時，告訴學生錯題加強還在（稽核 CTRL-11） */}
      {s.status === '已過關' && s.activeKind !== 'wrong' && s.wrongCount > 0 && <Muted className="text-center text-xs">交卷後可以做 🎯 錯題加強（{s.wrongCount} 題）</Muted>}
    </div>
  );
  else if (s.prep && !(s.homeBlocked && s.status !== '未解鎖')) btn = <Btn onClick={() => go()}>✏️ 練習（不計分）</Btn>;
  else if (s.homeBlocked && s.status !== '未解鎖') btn = <Btn disabled>🏠 老師上完這個單元後才能在家寫</Btn>;
  else if (only && s.status !== '未解鎖') btn = <Btn onClick={() => go()}>✏️ 練習（不記分）</Btn>;
  else if (s.status === '可作答') btn = <Btn onClick={() => go()}>開始作答</Btn>;
  else if (s.status === '可再作答') btn = <Btn onClick={() => go()}>再作答一次</Btn>;
  else if (s.status === '待獨立作答') btn = <Btn onClick={() => go()}>獨立再作答</Btn>;
  else if (s.status === '待共學' && eighthSkip && !s.coopLow) btn = <Btn onClick={() => go()}>再作答一次（第八節不用共學）</Btn>;
  else if (s.status === '待共學') btn = <Btn disabled>{coopText}</Btn>;
  else if (s.status === '已過關') btn = (
    <div className="flex flex-col gap-1.5">
      <Btn kind="ghost" onClick={() => go()}>↻ 重複練習</Btn>
      {s.wrongCount > 0 && (
        <Btn kind="warn" onClick={() => go('wrong')}>
          🎯 錯題加強（{s.wrongCount} 題{s.wrongReview || s.wrongExam ? '，其中' + (s.wrongReview ? ' 🔥' + s.wrongReview : '') + (s.wrongExam ? ' ⚡' + s.wrongExam : '') : ''}）
        </Btn>
      )}
    </div>
  );
  else btn = <Btn disabled>🔒 尚未解鎖</Btn>;
  return (
    <div className="flex min-h-40 flex-col gap-1.5 rounded-xl border border-line p-3">
      <div className="text-lg font-bold">{stageName(s.stage)}</div>
      <div className="flex flex-wrap gap-1">{!(only && s.status !== '未解鎖') && <Chip status={s.status} />}{only && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[13px] text-amber-800">只練習・不記分</span>}{s.prep && !only && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[13px] text-amber-800">練習中・不計分</span>}</div>
      {only ? <div className="text-sm leading-relaxed text-muted">題目較少，不影響過關和成績{s.practices > 0 && <><br />已練習 {s.practices} 次</>}</div> : <div className="text-sm leading-relaxed text-muted">
        及格 {s.pass} 分・作答 {s.attempts} 次{s.practices ? '（含練習 ' + s.practices + ' 次）' : ''}
        {s.best != null && <><br />最高 {s.best} 分・平均 {s.avg}</>}
        {s.counted && <><br /><b className="text-ink">採計 {s.counted.score} 分</b>{s.counted.passed ? '' : '（暫定）'}</>}
      </div>}
      <div className="mt-auto pt-1 [&>button]:w-full">{btn}</div>
    </div>
  );
}

function ReviewCard({ init, onReview }: { init: InitData; onReview: (units: string[], stage: string, n: number) => void }) {
  const rv = init.review;
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [stage, setStage] = useState('全部');
  const [n, setN] = useState(20);
  if (!rv) return null;
  const avail = rv.units.filter(u => u.passed.length);
  return (
    <Card title="📚 綜合複習">
      <Muted>可以自己選幾個單元一起練習；只會出你「已過關」階段的題目，錯題越多的單元出越多題，還沒消除的錯題會先出。這是自由練習、不計分，答錯的題目會列入各單元的「錯題加強」。</Muted>
      {rv.active
        ? <Btn className="mt-3" onClick={() => onReview([], '', 0)}>繼續綜合複習（{rv.active}）</Btn>
        : !avail.length ? <Muted className="mt-3">還沒有已過關的階段，先去闖關吧！</Muted>
        : !open ? <Btn kind="ghost" className="mt-3" onClick={() => setOpen(true)}>選單元開始複習</Btn>
        : <div className="mt-3">
            <div className="flex flex-wrap gap-2">
              {avail.map(u => {
                const on = sel.includes(u.unit);
                return (
                  <button key={u.unit} type="button" onClick={() => setSel(on ? sel.filter(x => x !== u.unit) : [...sel, u.unit])}
                    className={cx('min-h-11 rounded-xl border-2 px-3 text-left', on ? 'border-brand bg-brand-soft' : 'border-line')}>
                    {u.name}<span className="ml-1 text-xs text-muted">（已過 {u.passed.length} 關）</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Select label="階段" value={stage} onChange={setStage} options={[{ value: '全部', label: '各階段混合' }, ...STAGES.filter(s => s !== 'L4' || (init.units || []).some(u => u.stages.some(x => x.stage === s))).map(s => ({ value: s, label: stageName(s) }))]} />
              <Select label="題數" value={String(n)} onChange={v => setN(Number(v))} options={[5, 10, 15, 20, 30, 40, 50].map(x => ({ value: String(x), label: x + ' 題' }))} />
              <Btn disabled={!sel.length} onClick={() => onReview(sel, stage, n)}>開始複習</Btn>
            </div>
          </div>}
    </Card>
  );
}
