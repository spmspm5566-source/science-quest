// 數據紀錄步驟（data.ts）：老師設定驗證、學生暫存／完成條件、變化量（上升溫度）檢查、自訂 X 軸、AI 與老師批改頁帶入學生數據
import { describe, expect, it, vi } from 'vitest';
import { S1, TEACHER, setup } from './harness.ts';

vi.setConfig({ testTimeout: 30_000 });

const W = [25, 27.5, 30, 32.5, 35, 37.5, 40], O = [25, 30, 35, 40, 45, 50, 55];
const dW = [0, 2.5, 5, 7.5, 10, 12.5, 15], dO = [0, 5, 10, 15, 20, 25, 30];

async function ready(patch: Record<string, unknown> = {}) {
  const t = await setup();
  const id = await t.ok(TEACHER, 'fromTemplate', { id: 'heat51' });
  const e0 = await t.ok(TEACHER, 'getExpT', { expId: id });
  e0.steps = e0.steps.filter((s: any) => s.type !== 'prelab');   // 課前檢核另外測（prelab.test.ts）
  e0.steps[1].content = { ...e0.steps[1].content, ...patch };
  await t.ok(TEACHER, 'saveExp', { exp: { ...e0, classes: ['810'], status: 'open' } });
  const e = await t.ok(TEACHER, 'getExpT', { expId: id });
  const [info, data, photo] = e.steps;
  expect(data.type).toBe('data');
  await t.ok(S1, 'completeInfo', { expId: id, stepId: info.id });
  return { t, e, id, data, photo };
}

