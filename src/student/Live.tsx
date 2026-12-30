// 課堂練習：init.live 有就立刻跳出；之後每 10 秒 classCheck。作答中（paused）只顯示提醒條，不打斷。
// 課堂監看：同一個 classCheck 帶回停筆、求助狀態，作答中順便回報寫到第幾題（不含答案）。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { call } from '../api.ts';
import type { Mis } from '../types.ts';
import { Btn, Figs, Imgs, Input, Loading, Modal, Muted, cx, errMsg, useUi, Rich } from '../ui.tsx';

interface Live { liveId: string; unit: string }
interface LiveQ { liveId: string; form: string; stem: string; src: string; stemImgs: string[]; groupText: string; groupImgs: string[]; options: { letter: string; text: string; imgs: string[] }[]; images: Record<string, string> }
interface LiveR { ok: boolean; given: string; answer: string; detail: string; concept: string; figs: string[]; misconception: Mis | null }

/** 作答頁回報進度用（每 10 秒的 classCheck 順便帶上；題數一變就提早送） */
const quizNow = { attemptId: '', answered: 0, sent: -1 };
let nudge: (() => void) | null = null;
export function reportProgress(attemptId: string, answered: number) {
  if (quizNow.attemptId !== attemptId) quizNow.sent = -1;
  quizNow.attemptId = attemptId; quizNow.answered = answered;
  nudge?.();
}
export function leaveQuiz() { quizNow.attemptId = ''; }

/** 求助狀態：作答頁把「🙋」放在下方作答列（浮動按鈕會蓋到選項），地圖等其他頁用浮動按鈕 */
let helpNow = { monitor: false, help: false };
const helpSubs = new Set<() => void>();
const setHelpNow = (v: typeof helpNow) => { if (v.monitor !== helpNow.monitor || v.help !== helpNow.help) { helpNow = v; helpSubs.forEach(f => f()); } };
export const useHelpNow = () => useSyncExternalStore(cb => { helpSubs.add(cb); return () => { helpSubs.delete(cb); }; }, () => helpNow);
export async function askHelp(cancel: boolean) {
  const r = await call<{ help: { id: string } | null }>('classHelp', cancel ? { cancel: true } : {});
  setHelpNow({ monitor: true, help: !!r.help });
  return r.help;
}

interface Pause { at: string; qid: string; exempt: boolean }
interface HelpQ { id: string; name: string; seat: string; stage: string; stageName: string }
interface Check { live: Live | null; monitor: { id: string } | null; pause: Pause | null; help: { id: string } | null; helpQueue: HelpQ[] }

/**
 * 課堂練習、課堂監看（停筆、求助）：收到回覆後隔 10 秒再問 classCheck（停筆中 5 秒）。
 * 上一次還沒回來就不再問；連不上就越隔越久（最多 1 分鐘），免得全班一起把伺服器塞住（2026-12-30）。
 * 作答中（paused）課堂練習只顯示提醒條，不打斷；停筆會蓋住作答畫面（已過關且這題答對的學生只顯示提示條）。
 */
