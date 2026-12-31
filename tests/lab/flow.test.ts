// 實驗流程：流程圖卡片、手繪圖對照（compare）、水與甘油範本的步驟順序與從頭做到尾
import { describe, expect, it, vi } from 'vitest';
import { S1, TEACHER, setup } from './harness.ts';

vi.setConfig({ testTimeout: 30_000 });

async function ready() {
  const t = await setup();
  const id = await t.ok(TEACHER, 'fromTemplate', { id: 'glycerin51' });
  const e0 = await t.ok(TEACHER, 'getExpT', { expId: id });
  await t.ok(TEACHER, 'saveExp', { exp: { ...e0, classes: ['810'], status: 'open' } });
  return { t, id, e: await t.ok(TEACHER, 'getExpT', { expId: id }) };
}

describe('實驗流程', () => {
  it('範本排在第一個，順序：流程圖→檢測→數據→拍數據表→畫圖對照→AI 老師診斷→分析→測驗；存檔後設定都在', async () => {
    const { t, e } = await ready();
    expect((await t.ok(TEACHER, 'templates'))[0].id).toBe('glycerin51');
    expect(e.steps.map((s: any) => s.type)).toEqual(['info', 'prelab', 'data', 'photo', 'photo', 'diagnose', 'reflect', 'quiz', 'quiz']);
    expect(e.steps[0].content.cards.map((c: any) => c.pic)).toEqual(['measure', 'heat_tri', 'heat2_tri', 'table', 'graph']);
    expect(e.steps[3].content.compare).toBeUndefined();
    expect(e.steps[4].content.compare).toBe(true);
    const save = (cards: any): Promise<any> => t.call(TEACHER, 'saveExp', { exp: { ...e, steps: [{ ...e.steps[0], content: { text: '', cards } }, ...e.steps.slice(1)] } });
    expect((await save([{ pic: 'heat', text: ' ' }])).error).toContain('流程圖第 1 格沒有寫說明');
    expect((await save(Array(13).fill({ text: 'a' }))).error).toContain('最多 12 格');
    await save([{ pic: '<svg>', text: '加熱', note: '燙' }]);
    expect((await t.ok(TEACHER, 'getExpT', { expId: e.expId })).steps[0].content).toEqual({ text: '', cards: [{ pic: '', text: '加熱', note: '燙' }] });
  });

  it('學生從頭做到畫圖對照；AI 出題會讀到流程圖文字', async () => {
    const { t, id, e } = await ready();
    const [info, pre, data, table, graph, , reflect] = e.steps;
    await t.ok(S1, 'completeInfo', { expId: id, stepId: info.id });
    const answers = Object.fromEntries(pre.content.questions.map((q: any) => [q.id, q.kind === 'single' || q.kind === 'fill' ? q.answer
      : q.kind === 'mix' ? q.cups.map((c: any) => ({ item: q.items[c.item].id, amount: c.amount, unit: c.unit })) : q.items.filter((o: any) => q.kind === 'order' || o.need).map((o: any) => o.id)]));
    await t.ok(S1, 'prelabGroup', { expId: id, stepId: pre.id, group: 1 });
    expect((await t.ok(S1, 'prelabSubmit', { expId: id, stepId: pre.id, answers })).doneStepIds).toContain(pre.id);
    await t.ok(S1, 'saveData', { expId: id, stepId: data.id, values: [[25, 28, 31, 34, 37, 40, 43], [25, 30, 35, 40, 45, 50, 55]], deltas: [[0, 3, 6, 9, 12, 15, 18], [0, 5, 10, 15, 20, 25, 30]], complete: true });
    expect(await t.err(S1, 'uploadStart', { expId: id, stepId: graph.id, count: 1 })).toContain('請先完成「拍數據表上傳」');
    t.setAi(() => ({ items: [1, 2, 3].map(() => ({ name: 'x', result: '正確', comment: '好' })), summary: '', numbers: [], overall: '好', confidence: 0.9 }));
    await t.upload(S1, id, table.id);
    const g = await t.ok(S1, 'getExp', { expId: id });
    expect(g.steps[4].content.compare).toBe(true);
    expect(g.steps[4].photo.rounds).toHaveLength(0);
    await t.upload(S1, id, graph.id);
    const g2 = await t.ok(S1, 'getExp', { expId: id });
    expect(g2.steps[4].photo.rounds).toHaveLength(1);
    expect(g2.doneStepIds).toEqual(expect.arrayContaining([table.id, graph.id]));
    expect(g2.steps[6].id).toBe(reflect.id);
    t.setAi(() => ({ questions: [] }));
    await t.call(TEACHER, 'prelabDraft', { exp: e });
    expect(t.ai.calls.at(-1)!.messages[0].content.at(-1).text).toContain('步驟 1：用天平量取 50 g 的水');
  });
});
