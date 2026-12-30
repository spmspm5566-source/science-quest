// 課堂即時監看（規格 docs/課堂即時監看.md）：老師選班級＋單元按「開始監看」，每 10 秒更新
// 關卡分布、提醒、錯題排行（點題目開講解畫面，可全班停筆）、個人狀態、小組卡片牆與排行榜；結束時存成課堂紀錄。
// 平板常鏡像投影：預設顯示姓名，功能列按鈕可改成只顯示組別座號（老師 2026-12-20、2026-12-30）。
import { useEffect, useState, type ReactNode } from 'react';
import { call } from '../api.ts';
import { Btn, Card, ErrorBox, Loading, Muted, cx, errMsg, fmtTime, stageName, useLoad, useUi, Rich } from '../ui.tsx';
import { ViewBar, useT } from './Teacher.tsx';
import { Lecture } from './Analysis.tsx';

type NameMode = 'name' | 'seat';
type Who = { key?: string; name: string; group?: string; seat?: number };
const NAME_NEXT: Record<NameMode, NameMode> = { name: 'seat', seat: 'name' };
/** 預設顯示姓名（老師 2026-12-30：只看座號認不出是誰）；投影時可按按鈕隱藏 */
const savedMode = (): NameMode => (localStorage.getItem('mon-names2') === 'seat' ? 'seat' : 'name');
const NAME_LABEL: Record<NameMode, string> = { name: '🙈 隱藏姓名', seat: '👀 顯示姓名' };
const groupText = (g?: string) => (!g ? '' : /班$/.test(g) ? g : `第${g}組`);
function maskOf(mode: NameMode) {
  return (p: Who) => {
    const g = groupText(p.group);
    return [g, p.seat ? p.seat + '號' : '', mode === 'name' ? p.name : ''].filter(Boolean).join(' ') || '一位同學';
  };
}
function usePhone() {
  const q = '(max-width: 639px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const f = () => setNarrow(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const [force, setForce] = useState(() => localStorage.getItem('mon-layout') || 'auto');
  const set = (v: string) => { setForce(v); localStorage.setItem('mon-layout', v); };
  return { phone: force === 'phone' || (force === 'auto' && narrow), toggle: () => set(force === 'auto' ? (narrow ? 'tablet' : 'phone') : 'auto'), forced: force !== 'auto' };
}

const STATE: Record<string, { label: string; dot: string; card: string }> = {
  doing: { label: '作答中', dot: 'bg-yellow-400', card: 'border-yellow-400 bg-yellow-50' },
  pass: { label: '過關', dot: 'bg-green-500', card: 'border-green-500 bg-green-50' },
  fail: { label: '未過', dot: 'bg-red-500', card: 'border-red-500 bg-red-50' },
  coop: { label: '待共學', dot: 'bg-purple-500', card: 'border-purple-500 bg-purple-50' },
  idle: { label: '未開始', dot: 'bg-slate-300', card: 'border-line bg-slate-50' },
};
const ALERT_ICON: Record<string, string> = { help: '🙋', stuck: '⏳', offline: '📴', guess: '⚡', fail: '❌', coop: '🤝' };
const ALERT_NAME: Record<string, string> = { help: '求助', stuck: '卡住', offline: '離線', guess: '疑似亂猜', fail: '連續沒過', coop: '待共學' };

export function Monitor() {
  const [id, setId] = useState(() => sessionStorage.getItem('mon-id') || '');
  const open = (x: string) => { setId(x); if (x) sessionStorage.setItem('mon-id', x); else sessionStorage.removeItem('mon-id'); window.scrollTo(0, 0); };
  return id ? <MonitorLive id={id} onExit={() => open('')} /> : <MonitorHome onOpen={open} />;
}

