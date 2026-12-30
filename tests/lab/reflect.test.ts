// 實驗推論步驟（reflect.ts）：存作答、單選／互斥規則、完成條件、AI 回饋（帶照片、最多 2 次、失敗不算）、老師統計、AI 選項草稿
import { describe, expect, it, vi } from 'vitest';
import { S1, S2, TEACHER, setup } from './harness.ts';

vi.setConfig({ testTimeout: 30_000 });

const photoOk = { items: [1, 2, 3, 4].map(() => ({ name: 'x', result: '正確', comment: '好' })), summary: '水 25→37.5、沙拉油 25→50', overall: '很好', confidence: 0.9 };

/** 範本原樣開放給 810；S1 做完注意事項、上傳紀錄頁 → 推論步驟解鎖 */
async function ready() {
  const t = await setup();
  const id = await t.ok(TEACHER, 'fromTemplate', { id: 'heat51' });
  const e0 = await t.ok(TEACHER, 'getExpT', { expId: id });
  await t.ok(TEACHER, 'saveExp', { exp: { ...e0, classes: ['810'], status: 'open', steps: e0.steps.filter((s: any) => s.type !== 'prelab') } });   // 課前檢核另外測
  const e = await t.ok(TEACHER, 'getExpT', { expId: id });
  const [info, data, photo, rf] = e.steps;
  expect(rf.type).toBe('reflect');
  return { t, e, info, data, photo, rf, id };
}

const filled = { values: [[25, 27.5, 30, 32.5, 35, 37.5, 40], [25, 30, 35, 40, 45, 50, 55]], deltas: [[0, 2.5, 5, 7.5, 10, 12.5, 15], [0, 5, 10, 15, 20, 25, 30]] };

async function unlock(t: Awaited<ReturnType<typeof setup>>, email: string, x: { id: string; info: any; data: any; photo: any }) {
  await t.ok(email, 'completeInfo', { expId: x.id, stepId: x.info.id });
  await t.ok(email, 'saveData', { expId: x.id, stepId: x.data.id, ...filled, complete: true });
  t.setAi(() => photoOk);
  await t.upload(email, x.id, x.photo.id);
}