export function LiveWatcher({ initial, paused }: { initial: Live | null; paused: boolean }) {
  const { toast } = useUi();
  const [live, setLive] = useState<Live | null>(initial);
  const [later, setLater] = useState('');       // 按「稍後」的那一題
  const [open, setOpen] = useState(false);
  const [cls, setCls] = useState<Check | null>(null);
  const openRef = useRef(false);
  const timer = useRef(0);
  const busy = useRef(false), fails = useRef(0);
  const check = useRef<() => Promise<void>>(async () => {});
  check.current = async () => {
    if (document.hidden || busy.current) return;
    busy.current = true;
    const args: Record<string, unknown> = {};
    if (quizNow.attemptId) Object.assign(args, { attemptId: quizNow.attemptId, answered: quizNow.answered, changed: quizNow.answered !== quizNow.sent });
    try {
      const r = await call<Check>('classCheck', args, { timeoutMs: 20_000 });
      fails.current = 0;
      // 沒開監看時伺服器不記進度：先不當作已回報，開了監看再補
      if (args.attemptId && r.monitor) quizNow.sent = args.answered as number;
      if (!openRef.current) setLive(r.live);   // 課堂練習開著時不換題（送出後 live 會變空，結果要留著看），但停筆照樣要收到
      setCls(r); setHelpNow({ monitor: !!r.monitor, help: !!r.help });
    } catch { fails.current++; /* 網路不穩時下次再試 */ }
    finally { busy.current = false; }
  };
  const pausing = !!cls?.pause;
  useEffect(() => {
    let t = 0, gone = false;
    const loop = async () => {
      await check.current();
      if (gone) return;
      const base = Math.min(60_000, (pausing ? 5_000 : 10_000) * 2 ** Math.min(fails.current, 3));
      t = window.setTimeout(loop, base * (0.85 + Math.random() * 0.3));   // 稍微錯開，不要全班同一秒問
    };
    loop();
    return () => { gone = true; clearTimeout(t); };
  }, [pausing]);
  useEffect(() => {
    nudge = () => { clearTimeout(timer.current); timer.current = window.setTimeout(() => check.current(), 2_000); };
    return () => { nudge = null; clearTimeout(timer.current); };
  }, []);
  useEffect(() => { openRef.current = open; }, [open]);
  useEffect(() => { if (live && !paused && later !== live.liveId && !pausing) setOpen(true); }, [live, paused, later, pausing]);

  const hs = useHelpNow();
  const help = async (cancel: boolean) => {
    try { await askHelp(cancel); toast(cancel ? '已取消求助' : '已通知老師和組長，請稍等'); } catch (e) { toast(errMsg(e)); }
  };
  const resolve = async (id: string) => {
    try { await call('helpResolve', { id }); setCls(c => c && { ...c, helpQueue: c.helpQueue.filter(h => h.id !== id) }); } catch (e) { toast(errMsg(e)); }
  };

  return <>
    {live && !open && (
      <button type="button" onClick={() => setOpen(true)}
        className="fixed bottom-24 right-4 z-30 rounded-full bg-amber-500 px-5 py-3 font-bold text-white shadow-lg">📣 課堂練習</button>
    )}
    {open && live && <LiveModal live={live} onClose={(answered) => { setOpen(false); if (answered) setLive(null); else setLater(live.liveId); }} />}
    {hs.monitor && !paused && !(cls?.pause && !cls.pause.exempt) && (hs.help
      ? <button type="button" onClick={() => help(true)} className="fixed bottom-24 left-4 z-30 rounded-full border-2 border-amber-500 bg-amber-50 px-4 py-2.5 font-bold text-amber-800 shadow-lg">🙋 已請求幫忙・按這裡取消</button>
      : <button type="button" onClick={() => help(false)} className="fixed bottom-24 left-4 z-30 rounded-full bg-white px-4 py-2.5 font-bold text-brand shadow-lg ring-2 ring-brand">🙋 我需要幫忙</button>)}
    {cls?.helpQueue?.length ? (
      <div className="fixed right-3 top-16 z-30 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border-2 border-amber-400 bg-white p-2.5 shadow-lg">
        <b className="block text-amber-800">🙋 組員需要幫忙</b>
        {cls.helpQueue.map(h => (
          <div key={h.id} className="mt-1.5 flex items-center gap-2 text-[15px]">
            <span className="min-w-0 flex-1">{h.seat}號 {h.name}{h.stageName && <span className="text-sm text-muted">（{h.stageName}）</span>}</span>
            <Btn small kind="ghost" onClick={() => resolve(h.id)}>已處理</Btn>
          </div>
        ))}
      </div>
    ) : null}
    {cls?.pause && (cls.pause.exempt
      ? <div className="fixed inset-x-0 top-0 z-40 bg-green-600 px-4 py-2 text-center font-bold text-white shadow">⏸ 老師正在講解一題你已經答對的題目，你可以繼續作答</div>
      : <PauseModal at={cls.pause.at} />)}
  </>;
}

/** 全班停筆看這題：蓋住作答畫面，顯示老師講解的題目（不給答案），老師按「繼續作答」就消失 */
function PauseModal({ at }: { at: string }) {
  const [q, setQ] = useState<LiveQ | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { call<LiveQ>('classPauseQ').then(setQ, e => setErr(errMsg(e))); }, [at]);
  return (
    <Modal wide title="⏸ 請停筆，老師正在講解這一題">
      <Muted className="mb-2">先停下手邊的作答，看老師講解；老師按「繼續作答」後這個畫面會自動關閉，剛才寫的答案都還在。</Muted>
      {err && <p className="mb-2 rounded-lg bg-red-50 p-2 text-red-700">{err}</p>}
      {!q && !err && <Loading />}
      {q && <>
        {(q.groupText || q.groupImgs.length > 0) && <div className="stem mb-2 rounded-xl bg-indigo-50 px-3 py-2 text-lg"><Rich text={q.groupText} /><Imgs names={q.groupImgs} map={q.images} /></div>}
        <div className="stem text-lg">{q.src && <span className="mr-1 rounded border border-amber-300 bg-amber-50 px-1 text-xs font-bold text-amber-800">{q.src}</span>}<Rich text={q.stem} /></div>
        <Imgs names={q.stemImgs} map={q.images} className="mt-2" />
        {q.options.map(o => (
          <div key={o.letter} className="my-2 flex items-start gap-3 rounded-xl border-2 border-line p-3 text-lg">
            <b className="w-8">({o.letter})</b><span className="flex-1"><Rich text={o.text} /><Imgs names={o.imgs} map={q.images} /></span>
          </div>
        ))}
      </>}
    </Modal>
  );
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
