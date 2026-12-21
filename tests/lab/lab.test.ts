// 實驗評量系統 API（functions/lab）完整流程：由 GAS 版 test/run-tests.js 第 2～4 階段的案例移植。
// 第 1 階段（帳密、班級、名單）改由闖關系統的 Google 登入與名單負責，這裡只測「只讀名單」的身分判斷。
import { describe, expect, it, vi } from 'vitest';
import { OWNER, S1, S2, TEACHER, UNBOUND, setup } from './harness.ts';
import { TEMPLATES } from '../../supabase/functions/lab/templates.ts';
import { numbersAgreement, summaryNumbers } from '../../supabase/functions/lab/ai.ts';

vi.setConfig({ testTimeout: 30_000 });   // 每個案例都重建 PGlite

const rubric = [{ name: '紀錄表格', check: 'ΔT 計算正確', points: 2 }, { name: '圖形', check: '點位置正確', points: 2 }];
const photoStep = (extra = {}) => ({
  type: 'photo', title: '上傳紀錄頁', content: { prompt: '整張直拍', photoCount: 1, maxRetries: 1, gradingMode: 'manual', referenceData: '水 20℃', rubric, ...extra },
});

async function openTemplate(t: Awaited<ReturnType<typeof setup>>, steps?: unknown[]) {
  const id = await t.ok(TEACHER, 'fromTemplate', { id: 'heat51' });
  const e = await t.ok(TEACHER, 'getExpT', { expId: id });
  // 範本自帶的照片步驟拿掉，讓各測試用自己的照片步驟（固定排在題目之後）
  const base = e.steps.filter((s: any) => s.type === 'info' || s.type === 'quiz');   // 推論步驟也拿掉
  await t.ok(TEACHER, 'saveExp', { exp: { ...e, classes: ['810', '999'], status: 'open', steps: steps ? [...base, ...steps] : base } });
  return { id, exp: await t.ok(TEACHER, 'getExpT', { expId: id }) };
}

/** 學生做完注意事項與兩頁題目（全對或全錯） */
async function doQuiz(t: Awaited<ReturnType<typeof setup>>, email: string, exp: any, right: boolean) {
  const info = exp.steps.find((s: any) => s.type === 'info');
  await t.ok(email, 'completeInfo', { expId: exp.expId, stepId: info.id });
  for (const st of exp.steps.filter((s: any) => s.type === 'quiz')) {
    const answers = Object.fromEntries(st.questions.map((q: any) => [q.id, right ? q.answer : (q.answer + 1) % q.options.length]));
    await t.ok(email, 'saveAnswers', { expId: exp.expId, stepId: st.id, answers, complete: true });
  }
}

describe('身分（只讀闖關系統的名單）', () => {
  it('老師、學生、未綁定、校外帳號', async () => {
    const t = await setup();
    const tt = await t.ok(TEACHER, 'init');
    expect(tt.me).toMatchObject({ isTeacher: true, isOwner: false, student: null });
    expect(tt.roster).toHaveLength(4);
    expect((await t.ok(OWNER, 'init')).me.isOwner).toBe(true);
    const s = await t.ok(S1, 'init');
    expect(s.me.student).toMatchObject({ cls: '810', seat: '1', name: '陳小明' });
    expect(s.roster).toBeUndefined();
    expect((await t.ok(UNBOUND, 'init')).me.student).toBeNull();
    expect(await t.err(UNBOUND, 'myExps')).toContain('闖關系統');
    expect(await t.err('a@gmail.com', 'init')).toContain('不是學校帳號');
    expect(await t.err(S1, 'listExps')).toContain('只有老師');
  });

  it('已畢業的學生不算在學', async () => {
    const t = await setup();
    await t.db.update('roster', { email: S2 }, { graduated: '116/6畢業' });
    expect((await t.ok(S2, 'init')).me.student).toBeNull();
  });

  it('老師以學生身分測試', async () => {
    const t = await setup();
    const { id } = await openTemplate(t);
    const [r] = await t.db.select('roster', { email: S1 });
    const list = await t.ok(TEACHER, 'myExps', {}, r.id);
    expect(list.map((x: any) => x.expId)).toEqual([id]);
    expect(await t.ok(S2, 'myExps', {}, r.id)).toHaveLength(1);   // 學生帶 as 無效，仍是自己
  });
});