describe('數據紀錄', () => {
  it('老師設定驗證：X 軸個數、資料線名稱與數量；顏色不合法改用預設；範本開了上升溫度', async () => {
    const { t, e } = await ready();
    expect(e.steps[1].content).toMatchObject({ delta: true, deltaLabel: '上升溫度（℃）' });
    const withData = (c: object) => ({ ...e, steps: e.steps.map((s: any, i: number) => (i === 1 ? { ...s, content: { ...s.content, ...c } } : s)) });
    expect(await t.err(TEACHER, 'saveExp', { exp: withData({ x: [0] }) })).toContain('X 軸要 2～30 個數值');
    expect(await t.err(TEACHER, 'saveExp', { exp: withData({ series: [{ name: ' ' }] }) })).toContain('沒有名稱');
    expect(await t.err(TEACHER, 'saveExp', { exp: withData({ series: [] }) })).toContain('資料線要 1～6 條');
    await t.ok(TEACHER, 'saveExp', { exp: withData({ series: [{ name: '水', color: 'red' }], delta: true, deltaLabel: '' }) });
    const again = await t.ok(TEACHER, 'getExpT', { expId: e.expId });
    expect(again.steps[1].content.series).toEqual([{ name: '水', color: '#2563eb' }]);
    expect(again.steps[1].content.deltaLabel).toBe('變化量');
  });

  it('學生暫存、空格不能完成、上升溫度算錯擋下；完成後拍照步驟解鎖', async () => {
    const { t, id, data, photo } = await ready();
    const g = await t.ok(S1, 'getExp', { expId: id });
    const blank = [Array(7).fill(null), Array(7).fill(null)];
    expect(g.steps[1].data).toEqual({ x: [0, 30, 60, 90, 120, 150, 180], values: blank, deltas: blank });
    expect(await t.err(S1, 'uploadStart', { expId: id, stepId: photo.id, count: 1 })).toContain('請先完成「數據紀錄」');
    const part = await t.ok(S1, 'saveData', { expId: id, stepId: data.id, values: [[25, '27.5', '', null], []] });
    expect(part.data.values[0]).toEqual([25, 27.5, null, null, null, null, null]);
    expect(part.doneStepIds).not.toContain(data.id);
    expect(await t.err(S1, 'saveData', { expId: id, stepId: data.id, values: [['abc']] })).toContain('「水」第 1 格不是數字');
    expect(await t.err(S1, 'saveData', { expId: id, stepId: data.id, values: [W, O], deltas: [[0, 'x']] })).toContain('「水」的上升溫度（℃）第 2 格不是數字');
    expect(await t.err(S1, 'saveData', { expId: id, stepId: data.id, values: [W, O], complete: true })).toContain('還有格子沒填');
    const bad = await t.err(S1, 'saveData', { expId: id, stepId: data.id, values: [W, O], deltas: [[0, 2.5, 5, 7.5, 10, 12.5, 40], [0, 5, 10, 15, 20, 25, 29]], complete: true });
    expect(bad).toContain('有 2 格算錯了（水 第 7 格、沙拉油 第 7 格）');
    // 老師沒開自訂 X 軸：學生送來的 x 不採用；四捨五入誤差 0.05 內算對
    const full = await t.ok(S1, 'saveData', { expId: id, stepId: data.id, x: [1, 2], values: [W, O], deltas: [dW, [0, 5, 10, 15, 20, 25, 30.04]], complete: true });
    expect(full.data.x).toEqual([0, 30, 60, 90, 120, 150, 180]);
    expect(full.doneStepIds).toContain(data.id);
    await t.ok(S1, 'uploadStart', { expId: id, stepId: photo.id, count: 1 });
  });

  it('關掉變化量就不用填；允許自訂 X 軸；AI 批改照片與老師批改頁讀到學生數據', async () => {
    const { t, id, data, photo } = await ready({ allowCustomX: true, delta: false });
    expect(await t.err(S1, 'saveData', { expId: id, stepId: data.id, x: [0, ''], values: [] })).toContain('「加熱時間（秒）」每一格都要填數字');
    const r = await t.ok(S1, 'saveData', { expId: id, stepId: data.id, x: [0, 60, 120], values: [[25, 30, 35], [25, 35, 45]], deltas: [[9, 9, 9]], complete: true });
    expect(r.data).toMatchObject({ x: [0, 60, 120], values: [[25, 30, 35], [25, 35, 45]] });
    t.setAi(() => ({ items: [1, 2, 3].map(() => ({ name: 'x', result: '正確', comment: '好' })), summary: '', overall: '好', confidence: 0.9 }));
    await t.upload(S1, id, photo.id);
    const text = t.ai.calls.at(-1)!.messages[0].content.at(-1).text;
    expect(text).toContain('學生在系統輸入的實驗數據');
    expect(text).toContain('加熱時間（秒）：0, 60, 120');
    expect(text).toContain('水（溫度（℃））：25, 30, 35');
    expect(text).not.toContain('學生自己算');
    const [row] = (await t.ok(TEACHER, 'listUploads', { filter: { expId: id, status: 'all' } })).rows;
    const d = await t.ok(TEACHER, 'getUpload', { uploadId: row.uploadId });
    expect(d.data).toEqual([{ title: '數據紀錄', xLabel: '加熱時間（秒）', yLabel: '溫度（℃）', deltaLabel: '', x: [0, 60, 120],
      series: [{ name: '水', color: '#2563eb', values: [25, 30, 35] }, { name: '沙拉油', color: '#dc2626', values: [25, 35, 45] }] }]);
  });

  it('上升溫度也交給 AI 與老師批改頁', async () => {
    const { t, id, data, photo } = await ready();
    await t.ok(S1, 'saveData', { expId: id, stepId: data.id, values: [W, O], deltas: [dW, dO], complete: true });
    t.setAi(() => ({ items: [1, 2, 3].map(() => ({ name: 'x', result: '正確', comment: '好' })), summary: '', overall: '好', confidence: 0.9 }));
    await t.upload(S1, id, photo.id);
    expect(t.ai.calls.at(-1)!.messages[0].content.at(-1).text).toContain('沙拉油（上升溫度（℃），學生自己算）：0, 5, 10, 15, 20, 25, 30');
    const [row] = (await t.ok(TEACHER, 'listUploads', { filter: { expId: id, status: 'all' } })).rows;
    const d = await t.ok(TEACHER, 'getUpload', { uploadId: row.uploadId });
    expect(d.data[0].deltaLabel).toBe('上升溫度（℃）');
    expect(d.data[0].series[1].deltas).toEqual(dO);
  });
});
