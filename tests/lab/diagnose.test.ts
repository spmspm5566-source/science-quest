// AI 老師診斷（diagnose.ts）：可疑點由程式算、鎖住原始數據、三選一、保留每一版、AI 失敗不卡住、整組一份、老師報表
import { describe, expect, it, vi } from 'vitest';
import { S1, S2, TEACHER, setup } from './harness.ts';
import { outliers } from '../../supabase/functions/lab/trend.ts';

vi.setConfig({ testTimeout: 30_000 });

const OK = { values: [[25, 28, 31, 34, 37, 40, 43], [25, 30, 35, 40, 45, 50, 55]], deltas: [[0, 3, 6, 9, 12, 15, 18], [0, 5, 10, 15, 20, 25, 30]] };
/** 水第 4 點（1.5 分鐘）偏高 */
const BAD = { values: [[25, 28, 31, 42, 37, 40, 43], OK.values[1]], deltas: [[0, 3, 6, 17, 12, 15, 18], OK.deltas[1]] };
const SAY = { good: ['甘油的點很整齊'], points: [{ no: 1, say: '這一點偏高，想想當時發生什麼事？', factors: ['溫度計碰到杯底', '讀數時間慢了'] }, { no: 9, say: '不存在的點', factors: [] }], graph: [{ ok: true, text: '兩條線都過原點' }], question: '兩次火力一樣嗎？', overall: '做得不錯' };
const GRADE = { items: [1, 2, 3].map(() => ({ name: 'x', result: '正確', comment: '好' })), summary: '', numbers: [], overall: '好', confidence: 0.9 };
const reply = (b: any) => (b.output_config.format.schema.properties.graph ? SAY : GRADE);

async function ready(team = false) {
  const t = await setup();
  const id = await t.ok(TEACHER, 'fromTemplate', { id: 'glycerin51' });
  const e0 = await t.ok(TEACHER, 'getExpT', { expId: id });
  const steps = e0.steps.filter((s: any) => ['data', 'photo', 'diagnose', 'reflect'].includes(s.type))
    .map((s: any) => (team && ['data', 'photo'].includes(s.type) ? { ...s, content: { ...s.content, team: true } } : s));
  await t.ok(TEACHER, 'saveExp', { exp: { ...e0, steps, classes: ['810'], status: 'open' } });
  const e = await t.ok(TEACHER, 'getExpT', { expId: id });
  const [data, table, graph, diag, reflect] = e.steps;
  t.setAi(reply);
  const save = (d: object, complete = true, who = S1): Promise<any> => t.call(who, 'saveData', { expId: id, stepId: data.id, ...d, complete });
  const act = (action: string, a: object = {}, who = S1): Promise<any> => t.call(who, action, { expId: id, stepId: diag.id, ...a });
  const see = async (who = S1) => { const g = await t.ok(who, 'getExp', { expId: id }); return { g, d: g.steps[3].diagnose, data: g.steps[0].data }; };
  const upTo = async (d: object) => { expect(await save(d)).toMatchObject({ ok: true }); await t.upload(S1, id, table.id); await t.upload(S1, id, graph.id); };
  return { t, id, e, data, table, graph, diag, reflect, save, act, see, upTo };
}

