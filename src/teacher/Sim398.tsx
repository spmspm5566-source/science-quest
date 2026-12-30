// 臨時：30 人線上壓力測試（只操作測試班 398 的 30 個固定座號），測完整個移除
import { useRef, useState } from 'react';
import { call, MOCK } from '../api.ts';
import { Btn, Card, Muted, errMsg, useUi } from '../ui.tsx';

const N = 30, UNIT = MOCK ? '0401' : '8-0501';
const NAME: Record<string, string> = { init: '進入系統', setGroup: '選組別', start: '開卷', classCheck: '課堂詢問', submit: '交卷', img: '圖片' };
type Rec = [action: string, ms: number, ok: boolean];
type Res = { recs: Rec[]; errs: Record<string, number>; started: number; done: number; quit: number; peak: number; sec: number };
const sl = (ms: number) => new Promise(r => setTimeout(r, ms));

async function ids(): Promise<string[]> {
  if (!MOCK) return Array.from({ length: N }, (_, i) => 'a1e5c000-0000-4000-8000-0000000000' + String(i + 1).padStart(2, '0'));
  const d = await call('teacherRoster', { view: '原班|303' }, { as: null });
  return d.students.filter((x: any) => x.cls === '303' && Number(x.seat) > 5).slice(0, 20).map((x: any) => x.id);
}

async function simulate(list: string[], R: Res, tick: () => void) {
  const t0 = performance.now(); let fly = 0;
  const one = async (as: string, action: string, args = {}): Promise<any> => {
    const s = performance.now(); R.peak = Math.max(R.peak, ++fly); let d: any = null;
    try { d = await call(action, args, { as, timeoutMs: action === 'classCheck' ? 20_000 : undefined }) ?? {}; }
    catch (e) { const k = (NAME[action] || action) + '：' + errMsg(e).slice(0, 60); R.errs[k] = (R.errs[k] || 0) + 1; }
    fly--; R.recs.push([action, performance.now() - s, !!d]); tick();
    return d;
  };
  const retry = async (as: string, a: string, g = {}) => { for (let i = 0; i < 5; i++) { const d = await one(as, a, g); if (d) return d; await sl(4000); } return null; };
  const student = async (as: string, i: number) => {
    await sl(Math.random() * 8000);
    let d = await retry(as, 'init'); if (!d) { R.quit++; return; }
    if (d.me.student.needGroup) {
      if (!await retry(as, 'setGroup', { group: String(1 + i % 6), role: i < 6 ? '組長' : '組員' })) { R.quit++; return; }
      d = await retry(as, 'init');
    }
    let live = true, att = ''; const ans: Record<string, unknown> = {};
    (async () => { let f = 0; while (live) { await sl(Math.min(60000, 10000 * 2 ** Math.min(f, 3)) * (.85 + Math.random() * .3)); if (live) f = (await one(as, 'classCheck', { attemptId: att, answered: Object.keys(ans).length })) ? 0 : f + 1; } })();
    await sl(500 + Math.random() * 2000);
    const p = await retry(as, 'start', { unit: UNIT, stage: 'L1' });
    if (!p) { live = false; R.quit++; return; }
    R.started++; att = p.attemptId; tick();
    await Promise.all(Object.values(p.images || {}).map(async u => {
      const s = performance.now(); let ok = false;
      try { const r = await fetch(String(u), { cache: 'no-store' }); await r.blob(); ok = r.ok; } catch { /* 記為失敗 */ }
      R.recs.push(['img', performance.now() - s, ok]);
    }));
    for (const it of p.items) { await sl(1500 + Math.random() * 2500); ans[it.qid] = it.form === 'single' ? Math.floor(Math.random() * it.options.length) : '1'; }
    if (i % 2) await sl(Math.max(0, 50000 + Math.random() * 5000 - (performance.now() - t0)));   // 一半的人擠在 5 秒內交卷
    if (await retry(as, 'submit', { attemptId: att, answers: ans, mode: '獨立完成' })) R.done++; else R.quit++;
    tick(); await one(as, 'init'); live = false;
  };
  await Promise.all(list.map(student));
  R.sec = Math.round((performance.now() - t0) / 1000);
}

export function Sim398() {
  const { ask, toast } = useUi();
  const res = useRef<Res | null>(null), [, redraw] = useState(0), [state, setState] = useState<'' | 'run' | 'end'>('');
  const go = async () => {
    if (!await ask('開始 30 人模擬？約 1～2 分鐘，請不要關閉或切換畫面。', '開始')) return;
    setState('run');
    const R: Res = res.current = { recs: [], errs: {}, started: 0, done: 0, quit: 0, peak: 0, sec: 0 };
    let lock: any = null; try { lock = await (navigator as any).wakeLock?.request('screen'); } catch { /* 不支援就算了 */ }
    const timer = setInterval(() => redraw(n => n + 1), 500);
    try { await simulate(await ids(), R, () => {}); } catch (e) { toast(errMsg(e)); }
    clearInterval(timer); try { await lock?.release(); } catch { /* 已放開 */ }
    setState('end');
  };
  const R = res.current, sec = (n: number) => (n / 1000).toFixed(1);
  return (
    <Card title="30 人模擬測試（臨時）">
      <Muted className="mb-3">只會操作測試班 398，不會動到學生的資料。請在沒有班級使用時按，過程中保持這個畫面開著。</Muted>
      <Btn onClick={go} disabled={state === 'run'}>{state === 'run' ? '測試中…' : state === 'end' ? '再測一次' : '開始模擬'}</Btn>
      {R && <div className="mt-3 space-y-2">
        <p className="font-bold">{state === 'end' ? `測試完成（${R.sec} 秒）` : '進行中'}：開卷 {R.started}／30，交卷成功 {R.done}／30{R.quit > 0 && `，放棄 ${R.quit}`}</p>
        <table className="w-full text-sm"><thead><tr className="text-left text-muted"><th>動作</th><th>次數</th><th>失敗</th><th>一般</th><th>最久</th></tr></thead><tbody>
          {Object.keys(NAME).map(a => {
            const v = R.recs.filter(r => r[0] === a), m = v.map(r => r[1]).sort((x, y) => x - y);
            return v.length > 0 && <tr key={a} className="border-t border-line"><td className="py-1">{NAME[a]}</td><td>{v.length}</td><td>{v.filter(r => !r[2]).length}</td><td>{sec(m[m.length >> 1])} 秒</td><td>{sec(m[m.length - 1])} 秒</td></tr>;
          })}
        </tbody></table>
        <Muted>同時處理最多 {R.peak} 筆</Muted>
        {Object.entries(R.errs).map(([k, n]) => <p key={k} className="text-sm text-bad">{k}（{n} 次）</p>)}
        {state === 'end' && <p className="font-bold">請把這個畫面截圖傳給 Claude</p>}
      </div>}
    </Card>
  );
}
