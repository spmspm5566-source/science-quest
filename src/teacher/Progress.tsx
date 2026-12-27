// 闖關進度（老師後台首頁）：各關統計、每位學生各關狀態、待共學確認、共學紀錄
import { call } from '../api.ts';
import { Btn, Card, ErrorBox, H3, Loading, Muted, cx, errMsg, fmtTime, stBg, stageName, useLoad, useUi } from '../ui.tsx';
import { Kpi } from '../student/Records.tsx';
import { ViewBar, useT } from './Teacher.tsx';

const SHORT: Record<string, string> = { 未解鎖: '鎖', 可作答: '可', 待共學: '共', 可再作答: '再', 待獨立作答: '獨', 已過關: '過' };

export function useDashboard() {
  const t = useT();
  return useLoad(() => call('dashboard', { view: t.view, unit: t.unit }), [t.view, t.unit]);
}

/** 大單元複習：預設不開放，複習期由老師開（所有班一起） */
function ReviewOpenCard({ list, reload }: { list: any[]; reload: () => void }) {
  const { toast } = useUi();
  const set = async (unit: string, open: boolean) => {
    try { await call('setReviewOpen', { unit, open }); toast(open ? '已開放，學生重新整理就看得到' : '已關閉'); reload(); } catch (e) { toast(errMsg(e)); }
  };
  return (
    <Card title="📘 大單元複習">
      <Muted className="mb-2">預設不開放；複習期再開。開放後學生在闖關地圖會看到這個大單元，成績另成一筆「複習成績」。</Muted>
      {list.map(u => {
        const open = u.stages.some((s: any) => s.open);
        return (
          <div key={u.unit} className="my-2 flex flex-wrap items-center gap-2 rounded-xl border border-line p-3">
            <span className="min-w-0 flex-1"><b>{u.name}</b>{open && <span className="ml-2 text-sm text-st-pass">開放中</span>}
              <span className="block text-sm text-muted">{u.members.join('；')}｜{u.stages.map((s: any) => stageName(s.stage)).join(' → ')}</span></span>
            <Btn small kind={open ? 'plain' : 'primary'} onClick={() => set(u.unit, !open)}>{open ? '關閉' : '開放'}</Btn>
          </div>
        );
      })}
    </Card>
  );
}

export function Progress() {
  const t = useT();
  const { ask, toast } = useUi();
  const r = useDashboard();
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  const coop = async (p: any) => {
    if (!(await ask(<>確認 {p.group} 已完成「{stageName(p.stage)}」共學？<br />會解鎖：{p.names.join('、')}</>, '確認共學'))) return;
    try { const x = await call('teacherCoop', { gk: p.gk, unit: d.unit, stage: p.stage, view: d.view }); toast('已解鎖 ' + x.names.join('、')); r.reload(); } catch (e) { toast(errMsg(e)); }
  };
  return <>
    <Card>
      <ViewBar views={d.views} view={d.view} units={d.units} unit={d.unit} right={<Btn small kind="plain" disabled={r.loading} onClick={r.reload}>{r.loading ? '更新中…' : '重新整理'}</Btn>} />
      {d.pendingBind > 0 && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-900">有 {d.pendingBind} 位學生的第一次登入等你確認（到「本節課」分頁）。</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {d.stageSummary.map((s: any) => (
          <Kpi key={s.stage} label={s.practiceOnly ? <>{stageName(s.stage)}<br />題目較少，只練習、不記分<br />已練習 {s.attempts} 次</> : <>{stageName(s.stage)}<br />過關 {s.passed}/{s.students}{s.waitingCoop ? `・待共學 ${s.waitingCoop}` : ''}<br />平均 {s.avg ?? '—'}・首次 {s.firstAvg ?? '—'}</>}
            value={s.practiceOnly ? '練習' : s.students ? Math.round(s.passed / s.students * 100) + '%' : '—'} />
        ))}
      </div>
    </Card>

    {d.reviewUnits?.length > 0 && <ReviewOpenCard list={d.reviewUnits} reload={r.reload} />}

    {d.pendingCoop.length > 0 && (
      <Card title="等待共學確認">
        {d.pendingCoop.map((p: any) => (
          <div key={p.gk + p.stage} className="my-2 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <span className="flex-1"><b>{p.group}・{stageName(p.stage)}</b>：{p.names.join('、')}
              <span className="block text-sm text-muted">{p.confirmers.length ? '可由 ' + p.confirmers.join('、') + ' 確認' : p.gk.startsWith('student|') ? '沒有分組，請老師確認看懂錯題後再按' : '組內沒有能確認的人，請老師確認'}</span></span>
            <Btn small kind="warn" onClick={() => coop(p)}>老師確認共學</Btn>
          </div>
        ))}
      </Card>
    )}

    <Card title={`每位學生（${d.progress.length} 人）`}>
      <div className="mb-2 flex flex-wrap gap-2 text-xs">
        {Object.entries(SHORT).map(([k, v]) => <span key={k} className="inline-flex items-center gap-1"><span className={cx('grid h-5 w-5 place-items-center rounded text-white', stBg(k))}>{v}</span>{k}</span>)}
      </div>
      {d.progress.length ? (
        <div className="max-h-[75vh] overflow-auto">
          <table className="tbl">
            <thead><tr><th className="sticky-col">{d.grouped ? '組・座號' : '座號'}</th>{d.stages.map((s: string) => <th key={s}>{stageName(s)}</th>)}</tr></thead>
            <tbody>{d.progress.map((p: any) => (
              <tr key={p.key}>
                <td className="sticky-col whitespace-nowrap">
                  <button type="button" className="text-left text-brand underline-offset-2 hover:underline" onClick={() => t.openStudent(p.key)}>
                    {d.grouped && p.group ? <span className="text-muted">{p.group}組 </span> : null}{p.seat} {p.name}
                  </button>
                  {p.role && <span className="ml-1 text-xs text-muted">{p.role}</span>}
                </td>
                {d.stages.map((s: string) => {
                  const c = p.cells[s];
                  return (
                    <td key={s} className="whitespace-nowrap" title={c.status}>
                      <span className={cx('mr-1 inline-grid h-6 w-6 place-items-center rounded text-xs text-white', stBg(c.status))}>{SHORT[c.status] || '?'}</span>
                      {c.last != null && <b className="text-sm">{c.last}</b>}
                      {c.attempts > 0 && <span className="text-xs text-muted"> ×{c.attempts}{c.assisted ? ` 協${c.assisted}` : ''}{c.practices ? ` 練${c.practices}` : ''}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <Muted>這個範圍還沒有綁定的學生。</Muted>}
      {d.unbound.length > 0 && <><H3>還沒綁定（{d.unbound.length}）</H3><Muted>{d.unbound.join('、')}</Muted></>}
      {d.inactive.length > 0 && <><H3>暫停使用</H3><Muted>{d.inactive.join('、')}</Muted></>}
    </Card>

    {d.coopLog.length > 0 && (
      <Card title="最近的共學紀錄">
        <div className="overflow-x-auto"><table className="tbl">
          <thead><tr><th>時間</th><th>組別</th><th>關卡</th><th>確認者</th><th>解鎖</th></tr></thead>
          <tbody>{d.coopLog.map((c: any, i: number) => <tr key={i}><td className="whitespace-nowrap">{fmtTime(c.time)}</td><td>{c.group}</td><td>{stageName(c.stage)}</td><td>{c.by}</td><td>{c.names}</td></tr>)}</tbody>
        </table></div>
      </Card>
    )}
  </>;
}
