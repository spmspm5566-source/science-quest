// 共用畫面元件：按鈕、卡片、狀態標籤、彈窗、提示訊息、確認框、圖片放大、載入狀態
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { STAGE_NAMES, type Stage } from '../supabase/functions/_shared/core/types.ts';
import { ApiError } from './api.ts';
import { ClozeFig } from './student/MoonFigs.tsx';

export const stageName = (s: string) => STAGE_NAMES[s as Stage] || s;
export const errMsg = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
/** 題目文字：<u>人名</u> 顯示成畫底線（人名、地名等專有名詞，2026-12-13 老師要求）；[[公轉:…]] 這類標記畫成圖（2026-12-16）；其他文字照原樣，不用 innerHTML */
export function Rich({ text }: { text?: string | null }) {
  const figs = String(text ?? '').split(/\[\[(.+?)\]\]/);
  return <>{figs.map((f, j) => (j % 2 ? <ClozeFig key={'f' + j} spec={f} /> : f.split(/<u>(.*?)<\/u>/).map((p, i) => (i % 2 ? <u key={j + '-' + i} className="underline-offset-4">{p}</u> : p))))}</>;
}
export const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

export function fmtTime(t: number | string | null | undefined) {
  if (t === null || t === undefined || t === '') return '';
  const d = new Date(typeof t === 'number' ? t : Date.parse(t));
  if (isNaN(d.getTime())) return String(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---------- 按鈕、卡片 ----------
type BtnKind = 'primary' | 'ghost' | 'warn' | 'danger' | 'plain';
const BTN: Record<BtnKind, string> = {
  primary: 'bg-brand text-white hover:brightness-110',
  ghost: 'bg-brand-soft text-brand hover:bg-indigo-100',
  warn: 'bg-amber-50 text-amber-700 hover:bg-amber-100',
  danger: 'bg-red-50 text-red-700 hover:bg-red-100',
  plain: 'bg-white border border-line text-ink hover:bg-slate-50',
};
export function Btn({ kind = 'primary', small, className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: BtnKind; small?: boolean }) {
  return (
    <button
      type="button"
      {...p}
      className={cx(
        'inline-flex items-center justify-center gap-1 rounded-xl text-center font-medium transition disabled:cursor-default disabled:bg-slate-200 disabled:text-slate-400 disabled:border-transparent',
        small ? 'min-h-9 px-3 py-1.5 text-sm' : 'min-h-11 px-4 py-2.5 text-base',
        BTN[kind], className,
      )}
    />
  );
}
export function Card({ title, right, children, className }: { title?: ReactNode; right?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={cx('mb-4 rounded-2xl bg-white p-4 shadow-sm sm:p-5', className)}>
      {(title || right) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-lg font-bold">{title}</h2>}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}
export const Muted = ({ children, className }: { children?: ReactNode; className?: string }) => <p className={cx('text-sm text-muted', className)}>{children}</p>;
export const H3 = ({ children }: { children?: ReactNode }) => <h3 className="mb-2 mt-4 font-bold">{children}</h3>;

// ---------- 關卡狀態 ----------
const ST_BG: Record<string, string> = {
  未解鎖: 'bg-st-lock', 可作答: 'bg-st-ready', 待共學: 'bg-st-coop', 可再作答: 'bg-st-retry', 待獨立作答: 'bg-st-solo', 已過關: 'bg-st-pass',
};
export function Chip({ status, className }: { status: string; className?: string }) {
  return <span className={cx('inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] text-white', ST_BG[status] || 'bg-slate-400', className)}>{status || '—'}</span>;
}
export const stBg = (s: string) => ST_BG[s] || 'bg-slate-300';

// ---------- 選單 ----------
export function Select({ value, onChange, options, className, label }: {
  value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; className?: string; label?: string;
}) {
  return (
    <label className={cx('inline-flex items-center gap-2', className)}>
      {label && <span className="whitespace-nowrap text-sm text-muted">{label}</span>}
      <select value={value} onChange={e => onChange(e.target.value)} className="min-h-11 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2">
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
/** 單元選單：先選冊別（二上、二下、三上、三下、理化總複習、地科總複習），再選單元（2026-12-17 老師要求，單元多時好選）。
 *  只有一個冊別或沒有 term 時就是一般的單一選單；allUnits 有給時冊別選單第一項＝全部單元（value ''） */
export const TERM_ORDER = ['一上', '一下', '二上', '二下', '三上', '三下', '理化總複習', '生物總複習', '地科總複習', '總複習'];
/** 單元清單裡出現的冊別，照固定順序 */
export const termsOf = (units: { term?: string }[]) => TERM_ORDER.filter(t => units.some(u => u.term === t)).concat([...new Set(units.map(u => u.term || ''))].filter(t => t && !TERM_ORDER.includes(t)));
export function UnitPicker({ units, value, onChange, allUnits, className, label }: {
  units: { unit: string; name: string; term?: string; kind?: string }[]; value: string; onChange: (v: string) => void;
  allUnits?: string; className?: string; label?: (u: { unit: string; name: string; kind?: string }) => string;
}) {
  const lab = label || (u => u.name);
  const terms = termsOf(units);
  const cur = units.find(u => u.unit === value)?.term || '';
  const [term, setTerm] = useState(cur);
  useEffect(() => { if (cur) setTerm(cur); else if (!value) setTerm(''); }, [cur, value]);
  if (terms.length < 2 || units.some(u => !u.term))
    return <Select className={className} value={value} onChange={onChange}
      options={[...(allUnits ? [{ value: '', label: allUnits }] : []), ...units.map(u => ({ value: u.unit, label: lab(u) }))]} />;
  const t = term || (allUnits ? '' : terms[0]);
  const pickTerm = (v: string) => { setTerm(v); onChange(v ? units.find(u => u.term === v)!.unit : ''); };
  return (
    <span className={cx('inline-flex min-w-0 max-w-full flex-wrap items-center gap-2', className)}>
      <Select value={t} onChange={pickTerm} options={[...(allUnits ? [{ value: '', label: allUnits }] : []), ...terms.map(x => ({ value: x, label: x }))]} />
      {t && <Select className="min-w-0 max-w-full" value={value} onChange={onChange}
        options={units.filter(u => u.term === t).map(u => ({ value: u.unit, label: lab(u) }))} />}
    </span>
  );
}
export function Input(p: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cx('min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2', p.className)} />;
}

// ---------- 彈窗 ----------
export function Modal({ open = true, onClose, title, children, wide, footer }: {
  open?: boolean; onClose?: () => void; title?: ReactNode; children?: ReactNode; wide?: boolean; footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && onClose) onClose(); };
    window.addEventListener('keydown', k);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', k); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-start sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        className={cx('flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-xl sm:rounded-2xl', wide ? 'sm:max-w-5xl' : 'sm:max-w-xl')}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-lg font-bold">{title}</h2>
          {onClose && <button type="button" aria-label="關閉" onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full text-2xl text-muted hover:bg-slate-100">×</button>}
        </div>
        <div className="overflow-y-auto px-4 py-4">{children}</div>
        {footer && <div className="safe-bottom flex flex-wrap justify-end gap-2 border-t border-line px-4 pt-3">{footer}</div>}
      </div>
    </div>
  );
}

// ---------- 提示訊息、確認框（整個 App 共用） ----------
interface Ask { msg: ReactNode; ok: string; danger?: boolean; resolve: (v: boolean) => void }
const UiCtx = createContext<{ toast: (m: string) => void; ask: (msg: ReactNode, ok?: string, danger?: boolean) => Promise<boolean>; zoom: (src: string) => void }>({
  toast: () => {}, ask: async () => false, zoom: () => {},
});
export const useUi = () => useContext(UiCtx);

const isTextField = (el: EventTarget | null) => el instanceof HTMLTextAreaElement
  || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'range', 'date', 'file'].includes(el.type));

/**
 * 手機、平板打字時（2026-12-17 老師回報：填空時螢幕鍵盤把格子遮住）：
 * 鍵盤打開 → <html> 加 kb-open（隱藏底部作答列、頂部不固定，見 index.css），
 * 再把格子捲到「鍵盤上方可見區」（iOS 鍵盤只縮小 visualViewport，所以用它來算）。
 * 2026-12-30 課堂回報後改：
 * ・鍵盤有沒有打開看「可見高度少了多少」，不看游標：iPad 收起鍵盤後游標可能還在格子裡，交卷鍵會一直不出來。
 * ・每次點進格子最多捲一次：捲動會讓網址列伸縮、又觸發 resize，以前每次都再捲，畫面就來回跳個不停。
 */
const KB_MIN = 150;   // 可見高度少這麼多才算鍵盤打開（網址列伸縮約 50～100）
function useKeyboardFit() {
  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    const root = document.documentElement, vv = window.visualViewport;
    let full = 0, width = 0, fit = 0, sync = 0;
    let target: Element | null = null;   // 剛點進去、還沒捲過的格子
    const isOpen = () => {
      if (!vv) return false;
      const h = vv.height * vv.scale;   // 放大畫面時換算回原本的高度
      if (window.innerWidth !== width) { width = window.innerWidth; full = 0; }   // 轉向：重新記
      full = Math.max(full, h, window.innerHeight, root.clientHeight);
      return isTextField(document.activeElement) && full - h > KB_MIN;
    };
    const update = () => {
      const open = isOpen();
      root.classList.toggle('kb-open', open);
      if (!open || !target) return;
      const r = target.getBoundingClientRect(), top = vv!.offsetTop, h = vv!.height;
      target = null;
      if (r.top < top + 60 || r.bottom > top + h - 60) window.scrollBy(0, r.top - top - (h - r.height) / 2);
    };
    const later = (ms: number) => { clearTimeout(sync); sync = window.setTimeout(update, ms); };
    const onIn = (e: FocusEvent) => {
      if (!isTextField(e.target)) return;
      target = e.target as Element;
      clearTimeout(fit); fit = window.setTimeout(update, 350);   // 等鍵盤動畫
    };
    const onOut = () => { target = null; later(150); };
    const onResize = () => later(100);
    isOpen();   // 先記下沒有鍵盤時的高度
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    vv?.addEventListener('resize', onResize);
    return () => {
      clearTimeout(fit); clearTimeout(sync);
      document.removeEventListener('focusin', onIn);
      document.removeEventListener('focusout', onOut);
      vv?.removeEventListener('resize', onResize);
      root.classList.remove('kb-open');
    };
  }, []);
}

export function UiProvider({ children }: { children: ReactNode }) {
  useKeyboardFit();
  const [msg, setMsg] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [img, setImg] = useState('');
  const timer = useRef<number>(0);
  const toast = useCallback((m: string) => {
    setMsg(m);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(''), 3500);
  }, []);
  const askFn = useCallback((m: ReactNode, ok = '確定', danger = false) => new Promise<boolean>(resolve => setAsk({ msg: m, ok, danger, resolve })), []);
  const done = (v: boolean) => { ask?.resolve(v); setAsk(null); };
  return (
    <UiCtx.Provider value={{ toast, ask: askFn, zoom: setImg }}>
      {children}
      {msg && (
        <div className="fixed bottom-6 left-1/2 z-[60] max-w-[90vw] -translate-x-1/2 rounded-xl bg-ink px-4 py-3 text-white shadow-lg" role="status" onClick={() => setMsg('')}>{msg}</div>
      )}
      {ask && (
        <Modal title="請確認" onClose={() => done(false)} footer={<>
          <Btn kind="plain" onClick={() => done(false)}>取消</Btn>
          <Btn kind={ask.danger ? 'danger' : 'primary'} onClick={() => done(true)}>{ask.ok}</Btn>
        </>}>
          <div className="leading-relaxed">{ask.msg}</div>
        </Modal>
      )}
      {img && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-3 overflow-auto bg-black/85 p-4" onClick={() => setImg('')}>
          <img src={img} alt="" className="max-h-[calc(100dvh-120px)] w-[min(94vw,1000px)] rounded bg-white object-contain" />
          <button type="button" className="min-h-12 rounded-full bg-white px-7 text-lg font-semibold">關閉</button>
        </div>
      )}
    </UiCtx.Provider>
  );
}

