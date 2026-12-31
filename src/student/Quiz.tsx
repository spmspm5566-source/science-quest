// 作答頁（單選、數值、詞庫填空、看答案／看提示）與交卷結果（詳解、迷思概念）
import { useEffect, useState } from 'react';
import { call } from '../api.ts';
import type { ClozeGroup, Paper, PaperItem, RevealInfo, SubmitResult } from '../types.ts';
import { Btn, Card, Figs, Imgs, Input, Modal, Muted, cx, errMsg, stageName, useUi, Rich } from '../ui.tsx';
import { ClozeFig } from './MoonFigs.tsx';
import { askHelp, leaveQuiz, reportProgress, useHelpNow } from './Live.tsx';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const KIND_LABEL: Record<string, string> = { practice: '重複練習', wrong: '錯題加強', review: '綜合複習', prep: '練習時間（不計分、不影響過關）' };
const KIND_NOTE: Record<string, string> = {
  prep: '現在是老師開放的「練習中」：這份卷不計分、不影響過關，也不算闖關次數；題目不會和正式挑戰的共同卷重複。',
  only: '這個單元的高層次題目比較少，只提供練習：不記分、不影響過關和平時成績，可以一直練習。',
  wrong: '錯題加強：出你還沒消除的錯題和同觀念的類題。原題或類題答對 1 題就減少出現，連續答對 2 題就移除。',
  practice: '重複練習：不會改變過關狀態，成績會列入紀錄。',
  review: '綜合複習：只出你已過關階段的題目，錯題多的單元會多出幾題；答錯的會列入各單元的錯題加強。',
};

type Ans = Record<string, unknown>;
/** 詞庫題要每一格都填才算已作答（稽核 CTRL-09） */
const isAnswered = (it: PaperItem, v: unknown) =>
  it.form === 'word_bank' ? Array.isArray(v) && v.length >= (it.segs?.length || 1) - 1 && v.every(x => String(x ?? '').trim() !== '')
    : v !== undefined && v !== null && String(v).trim() !== '';

