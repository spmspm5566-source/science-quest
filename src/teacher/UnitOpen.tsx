// 單元開放（老師 2026-12-31）：依年級勾選要開放的單元，可以一次開關整章、整冊；關閉後成績與紀錄都保留
import { useState } from 'react';
import { call } from '../api.ts';
import { Btn, Card, ErrorBox, Loading, Muted, cx, errMsg, termsOf, useLoad, useUi } from '../ui.tsx';

interface U { unit: string; name: string; term: string; grade: number; n: number; chapter: string; chapterName: string; open: number[] }
const GRADE = ['', '一年級', '二年級', '三年級'];

export function UnitOpen() {
  const { ask, toast } = useUi();
  const r = useLoad(() => call('openHome'), []);
  const [grade, setGrade] = useState(() => Number(sessionStorage.getItem('t-open-grade')) || 2);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const all: U[] = r.data.units, warn: number = r.data.warn;
  const units = all.filter(u => u.grade <= grade);
  const isOn = (u: U) => u.open.includes(grade);
  const on = units.filter(isOn);
  const terms = termsOf(units);
  const term = terms.includes(pick) ? pick : on[0]?.term || terms[0] || '';
  const list = units.filter(u => u.term === term);
  const chapters = [...new Set(list.map(u => u.chapter))].map(c => list.filter(u => u.chapter === c));

  const set = async (us: U[], open: boolean, what: string) => {
    const change = us.filter(u => isOn(u) !== open);
    if (!change.length || busy) return;
    const total = r.data.total + (open ? change.filter(u => !u.open.length).reduce((s, u) => s + u.n, 0) : 0);
    if (open && total > warn && !(await ask(<>開放後兩個年級合計約 {total.toLocaleString()} 題，超過建議的 {warn.toLocaleString()} 題，全班同時使用時可能變慢。<br />建議先關閉已經考完的範圍。仍要開放？</>, '仍要開放'))) return;
    if (!open && !(await ask(<>對{GRADE[grade]}關閉「{what}」？<br />學生不能再開始作答；正在寫的卷還可以交。成績和紀錄都會保留，之後可以再開放。</>, '關閉'))) return;
    setBusy(true);
    try {
      await call('setUnitOpen', { grade, units: change.map(u => u.unit), open });
      toast(`已對${GRADE[grade]}${open ? '開放' : '關閉'}「${what}」${open ? '，學生重新整理就看得到' : ''}`);
      r.reload();
    } catch (e) { toast(errMsg(e)); } finally { setBusy(false); }
  };
  const pickGrade = (g: number) => { setGrade(g); setPick(''); sessionStorage.setItem('t-open-grade', String(g)); };
  /** 整章、整冊的按鈕：全開了就變成「關閉」 */
  const bulk = (us: U[], what: string, label: string) => {
    const full = us.every(isOn), some = us.some(isOn);
    return <span className="flex shrink-0 gap-2">
      {!full && <Btn small disabled={busy} onClick={() => set(us, true, what)}>開放{label}</Btn>}
      {some && <Btn small kind="plain" disabled={busy} onClick={() => set(us, false, what)}>關閉{label}</Btn>}
    </span>;
  };

  return <>
    <Card title="單元開放">
      <Muted className="mb-3">打勾＝這個年級的學生看得到、可以作答，改了立刻生效。關閉後不能再作答，但成績和紀錄都保留。</Muted>
      <div className="mb-3 flex flex-wrap gap-2">
        {r.data.grades.map((g: number) => <Btn key={g} kind={g === grade ? undefined : 'plain'} onClick={() => pickGrade(g)}>{GRADE[g]}</Btn>)}
      </div>
      <p className="font-bold">{GRADE[grade]}開放中：{on.length} 個單元</p>
      {termsOf(on).map(t => <p key={t} className="mt-1"><b>{t}</b>　{on.filter(u => u.term === t).map(u => u.name).join('、')}</p>)}
      <p className={cx('mt-2 text-sm', r.data.total > warn ? 'font-bold text-bad' : 'text-muted')}>
        兩個年級合計開放約 {r.data.total.toLocaleString()} 題（建議 {warn.toLocaleString()} 題以內）{r.data.total > warn && '，題目偏多，請關閉用不到的單元'}
      </p>
    </Card>

    <Card title={term} right={bulk(list, term + '整冊', '整冊')}>
      <div className="mb-3 flex flex-wrap gap-2">
        {terms.map(t => <Btn key={t} small kind={t === term ? undefined : 'plain'} onClick={() => setPick(t)}>{t}</Btn>)}
      </div>
      {list.some(u => u.grade < grade) && <Muted className="mb-3">這是{GRADE[list[0].grade]}的內容：{GRADE[grade]}作答的分數列在「複習成績」，不算進平時成績；在家也可以做全部關卡。</Muted>}
      {chapters.map(us => (
        <section key={us[0].chapter} className="mb-3 rounded-xl border border-line p-3">
          <div className="mb-1 flex items-center justify-between gap-2"><b>{us[0].chapterName}</b>{us.length > 1 && bulk(us, term + us[0].chapterName, '整章')}</div>
          {us.map(u => (
            <label key={u.unit} className="flex min-h-11 cursor-pointer items-center gap-3 border-t border-line py-1">
              <input type="checkbox" className="h-6 w-6 shrink-0 accent-[var(--color-st-pass)]" checked={isOn(u)} disabled={busy} onChange={() => set([u], !isOn(u), u.name)} />
              <span className="min-w-0 flex-1">{u.name}</span>
              <span className="shrink-0 text-sm text-muted">{u.n} 題</span>
            </label>
          ))}
        </section>
      ))}
    </Card>
  </>;
}