describe('實驗推論', () => {
  it('要先完成前面的步驟；學生看到的題目與空白作答', async () => {
    const x = await ready();
    const { t, rf, id } = x;
    await t.ok(S1, 'completeInfo', { expId: id, stepId: x.info.id });
    expect(await t.err(S1, 'saveReflect', { expId: id, stepId: rf.id, picks: {} })).toContain('請先完成「數據紀錄」');
    await t.ok(S1, 'saveData', { expId: id, stepId: x.data.id, ...filled, complete: true });
    expect(await t.err(S1, 'saveReflect', { expId: id, stepId: rf.id, picks: {} })).toContain('請先完成「拍照上傳紀錄」');
    t.setAi(() => photoOk);
    await t.upload(S1, id, x.photo.id);
    const g = await t.ok(S1, 'getExp', { expId: id });
    const st = g.steps[3];
    expect(st.content.items[2].options.at(-1)).toEqual({ text: '無法判斷', exclusive: true });
    expect(st.reflect).toEqual({ picks: {}, texts: {}, feedback: [], aiLeft: 2 });
  });

  it('單選、互斥、字數、完成條件；暫存後再完成；題目作答不會蓋掉推論', async () => {
    const x = await ready();
    const { t, rf, id } = x;
    await unlock(t, S1, x);
    const [i1, i2, i3, i4] = rf.content.items.map((it: any) => it.id);
    const call = (picks: any, texts: any = {}, complete = false): Promise<any> => t.call(S1, 'saveReflect', { expId: id, stepId: rf.id, picks, texts, complete });
    expect((await call({ [i2]: [0, 1] })).error).toContain('只能選一個');
    expect((await call({ [i3]: [0, 11] })).error).toContain('選了「無明顯誤差」就不能再勾其他選項');
    expect((await call({}, { [i1]: 'x'.repeat(501) })).error).toContain('最多 500 字');
    // 暫存（不完成）
    const r1 = await t.ok(S1, 'saveReflect', { expId: id, stepId: rf.id, picks: { [i1]: [0, 0, 1, 99] } });
    expect(r1.reflect.picks).toEqual({ [i1]: [0, 1] });
    expect(r1.doneStepIds).not.toContain(rf.id);
    expect((await call({ [i1]: [0] }, {}, true)).error).toContain('第 2、3、4 題還沒作答');
    // 勾選、打字、互斥選項都算作答
    const r2 = await t.ok(S1, 'saveReflect', { expId: id, stepId: rf.id, picks: { [i1]: [0], [i2]: [1], [i4]: [8] }, texts: { [i3]: '  溫度計碰到杯底  ' }, complete: true });
    expect(r2.doneStepIds).toContain(rf.id);
    expect(r2.reflect.texts).toEqual({ [i3]: '溫度計碰到杯底' });
    // 接著做題目頁，推論作答要還在
    const q = x.e.steps[4];
    await t.ok(S1, 'saveAnswers', { expId: id, stepId: q.id, answers: { [q.questions[0].id]: 1 } });
    const g = await t.ok(S1, 'getExp', { expId: id });
    expect(g.steps[3].reflect.picks).toEqual({ [i1]: [0], [i2]: [1], [i4]: [8] });
    expect(g.answers[q.questions[0].id]).toBe(1);
  });

  it('AI 回饋：帶紀錄頁照片與作答、最多 2 次、失敗不算次數；要先每題作答', async () => {
    const x = await ready();
    const { t, rf, id } = x;
    await unlock(t, S1, x);
    const [i1, i2, i3, i4] = rf.content.items.map((it: any) => it.id);
    const ask = (picks: any): Promise<any> => t.call(S1, 'reflectFeedback', { expId: id, stepId: rf.id, picks, texts: { [i4]: '多做幾次' } });
    t.setAi(() => ({ feedback: '你的圖顯示沙拉油比較陡，推論正確！' }));
    expect((await ask({ [i1]: [0] })).error).toContain('請先完成第 2、3 題');
    const all = { [i1]: [0], [i2]: [0], [i3]: [12] };
    const before = t.ai.calls.length;
    const r1 = await ask(all);
    expect(r1.ok).toBe(true);
    expect((r1 as any).data).toMatchObject({ aiLeft: 1, feedback: [{ text: '你的圖顯示沙拉油比較陡，推論正確！' }] });
    const body = t.ai.calls[before];
    expect(body.messages[0].content[0]).toMatchObject({ type: 'image', source: { media_type: 'image/jpeg' } });
    const text = body.messages[0].content.at(-1).text;
    expect(text).toContain('勾選：沙拉油的溫度上升得比水快');
    expect(text).toContain('自己寫：多做幾次');
    expect(text).toContain('沙拉油（溫度（℃））：25, 30, 35, 40, 45, 50');
    t.setAi(() => new Error('AI 服務忙碌（429），改由老師批改'));
    expect((await ask(all)).error).toContain('429');
    t.setAi(() => ({ feedback: '第二次回饋' }));
    expect(((await ask(all)) as any).data.aiLeft).toBe(0);
    expect((await ask(all)).error).toContain('用完 2 次');
    // 回饋次數用完仍可儲存、完成
    expect((await t.ok(S1, 'saveReflect', { expId: id, stepId: rf.id, picks: all, texts: { [i4]: '多做幾次' }, complete: true })).doneStepIds).toContain(rf.id);
  });

  it('老師關掉 AI 回饋時學生不能請 AI', async () => {
    const x = await ready();
    const { t, rf, id, e } = x;
    rf.content.aiFeedback = false;
    await t.ok(TEACHER, 'saveExp', { exp: { ...e, steps: e.steps.map((s: any) => (s.id === rf.id ? rf : s)) } });
    await unlock(t, S1, x);
    const g = await t.ok(S1, 'getExp', { expId: id });
    expect(g.steps[3].reflect.aiLeft).toBe(0);
    expect(await t.err(S1, 'reflectFeedback', { expId: id, stepId: rf.id, picks: {} })).toContain('沒有開放 AI 回饋');
  });

  it('編輯器存檔：題目 id 穩定、空白選項擋下；老師統計逐人作答；學生拿不到統計', async () => {
    const x = await ready();
    const { t, rf, id, e } = x;
    const ids = rf.content.items.map((it: any) => it.id);
    await t.ok(TEACHER, 'saveExp', { exp: e });
    const again = await t.ok(TEACHER, 'getExpT', { expId: id });
    expect(again.steps[3].content.items.map((it: any) => it.id)).toEqual(ids);
    const bad = structuredClone(e);
    bad.steps[3].content.items[0].options.push({ text: ' ' });
    expect(await t.err(TEACHER, 'saveExp', { exp: bad })).toContain('選項不可空白');
    const bad2 = structuredClone(e);
    bad2.steps[3].content.items = [];
    expect(await t.err(TEACHER, 'saveExp', { exp: bad2 })).toContain('至少需要一題');

    await unlock(t, S1, x);
    await t.ok(S1, 'saveReflect', { expId: id, stepId: rf.id, picks: { [ids[0]]: [0, 3], [ids[1]]: [1] }, texts: { [ids[2]]: '火太小' } });
    const rep = await t.ok(TEACHER, 'reflectReport', { expId: id });
    expect(rep.steps).toHaveLength(1);
    expect(rep.steps[0].items[0].options[0].text).toBe('沙拉油的溫度上升得比水快');
    const s1 = rep.rows.find((r: any) => r.name === '陳小明');
    expect(s1.answers[rf.id]).toMatchObject({ picks: { [ids[0]]: [0, 3], [ids[1]]: [1] }, texts: { [ids[2]]: '火太小' }, feedback: [], done: false });
    expect(rep.rows.find((r: any) => r.name === '林小華')).toMatchObject({ state: 'not_started' });
    expect(await t.err(S2, 'reflectReport', { expId: id })).toContain('只有老師');
  });

  it('AI 產生選項草稿：整理成可存檔的題目', async () => {
    const { t, e } = await ready();
    t.setAi(() => ({ items: [{ prompt: '可以推論出什麼？', multi: true, options: [{ text: '甘油升溫較快', exclusive: false }, { text: '無法判斷', exclusive: true }] }] }));
    const items = await t.ok(TEACHER, 'reflectDraft', { exp: e });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ prompt: '可以推論出什麼？', multi: true, options: [{ text: '甘油升溫較快', exclusive: false }, { text: '無法判斷', exclusive: true }] });
    expect(items[0].id).toMatch(/^r[0-9a-z]+$/);
    const body = t.ai.calls.at(-1)!;
    expect(body.messages[0].content.at(-1).text).toContain('實驗注意事項');
    expect(await t.err(S1, 'reflectDraft', { exp: e })).toContain('只有老師');
  });
});
