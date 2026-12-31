// 分層提示（hint.ts）：依序打開、三層只呼叫一次 AI、AI 失敗用通用提示、不洩漏未打開的層、更正後重新產生、整組共用、老師看得到
import { describe, expect, it, vi } from 'vitest';
import { S1, S2, TEACHER, setup } from './harness.ts';

vi.setConfig({ testTimeout: 30_000 });

const BAD = { values: [[25, 28, 31, 42, 37, 40, 43], [25, 30, 35, 40, 45, 50, 55]], deltas: [[0, 3, 6, 17, 12, 15, 18], [0, 5, 10, 15, 20, 25, 30]] };
const worse = { values: [[25, 28, 31, 43, 37, 40, 43], BAD.values[1]], deltas: [[0, 3, 6, 18, 12, 15, 18], BAD.deltas[1]] };
const SAY = { good: [], points: [{ no: 1, say: '想想當時', factors: ['溫度計碰到杯底'] }], graph: [], question: '', overall: '好' };
const GRADE = { items: [1, 2, 3].map(() => ({ name: 'x', result: '正確', comment: '好' })), summary: '', numbers: [], overall: '好', confidence: 0.9 };
const HINT = { level1: '方向', level2: '範圍', level3: '我們在__的時候，沒有____' };
const isHint = (b: any) => !!b.output_config.format.schema.properties.level1;
const reply = (hint: any = HINT) => (b: any) => (isHint(b) ? hint : b.output_config.format.schema.properties.graph ? SAY : GRADE);

async function ready(team = false, off = false) {
  const t = await setup();
  const id = await t.ok(TEACHER, 'fromTemplate', { id: 'glycerin51' });
  const e0 = await t.ok(TEACHER, 'getExpT', { expId: id });
  const steps = e0.steps.filter((s: any) => ['data', 'photo', 'diagnose', 'reflect'].includes(s.type))
    .map((s: any) => ({ ...s, content: { ...s.content, ...(team && s.type !== 'reflect' ? { team: true } : {}), ...(off ? { hints: false } : {}) } }));
  await t.ok(TEACHER, 'saveExp', { exp: { ...e0, steps, classes: ['810'], status: 'open' } });
  const e = await t.ok(TEACHER, 'getExpT', { expId: id });
  const [data, table, graph, diag, reflect] = e.steps;
  t.setAi(reply());
  if (team) for (const who of [S1, S2]) await t.ok(who, 'teamGroup', { expId: id, group: 1 });
  const save = (d: object) => t.ok(S1, 'saveData', { expId: id, stepId: data.id, ...d, complete: true });
  await save(BAD); await t.upload(S1, id, table.id); await t.upload(S1, id, graph.id);
  const act = (action: string, a: object = {}, who = S1): Promise<any> => t.call(who, action, { expId: id, stepId: diag.id, ...a });
  const hint = (key: string, have = 0, who = S1, stepId = diag.id, draft: object = {}): Promise<any> => t.call(who, 'hintOpen', { expId: id, stepId, key, have, draft });
  const calls = () => t.ai.calls.filter(isHint);
  return { t, id, e, diag, reflect, save, act, hint, calls };
}

