// 本節課（綁定確認、上課時段、單元進度、分組期間）與名單分組（編輯名單、改組別、解除綁定、用學生身分測試）
import { useState } from 'react';
import { call } from '../api.ts';
import { Btn, Card, ErrorBox, Input, Loading, Modal, Muted, Select, cx, errMsg, termsOf, fmtTime, useLoad, useUi } from '../ui.tsx';
import { ViewBar, useT } from './Teacher.tsx';

function useRoster() {
  const t = useT();
  return useLoad(() => call('teacherRoster', { view: t.view }), [t.view]);
}

/** 單元進度：最上面一排冊別按鈕（二上、二下、三上、三下、理化總複習、地科總複習；2026-12-17 老師要求），
 *  按哪一冊就只列那一冊的單元（各年級班級各一張表，沒有該冊單元的年級不顯示） */
function UnitDone({ groups, reviews, onToggle }: { groups: any[]; reviews: any[]; onToggle: (cls: string, unit: string, done: boolean) => void }) {
  const terms = termsOf([...groups.flatMap(g => g.units), ...reviews]);
  const [pick, setPick] = useState('');
  const term = terms.includes(pick) ? pick : terms[0] || '';
  return <>
    {terms.length > 1 && <div className="mb-3 flex flex-wrap gap-2">
      {terms.map(t => <Btn key={t} small kind={t === term ? undefined : 'plain'} onClick={() => setPick(t)}>{t}</Btn>)}
    </div>}
    {reviews.some(r => r.term === term) ? <>
      <Muted className="mb-2">總複習在家不受單元進度限制：在「闖關進度」開放後，下面的班級在家就能做全部關卡（三年級也可以做二年級的總複習）。</Muted>
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead><tr><th className="sticky-col">大單元（已開放）</th><th>在家可以做的班級</th></tr></thead>
          <tbody>{reviews.filter(r => r.term === term).map(r => (
            <tr key={r.unit}><td className="sticky-col min-w-40">{r.name}</td><td>{r.classes.join('、')}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </> : groups.map(g => {
      const units = terms.length > 1 ? g.units.filter((u: any) => u.term === term) : g.units;
      if (!units.length) return null;
      return (
        <div key={g.grade} className="mb-3 overflow-x-auto">
          <table className="tbl">
            <thead><tr><th className="sticky-col">單元</th>{g.classes.map((c: string) => <th key={c} className="text-center">{c}</th>)}</tr></thead>
            <tbody>{units.map((u: any) => (
              <tr key={u.unit}>
                <td className="sticky-col min-w-40">{u.name}</td>
                {g.classes.map((c: string) => {
                  const on = !!g.done[c]?.[u.unit];
                  return <td key={c} className="text-center">
                    <input type="checkbox" className="h-6 w-6 accent-[var(--color-st-pass)]" checked={on} onChange={() => onToggle(c, u.unit, !on)} />
                  </td>;
                })}
              </tr>
            ))}</tbody>
          </table>
        </div>
      );
    })}
  </>;
}

// ======================= 本節課 =======================
export function Period() {
  const { ask, toast } = useUi();
  const r = useRoster();
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  const run = async (fn: () => Promise<any>, msg?: string) => { try { await fn(); if (msg) toast(msg); r.reload(); } catch (e) { toast(errMsg(e)); } };
  const slot = (cls: string, s: string) => run(() => call('setSlot', { cls, slot: s }), cls + ' 現在是「' + s + '」');

  return <>
    {d.pending.length > 0 && (
      <Card title={`等待確認的第一次登入（${d.pending.length} 人）`} right={<Btn small onClick={() => run(async () => toast('已確認 ' + (await call('approveAll')).count + ' 人'))}>全部確認</Btn>}>
        <Muted className="mb-2">確認 email 和座號是同一個人再按確認；選錯座號的按「退回」，學生會重新選。</Muted>
        {d.pending.map((p: any) => (
          <div key={p.cls + p.seat} className="flex flex-wrap items-center gap-2 border-t border-line py-2 first:border-0">
            <span className="min-w-0 flex-1"><b>{p.cls} 班 {p.seat} 號 {p.name}</b>{p.note && <span className="text-sm text-muted">（{p.note}）</span>}
              <span className="block truncate text-sm text-muted">{p.email}・{fmtTime(p.time)}</span></span>
            <Btn small onClick={() => run(() => call('approve', { cls: p.cls, seat: p.seat, ok: true }), '已確認 ' + p.name)}>確認</Btn>
            <Btn small kind="danger" onClick={async () => { if (await ask('退回 ' + p.email + ' 的申請？', '退回', true)) run(() => call('approve', { cls: p.cls, seat: p.seat, ok: false }), '已退回'); }}>退回</Btn>
          </div>
        ))}
      </Card>
    )}

    <Card title="本節課">
      <Muted className="mb-3">上課時切換：第八節只影響名冊有標「第八節」的學生；沒切換時依時間判斷（在校時間＝原班，其他時間＝在家自學）。本節課在 {d.hours} 小時後自動失效。</Muted>
      <div className="grid gap-2 sm:grid-cols-2">
        {d.classes.map((c: any) => <SlotRow key={c.cls} c={c} options={['原班', '第八節', '未上課']} onPick={s => slot(c.cls, s)} />)}
        {d.elites.map((c: any) => <SlotRow key={c.cls} c={c} options={['菁英班', '未上課']} onPick={s => slot(c.cls, s)} />)}
      </div>
    </Card>

    {(d.unitDone.length > 0 || d.reviewHome?.length > 0) && (
      <Card title="單元進度（在家自學）">
        <Muted className="mb-2">打勾＝老師已經上完這個單元：學生在家可以做全部關卡；還沒上完只能做前兩關（課前自學）。</Muted>
        <UnitDone groups={d.unitDone} reviews={d.reviewHome || []} onToggle={(c, u, done) => run(() => call('setUnitDone', { cls: c, unit: u, done }))} />
      </Card>
    )}

    <Card title="分組與學期">
      <p>目前是 {d.term} 學期・第 <b>{d.period}</b> 次分組。</p>
      <Muted className="mt-1">段考後重新分組：按下面的按鈕，學生下次登入會重新填組別與角色（舊分組保留在紀錄裡）。只有系統管理者可以操作。</Muted>
      <Btn small kind="warn" className="mt-2" onClick={async () => { if (await ask('開始第 ' + (Number(d.period) + 1) + ' 次分組？所有學生下次登入都要重新填組別。', '開始新分組', true)) run(() => call('newPeriod'), '已開始新的分組期間'); }}>開始新的分組期間</Btn>
      {d.gradCount > 0 && <Muted className="mt-3">畢業生 {d.gradCount} 人{d.gradToArchive ? `，其中 ${d.gradToArchive} 人還沒彙總（到「設定」彙總）` : ''}。</Muted>}
    </Card>
  </>;
}

function SlotRow({ c, options, onPick }: { c: any; options: string[]; onPick: (s: string) => void }) {
  return (
    <div className="rounded-xl border border-line p-3">
      <div className="mb-2 flex items-baseline gap-2"><b className="text-lg">{c.cls}</b>
        <span className="text-xs text-muted">{c.slot ? `現在：${c.slot}・${fmtTime(c.time)}` : '依時間判斷'}{options.includes('第八節') && c.eighthN ? `・第八節 ${c.eighthN} 人` : ''}</span></div>
      <div className="grid grid-cols-3 gap-1">
        {options.map(s => (
          <button key={s} type="button" onClick={() => onPick(s)}
            className={cx('min-h-11 rounded-lg border-2 text-[15px]', c.slot === s ? 'border-brand bg-brand-soft font-bold text-brand' : 'border-line')}>{s}</button>
        ))}
      </div>
    </div>
  );
}

// ======================= 名單分組 =======================
export function RosterTab() {
  const t = useT();
  const { ask, toast } = useUi();
  const r = useRoster();
  const [edit, setEdit] = useState<any>(null);
  const [grp, setGrp] = useState<any>(null);
  const [q, setQ] = useState('');
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  const list = (d.students as any[]).filter(s => !q || (s.name + s.seat + s.email + s.cls).includes(q));
  const run = async (fn: () => Promise<any>, msg?: string) => { try { await fn(); if (msg) toast(msg); r.reload(); } catch (e) { toast(errMsg(e)); } };
  const canGroup = (s: any) => s.email && (s.scene === '原班' || s.scene === '菁英班' || (s.scene === '暑期輔導' && s.gcls !== '暑期自學'));

  return <>
    <Card>
      <ViewBar views={d.views} view={d.view} right={<Input className="w-40" placeholder="搜尋姓名、座號" value={q} onChange={e => setQ(e.target.value)} />} />
      <Muted>點「編輯」改姓名、備註、菁英班、第八節、預排組別（確認綁定時自動分組）；班級、座號不能改。「測試」會用這位學生的身分打開學生畫面。</Muted>
    </Card>
    <Card title={`學生名單（${list.length} 人）`}>
      <div className="max-h-[75vh] overflow-auto">
        <table className="tbl">
          <thead><tr><th className="sticky-col">座號・姓名</th><th>帳號</th><th>組別</th><th>備註</th><th>操作</th></tr></thead>
          <tbody>{list.map(s => (
            <tr key={s.id + s.key}>
              <td className="sticky-col whitespace-nowrap">{s.cls}-{s.seat} {s.name}
                <div className="text-xs text-muted">{[s.elite && s.elite + ' ' + s.eliteSeat + '號', s.eighth && '第八節', s.summer && s.summer].filter(Boolean).join('・')}</div></td>
              <td className="max-w-48 truncate text-sm">{s.email || (s.pendingEmail ? <span className="text-amber-700">待確認</span> : <span className="text-muted">未綁定</span>)}</td>
              <td className="whitespace-nowrap">{s.group ? `${s.group} 組・${s.role}` : s.prefGroup ? <span className="text-muted">預排 {s.prefGroup}・{s.prefRole}</span> : '—'}</td>
              <td className="min-w-40 text-sm">{s.note}</td>
              <td>
                {/* 手機上欄位被擠窄時按鈕會直排、把整列撐高（2026-12-17 老師回報）→ 不換行，表格左右滑 */}
                <div className="flex flex-nowrap gap-1 whitespace-nowrap">
                  <Btn small kind="plain" onClick={() => setEdit({ ...s })}>編輯</Btn>
                  {canGroup(s) && <Btn small kind="plain" onClick={() => setGrp({ ...s, group: s.group || '', role: s.role || '組員' })}>分組</Btn>}
                  {s.email && <Btn small kind="ghost" onClick={() => t.impersonate(s.id)}>測試</Btn>}
                  {s.email && <Btn small kind="danger" onClick={async () => { if (await ask(<>解除 {s.cls}-{s.seat} {s.name} 的綁定（{s.email}）？<br />作答紀錄跟著座號，不會刪除。</>, '解除綁定', true)) run(() => call('unbind', { cls: s.cls, seat: s.seat }), '已解除綁定'); }}>解除</Btn>}
                </div>
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </Card>

    {edit && (
      <Modal title={`編輯 ${edit.cls}-${edit.seat}`} onClose={() => setEdit(null)} footer={<>
        <Btn kind="plain" onClick={() => setEdit(null)}>取消</Btn>
        <Btn onClick={() => run(async () => {
          await call('saveRoster', { list: [{ cls: edit.cls, seat: edit.seat, name: edit.name, note: edit.note, elite: edit.elite, eliteSeat: edit.eliteSeat, eighth: edit.eighth,
            summer: edit.summer, summerSeat: edit.summerSeat, prefGroup: edit.prefGroup, prefRole: edit.prefRole }] });
          setEdit(null);
        }, '已儲存')}>儲存</Btn>
      </>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="姓名"><Input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="備註（寫「自學」「僅菁英班」等）"><Input value={edit.note} onChange={e => setEdit({ ...edit, note: e.target.value })} /></Field>
          <Field label="菁英班（例如 三菁）"><Input value={edit.elite} onChange={e => setEdit({ ...edit, elite: e.target.value })} /></Field>
          <Field label="菁英座號（空白＝自動編）"><Input inputMode="numeric" value={edit.eliteSeat} onChange={e => setEdit({ ...edit, eliteSeat: e.target.value })} /></Field>
          <Field label="暑期班（例如 201、暑期自學）"><Input value={edit.summer} onChange={e => setEdit({ ...edit, summer: e.target.value })} /></Field>
          <Field label="暑期座號"><Input inputMode="numeric" value={edit.summerSeat} onChange={e => setEdit({ ...edit, summerSeat: e.target.value })} /></Field>
          <Field label="預排組別"><Input inputMode="numeric" value={edit.prefGroup} onChange={e => setEdit({ ...edit, prefGroup: e.target.value })} /></Field>
          <Field label="預排角色"><Select value={edit.prefRole || ''} onChange={v => setEdit({ ...edit, prefRole: v })} options={[{ value: '', label: '（不指定）' }, ...d.roles.map((x: string) => ({ value: x, label: x }))]} /></Field>
          <label className="flex min-h-11 items-center gap-2 sm:col-span-2"><input type="checkbox" className="h-6 w-6" checked={!!edit.eighth} onChange={e => setEdit({ ...edit, eighth: e.target.checked })} />第八節學生</label>
        </div>
      </Modal>
    )}

    {grp && (
      <Modal title={`${grp.name} 的分組（${grp.scene}${grp.gcls ? ' ' + grp.gcls : ''}）`} onClose={() => setGrp(null)} footer={<>
        <Btn kind="plain" onClick={() => setGrp(null)}>取消</Btn>
        <Btn disabled={!grp.group} onClick={() => run(async () => { await call('setStudentGroup', { key: grp.id, scene: grp.scene, cls: grp.gcls, group: grp.group, role: grp.role }); setGrp(null); }, '已更新分組')}>儲存</Btn>
      </>}>
        <Field label="組別">
          <div className="grid grid-cols-5 gap-2">
            {Array.from({ length: d.groupMax }, (_, i) => String(i + 1)).map(g => (
              <button key={g} type="button" onClick={() => setGrp({ ...grp, group: g })}
                className={cx('min-h-11 rounded-lg border-2', grp.group === g ? 'border-brand bg-brand-soft font-bold text-brand' : 'border-line')}>{g}</button>
            ))}
          </div>
        </Field>
        <Field label="角色">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {d.roles.map((x: string) => (
              <button key={x} type="button" onClick={() => setGrp({ ...grp, role: x })}
                className={cx('min-h-11 rounded-lg border-2', grp.role === x ? 'border-brand bg-brand-soft font-bold text-brand' : 'border-line')}>{x}</button>
            ))}
          </div>
        </Field>
      </Modal>
    )}
  </>;
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="mb-2 block"><span className="mb-1 block text-sm text-muted">{label}</span>{children}</label>;
}