describe('實驗編輯（老師）', () => {
  it('從範本建立、讀回；別的老師看不到；管理者看得到', async () => {
    const t = await setup();
    const id = await t.ok(TEACHER, 'fromTemplate', { id: 'heat51' });
    const e = await t.ok(TEACHER, 'getExpT', { expId: id });
    expect(e.title).toBe(TEMPLATES.heat51.title);
    expect(e.steps.map((s: any) => s.type)).toEqual(['info', 'prelab', 'data', 'photo', 'reflect', 'quiz', 'quiz']);   // 課前檢核，再輸入數據、拍照，最後做題目
    expect(e.steps[1].content.questions.map((q: any) => q.kind)).toEqual(['single', 'fill', 'single', 'fill', 'order', 'single', 'single']);
    e.steps.splice(1, 1);
    expect(e.steps[1].content.series.map((x: any) => x.name)).toEqual(['水', '沙拉油']);
    expect(e.steps[2].content.gradingMode).toBe('ai');
    expect(e.steps[2].content.rubric.map((r: any) => r.name)).not.toContain('結論');
    expect(e.steps[3].content.items).toHaveLength(4);
    expect(e.steps[4].questions[1].answer).toBe(1);
    expect(e.steps[5].content.chart.series).toHaveLength(2);
    await t.db.insert('org_members', [{ org_id: t.orgId, email: 'other@school.test', name: '李老師', role: 'teacher' }]);
    expect(await t.err('other@school.test', 'getExpT', { expId: id })).toContain('不是你的實驗');
    expect(await t.ok('other@school.test', 'listExps')).toHaveLength(0);
    expect(await t.ok(OWNER, 'listExps')).toHaveLength(1);
  });

  it('儲存驗證：缺正解、參考圖數值個數不符、照片步驟設定', async () => {
    const t = await setup();
    const id = await t.ok(TEACHER, 'fromTemplate', { id: 'heat51' });
    const e = await t.ok(TEACHER, 'getExpT', { expId: id });
    e.steps = e.steps.filter((s: any) => s.type !== 'prelab');
    const bad = structuredClone(e);
    bad.steps[4].questions[0].answer = 9;
    expect(await t.err(TEACHER, 'saveExp', { exp: bad })).toContain('請選擇正確答案');
    const bad2 = structuredClone(e);
    bad2.steps[5].content.chart.series[0].values.pop();
    expect(await t.err(TEACHER, 'saveExp', { exp: bad2 })).toContain('數值個數');
    expect(await t.err(TEACHER, 'saveExp', { exp: { ...e, steps: [photoStep({ photoCount: 4 })] } })).toContain('1～3 張');
    expect(await t.err(TEACHER, 'saveExp', { exp: { ...e, steps: [photoStep({ maxRetries: 5 })] } })).toContain('0～3 次');
    expect(await t.err(TEACHER, 'saveExp', { exp: { ...e, steps: [photoStep({ rubric: [] })] } })).toContain('評分項目');
  });

  it('存檔沿用步驟與題目 id；只能指派名單裡有的班級', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t);
    expect(exp.classes).toEqual(['810']);
    await t.ok(TEACHER, 'saveExp', { exp: { ...exp, title: '改名' } });
    const again = await t.ok(TEACHER, 'getExpT', { expId: exp.expId });
    expect(again.steps.map((s: any) => s.id)).toEqual(exp.steps.map((s: any) => s.id));
    expect(again.steps[1].questions[0].id).toBe(exp.steps[1].questions[0].id);
  });

  it('有人送出後不能刪除；複本可以刪', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t);
    await doQuiz(t, S1, exp, true);
    await t.ok(S1, 'submit', { expId: exp.expId });
    expect(await t.err(TEACHER, 'deleteExp', { expId: exp.expId })).toContain('不能刪除');
    const copy = await t.ok(TEACHER, 'copyExp', { expId: exp.expId });
    const c = await t.ok(TEACHER, 'getExpT', { expId: copy });
    expect(c.title).toContain('複本');
    expect(c.status).toBe('draft');
    expect(c.classes).toEqual([]);
    expect(await t.ok(TEACHER, 'deleteExp', { expId: copy })).toBe(true);
  });
});

