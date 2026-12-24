// 數據紀錄步驟（data）：老師設定 X 軸各點、資料線（名稱、顏色）、軸名稱；學生填數字，網頁即時畫折線圖與趨勢圖。
// 不計分，每一格都填完才算完成。老師可允許學生自己增減、修改 X 軸的點。
// 「計算變化量」開關（delta）：每條線多一列讓學生自己算「這格 − 第一格」（如上升溫度），算錯的格子不能完成。
// AI 批改照片、回饋實驗推論時會帶入這份數據（dataText）。
//
// content = { intro, xLabel, yLabel, x: number[], series: [{ name, color }], allowCustomX: boolean, delta: boolean, deltaLabel, team }
// team＝整組交一份：數據存在小組共用紀錄（見 group.ts），組內任一人都能填、改，全組看到同一份
// 學生作答存在 lab_attempts.answers['data:<stepId>'] = { x, values, deltas }（values[資料線][X 點]；deltas 同形狀，delta 開啟才有意義）
import type { Row } from '../_shared/db.ts';
import { type Me, type Req, fail, requireStudent } from './context.ts';
import { type Exp, type Step, assertUnlocked, markDone, openAttempt, studentExp } from './experiments.ts';
import { byPatch, isTeamStep, teamTarget } from './group.ts';
import { dataLock, origKey } from './diagnose.ts';

const MAX_POINTS = 30;
const keyOf = (stepId: string) => 'data:' + stepId;
const COLOR = /^#[0-9a-f]{6}$/i;
const PALETTE = ['#2563eb', '#dc2626', '#059669', '#d97706', '#7c3aed', '#0891b2'];

const num = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? null : Number(v));

export function normalizeDataContent(c: Row | undefined, label: string) {
  c = c || {};
  const x = (Array.isArray(c.x) ? c.x : []).map(Number);
  if (x.length < 2 || x.length > MAX_POINTS || x.some(isNaN)) fail(label + '：X 軸要 2～' + MAX_POINTS + ' 個數值');
  const series = (Array.isArray(c.series) ? c.series : []).map((s: Row, k: number) => {
    const name = String(s?.name || '').trim().slice(0, 30);
    if (!name) fail(label + '：第 ' + (k + 1) + ' 條資料線沒有名稱');
    return { name, color: COLOR.test(s?.color) ? s.color : PALETTE[k % PALETTE.length] };
  });
  if (!series.length || series.length > 6) fail(label + '：資料線要 1～6 條');
  return {
    intro: String(c.intro || ''), xLabel: String(c.xLabel || '').trim(), yLabel: String(c.yLabel || '').trim(),
    x, series, allowCustomX: !!c.allowCustomX,
    delta: !!c.delta, deltaLabel: String(c.deltaLabel || '').trim().slice(0, 40) || (c.delta ? '變化量' : ''), team: !!c.team,
  };
}

/** 學生目前的數據；沒填過就用老師的 X 軸、全部空白 */
export function dataState(st: Step, answers: Row) {
  const d = answers?.[keyOf(st.id)];
  const x: number[] = st.content.allowCustomX && Array.isArray(d?.x) && d.x.length ? d.x : st.content.x;
  const grid = (src: unknown): (number | null)[][] => st.content.series.map((_: Row, k: number) =>
    x.map((_v, i) => { const v = (src as Row)?.[k]?.[i]; return typeof v === 'number' && isFinite(v) ? v : null; }));
  return { x, values: grid(d?.values), deltas: grid(d?.deltas) };
}

type State = ReturnType<typeof dataState>;
/** 變化量算錯的格子 [資料線, X 點]（這格 − 第一格；誤差 0.05 內算對）；學生沒填或原始數據不完整的格子不算錯 */
export function wrongDeltas(s: State) {
  const out: [number, number][] = [];
  s.values.forEach((row, k) => row.forEach((v, i) => {
    const d = s.deltas[k]?.[i], v0 = row[0];
    if (d !== null && d !== undefined && v !== null && v0 !== null && Math.abs(d - (v - v0)) > 0.05 + 1e-9) out.push([k, i]);
  }));
  return out;
}
const full = (g: (number | null)[][]) => g.every(row => row.every(v => v !== null));
/** 每一格（含變化量）都填了 */
export const isFull = (st: Step, s: State) => full(s.values) && (!st.content.delta || full(s.deltas));

