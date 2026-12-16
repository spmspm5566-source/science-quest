// L0 背誦內容：整份學習單，答案標色；可以「遮住答案」，點一下格子翻開自己檢查（2026-12-16 老師決定）
import { useState } from 'react';
import { call } from '../api.ts';
import type { ReciteData } from '../types.ts';
import { Btn, Card, ErrorBox, Loading, Muted, cx, useLoad } from '../ui.tsx';
import { ClozeFig } from './MoonFigs.tsx';

export function Recite({ unit, onBack, onExam }: { unit: string; onBack: () => void; onExam: () => void }) {
  const r = useLoad(() => call<ReciteData>('recite', { unit }), [unit]);
  const [hide, setHide] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  const each = Math.round(100 / d.perPaper);
  let head = '';
  return (
    <div className="pb-28">
      <Card>
        <b className="text-lg">{d.unitName}・背誦內容</b>
        <Muted className="mt-1">先把藍色的答案背熟，再按「開始背誦考試」。考試會從全部 {d.blanks} 格隨機抽 {d.perPaper} 格（每格 {each} 分），{d.pass} 分及格；沒及格要補考，補考及格最高採計 {d.pass} 分。背好後可以按「遮住答案」，點一下格子翻開檢查自己記得對不對。</Muted>
      </Card>
      <Card>
        {d.sheet.map((g, gi) => {
          const showHead = g.head !== head; head = g.head;
          return (
            <div key={gi}>
              {showHead && <h3 className="mb-2 mt-4 font-bold text-brand first:mt-0">{g.head}</h3>}
              <div className="mb-3 flex gap-1.5"><b className="stem flex-none leading-[2.4] text-brand">{g.no}.</b><p className="stem min-w-0 flex-1 leading-[2.4]">
                {g.parts.map((p, i) => {
                  if ('t' in p) return <span key={i}>{p.t}</span>;
                  if ('fig' in p) return <ClozeFig key={i} spec={p.fig} />;
                  const k = gi + '-' + i, shown = !hide || open[k];
                  return (
                    <button key={i} type="button" onClick={() => hide && setOpen(o => ({ ...o, [k]: !o[k] }))}
                      className={cx('mx-0.5 inline-block min-w-[2.5em] rounded-md border-b-[3px] px-1.5 text-center font-bold',
                        shown ? 'border-st-ready bg-blue-50 text-brand' : 'border-slate-300 bg-slate-100 text-transparent')}>
                      {shown ? p.a : '＿'.repeat(Math.max(1, [...p.a].length))}
                    </button>
                  );
                })}
              </p></div>
            </div>
          );
        })}
      </Card>
      <div className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white/95 px-4 pt-3 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-2">
          <div className="flex-1" />
          <Btn kind="ghost" className="border-2 border-brand" onClick={onBack}>← 回地圖</Btn>
          <Btn kind="ghost" className="border-2 border-brand" onClick={() => { setHide(h => !h); setOpen({}); }}>{hide ? '顯示答案' : '遮住答案'}</Btn>
          <Btn onClick={onExam}>開始背誦考試</Btn>
        </div>
      </div>
    </div>
  );
}