describe('分層提示', () => {
  it('診斷：依序打開三層、只呼叫一次 AI、重複按不跳層；沒打開的層學生拿不到', async () => {
    const { t, id, act, hint, calls } = await ready();
    expect((await hint('missed')).error).toContain('要先請 AI 老師診斷');
    await act('diagnoseRun');
    expect((await hint('x')).error).toContain('找不到這一題');
    expect((await hint('constructor')).error).toContain('找不到這一題');
    const r = await hint('missed', 0, S1, undefined, { missed: '忘了攪拌' });
    expect(r.data.hints).toEqual({ 'missed#1': { shown: ['方向'], total: 3, by: '陳小明' } });
    const text = calls()[0].messages[0].content.at(-1).text;
    expect(text).toContain('比同一條線其他點的走向偏高');
    expect(text).toContain('少考慮了什麼：忘了攪拌');
    expect(JSON.stringify(await t.ok(S1, 'getExp', { expId: id }))).not.toContain('範圍"');
    expect((await hint('missed', 0)).data.hints['missed#1'].shown).toHaveLength(1);   // 畫面沒更新又按一次
    expect((await hint('missed', 9)).data.hints['missed#1'].shown).toHaveLength(2);   // 不能跳層
    expect((await hint('missed', 2)).data.hints['missed#1'].shown).toEqual(['方向', '範圍', '我們在＿＿的時候，沒有＿＿']);
    expect((await hint('missed', 3)).data.hints['missed#1'].shown).toHaveLength(3);
    expect(calls()).toHaveLength(1);
    await hint('variable');
    expect(calls()).toHaveLength(2);
    const [row] = (await t.ok(TEACHER, 'diagnoseReport', { expId: id })).steps[0].rows;
    expect(row.hints['missed#1'].shown).toHaveLength(3);
    expect(row.hints['variable#1'].shown).toHaveLength(1);
  });

  it('更正數據後重新產生提示，舊的留著；修改中不能要提示', async () => {
    const { act, hint, save, calls } = await ready();
    await act('diagnoseRun');
    await hint('missed');
    await act('diagnoseRevise', { kind: 'fix', reason: '第四格抄錯了' });
    expect((await hint('missed')).error).toContain('要先請 AI 老師診斷');
    await save(worse);
    await act('diagnoseRun');
    expect(Object.keys((await hint('missed')).data.hints)).toEqual(['missed#1', 'missed#2']);
    expect(calls()).toHaveLength(2);
  });

  it('AI 失敗用通用提示；第 3 層沒留空格就換掉', async () => {
    const { t, act, hint } = await ready();
    await act('diagnoseRun');
    t.setAi(reply(new Error('AI 忙碌')));
    expect((await hint('missed')).data.hints['missed#1'].shown[0]).toContain('怎麼做');
    t.setAi(reply({ ...HINT, level3: '因為沒有攪拌所以偏高' }));
    for (const have of [0, 1, 2]) await hint('variable', have);
    expect((await hint('variable', 3)).data.hints['variable#1'].shown[2]).toContain('＿＿應該要保持一樣');
  });

  it('推論：每題一份、帶目前作答；老師報表看得到；關掉就不能用', async () => {
    const { t, id, act, hint, reflect, calls } = await ready();
    await act('diagnoseRun');
    await act('diagnoseFinish', { missed: '沒有攪拌液體', variable: '火力大小不一樣' });
    const [i1, i2] = reflect.content.items.map((x: any) => x.id);
    const r = await hint(i1, 0, S1, reflect.id, { picks: { [i1]: [0] }, texts: { [i2]: '好像符合' } });
    expect(r.data.hints[i1].shown).toEqual(['方向']);
    expect(calls().at(-1)!.messages[0].content.at(-1).text).toContain('自己寫：好像符合');
    await t.ok(S1, 'saveReflect', { expId: id, stepId: reflect.id, picks: { [i1]: [1] } });
    const g = await t.ok(S1, 'getExp', { expId: id });
    expect(g.steps[4].hints[i1].shown).toEqual(['方向']);
    const rep = await t.ok(TEACHER, 'reflectReport', { expId: id });
    expect(rep.rows.find((x: any) => x.name === '陳小明').answers[reflect.id].hints[i1].shown).toHaveLength(1);
    const off = await ready(false, true);
    await off.act('diagnoseRun');
    expect((await off.hint('missed')).error).toContain('老師沒有開放');
  });

  it('整組診斷：組員看到同一份提示，不重複呼叫 AI', async () => {
    const { t, id, act, hint, calls } = await ready(true);
    await act('diagnoseRun');
    await hint('missed');
    const g = await t.ok(S2, 'getExp', { expId: id });
    expect(g.steps[3].hints['missed#1']).toMatchObject({ shown: ['方向'], by: '陳小明' });
    expect((await hint('missed', 1, S2)).data.hints['missed#1']).toMatchObject({ shown: ['方向', '範圍'], by: '林小華' });
    expect(calls()).toHaveLength(1);
  });
});