/** 儲存數據；complete＝true 時每一格都要填 */
export async function saveData(req: Req, me: Me, a: Row) {
  const s = requireStudent(me);
  const e = await studentExp(req, s, a.expId);
  const att = await openAttempt(req, s, e);
  const st = assertUnlocked(e, a.stepId, att.done_steps || []);
  if (st.type !== 'data') fail('步驟類型不正確');
  let x: number[] = st.content.x;
  if (st.content.allowCustomX && Array.isArray(a.x)) {
    const cx = (a.x as unknown[]).map(num);
    if (cx.length < 2 || cx.length > MAX_POINTS) fail('X 軸要 2～' + MAX_POINTS + ' 個點');
    if (cx.some(v => v === null || !isFinite(v))) fail('「' + (st.content.xLabel || 'X 軸') + '」每一格都要填數字');
    x = cx as number[];
  }
  const read = (src: unknown, what: string): (number | null)[][] => st.content.series.map((se: Row, k: number) => x.map((_v, i) => {
    const v = num((src as Row)?.[k]?.[i]);
    if (v !== null && !isFinite(v)) fail('「' + se.name + '」' + what + '第 ' + (i + 1) + ' 格不是數字');
    return v;
  }));
  const values = read(a.values, '');
  const deltas = st.content.delta ? read(a.deltas, '的' + st.content.deltaLabel) : values.map(row => row.map(() => null));
  // 整組交：寫到小組共用紀錄，並記下是誰改的
  const team = isTeamStep(st);
  const target = team ? (await teamTarget(req, e, s)).tatt : att;
  const [cur] = await req.db.select('lab_attempts', { id: target.id });
  // 有「AI 老師診斷」時：上傳手繪圖或診斷過後，數據只能在診斷步驟選更正／重做才能改
  const lock = await dataLock(req, e, st, cur.answers || {}, [att.id, target.id]);
  if (lock) fail(lock);
  let answers: Row = { ...(cur.answers || {}), [keyOf(st.id)]: { x, values, deltas } };
  if (team) answers = byPatch(st.id, s, req.iso)(answers);
  await req.db.update('lab_attempts', { id: target.id }, { answers });
  const state = dataState(st, answers);
  let done: string[] = att.done_steps || [];
  if (a.complete) {
    if (!isFull(st, state)) fail('還有格子沒填，全部填完才能前往下一步');
    if (st.content.delta) {
      const w = wrongDeltas(state);
      if (w.length) fail('「' + st.content.deltaLabel + '」有 ' + w.length + ' 格算錯了（' + w.map(([k, i]) => st.content.series[k].name + ' 第 ' + (i + 1) + ' 格').join('、') + '），請再算一次：這格 − 第一格');
    }
    // 保留第一次填完的數據給老師對照
    if (!answers[origKey(st.id)] && e.steps.some(x => x.type === 'diagnose')) await req.db.update('lab_attempts', { id: target.id }, { answers: { ...answers, [origKey(st.id)]: state } });
    if (team) await markDone(req, target, st.id);
    done = await markDone(req, att, st.id);
  }
  return { doneStepIds: done, data: state };
}

/** 給 AI 的學生數據文字（批改照片、推論回饋用）；沒有數據步驟或都沒填就回空字串 */
export function dataText(e: Exp, answers: Row) {
  const parts: string[] = [];
  for (const st of e.steps.filter(x => x.type === 'data')) {
    const d = dataState(st, answers || {});
    if (d.values.every(row => row.every(v => v === null))) continue;
    const xl = st.content.xLabel || 'X';
    const lines = ['【' + st.title + '】' + xl + '：' + d.x.join(', ')];
    const show = (row: (number | null)[]) => row.map(v => (v === null ? '空白' : v)).join(', ');
    st.content.series.forEach((se: Row, k: number) => {
      lines.push('  ' + se.name + (st.content.yLabel ? '（' + st.content.yLabel + '）' : '') + '：' + show(d.values[k]));
      if (st.content.delta) lines.push('  ' + se.name + '（' + st.content.deltaLabel + '，學生自己算）：' + show(d.deltas[k]));
    });
    parts.push(lines.join('\n'));
  }
  return parts.length ? '學生在系統輸入的實驗數據：\n' + parts.join('\n') : '';
}

/** 老師批改照片時看的學生數據（每個數據步驟一張圖的設定）；都沒填就略過 */
export function dataCharts(e: Exp, answers: Row) {
  return e.steps.filter(x => x.type === 'data').map(st => {
    const d = dataState(st, answers || {});
    return {
      title: st.title, xLabel: st.content.xLabel, yLabel: st.content.yLabel, x: d.x,
      deltaLabel: st.content.delta ? st.content.deltaLabel : '',
      series: st.content.series.map((se: Row, k: number) => ({ name: se.name, color: se.color, values: d.values[k], ...(st.content.delta ? { deltas: d.deltas[k] } : {}) })),
    };
  }).filter(c => c.series.some((se: Row) => se.values.some((v: number | null) => v !== null)));
}
