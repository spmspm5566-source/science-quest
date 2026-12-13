// 課堂練習：init.live 有就立刻跳出；之後每 10 秒 liveCheck。作答中（paused）只顯示提醒條，不打斷。
import { useEffect, useRef, useState } from 'react';
import { call } from '../api.ts';
import type { Mis } from '../types.ts';
import { Btn, Figs, Imgs, Input, Loading, Modal, Muted, cx, errMsg, Rich } from '../ui.tsx';

interface Live { liveId: string; unit: string }
interface LiveQ { liveId: string; form: string; stem: string; src: string; stemImgs: string[]; groupText: string; groupImgs: string[]; options: { letter: string; text: string; imgs: string[] }[]; images: Record<string, string> }
interface LiveR { ok: boolean; given: string; answer: string; detail: string; concept: string; figs: string[]; misconception: Mis | null }

export function LiveWatcher({ initial, paused }: { initial: Live | null; paused: boolean }) {
  const [live, setLive] = useState<Live | null>(initial);
  const [later, setLater] = useState('');       // 按「稍後」的那一題
  const [open, setOpen] = useState(false);
  const busyRef = useRef(false);
  useEffect(() => {
    const t = window.setInterval(async () => {
      if (busyRef.current || document.hidden) return;
      try { const r = await call<Live | null>('liveCheck'); setLive(r); } catch { /* 網路不穩時下次再試 */ }
    }, 10_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { busyRef.current = open; }, [open]);
  useEffect(() => { if (live && !paused && later !== live.liveId) setOpen(true); }, [live, paused, later]);

  if (!live && !open) return null;
  return <>
    {live && !open && (
      <button type="button" onClick={() => setOpen(true)}
        className="fixed bottom-24 right-4 z-30 rounded-full bg-amber-500 px-5 py-3 font-bold text-white shadow-lg">📣 課堂練習</button>
    )}
    {open && live && <LiveModal live={live} onClose={(answered) => { setOpen(false); if (answered) setLive(null); else setLater(live.liveId); }} />}
  </>;
}

function LiveModal({ live, onClose }: { live: Live; onClose: (answered: boolean) => void }) {
  const [q, setQ] = useState<LiveQ | null>(null);
  const [err, setErr] = useState('');
  const [ans, setAns] = useState('');
  const [res, setRes] = useState<LiveR | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { call<LiveQ>('liveStart').then(setQ, e => setErr(errMsg(e))); }, [live.liveId]);
  const send = async () => {
    setBusy(true);
    try { setRes(await call<LiveR>('liveSubmit', { liveId: live.liveId, answer: ans })); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="📣 課堂練習" onClose={() => onClose(!!res)} footer={res
      ? <Btn onClick={() => onClose(true)}>完成</Btn>
      : <><Btn kind="plain" onClick={() => onClose(false)}>稍後再做</Btn><Btn disabled={!ans.trim() || busy || !q} onClick={send}>送出答案</Btn></>}>
      {err && <p className="mb-2 rounded-lg bg-red-50 p-2 text-red-700">{err}</p>}
      {!q && !err && <Loading />}
      {q && !res && <>
        <Muted className="mb-2">老師出了一題，作答一次、不影響闖關，成績列入紀錄。</Muted>
        {(q.groupText || q.groupImgs.length > 0) && <div className="stem mb-2 rounded-xl bg-indigo-50 px-3 py-2"><Rich text={q.groupText} /><Imgs names={q.groupImgs} map={q.images} /></div>}
        <div className="stem">{q.src && <span className="mr-1 rounded border border-amber-300 bg-amber-50 px-1 text-xs font-bold text-amber-800">{q.src}</span>}<Rich text={q.stem} /></div>
        <Imgs names={q.stemImgs} map={q.images} className="mt-2" />
        {q.form === 'single' ? (
          <div className="mt-3 grid gap-2">
            {q.options.map(o => (
              <button key={o.letter} type="button" onClick={() => setAns(o.letter)}
                className={cx('flex min-h-12 items-start gap-3 rounded-xl border-2 p-3 text-left', ans === o.letter ? 'border-brand bg-brand-soft' : 'border-line')}>
                <b className="w-6">({o.letter})</b><span className="flex-1"><Rich text={o.text} /><Imgs names={o.imgs} map={q.images} /></span>
              </button>
            ))}
          </div>
        ) : <Input className="mt-3" inputMode={q.form === 'numeric' ? 'decimal' : 'text'} placeholder="填答案" value={ans} onChange={e => setAns(e.target.value)} />}
      </>}
      {res && (
        <div className="leading-relaxed">
          <p className={cx('text-3xl font-extrabold', res.ok ? 'text-st-pass' : 'text-bad')}>{res.ok ? '答對了！' : '答錯了'}</p>
          <p>你的答案：{res.given || '（未作答）'}・正確答案：<b>{res.answer}</b></p>
          {res.misconception && <div className="mt-2 rounded-lg bg-red-50 p-2 text-[15px]"><b>可能的迷思：{res.misconception.name}</b>{res.misconception.correct && <div>正確觀念：{res.misconception.correct}</div>}</div>}
          {res.detail && <div className="stem mt-2"><b>詳解：</b><Rich text={res.detail} /></div>}
          {res.concept && <Muted>觀念：{res.concept}</Muted>}
          <Figs urls={res.figs} />
        </div>
      )}
    </Modal>
  );
}