// ======================= 選班級、單元；進行中的監看；課堂紀錄 =======================
function MonitorHome({ onOpen }: { onOpen: (id: string) => void }) {
  const t = useT();
  const { toast, ask } = useUi();
  const r = useLoad(() => call('monitorHome', { view: t.view, unit: t.unit }), [t.view, t.unit]);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState('');
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  const start = async () => {
    setBusy(true);
    try { const s = await call('monitorStart', { view: d.view, unit: d.unit }); onOpen(s.id); } catch (e) { toast(errMsg(e)); setBusy(false); }
  };
  const del = async (x: any) => {
    if (!(await ask(`刪除 ${fmtTime(x.startedAt)} ${x.label}「${x.unitName}」的課堂紀錄？（作答紀錄不會刪）`, '刪除', true))) return;
    try { await call('monitorDelete', { id: x.id }); r.reload(); } catch (e) { toast(errMsg(e)); }
  };
  return <>
    <Card title="📡 課堂即時監看">
      <ViewBar views={d.views} view={d.view} units={d.units} unit={d.unit} right={<Btn disabled={busy || !d.unit} onClick={start}>▶ 開始監看</Btn>} />
      <Muted>按「開始監看」後，只統計之後的作答，每 10 秒自動更新。平板鏡像投影時，如果不想讓學生看到姓名，按監看畫面上方的「🙈 隱藏姓名」，就只顯示組別座號。</Muted>
    </Card>
    {d.open.length > 0 && (
      <Card title="進行中的監看">
        {d.open.map((x: any) => (
          <div key={x.id} className="my-2 flex flex-wrap items-center gap-2 rounded-xl border border-line p-3">
            <span className="min-w-0 flex-1"><b>{x.label}・{x.unitName}</b>
              <span className="block text-sm text-muted">{fmtTime(x.startedAt)} 開始・{x.by}{x.stale && '（已超過本節課有效時數，學生端不再顯示，請結束）'}</span></span>
            <Btn small onClick={() => onOpen(x.id)}>打開</Btn>
          </div>
        ))}
      </Card>
    )}
    <Card title="課堂紀錄">
      {d.history.length ? d.history.map((x: any) => {
        const s = x.summary || {};
        return (
          <div key={x.id} className="my-2 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1"><b>{fmtTime(x.startedAt)}　{x.label}・{x.unitName}</b>
                <span className="block text-sm text-muted">{s.students ?? 0} 人・本節過關 {s.passedNow ?? 0} 關次・求助 {s.helpTotal ?? 0} 次{s.ranking?.length ? '・錯最多：' + s.ranking.slice(0, 2).map((q: any) => q.rate + '%').join('、') : ''}</span></span>
              <Btn small kind="ghost" onClick={() => setShow(show === x.id ? '' : x.id)}>{show === x.id ? '收起' : '詳細'}</Btn>
              <Btn small kind="plain" onClick={() => del(x)}>刪除</Btn>
            </div>
            {show === x.id && <Summary s={s} view={x.view} />}
          </div>
        );
      }) : <Muted>還沒有課堂紀錄。結束監看後會存在這裡，可以當下節課開場複習的依據。</Muted>}
    </Card>
  </>;
}

function Summary({ s, view }: { s: any; view: string }) {
  const [qid, setQid] = useState('');
  return <div className="mt-3 grid gap-3 lg:grid-cols-2">
    <div>
      <b>各關通過</b>
      {(s.stageDist || []).map((x: any) => <p key={x.stage} className="text-[15px]">{stageName(x.stage)}：通過 {x.passed} 人（本節 +{x.passedNow}）{x.coop ? `・待共學 ${x.coop}` : ''}</p>)}
      {s.alerts && Object.keys(s.alerts).length > 0 && <p className="mt-2 text-[15px]">下課時的提醒：{Object.entries(s.alerts).map(([k, n]) => `${ALERT_NAME[k] || k} ${n}`).join('、')}</p>}
      {s.groups?.length > 0 && <><b className="mt-2 block">小組完成度</b><p className="text-[15px]">{s.groups.map((g: any) => `${groupText(g.group)} ${g.rate}%`).join('、')}</p></>}
    </div>
    <div>
      <b>錯最多的題目（點開講解）</b>
      {!s.ranking?.length && <Muted>這節課沒有作答 3 人以上的錯題。</Muted>}
      {(s.ranking || []).map((q: any) => (
        <button key={q.qid} type="button" onClick={() => setQid(q.qid)} className="my-1 block w-full rounded-lg bg-red-50 px-2 py-1 text-left text-[15px] hover:bg-red-100">
          <b className="text-bad">{q.rate}%</b> <span className="text-xs text-muted">{stageName(q.stage)}・{q.people} 人</span> <Rich text={q.stem} />
        </button>
      ))}
    </div>
    {qid && <Lecture qid={qid} view={view} mask={maskOf(savedMode())} onClose={() => setQid('')} />}
  </div>;
}