describe('學生作答', () => {
  it('看得到指派給自己班的開放實驗；拿不到正解與解析', async () => {
    const t = await setup();
    const { id } = await openTemplate(t);
    expect(await t.ok('x811@school.test', 'myExps')).toHaveLength(0);
    const [x] = await t.ok(S1, 'myExps');
    expect(x).toMatchObject({ expId: id, state: 'not_started', open: true, total: 3, done: 0 });
    const e = await t.ok(S1, 'getExp', { expId: id });
    const json = JSON.stringify(e);
    expect(json).not.toContain('"answer"');
    expect(json).not.toContain('explanation');
    expect(await t.err('x811@school.test', 'getExp', { expId: id })).toContain('沒有指派');
  });

  it('依序解鎖、暫存、缺題擋下、送出計分、送出後不能改', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t);
    const q1 = exp.steps[1];
    expect(await t.err(S1, 'saveAnswers', { expId: exp.expId, stepId: q1.id, answers: {} })).toContain('請先完成「實驗注意事項」');
    await t.ok(S1, 'completeInfo', { expId: exp.expId, stepId: exp.steps[0].id });
    await t.ok(S1, 'saveAnswers', { expId: exp.expId, stepId: q1.id, answers: { [q1.questions[0].id]: 1 } });
    expect(await t.err(S1, 'saveAnswers', { expId: exp.expId, stepId: q1.id, answers: {}, complete: true })).toContain('第 2、3 題');
    const mid = await t.ok(S1, 'getExp', { expId: exp.expId });
    expect(mid.answers[q1.questions[0].id]).toBe(1);
    expect(await t.err(S1, 'submit', { expId: exp.expId })).toContain('還沒完成');

    const t2 = await setup();
    const o = await openTemplate(t2);
    await doQuiz(t2, S1, o.exp, true);
    const r = await t2.ok(S1, 'submit', { expId: o.exp.expId });
    expect(r).toMatchObject({ total: 6, max: 6, change: 0, waiting: 0 });
    expect(r.comment).toContain('全部答對');
    expect(r.pages[0].items[0]).toMatchObject({ correct: true, explanation: expect.any(String) });
    expect(await t2.err(S1, 'saveAnswers', { expId: o.exp.expId, stepId: o.exp.steps[1].id, answers: {} })).toContain('已經送出');
    const back = await t2.ok(S1, 'getExp', { expId: o.exp.expId });
    expect(back.submitted).toBe(true);
    expect(back.result.total).toBe(6);
    expect((await t2.ok(S1, 'myExps'))[0]).toMatchObject({ state: 'submitted', score: 6 });
  });

  it('關閉後：沒送出的看不到；送出的仍看得到成績；開放時段外不顯示', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t);
    await doQuiz(t, S1, exp, false);
    await t.ok(S1, 'submit', { expId: exp.expId });
    await t.ok(TEACHER, 'setStatus', { expId: exp.expId, status: 'closed' });
    expect(await t.ok(S2, 'myExps')).toHaveLength(0);
    expect(await t.err(S2, 'getExp', { expId: exp.expId })).toContain('沒有開放');
    expect((await t.ok(S1, 'getExp', { expId: exp.expId })).result.total).toBe(0);

    await t.ok(TEACHER, 'saveExp', { exp: { ...exp, status: 'open', openFrom: '2026-12-22T08:00', openTo: '' } });
    expect(await t.ok(S2, 'myExps')).toHaveLength(0);
    t.clock.now = Date.parse('2026-12-22T01:00:00Z');   // 台灣 09:00
    expect(await t.ok(S2, 'myExps')).toHaveLength(1);
  });

  it('老師清單與進度統計', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t);
    await doQuiz(t, S1, exp, true);
    await t.ok(S1, 'submit', { expId: exp.expId });
    await t.ok(S2, 'completeInfo', { expId: exp.expId, stepId: exp.steps[0].id });
    const [row] = await t.ok(TEACHER, 'listExps');
    expect(row).toMatchObject({ started: 2, submitted: 1, pending: 0, classes: ['810'] });
    const p = await t.ok(TEACHER, 'expProgress', { expId: exp.expId });
    expect(p.rows.map((r: any) => [r.seat, r.state, r.done, r.score])).toEqual([['1', 'submitted', 3, 6], ['2', 'in_progress', 1, null], ['3', 'not_started', 0, null]]);
    expect(p.rows[2].bound).toBe(false);
  });
});

