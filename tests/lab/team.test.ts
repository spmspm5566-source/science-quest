// 整組交（group.ts）：照片上傳、數據紀錄設 team 後，組內任一人交、全組同步；老師批一次套用全組、個別改分、請假不給分
import { describe, expect, it, vi } from 'vitest';
import { S1, S2, TEACHER, setup } from './harness.ts';

vi.setConfig({ testTimeout: 30_000 });

const rubric = [{ name: '紀錄表格', check: '數字正確', points: 2 }, { name: '圖形', check: '點位置正確', points: 2 }];

async function ready(team = { data: true, photo: true }) {
  const t = await setup();
  const id = await t.ok(TEACHER, 'saveExp', { exp: {
    title: '整組交測試', status: 'open', classes: ['810'], unlockMode: 'sequential',
    steps: [
      { type: 'info', title: '注意事項', content: { text: '小心' } },
      { type: 'data', title: '數據紀錄', content: { xLabel: '時間（分）', yLabel: '溫度（℃）', x: [0, 1], series: [{ name: '水' }], team: team.data } },
      { type: 'photo', title: '拍照上傳', content: { prompt: '直拍', photoCount: 1, maxRetries: 1, gradingMode: 'manual', rubric, team: team.photo } },
      { type: 'quiz', title: '題目', content: { intro: '' }, questions: [{ stem: '水比熱大嗎', options: ['大', '小'], answer: 0, points: 1 }] },
    ],
  } });
  const e = await t.ok(TEACHER, 'getExpT', { expId: id });
  const [info, data, photo, quiz] = e.steps;
  const roster = await t.db.select('roster', { org_id: t.orgId });
  const key3 = String(roster.find(r => r.name === '張小美')!.id);
  const keyOf = (name: string) => String(roster.find(r => r.name === name)!.id);
  for (const em of [S1, S2]) await t.ok(em, 'completeInfo', { expId: id, stepId: info.id });
  return { t, id, info, data, photo, quiz, key3, keyOf };
}