// ---------- 圖片 ----------
/** names＝題庫圖片檔名；map＝檔名 → 網址（伺服器給的短期網址） */
/**
 * 題目圖。inChoice＝放在選項按鈕裡：點圖＝選這個選項（稽核 CTRL-06：點圖會放大、沒選到），右上角 🔍 才放大。
 * 圖還沒載入時先佔一塊灰底，不會縮成一條細線（稽核 VIS-04）。
 */
export function Imgs({ names, map, className, inChoice }: { names?: string[]; map?: Record<string, string>; className?: string; inChoice?: boolean }) {
  const { zoom } = useUi();
  if (!names?.length) return null;
  const cls = 'max-h-60 min-h-10 min-w-16 max-w-full rounded-lg border border-line bg-slate-50 object-contain';
  return (
    <span className={cx('flex flex-wrap items-start gap-2', className)}>
      {names.map(n => map?.[n]
        ? inChoice
          ? <span key={n} className="relative inline-block max-w-full">
              <img src={map[n]} alt="" className={cls} />
              <span role="button" tabIndex={0} aria-label="放大圖片" title="放大圖片"
                onClick={e => { e.stopPropagation(); e.preventDefault(); zoom(map[n]); }}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); zoom(map[n]); } }}
                className="absolute right-1 top-1 grid h-8 w-8 cursor-zoom-in place-items-center rounded-full bg-white/90 text-sm shadow">🔍</span>
            </span>
          : <img key={n} src={map[n]} alt="" onClick={e => { e.stopPropagation(); e.preventDefault(); zoom(map[n]); }}
            className={cx(cls, 'cursor-zoom-in')} />
        : <span key={n} className="text-sm text-muted">［圖片 {n} 尚未上傳］</span>)}
    </span>
  );
}
/** 已經是網址的圖（詳解圖、觀念圖） */
export function Figs({ urls }: { urls?: string[] }) {
  const { zoom } = useUi();
  if (!urls?.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-start gap-2">
      {urls.map(u => <img key={u} src={u} alt="" onClick={() => zoom(u)} className="max-h-80 min-h-10 min-w-16 max-w-full cursor-zoom-in rounded-lg border border-line bg-slate-50 object-contain" />)}
    </div>
  );
}