describe('照片上傳與人工批改', () => {
  it('學生端看不到評分檢查內容與標準答案；上傳要先解鎖、張數要對', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t, [photoStep()]);
    const ph = exp.steps[3];
    const e = await t.ok(S1, 'getExp', { expId: exp.expId });
    expect(JSON.stringify(e.steps[3])).not.toContain('ΔT');
    expect(JSON.stringify(e.steps[3])).not.toContain('水 20');
    expect(e.steps[3].photo).toMatchObject({ canUpload: true, roundsLeft: 2 });
    expect(await t.err(S1, 'uploadStart', { expId: exp.expId, stepId: ph.id, count: 1 })).toContain('請先完成');
    await doQuiz(t, S1, exp, true);
    expect(await t.err(S1, 'uploadStart', { expId: exp.expId, stepId: ph.id, count: 2 })).toContain('要上傳 1 張');
  });

  it('上傳 → 待批改；換照片取代同一次（舊檔丟垃圾桶）；收據不能重用、不能偽造', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t, [photoStep()]);
    const ph = exp.steps[3];
    await doQuiz(t, S1, exp, true);
    const r1 = await t.upload(S1, exp.expId, ph.id);
    expect(r1.doneStepIds).toContain(ph.id);
    expect(r1.photo.rounds).toHaveLength(1);
    expect(r1.photo).toMatchObject({ replace: true, canUpload: true });
    expect(r1.ai).toBeNull();
    const f1 = Object.values(t.relay.files)[0];
    expect(f1.name).toBe('810_1_陳小明_步驟3_第1次');   // 和學生畫面一致，從 0 起算
    expect(f1.path).toEqual(['物體受熱後溫度上升的比較', '測試國中', '810']);

    const r2 = await t.upload(S1, exp.expId, ph.id);
    expect(r2.photo.rounds).toHaveLength(1);
    expect(t.relay.files.f1.trashed).toBe(true);

    // 重送同一張收據
    const tk = await t.ok(S1, 'uploadStart', { expId: exp.expId, stepId: ph.id, count: 1 });
    const put = await t.relay.put(tk.ticket, [{ mime: 'image/jpeg', data: 'x' }]);
    await t.ok(S1, 'uploadFinish', { ticket: tk.ticket, receipt: put.receipt });
    expect(await t.err(S1, 'uploadFinish', { ticket: tk.ticket, receipt: put.receipt })).toContain('已經登記過');
    // 偽造收據、別人的憑證
    expect(await t.err(S1, 'uploadFinish', { ticket: tk.ticket, receipt: put.receipt.slice(0, -2) + '00' })).toContain('憑證不正確');
    const tk2 = await t.ok(S1, 'uploadStart', { expId: exp.expId, stepId: ph.id, count: 1 });
    const put2 = await t.relay.put(tk2.ticket, [{ mime: 'image/jpeg', data: 'x' }]);
    await doQuiz(t, S2, exp, true);
    expect(await t.err(S2, 'uploadFinish', { ticket: tk2.ticket, receipt: put2.receipt })).toContain('憑證不正確');
  });

  it('看照片：本人與老師拿得到讀檔憑證，別的學生不行', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t, [photoStep()]);
    await doQuiz(t, S1, exp, true);
    const r = await t.upload(S1, exp.expId, exp.steps[3].id);
    const uploadId = r.photo.rounds[0].uploadId;
    expect((await t.ok(S1, 'photoTicket', { uploadId })).count).toBe(1);
    expect((await t.ok(TEACHER, 'photoTicket', { uploadId })).relayUrl).toContain('relay.test');
    expect(await t.err(S2, 'photoTicket', { uploadId })).toContain('找不到');
  });

  it('待批改清單、草稿學生看不到、批次發佈、總分含照片、補傳第 2 次、全對不能再傳', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t, [photoStep()]);
    const ph = exp.steps[3];
    await doQuiz(t, S1, exp, true);
    const up = await t.upload(S1, exp.expId, ph.id);
    const uploadId = up.photo.rounds[0].uploadId;
    const r = await t.ok(S1, 'submit', { expId: exp.expId });
    expect(r).toMatchObject({ total: 6, max: 10, waiting: 1 });

    const list = await t.ok(TEACHER, 'listUploads', { filter: {} });
    expect(list.counts.pending).toBe(1);
    expect(list.rows[0]).toMatchObject({ cls: '810', seat: '1', name: '陳小明', round: 1 });
    expect(await t.err('x811@school.test', 'listUploads', {})).toContain('只有老師');
    expect((await t.ok(TEACHER, 'listExps'))[0].pending).toBe(1);

    const g = await t.ok(TEACHER, 'getUpload', { uploadId });
    expect(g.rubric[0].check).toBe('ΔT 計算正確');
    expect(g.photos.count).toBe(1);
    expect(await t.err(TEACHER, 'gradeUpload', { uploadId, input: { items: [{ result: '正確' }] } })).toContain('「圖形」還沒選擇結果');
    await t.ok(TEACHER, 'gradeUpload', { uploadId, input: { items: [{ result: '正確' }, { result: '需修正', comment: '點畫錯' }] } });
    expect((await t.ok(S1, 'getExp', { expId: exp.expId })).steps[3].photo.rounds[0].status).toBe('pending');
    expect(await t.ok(TEACHER, 'publishUploads', { uploadIds: [uploadId] })).toBe(1);
    const after = await t.ok(S1, 'getExp', { expId: exp.expId });
    expect(after.steps[3].photo.rounds[0].result.score).toBe(2);
    expect(after.result.total).toBe(8);
    expect(after.steps[3].photo).toMatchObject({ canUpload: true, replace: false, roundsLeft: 1 });

    // 送出後補傳第 2 次 → 發佈全對 → 總分更新、不能再傳
    const up2 = await t.upload(S1, exp.expId, ph.id);
    const id2 = up2.photo.rounds[1].uploadId;
    expect((await t.ok(S1, 'getExp', { expId: exp.expId })).result.photos[0]).toMatchObject({ status: 'published', score: 2, waitingNewer: true });
    await t.ok(TEACHER, 'gradeUpload', { uploadId: id2, input: { items: [{ result: '正確' }, { result: '正確' }] }, publish: true });
    const fin = await t.ok(S1, 'getExp', { expId: exp.expId });
    expect(fin.result.total).toBe(10);
    expect(fin.steps[3].photo).toMatchObject({ canUpload: false, reason: '已經全部正確，不需要再上傳。' });
    const [att] = await t.db.select('lab_attempts', {});
    expect(Number(att.total_score)).toBe(10);
  });

  it('重傳次數用完就不能再傳', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t, [photoStep({ maxRetries: 0 })]);
    await doQuiz(t, S1, exp, true);
    const up = await t.upload(S1, exp.expId, exp.steps[3].id);
    await t.ok(TEACHER, 'gradeUpload', { uploadId: up.photo.rounds[0].uploadId, input: { items: [{ result: '需修正' }, { result: '正確' }] }, publish: true });
    expect(await t.err(S1, 'uploadStart', { expId: exp.expId, stepId: exp.steps[3].id, count: 1 })).toContain('用完上傳次數');
  });

  it('刪除實驗（沒人送出）連同照片一起丟垃圾桶', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t, [photoStep()]);
    await doQuiz(t, S1, exp, true);
    await t.upload(S1, exp.expId, exp.steps[3].id);
    await t.ok(TEACHER, 'deleteExp', { expId: exp.expId });
    expect(Object.values(t.relay.files).every(f => f.trashed)).toBe(true);
    expect(await t.db.select('lab_uploads', {})).toHaveLength(0);
    expect(await t.db.select('lab_attempts', {})).toHaveLength(0);
  });
});