export function Quiz({ paper, onDone, onLeave }: { paper: Paper; onDone: (r: SubmitResult) => void; onLeave: () => void }) {
  const { ask, toast } = useUi();
  const store = 'ans:' + paper.attemptId;
  const [ans, setAns] = useState<Ans>(() => { try { return JSON.parse(localStorage.getItem(store) || '{}'); } catch { return {}; } });
  const [revealed, setRevealed] = useState<Record<string, RevealInfo>>(paper.revealed || {});
  const [submitOpen, setSubmitOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { localStorage.setItem(store, JSON.stringify(ans)); }, [ans, store]);
  const set = (qid: string, v: unknown) => setAns(a => ({ ...a, [qid]: v }));
  // 看過答案／提示的題目已經不計分，也算處理完（稽核 CTRL-08）
  const hs = useHelpNow();
  const help = async () => {
    try { await askHelp(hs.help); toast(hs.help ? '已取消求助' : '已通知老師和組長，請稍等'); } catch (e) { toast(errMsg(e)); }
  };
  const done = paper.items.filter(it => revealed[it.qid] || isAnswered(it, ans[it.qid])).length;
  const total = paper.items.length;
  // 課堂監看：老師看得到寫到第幾題（不送答案）
  useEffect(() => { reportProgress(paper.attemptId, done); }, [paper.attemptId, done]);
  useEffect(() => () => leaveQuiz(), []);

  const reveal = async (it: PaperItem) => {
    const what = paper.canReveal ? '看答案' : '看提示';
    if (!(await ask(<>確定要{what}嗎？<b>看過{paper.canReveal ? '答案' : '提示'}的題目這次不計分</b>。</>, what))) return;
    try { const r = await call<RevealInfo>('reveal', { attemptId: paper.attemptId, qid: it.qid }); setRevealed(x => ({ ...x, [it.qid]: r })); } catch (e) { toast(errMsg(e)); }
  };
  const submit = async (mode?: string, helper?: string) => {
    setBusy(true);
    try {
      const r = await call<SubmitResult>('submit', { attemptId: paper.attemptId, answers: ans, mode, helper });
      localStorage.removeItem(store);
      onDone(r);
    } catch (e) { toast(errMsg(e)); setBusy(false); }
  };
  const tryFinish = async () => {
    (document.activeElement as HTMLElement | null)?.blur?.();   // 先收鍵盤，確認視窗才不會被遮住
    const left = total - done;
    if (left && !(await ask(`還有 ${left} ${paper.cloze ? '格' : '題'}沒作答，沒作答的算答錯。確定要交卷嗎？`, '交卷'))) return;
    if (paper.practice) { if (left || (await ask('確定要交卷嗎？', '交卷'))) submit(); }
    else setSubmitOpen(true);
  };

  return (
    <div className="pb-28">
      <Card>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <b className="text-lg">{paper.unitName}・{stageName(paper.stage)}</b>
          <span className="text-muted">{paper.practice ? KIND_LABEL[paper.kind] || '練習' : `第 ${paper.attemptNo} 次作答${paper.kind === 'A' ? '（全班共同卷）' : ''}`}</span>
        </div>
        {paper.cloze ? <Muted className="mt-1">背誦考試：共 {total} 格，每格 {total ? Math.round(100 / total) : 0} 分，錯一格扣 {total ? Math.round(100 / total) : 0} 分；{paper.passScore} 分及格。{paper.practice ? '已經及格了，這次是練習、不改成績。' : paper.attemptNo > 1 ? '這次是補考：及格最高採計 ' + paper.passScore + ' 分。' : '沒及格要補考，補考及格最高採計 ' + paper.passScore + ' 分。'}{!paper.practice && `低於 ${paper.coopBelow} 分要先經組長或老師確認才能補考。`}灰色字是已經給你的答案；每個空格在句子下面點選答案，可以改選。</Muted>
          : paper.practice ? <Muted className="mt-1">{KIND_NOTE[paper.practiceOnly ? 'only' : paper.kind]}</Muted>
          : <Muted className="mt-1">及格 {paper.passScore} 分。{`低於 ${paper.coopBelow} 分要先共學，經${paper.eighth ? '' : '組長或'}老師確認才能再作答，請認真作答、不要亂猜。`}{paper.canReveal ? '第 1 次作答可以看答案，但看過答案的題目不計分。' : '重新作答只能看提示（看過提示的題目不計分）。'}
            {paper.failsBefore > 0 && !paper.eighth && ' 這一關已經有沒過的紀錄，這次再沒過就要先進行小組共學。'}</Muted>}
      </Card>
      {paper.cloze ? <Card><ClozeSheet groups={paper.cloze} ans={ans} set={set} /></Card> : <Card>
        {paper.items.map((it, i) => (
          <Item key={it.qid} no={i + 1} it={it} images={paper.images} value={ans[it.qid]} onChange={v => set(it.qid, v)}
            revealed={revealed[it.qid]} canReveal={paper.canReveal} canHint={paper.canHint} onReveal={() => reveal(it)} />
        ))}
      </Card>}
      {/* 題目最後固定放一個交卷鍵：下方作答列萬一沒出現（平板鍵盤），還是交得出去（2026-12-30 課堂回報） */}
      <Btn className="w-full" disabled={busy} onClick={tryFinish}>寫完了，交卷</Btn>

      <div className="kb-hide safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white/95 px-4 pt-3 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm text-muted">已作答 {done} / {total}</div>
            <div className="h-2 overflow-hidden rounded bg-slate-200"><div className="h-full bg-brand" style={{ width: (total ? done / total * 100 : 0) + '%' }} /></div>
          </div>
          {hs.monitor && <Btn kind={hs.help ? 'warn' : 'ghost'} className={hs.help ? '' : 'border-2 border-brand'} onClick={help}>{hs.help ? '🙋 取消求助' : '🙋 求助'}</Btn>}
          <Btn kind="ghost" className="border-2 border-brand" onClick={onLeave}>← 離開</Btn>
          <Btn disabled={busy} onClick={tryFinish}>交卷</Btn>
        </div>
      </div>

      {submitOpen && <SubmitModal busy={busy} onClose={() => setSubmitOpen(false)} onSubmit={submit} />}
    </div>
  );
}