describe('AI 老師診斷', () => {
  it('偏離點規則和網頁 charts.tsx 相同：整齊的不圈、只圈偏掉的那一點並分偏高偏低', () => {
    const pts = (ys: number[]) => ys.map((y, i) => [i * 0.5, y] as [number, number]);
    expect(outliers(pts(OK.deltas[0]), 25, 0)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(outliers(pts(BAD.deltas[0]), 25, 0).map(Math.sign)).toEqual([0, 0, 0, 1, 0, 0, 0]);
    expect(outliers(pts([0, 3, 6, 2, 12, 15]), 25, 0).map(Math.sign)).toEqual([0, 0, 0, -1, 0, 0]);
    expect(outliers(pts([0, 9, 1]), 9)).toEqual([0, 0, 0]);
  });

  it('要放在數據紀錄後面、同一個數據紀錄只能有一個', async () => {
    const { t, e, data, diag } = await ready();
    expect(await t.err(TEACHER, 'saveExp', { exp: { ...e, steps: [diag, data] } })).toContain('要放在「數據紀錄」後面');
    expect(await t.err(TEACHER, 'saveExp', { exp: { ...e, steps: [data, diag, { ...diag, id: '' }] } })).toContain('只能有一個');
  });

  it('沒有可疑點：可以直接完成；數據從上傳手繪圖起就鎖住', async () => {
    const { t, id, table, graph, save, act, see, reflect } = await ready();
    await save(OK);
    await t.upload(S1, id, table.id);
    expect((await save(OK)).ok).toBe(true);              // 還沒畫圖前可以改
    expect((await act('diagnoseRun')).error).toContain('請先完成「畫關係圖並上傳」');
    await t.upload(S1, id, graph.id);
    expect((await save(BAD)).error).toContain('已經上傳手繪圖');
    expect((await act('diagnoseFinish')).error).toContain('請先請 AI 老師診斷');
    const r = await act('diagnoseRun');
    expect(r.data.diagnose.runs[0]).toMatchObject({ suspects: [], ai: { points: [], good: SAY.good } });
    const body = t.ai.calls.at(-1)!;
    expect(body.messages[0].content.filter((c: any) => c.type === 'image')).toHaveLength(2);
    expect(body.messages[0].content.at(-1).text).toContain('第 2 張＝畫關係圖並上傳（手繪關係圖）');
    expect((await act('diagnoseRun')).error).toContain('已經診斷過');
    expect((await act('diagnoseFinish')).ok).toBe(true);
    expect((await save(BAD)).error).toContain('已經完成');
    expect((await see()).g.doneStepIds).not.toContain(reflect.id);
  });

  it('更正數字：要寫原因才解鎖；改完再診斷；原始數據、每一版與原因老師都看得到，學生看不到報表', async () => {
    const { t, id, save, act, see, upTo } = await ready();
    await upTo(BAD);
    const r = await act('diagnoseRun');
    const run = r.data.diagnose.runs[0];
    expect(run.suspects).toHaveLength(1);
    expect(run.suspects[0]).toMatchObject({ series: 0, i: 3, dir: 'high' });
    expect(run.suspects[0].text).toBe('水，加熱時間 1.5 分鐘：上升溫度 17 ℃，比同一條線其他點的走向偏高');
    expect(run.ai.points.map((p: any) => p.no)).toEqual([1]);     // AI 多回的點丟掉
    expect((await act('diagnoseFinish')).error).toContain('少考慮了什麼');
    expect((await act('diagnoseRevise', { kind: 'fix', reason: '錯' })).error).toContain('至少 4 個字');
    expect((await act('diagnoseRevise', { kind: 'x', reason: '抄錯數字' })).error).toContain('請選擇');
    expect((await save(OK)).error).toContain('已經診斷過');
    await act('diagnoseRevise', { kind: 'fix', reason: '1.5 分鐘的 34 抄成 42' });
    expect((await act('diagnoseRun')).error).toContain('數據和上次診斷時一樣');
    expect((await act('diagnoseFinish')).error).toContain('還在修改中');
    expect((await save(OK)).ok).toBe(true);
    const r2 = await act('diagnoseRun');
    expect(r2.data.diagnose).toMatchObject({ revise: null, runsLeft: 1 });
    expect(r2.data.diagnose.runs[1]).toMatchObject({ suspects: [], from: { kind: 'fix', reason: '1.5 分鐘的 34 抄成 42' } });
    expect(t.ai.calls.at(-1)!.messages[0].content.at(-1).text).toContain('他寫的原因：1.5 分鐘的 34 抄成 42');
    expect((await act('diagnoseFinish')).data.doneStepIds).toContain((await see()).g.steps[3].id);
    const rep = await t.ok(TEACHER, 'diagnoseReport', { expId: id });
    const row = rep.steps[0].rows[0];
    expect(row).toMatchObject({ name: '陳小明', finished: true, orig: { values: BAD.values } });
    expect(row.runs.map((x: any) => x.data.values[0][3])).toEqual([42, 34]);
    expect(await t.err(S1, 'diagnoseReport', { expId: id })).toContain('只有老師');
  });

  it('重做會清空表格、「不改了」會還原；診斷用完只能寫說明', async () => {
    const { save, act, see, upTo } = await ready();
    await upTo(BAD);
    await act('diagnoseRun');
    await act('diagnoseRevise', { kind: 'redo', reason: '火力不穩，重做' });
    expect((await see()).data.values[0]).toEqual(Array(7).fill(null));
    expect((await act('diagnoseRun')).error).toContain('還有格子沒填');
    await act('diagnoseRevise', { cancel: true });
    expect((await see()).data).toMatchObject(BAD);
    for (const v of [43, 44]) {
      await act('diagnoseRevise', { kind: 'redo', reason: '再重做一次' });
      expect((await save({ ...BAD, values: [[25, 28, 31, v, 37, 40, 43], OK.values[1]], deltas: [[0, 3, 6, v - 25, 12, 15, 18], OK.deltas[1]] })).ok).toBe(true);
      expect((await act('diagnoseRun')).ok).toBe(true);
    }
    expect((await act('diagnoseRevise', { kind: 'fix', reason: '又抄錯了' })).error).toContain('用完 3 次');
    expect((await act('diagnoseFinish', { missed: '沒有攪拌液體' })).error).toContain('哪個變因沒控制好');
    expect((await act('diagnoseFinish', { missed: '沒有攪拌液體', variable: '火力大小不一樣' })).ok).toBe(true);
    expect((await see()).d.explain).toEqual({ missed: '沒有攪拌液體', variable: '火力大小不一樣' });
  });

  it('AI 失敗：仍列出可疑點、可以寫說明完成；重試不多算次數', async () => {
    const { t, act, upTo } = await ready();
    await upTo(BAD);
    t.setAi(() => new Error('AI 忙碌') as any);
    const r = await act('diagnoseRun');
    expect(r.data.diagnose.runs[0]).toMatchObject({ ai: null, suspects: [{ i: 3 }] });
    expect(r.data.diagnose.runs[0].error).toContain('AI 忙碌');
    t.setAi(reply);
    const r2 = await act('diagnoseRun');
    expect(r2.data.diagnose).toMatchObject({ runsLeft: 2, runs: [{ ai: { overall: '做得不錯' } }] });
    t.setAi(() => new Error('AI 忙碌') as any);
    expect((await act('diagnoseFinish', { missed: '沒有攪拌液體', variable: '火力大小不一樣' })).ok).toBe(true);
  });

  it('整組交的數據：診斷整組一份，組員看到同一份、一人完成全組完成', async () => {
    const { t, id, e, diag, save, act, see, upTo } = await ready(true);
    expect(e.steps[3].content.team).toBe(true);
    for (const who of [S1, S2]) await t.ok(who, 'teamGroup', { expId: id, group: 1 });
    await upTo(BAD);
    await act('diagnoseRun');
    expect((await see(S2)).d.runs).toHaveLength(1);
    expect((await save(OK, true, S2)).error).toContain('診斷');
    await act('diagnoseRevise', { kind: 'fix', reason: '第四格抄錯了' }, S2);
    expect((await save(OK, true, S1)).ok).toBe(true);
    await act('diagnoseRun', {}, S2);
    await act('diagnoseFinish', {}, S1);
    const s2 = await see(S2);
    expect(s2.g.doneStepIds).toContain(diag.id);
    expect(s2.g.steps[3].teamBy.name).toBe('陳小明');
    const rep = await t.ok(TEACHER, 'diagnoseReport', { expId: id });
    expect(rep.steps[0].rows).toHaveLength(1);
    expect(rep.steps[0].rows[0]).toMatchObject({ name: '第 1 組', cls: '810' });
  });
});
