// 題目分析：各觀念錯誤率、迷思概念排行、錯最多的題目 → 講解畫面（答案、分布、答錯名單、出類題、課堂派題）
import { useEffect, useState } from 'react';
import { call } from '../api.ts';
import { Btn, Card, ErrorBox, Figs, H3, Imgs, Loading, Modal, Muted, RateBar, cx, errMsg, stageName, useLoad, useUi, Rich } from '../ui.tsx';
import { ViewBar } from './Teacher.tsx';
import { InkLayer } from './Ink.tsx';
import { useDashboard } from './Progress.tsx';

export function Analysis() {
  const r = useDashboard();
  const [qid, setQid] = useState('');
  if (r.error && !r.data) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  return <>
    <Card>
      <ViewBar views={d.views} view={d.view} units={d.units} unit={d.unit} />
      <Muted>點任一題可以開啟「講解畫面」：放大顯示題目，答案、作答分布、答錯名單可以分開顯示，方便上課投影；也可以出類題、派題到學生平板。</Muted>
    </Card>
    <Card title="錯最多的題目">
      {d.items.length ? (
        <div className="overflow-x-auto"><table className="tbl">
          <thead><tr><th>題目</th><th>關卡</th><th>觀念</th><th>錯誤率</th></tr></thead>
          <tbody>{d.items.map((x: any) => (
            <tr key={x.qid} className="cursor-pointer hover:bg-blue-50" onClick={() => setQid(x.qid)}>
              <td className="min-w-48"><span className="text-xs text-muted">{x.qid}</span><br /><Rich text={x.stem} /></td>
              <td className="whitespace-nowrap">{stageName(x.stage)}</td><td>{x.concept}</td>
              <td className="whitespace-nowrap font-bold text-bad">{Math.round(x.wrong / x.total * 100)}%<span className="text-xs font-normal text-muted">（{x.wrong}/{x.total}）</span></td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Muted>還沒有答錯的題目。</Muted>}
    </Card>
    <Card title="各觀念錯誤率">
      {d.concepts.length ? d.concepts.map((c: any) => <RateBar key={c.code} label={c.name} n={c.wrong} total={c.total} />) : <Muted>還沒有作答資料</Muted>}
    </Card>
    <Card title="迷思概念排行">
      {d.misconceptions.length ? d.misconceptions.map((m: any) => (
        <div key={m.code} className="my-2 rounded-lg bg-red-50 px-3 py-2 text-[15px] leading-relaxed">
          <b>{m.code} {m.name}</b>：{m.count} 次、{m.students} 位學生{m.idea && <div>學生以為：{m.idea}</div>}{m.correct && <div>正確觀念：{m.correct}</div>}
        </div>
      )) : <Muted>還沒有資料</Muted>}
    </Card>
    {qid && <Lecture qid={qid} view={d.view} onClose={() => setQid('')} />}
  </>;
}

function QuestionBig({ q, showAns }: { q: any; showAns: boolean }) {
  return <>
    {(q.groupText || q.groupImgs?.length > 0) && <div className="stem mb-3 rounded-xl bg-indigo-50 px-3 py-2 text-xl"><Rich text={q.groupText} /><Imgs names={q.groupImgs} map={q.images} /></div>}
    <div className="stem text-xl">{q.src && <span className="mr-1 rounded border border-amber-300 bg-amber-50 px-1 text-sm font-bold text-amber-800">{q.src}</span>}<Rich text={q.stem} /></div>
    <Imgs names={q.stemImgs} map={q.images} className="mt-2" />
    {q.options?.length > 0 && q.options.map((o: any) => (
      <div key={o.letter} className={cx('my-2 rounded-xl border-2 px-3 py-2 text-lg', showAns && o.correct ? 'border-st-pass bg-green-50' : 'border-line')}>
        <b>({o.letter})</b> <Rich text={o.text} /><Imgs names={o.imgs} map={q.images} />
        {q.__dist && <Dist o={o} total={q.total} />}
      </div>
    ))}
    {showAns && <div className="mt-3 rounded-xl bg-amber-50 p-3 text-lg leading-relaxed"><b className="text-st-pass">答案：{q.answer}</b><div className="stem mt-1"><Rich text={q.detail} /></div><Muted>觀念：{q.concept}</Muted><Figs urls={q.figs} /></div>}
  </>;
}
function Dist({ o, total }: { o: any; total: number }) {
  const pct = total ? Math.round(o.count / total * 100) : 0;
  return <div className="mt-1 flex items-center gap-2 text-sm">
    <div className="h-2.5 flex-1 overflow-hidden rounded bg-slate-100"><div className={cx('h-full', o.correct ? 'bg-st-pass' : 'bg-brand')} style={{ width: pct + '%' }} /></div>
    <span className="w-20 text-right text-muted">{o.count} 人（{pct}%）</span>
  </div>;
}

type Who = { key: string; name: string; group?: string; seat?: number };
/** 課堂監看開的講解畫面：只算這節課（since）、姓名依投影設定遮蔽（mask）、可以全班停筆看這題 */
export interface LectureMonitor { id: string; pausedQid: string; onPause: (qid: string) => Promise<void> }

export function Lecture({ qid, view, onClose, since, mask = p => p.name, monitor }: {
  qid: string; view: string; onClose: () => void; since?: string; mask?: (p: Who) => string; monitor?: LectureMonitor;
}) {
  const { toast } = useUi();
  const r = useLoad(() => call('teacherItem', { qid, view, since }), [qid, view, since]);
  const [ink, setInk] = useState(false);
  const [board, setBoard] = useState(false);
  const [show, setShow] = useState({ ans: false, dist: false, names: false });
  const [variant, setVariant] = useState<any>(null);
  const [vAns, setVAns] = useState(false);
  const [seen, setSeen] = useState<string[]>([]);
  const [liveId, setLiveId] = useState('');
  const q = r.data;
  const toggle = (k: keyof typeof show) => setShow(s => ({ ...s, [k]: !s[k] }));
  const more = async () => {
    try { const v = await call('teacherVariant', { qid, exclude: seen }); setVariant(v); setVAns(false); setSeen(s => [...s, v.qid]); } catch (e) { toast(errMsg(e)); }
  };
  const push = async (src: any, target: unknown) => {
    try {
      const live = await call('teacherPush', { unit: src.unit, qid: src.qid, origQid: qid, raw: src.raw || null, target, view });
      setLiveId(live.liveId); toast('已派題給 ' + live.total + ' 位學生');
    } catch (e) { toast(errMsg(e)); }
  };
  return (
    <Modal wide title="講解畫面" onClose={onClose}>
      {r.error ? <ErrorBox error={r.error} /> : !q ? <Loading /> : <>
        <div className="sticky -top-4 z-10 -mx-4 mb-3 flex flex-wrap gap-2 border-b border-line bg-white px-4 py-2">
          <Btn small kind={ink ? 'primary' : 'ghost'} onClick={() => setInk(v => !v)}>✏️ 畫筆</Btn>
          <Btn small kind={board ? 'primary' : 'ghost'} onClick={() => { setBoard(v => !v); setInk(true); }}>⬜ 白板</Btn>
          {monitor && (monitor.pausedQid === qid
            ? <Btn small kind="danger" onClick={() => monitor.onPause('')}>▶ 繼續作答</Btn>
            : <Btn small kind="danger" onClick={() => monitor.onPause(qid)}>⏸ 全班停筆看這題</Btn>)}
          <Btn small kind={show.ans ? 'primary' : 'ghost'} onClick={() => toggle('ans')}>答案</Btn>
          <Btn small kind={show.dist ? 'primary' : 'ghost'} onClick={() => toggle('dist')}>作答分布</Btn>
          <Btn small kind={show.names ? 'primary' : 'ghost'} onClick={() => toggle('names')}>答錯名單</Btn>
          <Btn small kind="warn" onClick={more}>出類題</Btn>
          <Btn small kind="warn" onClick={() => push(q, '全班')}>派這題給全班</Btn>
          {q.stillWrong.length > 0 && <Btn small kind="warn" onClick={() => push(q, q.stillWrong.map((p: any) => p.key))}>派給還答錯的 {q.stillWrong.length} 人</Btn>}
        </div>
        {monitor?.pausedQid === qid && <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 font-bold text-bad">⏸ 全班停筆中：學生平板顯示這一題（已過關、這題答對的學生可以繼續作答）。講完請按「▶ 繼續作答」。</p>}
        <InkLayer page={board ? 'board' : 'q'} on={ink} onOff={() => setInk(false)}>
        {board ? <div className="min-h-[70vh] rounded-xl border-2 border-dashed border-line bg-white" /> : <>
        <Muted className="mb-2">{since ? '這節課：' : ''}作答 {q.total} 次・答錯 {q.wrong}・看答案 {q.revealed}・空白 {q.blank}</Muted>
        <QuestionBig q={{ ...q, __dist: show.dist }} showAns={show.ans} />
        {show.dist && q.numWrong?.length > 0 && <><H3>常見錯誤答案</H3><Muted>{q.numWrong.map((x: any) => `${x.value}（${x.count}）`).join('、')}</Muted></>}
        {show.names && <>
          <H3>答錯名單</H3>
          {q.options.filter((o: any) => !o.correct && o.names.length).map((o: any) => (
            <p key={o.letter} className="my-1">選 ({o.letter})：{o.names.map(mask).join('、')}{o.mis && <span className="text-sm text-muted">　迷思：{o.mis.name}</span>}</p>
          ))}
          <p className="my-1">最近一次還答錯：{q.stillWrong.map(mask).join('、') || '（沒有）'}</p>
        </>}
        {variant && (
          <div className="mt-5 rounded-xl border-2 border-amber-300 p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-800">
              <b className="flex-1">類題{variant.generated ? '（公式變換題）' : ''}・{variant.qid}</b>
              <Btn small kind={vAns ? 'primary' : 'ghost'} onClick={() => setVAns(v => !v)}>答案</Btn>
              <Btn small kind="warn" onClick={more}>換一題</Btn>
              <Btn small kind="warn" onClick={() => push(variant, '全班')}>派這題給全班</Btn>
            </div>
            <QuestionBig q={variant} showAns={vAns} />
          </div>
        )}
        </>}
        </InkLayer>
        {liveId && <LivePanel id={liveId} mask={mask} onEnd={() => setLiveId('')} />}
      </>}
    </Modal>
  );
}

function LivePanel({ id, onEnd, mask }: { id: string; onEnd: () => void; mask: (p: Who) => string }) {
  const { toast } = useUi();
  const [d, setD] = useState<any>(null);
  useEffect(() => {
    let stop = false, busy = false;
    const tick = async () => { if (busy) return; busy = true; try { const x = await call('teacherLive', { id }); if (!stop) setD(x); } catch { /* 下次再試 */ } finally { busy = false; } };
    tick();
    const t = window.setInterval(tick, 4000);
    return () => { stop = true; clearInterval(t); };
  }, [id]);
  const end = async () => { try { setD(await call('teacherEndLive', { id })); toast('已結束課堂練習'); } catch (e) { toast(errMsg(e)); } };
  if (!d) return <Loading />;
  const keys = Object.keys(d.counts).sort();
  return (
    <div className="mt-5 rounded-xl border-2 border-amber-400 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <b className="flex-1 text-lg">📣 課堂練習（{d.status}）：{d.answered}/{d.total} 人作答・答對 {d.correct}</b>
        {d.status === '進行中' ? <Btn small kind="danger" onClick={end}>結束</Btn> : <Btn small kind="plain" onClick={onEnd}>關閉</Btn>}
      </div>
      {keys.map(k => (
        <div key={k} className="mt-1 flex items-center gap-2 text-sm">
          <span className={cx('w-16', k === d.answer && 'font-bold text-st-pass')}>{k}</span>
          <div className="h-2.5 flex-1 overflow-hidden rounded bg-slate-100"><div className="h-full bg-amber-500" style={{ width: (d.answered ? d.counts[k] / d.answered * 100 : 0) + '%' }} /></div>
          <span className="w-10 text-right">{d.counts[k]}</span>
        </div>
      ))}
      {d.wrongNames.length > 0 && <p className="mt-2 text-sm">答錯：{d.wrongNames.map(mask).join('、')}</p>}
      {d.waiting.length > 0 && <p className="mt-1 text-sm text-muted">還沒作答：{d.waiting.map(mask).join('、')}</p>}
    </div>
  );
}