describe('整組交', () => {
  it('沒有組別不能交；自選組別後，一人填數據、另一人上傳照片，全組同步並記下是誰交的', async () => {
    const { t, id, data, photo, quiz, key3 } = await ready();
    const g0 = await t.ok(S1, 'getExp', { expId: id });
    expect(g0.team).toMatchObject({ group: '', canChoose: true, members: [] });
    expect(g0.steps[2].photo.canUpload).toBe(false);
    expect(g0.steps[2].content.team).toBe(true);
    expect(await t.err(S1, 'saveData', { expId: id, stepId: data.id, values: [[20, 25]] })).toContain('請先在上方選擇你的組別');

    await t.ok(S1, 'teamGroup', { expId: id, group: 1 });
    await t.ok(S2, 'teamGroup', { expId: id, group: 1 });
    await t.ok(TEACHER, 'teamGroup', { expId: id, group: 1 }, key3);
    expect(await t.err(S1, 'teamGroup', { expId: id, group: 99 })).toContain('請選擇第 1～');

    // 陳小明填數據並完成 → 林小華看到同一份數據，這一步也算完成
    const r = await t.ok(S1, 'saveData', { expId: id, stepId: data.id, values: [[20, 25]], complete: true });
    expect(r.doneStepIds).toContain(data.id);
    const g2 = await t.ok(S2, 'getExp', { expId: id });
    expect(g2.team.members.map((m: any) => [m.name, m.me])).toEqual([['陳小明', false], ['林小華', true], ['張小美', false]]);
    expect(g2.steps[1].data.values).toEqual([[20, 25]]);
    expect(g2.steps[1].teamBy.name).toBe('陳小明');
    expect(g2.doneStepIds).toContain(data.id);
    // 林小華改數據 → 陳小明看到改過的
    await t.ok(S2, 'saveData', { expId: id, stepId: data.id, values: [[20, 26]] });
    expect((await t.ok(S1, 'getExp', { expId: id })).steps[1].data.values).toEqual([[20, 26]]);

    // 林小華上傳照片（檔名用組別）→ 陳小明看得到、這一步也完成
    const up = await t.upload(S2, id, photo.id);
    expect(up.doneStepIds).toContain(photo.id);
    expect(Object.values(t.relay.files).at(-1)!.name).toBe('810_第1組_步驟2_第1次');
    const g1 = await t.ok(S1, 'getExp', { expId: id });
    expect(g1.steps[2].photo.rounds).toHaveLength(1);
    expect(g1.steps[2].teamBy.name).toBe('林小華');
    expect(g1.doneStepIds).toContain(photo.id);
    await t.ok(S1, 'photoTicket', { uploadId: up.photo.rounds[0].uploadId });
    // 陳小明換一張（老師還沒批改＝取代）
    const up2 = await t.upload(S1, id, photo.id);
    expect(up2.photo.rounds).toHaveLength(1);

    // 題目仍各自作答
    await t.ok(S1, 'saveAnswers', { expId: id, stepId: quiz.id, answers: { [quiz.questions[0].id]: 0 }, complete: true });
    expect((await t.ok(S2, 'getExp', { expId: id })).answers[quiz.questions[0].id]).toBeUndefined();
    // 自己選的組可以換；換組後就看不到原組的照片
    await t.ok(S2, 'teamGroup', { expId: id, group: 2 });
    expect(await t.err(S2, 'photoTicket', { uploadId: up2.photo.rounds[0].uploadId })).toContain('找不到');
  });

  it('老師批一次套用全組；可個別改分（要寫原因）；請假不給分；分組頁沒有課前檢核也能用', async () => {
    const { t, id, data, photo, quiz, keyOf } = await ready();
    for (const em of [S1, S2]) await t.ok(em, 'teamGroup', { expId: id, group: 1 });
    await t.ok(S1, 'saveData', { expId: id, stepId: data.id, values: [[20, 25]], complete: true });
    await t.upload(S1, id, photo.id);
    const qa = { [quiz.questions[0].id]: 0 };

    // 進度頁：整組照片算進每位組員的「待批改」，沒分組的張小美不算
    const prog = await t.ok(TEACHER, 'expProgress', { expId: id });
    const pend = Object.fromEntries(prog.rows.map((r: any) => [r.name, r.pendingPhotos]));
    expect(pend).toMatchObject({ 陳小明: 1, 林小華: 1, 張小美: 0 });

    const list = await t.ok(TEACHER, 'listUploads', { filter: { expId: id } });
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ cls: '810', name: '第 1 組（整組）', team: true });
    const uploadId = list.rows[0].uploadId;
    const d = await t.ok(TEACHER, 'getUpload', { uploadId });
    expect(d.team.members.map((m: any) => m.name)).toEqual(['陳小明', '林小華']);
    expect(d.team.by.name).toBe('陳小明');
    expect(d.data[0].series[0].values).toEqual([20, 25]);   // 小組的數據

    // 兩人送出 → 發佈 3/4 → 兩人都 3 + 題目 1
    for (const em of [S1, S2]) {
      await t.ok(em, 'saveAnswers', { expId: id, stepId: quiz.id, answers: qa, complete: true });
      await t.ok(em, 'submit', { expId: id });
    }
    await t.ok(TEACHER, 'gradeUpload', { uploadId, publish: true, input: { items: [{ result: '正確' }, { result: '需修正' }] } });
    expect((await t.ok(S1, 'getExp', { expId: id })).result.total).toBe(3);
    expect((await t.ok(S2, 'getExp', { expId: id })).result.total).toBe(3);

    // 林小華個別改 0 分（要寫原因）
    expect(await t.err(TEACHER, 'teamAdjust', { uploadId, key: keyOf('林小華'), score: 0 })).toContain('原因');
    expect(await t.err(TEACHER, 'teamAdjust', { uploadId, key: keyOf('林小華'), score: 9, reason: 'x' })).toContain('0～4');
    const ms = await t.ok(TEACHER, 'teamAdjust', { uploadId, key: keyOf('林小華'), score: 0, reason: '沒有參與' });
    expect(ms.find((m: any) => m.name === '林小華').adj).toEqual({ score: 0, reason: '沒有參與' });
    const r2 = (await t.ok(S2, 'getExp', { expId: id })).result;
    expect(r2.total).toBe(1);
    expect(r2.photos[0]).toMatchObject({ score: 0, adjusted: '沒有參與' });
    expect((await t.ok(S1, 'getExp', { expId: id })).result.total).toBe(3);
    // 取消改分 → 回到全組同分
    await t.ok(TEACHER, 'teamAdjust', { uploadId, key: keyOf('林小華'), score: '' });
    expect((await t.ok(S2, 'getExp', { expId: id })).result.total).toBe(3);

    // 分組頁（沒有課前檢核）：標陳小明請假 → 整組照片 0 分
    const b = await t.ok(TEACHER, 'prelabBoard', { expId: id });
    expect(b.hasPrelab).toBe(false);
    expect(b.groups[0].members.map((m: any) => m.name)).toEqual(['陳小明', '林小華']);
    await t.ok(TEACHER, 'prelabSetMember', { expId: id, key: keyOf('陳小明'), absent: true });
    const r1 = (await t.ok(S1, 'getExp', { expId: id })).result;
    expect(r1.total).toBe(1);
    expect(r1.photos[0].adjusted).toBe('請假');
    // 老師進度清單不會把小組紀錄算成一個學生
    expect((await t.ok(TEACHER, 'listExps')).find((x: any) => x.expId === id)).toMatchObject({ started: 2, submitted: 2, hasTeam: true });
  });

  it('數據每人各自、照片整組：AI 批改帶上傳者自己的數據', async () => {
    const { t, id, data, photo } = await ready({ data: false, photo: true });
    await t.ok(TEACHER, 'saveExp', { exp: { ...(await t.ok(TEACHER, 'getExpT', { expId: id })), steps: (await t.ok(TEACHER, 'getExpT', { expId: id })).steps.map((s: any) => (s.type === 'photo' ? { ...s, content: { ...s.content, gradingMode: 'ai' } } : s)) } });
    for (const em of [S1, S2]) await t.ok(em, 'teamGroup', { expId: id, group: 1 });
    await t.ok(S1, 'saveData', { expId: id, stepId: data.id, values: [[20, 25]], complete: true });
    await t.ok(S2, 'saveData', { expId: id, stepId: data.id, values: [[30, 35]], complete: true });
    t.setAi(() => ({ items: rubric.map(r => ({ name: r.name, result: '正確', comment: '' })), numbers: [], summary: '', overall: '好', confidence: 0.9 }));
    await t.upload(S1, id, photo.id);
    const sent = JSON.stringify(t.ai.calls);
    expect(sent).toContain('20, 25');
    expect(sent).not.toContain('30, 35');
  });
});