describe('AI 批改', () => {
  const sure = { items: [{ name: '紀錄表格', result: '正確', comment: '很好' }, { name: '圖形', result: '需修正', comment: '點偏了' }], summary: '水 ΔT=20', overall: '不錯', confidence: 0.9, score: 999 };

  it('AI 設定只有管理者能改；格式檢查；金鑰不回傳', async () => {
    const t = await setup();
    expect(await t.err(TEACHER, 'getAiSettings')).toContain('系統管理者');
    const s = await t.ok(OWNER, 'getAiSettings');
    expect(s).toMatchObject({ hasKey: true, relay: true, model: 'claude-sonnet-5-5', dailyLimit: 200, threshold: 0.6 });
    expect(await t.err(OWNER, 'saveAiSettings', { model: 'gpt-4', dailyLimit: 10, threshold: 0.5 })).toContain('模型名稱');
    expect(await t.err(OWNER, 'saveAiSettings', { model: 'claude-opus-5-5', dailyLimit: -1, threshold: 0.5 })).toContain('每日上限');
    const s2 = await t.ok(OWNER, 'saveAiSettings', { model: 'claude-opus-5-5', dailyLimit: 50, threshold: 0.7 });
    expect(s2).toMatchObject({ model: 'claude-opus-5-5', dailyLimit: 50, threshold: 0.7 });
    // 改用 Gemini：假 AI 沒有 Gemini 金鑰 → hasKey 跟著模型變 false，測試連線會擋下
    const s3 = await t.ok(OWNER, 'saveAiSettings', { model: 'gemini-3.8-flash', dailyLimit: 50, threshold: 0.7 });
    expect(s3).toMatchObject({ model: 'gemini-3.8-flash', hasKey: false, hasClaude: true, hasGemini: false });
    expect(await t.err(OWNER, 'testAi')).toContain('Gemini 金鑰');
  });

  it('AI 有把握 → 直接發佈；請求格式；分數由系統計算；用量有記', async () => {
    const t = await setup();
    t.setAi(() => sure);
    const { exp } = await openTemplate(t, [photoStep({ gradingMode: 'ai', strictness: 'strict' })]);
    await doQuiz(t, S1, exp, true);
    const r = await t.upload(S1, exp.expId, exp.steps[3].id);
    expect(r.ai).toEqual({ ok: true, published: true, retake: false });
    const round = r.photo.rounds[0];
    expect(round).toMatchObject({ status: 'published', aiMode: true });
    expect(round.result).toMatchObject({ score: 2, max: 4, gradedBy: 'AI', comment: '不錯' });
    const body = t.ai.calls[0];
    expect(body.model).toBe('claude-sonnet-5-5');
    expect(body.fallbacks).toBe('default');
    expect(body.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(body.output_config.format.type).toBe('json_schema');
    expect(body.messages[0].content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA0' } });
    const text = body.messages[0].content[1].text;
    expect(text).toContain('嚴格');
    expect(text).toContain('水 20℃');
    expect(text).toContain('1. 紀錄表格：ΔT 計算正確');
    const u = await t.ok(OWNER, 'getAiSettings');
    expect(t.ai.calls).toHaveLength(2);   // 同一張照片批兩次比對
    expect(u.usage).toMatchObject({ dayCalls: 2, monthCalls: 2, monthIn: 2000, monthOut: 400 });
  });

  it('信心低或無法判讀 → 留給老師，批改畫面帶入 AI 建議', async () => {
    const t = await setup();
    t.setAi(() => ({ ...sure, confidence: 0.3 }));
    const { exp } = await openTemplate(t, [photoStep({ gradingMode: 'ai' })]);
    await doQuiz(t, S1, exp, true);
    const r = await t.upload(S1, exp.expId, exp.steps[3].id);
    expect(r.ai).toEqual({ ok: true, published: false, retake: false });
    const g = await t.ok(TEACHER, 'getUpload', { uploadId: r.photo.rounds[0].uploadId });
    expect(g.ai.review).toBe(true);
    expect(g.ai.reasons[0]).toContain('低於門檻');
    expect(g.ai.summary).toBe('水 ΔT=20');
    expect((await t.ok(TEACHER, 'listUploads', {})).rows[0].ai).toMatchObject({ ok: true, review: true, confidence: 0.3 });
    expect(r.photo.rounds[0].retake).toBeNull();   // 只是信心低、沒有「無法判讀」→ 不叫學生重拍

    // 照片看不清楚 → 學生馬上看到請重拍（只有評語、沒有分數），換照片會取代這次
    t.setAi(() => ({ ...sure, items: [{ name: '紀錄表格', result: '無法判讀', comment: '反光看不到數字' }, sure.items[1]], overall: '照片反光，請重拍', confidence: 0.2 }));
    const r2 = await t.upload(S1, exp.expId, exp.steps[3].id);
    expect(r2.ai).toEqual({ ok: true, published: false, retake: true });
    expect(r2.photo.rounds).toHaveLength(1);
    expect(r2.photo.rounds[0].retake).toEqual({ message: '照片反光，請重拍', items: [{ name: '紀錄表格', comment: '反光看不到數字' }] });
    expect(r2.photo.replace).toBe(true);
    // 老師動手批改（存草稿）後就不再顯示
    const uploadId = r2.photo.rounds[0].uploadId;
    await t.ok(TEACHER, 'gradeUpload', { uploadId, input: { items: [{ result: '正確' }, { result: '正確' }] } });
    const page = await t.ok(S1, 'getExp', { expId: exp.expId });
    expect(page.steps[3].photo.rounds[0].retake).toBeNull();
  });

  it('AI 失敗、拒答、格式錯 → 留給老師，學生不會卡住；老師可再請 AI', async () => {
    const t = await setup();
    const { exp } = await openTemplate(t, [photoStep({ gradingMode: 'ai' })]);
    await doQuiz(t, S1, exp, true);
    t.setAi(() => new Error('AI 服務忙碌（429），改由老師批改'));
    const r = await t.upload(S1, exp.expId, exp.steps[3].id);
    expect(r.ai).toEqual({ ok: false, published: false, retake: false });
    const uploadId = r.photo.rounds[0].uploadId;
    expect((await t.ok(TEACHER, 'getUpload', { uploadId })).ai.error).toContain('429');
    t.setAi(() => ({ nope: 1 }));
    expect(await t.err(TEACHER, 'retryAi', { uploadId })).toContain('格式不正確');
    t.setAi(() => sure);
    const g = await t.ok(TEACHER, 'retryAi', { uploadId });
    expect(g.ai).toMatchObject({ ok: true, review: true });
    expect(g.gradeStatus).toBe('pending');   // 老師按的只當建議
  });

  it('AI 初評＋覆核：一律等老師；超過每日上限改人工；沒設金鑰改人工', async () => {
    const t = await setup();
    t.setAi(() => sure);
    const { exp } = await openTemplate(t, [photoStep({ gradingMode: 'ai_review' })]);
    await doQuiz(t, S1, exp, true);
    const r = await t.upload(S1, exp.expId, exp.steps[3].id);
    expect(r.ai.published).toBe(false);
    expect((await t.ok(TEACHER, 'getUpload', { uploadId: r.photo.rounds[0].uploadId })).ai.reasons[0]).toContain('覆核');

    await t.ok(OWNER, 'saveAiSettings', { model: 'claude-sonnet-5-5', dailyLimit: 2, threshold: 0.6 });
    await doQuiz(t, S2, exp, true);
    const r2 = await t.upload(S2, exp.expId, exp.steps[3].id);
    expect(r2.ai.ok).toBe(false);
    expect(t.ai.calls).toHaveLength(2);
  });

  it('試批：用未存檔的設定，不寫入資料；人工模式不呼叫 AI；預設規準', async () => {
    const t = await setup();
    t.setAi(() => sure);
    const ai = await t.ok(TEACHER, 'trialGrade', { content: photoStep({ gradingMode: 'ai' }).content, images: [{ mime: 'image/jpeg', data: 'AAAA' }] });
    expect(ai).toMatchObject({ ok: true, score: 2, max: 4, review: false });
    expect(await t.err(TEACHER, 'trialGrade', { content: photoStep().content, images: [{ mime: 'image/gif', data: 'A' }] })).toContain('格式');
    expect(await t.db.select('lab_uploads', {})).toHaveLength(0);
    const { exp } = await openTemplate(t, [photoStep()]);
    await doQuiz(t, S1, exp, true);
    await t.upload(S1, exp.expId, exp.steps[3].id);
    expect(t.ai.calls).toHaveLength(2);
    expect((await t.ok(TEACHER, 'defaultRubric')).map((r: any) => r.name)).toEqual(['照片清楚完整', '手繪關係圖', '圖與數據一致']);
  });
  it('批兩次比對：讀到的數字不一致 → 降信心轉老師；額度只剩一次 → 只批一次並轉老師', async () => {
    const t = await setup();
    let n = 0;
    t.setAi(() => ((n++ % 2) ? { ...sure, numbers: [26, 28, 33, 39, 44, 48] } : { ...sure, numbers: [20, 22, 26, 30, 34, 38] }));
    const { exp } = await openTemplate(t, [photoStep({ gradingMode: 'ai' })]);
    await doQuiz(t, S1, exp, true);
    const r = await t.upload(S1, exp.expId, exp.steps[3].id);
    expect(r.ai).toEqual({ ok: true, published: false, retake: false });
    const g = await t.ok(TEACHER, 'getUpload', { uploadId: r.photo.rounds[0].uploadId });
    expect(g.ai.reasons.join()).toContain('數字不一致');
    expect(g.ai.confidence).toBeLessThanOrEqual(0.3);
    expect(g.ai.check.agree).toBe(false);

    // 兩次結果不同（數字相同）→ 也轉老師
    let m = 0;
    t.setAi(() => ({ ...sure, items: [sure.items[0], { ...sure.items[1], result: (m++ % 2) ? '正確' : '需修正' }] }));
    await doQuiz(t, S2, exp, true);
    const r2 = await t.upload(S2, exp.expId, exp.steps[3].id);
    expect(r2.ai.published).toBe(false);
    const g2 = await t.ok(TEACHER, 'getUpload', { uploadId: r2.photo.rounds[0].uploadId });
    expect(g2.ai.reasons.join()).toContain('結果不同');
    expect(g2.ai.score).toBe(2);   // 取分數較低（較保守）的那次

    // 額度只剩一次
    t.setAi(() => sure);
    await t.ok(OWNER, 'saveAiSettings', { model: 'claude-sonnet-5-5', dailyLimit: 5, threshold: 0.6 });
    const before = t.ai.calls.length;
    const s3 = await t.ok(TEACHER, 'trialGrade', { content: photoStep({ gradingMode: 'ai' }).content, images: [{ mime: 'image/jpeg', data: 'AAAA' }] });
    expect(t.ai.calls.length - before).toBe(1);
    expect(s3.reasons.join()).toContain('只剩一次');
    expect(s3.review).toBe(true);
  });

  it('主＋副模型交叉比對：一致可發佈、不一致轉老師並附副模型結果；副模型格式檢查', async () => {
    const t = await setup();
    t.ai.client.hasGemini = true;
    expect(await t.err(OWNER, 'saveAiSettings', { model: 'claude-sonnet-5-5', model2: 'claude-sonnet-5-5', dailyLimit: 200, threshold: 0.6 })).toContain('不同');
    expect(await t.err(OWNER, 'saveAiSettings', { model: 'claude-sonnet-5-5', model2: 'gpt-4', dailyLimit: 200, threshold: 0.6 })).toContain('副模型');
    const s = await t.ok(OWNER, 'saveAiSettings', { model: 'claude-sonnet-5-5', model2: 'gemini-3.5-flash', dailyLimit: 200, threshold: 0.6 });
    expect(s).toMatchObject({ model: 'claude-sonnet-5-5', model2: 'gemini-3.5-flash', hasKey2: true });
    const content = photoStep({ gradingMode: 'ai' }).content, images = [{ mime: 'image/jpeg', data: 'AAAA' }];

    // 一致 → 可直接發佈；兩個模型各呼叫一次
    t.setAi(() => sure);
    const before = t.ai.calls.length;
    const a = await t.ok(TEACHER, 'trialGrade', { content, images });
    expect(t.ai.calls.slice(before).map((b: any) => b.model).sort()).toEqual(['claude-sonnet-5-5', 'gemini-3.5-flash']);
    expect(a).toMatchObject({ review: false, model: 'claude-sonnet-5-5', check: { kind: 'cross', agree: true } });
    expect(a.check.other.model).toBe('gemini-3.5-flash');

    // 副模型說全對、主模型抓到錯 → 分數以主模型為準、轉老師、原因列出副模型的判斷
    t.setAi(b => (/gemini/.test(b.model) ? { ...sure, items: sure.items.map(x => ({ ...x, result: '正確' })) } : sure));
    const b = await t.ok(TEACHER, 'trialGrade', { content, images });
    expect(b.score).toBe(2);
    expect(b.review).toBe(true);
    expect(b.reasons.join()).toContain('兩個模型批改的結果不同（gemini-3.5-flash：正確、正確）');
    expect(b.check.other.score).toBe(4);
  });

  it('備援：一個模型失敗 → 另一個模型再批一次比對（一致仍可發佈）；兩個都失敗 → 錯誤列出兩邊原因', async () => {
    const t = await setup();
    t.ai.client.hasGemini = true;
    await t.ok(OWNER, 'saveAiSettings', { model: 'claude-sonnet-5-5', model2: 'gemini-3.5-flash', dailyLimit: 200, threshold: 0.6 });
    const content = photoStep({ gradingMode: 'ai' }).content, images = [{ mime: 'image/jpeg', data: 'AAAA' }];

    // Claude 額度用完 → Gemini 批兩次
    t.setAi(b => (/claude/.test(b.model) ? new Error('Claude 額度已用完，請到 Claude Console 加值') : sure));
    const before = t.ai.calls.length;
    const a = await t.ok(TEACHER, 'trialGrade', { content, images });
    expect(t.ai.calls.slice(before).map((b: any) => b.model)).toEqual(['claude-sonnet-5-5', 'gemini-3.5-flash', 'gemini-3.5-flash']);
    expect(a).toMatchObject({ review: false, model: 'gemini-3.5-flash', check: { kind: 'same', agree: true } });
    expect(a.check.note).toContain('claude-sonnet-5-5 批改失敗（Claude 額度已用完');
    expect((await t.ok(OWNER, 'getAiSettings')).usage.dayCalls).toBe(3);

    // 兩個都失敗
    t.setAi(b => new Error(/claude/.test(b.model) ? '甲錯' : '乙錯'));
    const e = await t.err(TEACHER, 'trialGrade', { content, images });
    expect(e).toContain('claude-sonnet-5-5：甲錯');
    expect(e).toContain('gemini-3.5-flash：乙錯');

    // 沒有 Gemini 金鑰 → 只用 Claude 批兩次
    t.ai.client.hasGemini = false;
    t.setAi(() => sure);
    const n = t.ai.calls.length;
    const c = await t.ok(TEACHER, 'trialGrade', { content, images });
    expect(t.ai.calls.slice(n).map((b: any) => b.model)).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5-5']);
    expect(c.check.kind).toBe('same');
  });

  it('數字比對工具', () => {
    expect(summaryNumbers('水 26、28.5 ℃，第 3 格')).toEqual([26, 28.5, 3]);
    expect(numbersAgreement([1, 2, 3], [3, 2, 1])).toBe(1);
    expect(numbersAgreement([1, 1, 2], [1, 2, 2])).toBeCloseTo(2 / 3);
    expect(numbersAgreement([], [])).toBe(1);
    expect(numbersAgreement([1, 2], [5])).toBe(1);   // 數字太少不比
  });
});