function SubmitModal({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (mode: string, helper: string) => void }) {
  const [mode, setMode] = useState('');
  const [helper, setHelper] = useState('');
  return (
    <Modal title="交卷前請選擇" onClose={onClose} footer={<>
      <Btn kind="plain" onClick={onClose}>再檢查一下</Btn>
      <Btn disabled={busy || !mode || (mode === '被協助' && !helper.trim())} onClick={() => onSubmit(mode, helper)}>確定交卷</Btn>
    </>}>
      <p className="mb-3">這次是自己完成的，還是有人協助？（被協助就算達標，也要再獨立完成一次才算過關）</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {['獨立完成', '被協助'].map(m => (
          <button key={m} type="button" onClick={() => setMode(m)}
            className={cx('min-h-14 rounded-xl border-2 px-3 text-lg', mode === m ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-line')}>{m}</button>
        ))}
      </div>
      {mode === '被協助' && <div className="mt-3"><Input placeholder="協助者姓名" value={helper} onChange={e => setHelper(e.target.value)} autoFocus /></div>}
    </Modal>
  );
}

function Item({ no, it, images, value, onChange: change, revealed, canReveal, canHint, onReveal }: {
  no: number; it: PaperItem; images: Record<string, string>; value: unknown; onChange: (v: unknown) => void;
  revealed?: RevealInfo; canReveal: boolean; canHint: boolean; onReveal: () => void;
}) {
  // 看過答案後這題不計分：鎖住作答，避免以為改了答案還會算分（稽核 CTRL-08）
  const locked = !!revealed && !revealed.hint;
  const onChange = (v: unknown) => { if (!locked) change(v); };
  return (
    <div className="border-t border-line pt-4 mt-4 first:mt-0 first:border-0 first:pt-0">
      {(it.groupText || it.groupImgs?.length) ? (
        <div className="stem mb-3 rounded-xl bg-indigo-50 px-3 py-2.5"><Rich text={it.groupText} /><Imgs names={it.groupImgs} map={images} className="mt-1" /></div>
      ) : null}
      <div className="stem">
        <span className="mr-1.5 inline-block rounded-lg bg-brand-soft px-2 font-bold text-brand">{no}</span>
        {it.src && <span className="mr-1.5 inline-block rounded-lg border border-amber-300 bg-amber-50 px-1.5 text-[13px] font-bold text-amber-800">{it.src}</span>}
        {it.form === 'word_bank' ? <WordBank it={it} value={value} onChange={onChange} /> : <Rich text={it.stem} />}
      </div>
      <Imgs names={it.stemImgs} map={images} className="mt-2" />
      {it.form === 'single' && (
        <div className="mt-2 grid gap-2">
          {it.options.map((o, i) => {
            const on = value === i;
            return (
              <button key={i} type="button" onClick={() => onChange(i)} disabled={locked}
                className={cx('flex min-h-12 items-start gap-3 rounded-xl border-2 p-3 text-left leading-relaxed', on ? 'border-brand bg-brand-soft' : 'border-line', locked ? 'cursor-not-allowed opacity-60' : !on && 'hover:bg-slate-50')}>
                <span className={cx('grid h-7 w-7 flex-none place-items-center rounded-full border-2 text-sm font-bold', on ? 'border-brand bg-brand text-white' : 'border-slate-300')}>{LETTERS[i]}</span>
                <span className="min-w-0 flex-1"><Rich text={o.text} /><Imgs names={o.imgs} map={images} className="mt-1" inChoice /></span>
              </button>
            );
          })}
        </div>
      )}
      {it.form === 'numeric' && (
        <div className="mt-2 flex items-center gap-2">
          <Input inputMode="decimal" className="max-w-56" placeholder="填數字" value={String(value ?? '')} disabled={locked} onChange={e => onChange(e.target.value)} />
        </div>
      )}
      {it.form === 'short' && <Input className="mt-2" placeholder="填答案" value={String(value ?? '')} disabled={locked} onChange={e => onChange(e.target.value)} />}
      <div className="mt-2">
        {revealed ? <RevealBox r={revealed} />
          : (canReveal || canHint) && <Btn small kind="plain" onClick={onReveal}>{canReveal ? '看答案（這題不計分）' : '💡 看提示（這題不計分）'}</Btn>}
      </div>
    </div>
  );
}

/** 詞庫填空：點空格選位置，再點下面的詞；點一下已填的空格就清除（稽核 CTRL-09） */
function WordBank({ it, value, onChange }: { it: PaperItem; value: unknown; onChange: (v: unknown) => void }) {
  const segs = it.segs || [it.stem];
  const n = segs.length - 1;
  const arr: string[] = Array.isArray(value) ? [...value] as string[] : Array(n).fill('');
  const [cur, setCur] = useState(0);
  const pick = (w: string) => {
    const at = cur < n ? cur : arr.findIndex(x => !x);
    if (at < 0) return;
    arr[at] = w;
    onChange(arr);
    const next = arr.findIndex((x, i) => !x && i > at);
    setCur(next >= 0 ? next : arr.findIndex(x => !x));
  };
  const tapBlank = (i: number) => {
    if (arr[i]) { arr[i] = ''; onChange(arr); }
    setCur(i);
  };
  return <>
    {segs.map((s, i) => (
      <span key={i}><Rich text={s} />{i < n && (
        <button type="button" onClick={() => tapBlank(i)}
          className={cx('mx-1 my-0.5 inline-block min-w-[4.5em] rounded-md border-b-[3px] border-st-ready bg-blue-50 px-2.5 text-center font-bold text-brand',
            !arr[i] && 'font-normal text-slate-400', cur === i && 'outline outline-[3px] outline-amber-400')}>
          {arr[i] ? <>{arr[i]}<span className="ml-1 text-xs font-normal text-slate-400" aria-label="點一下清除">✕</span></> : `（${i + 1}）`}
        </button>
      )}</span>
    ))}
    <span className="mt-3 flex flex-wrap gap-2">
      {(it.chips || []).map(w => (
        <button key={w} type="button" onClick={() => pick(w)}
          className={cx('min-h-11 rounded-full border-2 border-st-ready px-4 text-brand', arr.includes(w) ? 'bg-blue-50 opacity-60' : 'bg-white')}>{w}</button>
      ))}
    </span>
  </>;
}

/**
 * 背誦考試：照學習單句子呈現，沒抽到的格子直接顯示答案（灰色）。
 * 抽到的格子點選作答（老師 2026-12-30）：選項排在句子下面，點了就填進句子；沒有設計選項的單元維持打字。
 */
function ClozeSheet({ groups, ans, set }: { groups: ClozeGroup[]; ans: Record<string, unknown>; set: (qid: string, v: unknown) => void }) {
  let head = '', no = 0;
  return <>{groups.map(g => {
    const showHead = g.head !== head; head = g.head;
    const picks: { no: number; qid: string; choices: string[] }[] = [];
    return (
      <div key={g.sid} className="mb-3 border-b border-line pb-3 last:mb-0 last:border-0 last:pb-0">
        {showHead && <h3 className="mb-2 mt-4 font-bold text-brand first:mt-0">{g.head}</h3>}
        <div className="flex gap-1.5"><b className="stem flex-none leading-[2.4] text-slate-500">{g.no}.</b><p className="stem min-w-0 flex-1 leading-[2.4]">
          {g.parts.map((p, i) => {
            if ('t' in p) return <span key={i}>{p.t}</span>;
            if ('fig' in p) return <ClozeFig key={i} spec={p.fig} />;
            if ('a' in p) return <span key={i} className="mx-0.5 text-slate-500 underline decoration-slate-300 underline-offset-4">{p.a}</span>;
            no++;
            const v = String(ans[p.qid] ?? '');
            if (p.choices) picks.push({ no, qid: p.qid, choices: p.choices });
            return (
              <span key={i} className="mx-1 inline-flex items-baseline gap-0.5 whitespace-nowrap">
                <span className="text-xs font-bold text-brand">{no}</span>
                {p.choices ? (
                  <span className="inline-block min-w-[3.5em] rounded-md border-b-[3px] border-st-ready bg-blue-50 px-1.5 text-center font-bold leading-[1.75] text-brand">{v || '\u3000'}</span>
                ) : (
                  <input value={v} onChange={e => set(p.qid, e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false}
                    style={{ width: Math.max(3.5, [...v].length + 1.5) + 'em' }}
                    className="rounded-md border-b-[3px] border-st-ready bg-blue-50 px-1.5 py-0.5 text-center font-bold text-brand outline-none focus:outline focus:outline-[3px] focus:outline-amber-400" />
                )}
              </span>
            );
          })}
        </p></div>
        {picks.map(x => (
          <div key={x.qid} role="radiogroup" aria-label={`第 ${x.no} 格`} className="mt-2 flex items-start gap-2 pl-5">
            <span className="mt-2.5 w-6 flex-none text-right text-sm font-bold text-brand">{x.no}</span>
            <div className="flex min-w-0 flex-1 flex-wrap gap-2">
              {x.choices.map(o => {
                const on = ans[x.qid] === o;
                return (
                  <button key={o} type="button" role="radio" aria-checked={on} onClick={() => set(x.qid, o)}
                    className={cx('min-h-11 min-w-14 rounded-xl border-2 px-3.5 text-[17px]', on ? 'border-brand bg-brand font-bold text-white' : 'border-line bg-white')}>{o}</button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    );
  })}</>;
}

function RevealBox({ r }: { r: RevealInfo }) {
  return (
    <div className="rounded-xl bg-amber-50 px-3 py-2.5 leading-relaxed">
      {r.hint ? <><b>💡 提示：</b>這題的觀念是「{r.concept}」{!r.figs?.length && '（想一想課本這個觀念的重點）'}</>
        : <><b>答案：{r.answer}</b><div className="stem mt-1"><Rich text={r.detail} /></div>{r.concept && <Muted>觀念：{r.concept}{r.from && `（出自 ${r.from}）`}</Muted>}</>}
      <Figs urls={r.figs} />
    </div>
  );
}

/** 答案疑義（2026-12-17 老師決定）：認為答案有問題、或自己的寫法也可以接受時，寫理由送給老師審 */
function DisputeBtn({ attemptId, qid, stem, rightAnswer }: { attemptId: string; qid: string; stem: string; rightAnswer: string }) {
  const { toast } = useUi();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  if (sent) return <div className="mt-2 text-sm font-bold text-st-coop">✋ 已提出疑義，老師審核後會在「我的紀錄」顯示結果</div>;
  const send = async () => {
    setBusy(true);
    try { await call('dispute', { attemptId, qid, reason, stem, rightAnswer }); setSent(true); setOpen(false); toast('已送出疑義'); }
    catch (e) { toast(errMsg(e)); }
    finally { setBusy(false); }
  };
  return <>
    <Btn small kind="plain" className="mt-2" onClick={() => setOpen(true)}>✋ 提出疑義</Btn>
    {open && (
      <Modal title="提出疑義" onClose={() => setOpen(false)} footer={<>
        <Btn kind="plain" onClick={() => setOpen(false)}>取消</Btn>
        <Btn disabled={busy || !reason.trim()} onClick={send}>送給老師</Btn>
      </>}>
        <Muted>你認為正確答案有問題，或你的寫法意思一樣、也應該算對嗎？寫下理由，老師看過後會決定算對或維持原判。每一題只能提一次。</Muted>
        <textarea className="mt-3 min-h-28 w-full rounded-xl border border-slate-300 p-3" maxLength={300} value={reason}
          onChange={e => setReason(e.target.value)} placeholder="例如：題目問的是大氣，我寫「大氣」意思和「大氣層」一樣" />
      </Modal>
    )}
  </>;
}

/** 結果頁的選項（含圖片選項）：標出你選的和正確答案（稽核 CTRL-02） */
function ResultOptions({ w, images }: { w: SubmitResult['wrong'][number]; images?: Record<string, string> }) {
  return (
    <div className="mt-2 grid gap-1.5">
      {w.options!.map((o, i) => {
        const right = i === w.rightPos, mine = i === w.yourPos && !w.revealed;
        return (
          <div key={i} className={cx('flex items-start gap-2 rounded-lg border-2 px-2.5 py-1.5 text-[15px]', right ? 'border-st-pass bg-green-50' : mine ? 'border-bad bg-red-50' : 'border-line bg-white')}>
            <span className={cx('grid h-6 w-6 flex-none place-items-center rounded-full border-2 text-xs font-bold', right ? 'border-st-pass bg-st-pass text-white' : mine ? 'border-bad bg-bad text-white' : 'border-slate-300')}>{LETTERS[i]}</span>
            <span className="min-w-0 flex-1"><Rich text={o.text} /><Imgs names={o.imgs} map={images} className="mt-1" /></span>
            {right ? <span className="flex-none text-sm font-bold text-st-pass">✔ 正確答案</span> : mine ? <span className="flex-none text-sm font-bold text-bad">你選的</span> : null}
          </div>
        );
      })}
    </div>
  );
}

export function Result({ r, onBack, onAgain }: { r: SubmitResult; onBack: () => void; onAgain: () => void }) {
  const again = r.kind !== 'review' && (r.practice || r.status === '可再作答' || r.status === '待獨立作答');
  const unitWord = r.stage === 'L0' ? '格' : '題';
  return <>
    <Card>
      <div className="text-muted">{r.unit === '綜合複習' ? '綜合複習' : stageName(r.stage)}・{r.practice ? KIND_LABEL[r.kind] || '練習' : `第 ${r.attemptNo} 次作答`}</div>
      {r.practiceOnly ? <div className="text-4xl font-extrabold text-brand">答對 {r.correct} / {r.total} 題</div>
        : <div className={cx('text-6xl font-extrabold', r.passed ? 'text-st-pass' : 'text-bad')}>{r.score}<span className="text-2xl"> 分</span></div>}
      <div className="text-muted">{r.practiceOnly ? '只練習、不記分' : `答對 ${r.correct} / ${r.total} ${unitWord}`}{r.practiceOnly ? '' : `・及格 ${r.pass} 分`}{r.status && !r.practice ? '・目前狀態：' + r.status : ''}</div>
      {r.counted && <p className="mt-1">這一關採計 <b>{r.counted.score}</b> 分{r.counted.passed ? '' : '（暫定）'}{r.counted.rule ? <span className="text-sm text-muted">（{r.counted.rule}）</span> : null}</p>}
      <p className="mt-3 rounded-xl bg-slate-50 p-3 leading-relaxed">{r.message}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Btn onClick={onBack}>回闖關地圖</Btn>
        {again && <Btn kind="ghost" onClick={onAgain}>{r.practice ? '再練一次' : r.stage === 'L0' ? '補考' : '再作答一次'}</Btn>}
      </div>
    </Card>
    {r.wrong.length > 0 && (
      <Card title={r.stage === 'L0' ? `寫錯或沒寫的格子（${r.wrong.length} 格），補考前回「背誦內容」再背一次` : `需要再想一想的題目（${r.wrong.length} 題）`}>
        {r.wrong.map(w => (
          <div key={w.qid} className="my-6 overflow-hidden rounded-xl border-2 border-red-200 leading-relaxed first:mt-3 last:mb-1">
            {!!w.no && <div className="flex flex-wrap items-center gap-x-2 border-b-2 border-red-200 bg-red-100 px-3 py-2">
              <b className="text-lg text-bad">第 {w.no} {unitWord}</b>
              <span className="text-sm text-muted">{w.revealed ? '看過答案或提示，不計分' : w.yourAnswer === '（未作答）' ? '沒有作答' : '答錯'}</span>
            </div>}
            <div className="bg-red-50/40 px-3 py-2.5">
            {(w.groupText || w.groupImgs?.length) ? <div className="stem mb-2 rounded-lg bg-indigo-50 px-2 py-1 text-[15px]"><Rich text={w.groupText} /><Imgs names={w.groupImgs} map={r.images} className="mt-1" /></div> : null}
            <div className="stem">{w.src && <span className="mr-1 rounded border border-amber-300 bg-amber-50 px-1 text-xs font-bold text-amber-800">{w.src}</span>}<Rich text={w.stem} /></div>
            <Imgs names={w.stemImgs} map={r.images} className="mt-1" />
            {w.options?.length ? <ResultOptions w={w} images={r.images} /> : null}
            <div className="mt-1">你的答案：<span className="text-bad">{w.yourAnswer}</span></div>
            <div>正確答案：<b className="text-st-pass">{w.rightAnswer}</b></div>
            {w.misconception && (
              <div className="mt-1.5 rounded-lg bg-red-100/70 px-2.5 py-2 text-[15px]">
                <b>可能的迷思：{w.misconception.name}</b>
                {w.misconception.idea && <div>你可能以為：{w.misconception.idea}</div>}
                {w.misconception.correct && <div>正確觀念：{w.misconception.correct}</div>}
              </div>
            )}
            {w.detail && <div className="stem mt-1.5 text-[15px]"><b>詳解：</b><Rich text={w.detail} /></div>}
            {w.concept && <Muted>觀念：{w.concept}{w.from && `（出自 ${w.from}，可以回這一節看觀念）`}</Muted>}
            <Figs urls={w.figs} />
            {r.attemptId && !w.revealed && w.yourAnswer !== '（未作答）' && <DisputeBtn attemptId={r.attemptId} qid={w.qid} stem={w.stem} rightAnswer={w.rightAnswer} />}
            </div>
          </div>
        ))}
      </Card>
    )}
  </>;
}