// ---------- 載入 ----------
export function Loading({ text = '載入中…' }: { text?: string }) {
  return <div className="py-10 text-center text-muted">{text}</div>;
}
export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="rounded-xl bg-red-50 p-4 text-red-800">
      <p>{errMsg(error)}</p>
      {retry && <Btn small kind="plain" className="mt-2" onClick={retry}>再試一次</Btn>}
    </div>
  );
}

/** 載入資料：deps 改變時重新呼叫；reload() 手動重讀（保留舊資料直到新資料回來） */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const seq = useRef(0);
  const run = useCallback(() => {
    const n = ++seq.current;
    setState(s => ({ ...s, loading: true, error: undefined }));
    fn().then(d => { if (n === seq.current) setState({ data: d, loading: false }); },
      e => { if (n === seq.current) setState(s => ({ ...s, error: e, loading: false })); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run };
}

/** 長條：答錯比例 */
export function RateBar({ label, n, total, color = 'bg-bad' }: { label: ReactNode; n: number; total: number; color?: string }) {
  const pct = total ? Math.round(n / total * 100) : 0;
  return (
    <div className="my-1.5 flex items-center gap-2 text-[15px]">
      <div className="w-2/5 min-w-0 truncate sm:w-1/3">{label}</div>
      <div className="h-3 flex-1 overflow-hidden rounded-md bg-slate-100"><div className={cx('h-full', color)} style={{ width: pct + '%' }} /></div>
      <div className="w-24 text-right text-sm text-muted">{pct}%（{n}/{total}）</div>
    </div>
  );
}

/** 複製表格到剪貼簿（貼到 Excel／成績系統） */
export async function copyTsv(rows: (string | number | null | undefined)[][]) {
  const text = rows.map(r => r.map(c => String(c ?? '').replace(/[\t\n]/g, ' ')).join('\t')).join('\n');
  await navigator.clipboard.writeText(text);
}

// ---------- 分頁 ----------
export function Tab({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={'min-h-11 whitespace-nowrap border-b-[3px] px-3.5 text-base ' + (on ? 'border-brand font-semibold text-brand' : 'border-transparent text-muted')}>
      {children}
    </button>
  );
}