// ======================= 監看中 =======================
function MonitorLive({ id, onExit }: { id: string; onExit: () => void }) {
  const { toast, ask } = useUi();
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<unknown>(null);
  const [mode, setModeS] = useState<NameMode>(savedMode);
  const setMode = (m: NameMode) => { setModeS(m); localStorage.setItem('mon-names2', m); };
  const lay = usePhone();
  const [stage, setStage] = useState('');
  const [qid, setQid] = useState('');
  const [tick, setTick] = useState(0);
  const reload = () => setTick(x => x + 1);
  useEffect(() => {
    let stop = false, busy = false;
    const load = async () => {
      if (busy || (document.hidden && d)) return;   // 上一次還沒回來就不再問
      busy = true;
      try { const x = await call('monitorState', { id }); if (!stop) { setD(x); setErr(null); } } catch (e) { if (!stop) setErr(e); } finally { busy = false; }
    };
    load();
    const t = window.setInterval(() => { if (!d?.endedAt) load(); }, 10_000);
    return () => { stop = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tick, !!d?.endedAt]);
  if (err && !d) return <ErrorBox error={err} retry={reload} />;
  if (!d) return <Loading text="讀取課堂狀態…" />;

  const mask = maskOf(mode);
  const ended = !!d.endedAt;
  const end = async () => {
    if (!(await ask('結束監看？這節課的統計會存成「課堂紀錄」，學生的求助會一起結束。', '結束監看'))) return;
    try { setD(await call('monitorEnd', { id })); toast('已結束，課堂紀錄已儲存'); } catch (e) { toast(errMsg(e)); }
  };
  const pause = async (q: string) => {
    try { await call('monitorPause', { id, qid: q }); toast(q ? '已請全班停筆看這一題' : '學生可以繼續作答了'); reload(); } catch (e) { toast(errMsg(e)); }
  };
  const resolve = async (hid: string) => { try { await call('helpResolve', { id: hid }); reload(); } catch (e) { toast(errMsg(e)); } };
  const mins = Math.max(0, Math.round((Date.parse(d.endedAt || d.now) - Date.parse(d.startedAt)) / 60_000));
  const ranking = d.ranking.filter((x: any) => !stage || x.stage === stage).slice(0, 10);
  const people = d.students.filter((p: any) => !stage || p.stage === stage);

  const header = (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-64">
          <b className="text-lg">{ended ? '📁' : <span className="text-bad">●</span>} {d.label}・{d.unitName}</b>
          <span className="block text-sm text-muted">{fmtTime(d.startedAt)} 開始・{ended ? '已結束，共 ' : '已 '}{mins} 分鐘{!ended && '・每 10 秒更新'}{err ? '・⚠ 連線不穩，稍後自動重試' : ''}</span>
        </div>
        <Btn small kind={mode === 'name' ? 'warn' : 'ghost'} onClick={() => setMode(NAME_NEXT[mode])} title="切換要不要顯示學生姓名（投影時建議隱藏）">{NAME_LABEL[mode]}</Btn>
        <Btn small kind="plain" onClick={lay.toggle}>{lay.phone ? '🖥 平板版' : '📱 手機版'}</Btn>
        {!ended && <Btn small kind="plain" onClick={reload}>🔄</Btn>}
        {!ended && <Btn small kind="danger" onClick={end}>結束監看</Btn>}
        <Btn small kind="ghost" onClick={onExit}>← 返回</Btn>
      </div>
      {d.pause && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-red-50 px-3 py-2">
          <b className="min-w-0 flex-1 basis-60 text-bad">⏸ 全班停筆中：<Rich text={d.pause.stem} />…</b>
          <Btn small kind="ghost" onClick={() => setQid(d.pause.qid)}>開啟講解</Btn>
          <Btn small kind="danger" onClick={() => pause('')}>▶ 繼續作答</Btn>
        </div>
      )}
      {ended && d.summary && <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-[15px]">已存成課堂紀錄：本節過關 {d.summary.passedNow} 關次、求助 {d.summary.helpTotal} 次。</p>}
    </Card>
  );

  const stageBar = (
    <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
      <button type="button" onClick={() => setStage('')} className={cx('flex-none rounded-xl border-2 px-3 py-2 text-left', !stage ? 'border-brand bg-brand-soft' : 'border-line bg-white')}>
        <b>全部關卡</b><span className="block text-sm text-muted">{d.students.length} 人</span>
      </button>
      {d.stageDist.map((x: any) => (
        <button key={x.stage} type="button" onClick={() => setStage(stage === x.stage ? '' : x.stage)}
          className={cx('min-w-36 flex-none rounded-xl border-2 px-3 py-2 text-left', stage === x.stage ? 'border-brand bg-brand-soft' : 'border-line bg-white')}>
          <b>{stageName(x.stage)}</b>
          <span className="block text-sm">✍️ {x.doing}・✅ {x.passed}/{d.students.length}{x.passedNow ? <span className="text-st-pass">（+{x.passedNow}）</span> : null}{x.coop ? `・🤝 ${x.coop}` : ''}</span>
          <span className="mt-1 block h-1.5 overflow-hidden rounded bg-slate-200"><span className="block h-full bg-green-500" style={{ width: (d.students.length ? x.passed / d.students.length * 100 : 0) + '%' }} /></span>
        </button>
      ))}
    </div>
  );

  const alerts = (
    <Card title={`提醒（${d.alerts.length}）`}>
      {d.alerts.length ? d.alerts.map((a: any, i: number) => (
        <div key={a.type + a.key + i} className={cx('my-1.5 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[15px]', a.type === 'help' ? 'bg-amber-100' : 'bg-slate-50')}>
          <span className="text-lg">{ALERT_ICON[a.type]}</span>
          <span className="min-w-0 flex-1"><b>{mask(a)}</b>　{a.text}</span>
          {a.type === 'help' && !ended && <Btn small kind="ghost" onClick={() => resolve(a.id)}>已處理</Btn>}
        </div>
      )) : <Muted>目前沒有需要注意的狀況。</Muted>}
    </Card>
  );

  const rankingCard = (
    <Card title={`錯題排行${stage ? '・' + stageName(stage) : ''}`} right={<span className="text-sm text-muted">作答 3 人以上才列入</span>}>
      {ranking.length ? ranking.map((x: any, i: number) => (
        <button key={x.qid} type="button" onClick={() => setQid(x.qid)} className="my-1.5 flex w-full items-start gap-2 rounded-lg border border-line px-2.5 py-2 text-left hover:bg-blue-50">
          <b className="w-6 flex-none text-muted">{i + 1}</b>
          <span className="min-w-0 flex-1"><Rich text={x.stem} /><span className="block text-xs text-muted">{stageName(x.stage)}・{x.concept}・{x.qid}</span></span>
          <span className="w-24 flex-none text-right"><b className="text-lg text-bad">{x.rate}%</b><span className="block text-xs text-muted">{x.wrong}/{x.total}・{x.people} 人</span></span>
        </button>
      )) : <Muted>還沒有作答 3 人以上的錯題。</Muted>}
    </Card>
  );

  const stateText = (p: any) => p.state === 'doing' ? `${stageName(p.stage)} ${p.answered}/${p.total}${p.practice ? '（練習）' : ''}${p.idle >= 1 ? `・停 ${p.idle} 分` : ''}`
    : p.state === 'fail' ? `${stageName(p.stage)} ${p.score} 分` : p.state === 'pass' ? (p.passedNow ? `本節過 ${p.passedNow} 關` : '已過關') : p.stage ? stageName(p.stage) : '';
  const studentsCard = (
    <Card title="每位學生" right={<span className="flex flex-wrap gap-2 text-xs">{Object.values(STATE).map(s => <span key={s.label} className="flex items-center gap-1"><i className={cx('h-3 w-3 rounded-full', s.dot)} />{s.label}</span>)}</span>}>
      {lay.phone ? people.map((p: any) => (
        <div key={p.key} className="flex items-center gap-2 border-b border-line py-1.5 last:border-0">
          <i className={cx('h-3.5 w-3.5 flex-none rounded-full', STATE[p.state].dot)} />
          <b className="min-w-0 flex-1">{mask(p)}</b><span className="text-sm text-muted">{STATE[p.state].label} {stateText(p)}</span>
        </div>
      )) : <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
        {people.map((p: any) => (
          <div key={p.key} className={cx('rounded-xl border-2 px-2.5 py-1.5', STATE[p.state].card, p.state === 'doing' && p.online === false && 'opacity-60')}>
            {mode === 'name' ? <><b className="block truncate">{p.name}</b><span className="block truncate text-xs text-muted">{maskOf('seat')(p)}</span></> : <b className="block truncate">{mask(p)}</b>}
            <span className="block text-sm">{STATE[p.state].label}</span>
            <span className="block truncate text-xs text-muted">{stateText(p)}</span>
          </div>
        ))}
      </div>}
    </Card>
  );

  const board = [...d.groups].sort((a: any, b: any) => b.rate - a.rate || b.passedNow - a.passedNow);
  const leaderboard = d.groups.length > 0 && (
    <Card title="小組排行榜" right={<span className="text-sm text-muted">完成度＝組員已過關卡數</span>}>
      {board.map((g: any, i: number) => (
        <div key={g.gk} className="my-1.5 flex items-center gap-3">
          <b className="w-8 text-center text-lg">{['🥇', '🥈', '🥉'][i] || i + 1}</b>
          <b className="w-16">{groupText(g.group)}</b>
          <span className="h-4 flex-1 overflow-hidden rounded-full bg-slate-200"><span className="block h-full rounded-full bg-brand" style={{ width: g.rate + '%' }} /></span>
          <span className="w-28 text-right text-sm">{g.rate}%{g.passedNow ? `・本節 +${g.passedNow}` : ''}</span>
        </div>
      ))}
    </Card>
  );
  const groupWall = d.groups.length > 0 && (
    <Card title="小組">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-2">
        {d.groups.map((g: any) => (
          <div key={g.gk} className="rounded-xl border border-line p-2.5">
            <div className="flex items-baseline justify-between"><b>{groupText(g.group)}</b><span className="text-sm text-muted">完成度 {g.rate}%</span></div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {g.members.map((m: any) => (
                <span key={m.key} title={STATE[m.state].label} className="flex items-center gap-1 rounded-full bg-slate-50 py-0.5 pl-1 pr-2 text-sm">
                  <i className={cx('h-3.5 w-3.5 rounded-full', STATE[m.state].dot)} />{mode === 'name' ? m.seat + ' ' + m.name : m.seat + '號'}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
  const lecture = qid && <Lecture qid={qid} view={d.view} since={d.startedAt} mask={mask} onClose={() => setQid('')}
    monitor={ended ? undefined : { id, pausedQid: d.pause?.qid || '', onPause: pause }} />;

  let body: ReactNode;
  if (lay.phone) body = <>{header}{stageBar}{alerts}{studentsCard}{leaderboard}{rankingCard}</>;
  else body = <>
    {header}{stageBar}
    <div className="grid gap-x-4 lg:grid-cols-2"><div>{alerts}</div><div>{rankingCard}</div></div>
    {studentsCard}
    <div className="grid gap-x-4 lg:grid-cols-2"><div>{groupWall}</div><div>{leaderboard}</div></div>
  </>;
  return <>{body}{lecture}</>;
}
