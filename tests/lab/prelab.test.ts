// 課前檢核步驟（prelab.ts）：考卷不含正解且會打亂、全對才通過、錯題提示、填空 AI 補判、
// 分組（闖關系統分組／自選／老師改）、整組通過才解鎖、缺席與老師核可、解鎖後換組、開放前先做、監看頁
import { describe, expect, it, vi } from 'vitest';
import { S1, S2, TEACHER, setup } from './harness.ts';

vi.setConfig({ testTimeout: 30_000 });

type T = Awaited<ReturnType<typeof setup>>;

/** 範本 heat51（注意事項→課前檢核→數據…）開放給 810 */
async function ready(patch: Record<string, unknown> = {}, typed = false) {
  const t = await setup();
  const id = await t.ok(TEACHER, 'fromTemplate', { id: 'heat51' });
  const e0 = await t.ok(TEACHER, 'getExpT', { expId: id });
  // typed＝改成舊的打字填空（正式站舊實驗還有）
  if (typed) for (const q of e0.steps[1].content.questions) if (q.kind === 'fill') { q.accepts = q.stem.includes('操縱') ? ['物質種類', '液體種類'] : ['溫度', '上升溫度']; delete q.options; delete q.answer; }
  await t.ok(TEACHER, 'saveExp', { exp: { ...e0, classes: ['810'], status: 'open', ...patch } });
  const e = await t.ok(TEACHER, 'getExpT', { expId: id });
  const [info, pre, data] = e.steps;
  expect(pre.type).toBe('prelab');
  const roster = await t.db.select('roster', { org_id: t.orgId });
  const keyOf = (name: string) => String(roster.find(r => r.name === name)!.id);
  return { t, e, id, info, pre, data, keyOf };
}

/** 全對的作答 */
const correct = (pre: any) => Object.fromEntries(pre.content.questions.map((q: any) => [q.id,
  q.options ? q.answer : q.kind === 'fill' ? q.accepts[0] : q.items.map((o: any) => o.id)]));

/** 學生（email 或老師以學生身分 as）做完注意事項 */
const begin = (t: T, who: { email: string; as?: string }, x: { id: string; info: any }) => t.ok(who.email, 'completeInfo', { expId: x.id, stepId: x.info.id }, who.as);
const submit = (t: T, who: { email: string; as?: string }, x: { id: string; pre: any }, answers: any) => t.ok(who.email, 'prelabSubmit', { expId: x.id, stepId: x.pre.id, answers }, who.as);
const s1 = { email: S1 }, s2 = { email: S2 };

describe('課前檢核', () => {
  it('考卷不含正解、依作答次數打亂；要先看完注意事項；全對才通過，錯題附提示', async () => {
    const x = await ready();
    const { t, id, pre } = x;
    const g0 = await t.ok(S1, 'getExp', { expId: id });
    const st = g0.steps[1];
    expect(JSON.stringify(st)).not.toContain('accepts');
    expect(JSON.stringify(st)).not.toContain('"answer"');
    expect(JSON.stringify(st)).not.toContain('看看實驗名稱');   // 提示答錯才給
    expect(st.prelab.paper).toHaveLength(7);
    const order = st.prelab.paper.find((q: any) => q.kind === 'order');
    expect(order.items.map((o: any) => o.id)).not.toEqual(pre.content.questions[4].items.map((o: any) => o.id));   // 排序題不會剛好是正確順序
    expect(await t.err(S1, 'prelabSubmit', { expId: id, stepId: pre.id, answers: correct(pre) })).toContain('請先完成「實驗注意事項」');
    await begin(t, s1, x);
    expect(await t.err(S1, 'prelabSubmit', { expId: id, stepId: pre.id, answers: {} })).toContain('還有第 1、2、3、4、5、6、7 題沒作答');
    // 填空給選項點選；第一題、填空選錯
    expect(st.prelab.paper.filter((q: any) => q.kind === 'fill').map((q: any) => q.options.length)).toEqual([3, 3]);
    const bad = { ...correct(pre), [pre.content.questions[0].id]: 1, [pre.content.questions[1].id]: 1 };
    const r1 = await submit(t, s1, x, bad);
    expect(r1.prelab).toMatchObject({ tries: 1, passed: false, wrong: [pre.content.questions[0].id, pre.content.questions[1].id] });
    expect(r1.prelab.hints[pre.content.questions[0].id]).toContain('實驗名稱');
    expect(r1.prelab.last[pre.content.questions[0].id]).toBe(1);
    expect(r1.prelab.paper.map((q: any) => q.id)).not.toEqual(st.prelab.paper.map((q: any) => q.id));   // 重答時重新打亂
    // 排序錯也算錯
    const r2 = await submit(t, s1, x, { ...correct(pre), [pre.content.questions[4].id]: [...correct(pre)[pre.content.questions[4].id]].reverse() });
    expect(r2.prelab.wrong).toEqual([pre.content.questions[4].id]);
    // 舊頁面送來文字（還沒重新整理）→ 當作沒作答，不會誤判
    expect(await t.err(S1, 'prelabSubmit', { expId: id, stepId: pre.id, answers: { ...correct(pre), [pre.content.questions[1].id]: '物質種類' } })).toContain('題沒作答');
    const r3 = await submit(t, s1, x, correct(pre));
    expect(t.ai.calls).toHaveLength(0);   // 點選不用 AI 判斷
    expect(r3.prelab).toMatchObject({ tries: 3, passed: true, wrong: [] });
    expect(r3.group).toMatchObject({ group: '', canChoose: true });   // 還沒有組別：不能解鎖
    expect(r3.doneStepIds).not.toContain(pre.id);
  });

  it('舊的打字填空照舊可用：忽略空白，比不到可接受答案就問 AI，結果記住不重問；AI 判錯就是錯', async () => {
    const x = await ready({}, true);
    const { t, pre } = x;
    await begin(t, s1, x);
    const [q2, q4] = [pre.content.questions[1], pre.content.questions[3]];
    t.setAi(b => {
      const text = b.messages[0].content.at(-1).text;
      return { results: [{ no: 1, ok: text.includes('學生答案：液體的種類不同') }, { no: 2, ok: false }] };
    });
    const r1 = await submit(t, s1, x, { ...correct(pre), [q2.id]: '液體的種類不同', [q4.id]: '時間' });
    expect(r1.prelab.wrong).toEqual([q4.id]);
    expect(t.ai.calls).toHaveLength(1);
    expect(t.ai.calls[0].messages[0].content.at(-1).text).toContain('可接受答案：物質種類／液體種類');
    const r2 = await submit(t, s1, x, { ...correct(pre), [q2.id]: '液體的種類不同', [q4.id]: ' 上升 溫度 ' });
    expect(r2.prelab.passed).toBe(true);
    expect(t.ai.calls).toHaveLength(1);   // 同樣的答案用記住的結果
  });

  it('分組：沒有闖關分組就自選；整組通過才解鎖，先通過的人看得到組員狀況，等到全組通過', async () => {
    const x = await ready();
    const { t, id, pre, data } = x;
    await begin(t, s1, x); await begin(t, s2, x);
    expect(await t.err(S1, 'prelabGroup', { expId: id, group: 99 })).toContain('第 1～8 組');
    const g1 = await t.ok(S1, 'prelabGroup', { expId: id, group: 3 });
    expect(g1.group).toMatchObject({ group: '3', source: 'self', canChoose: true, members: [{ name: '陳小明', me: true, passed: false, absent: false }] });
    await t.ok(S2, 'prelabGroup', { expId: id, group: 3 });
    const r1 = await submit(t, s1, x, correct(pre));
    expect(r1.group.unlocked).toBe(false);
    expect(r1.group.members).toEqual([{ name: '陳小明', seat: '1', me: true, passed: true, absent: false }, { name: '林小華', seat: '2', me: false, passed: false, absent: false }]);
    expect(await t.err(S1, 'saveData', { expId: id, stepId: data.id, values: [] })).toContain('全組通過「課前檢核」後才能開始實驗');
    const r2 = await submit(t, s2, x, correct(pre));
    expect(r2.group.unlocked).toBe(true);
    expect(r2.doneStepIds).toContain(pre.id);
    // S1 在等待畫面輪詢 → 解鎖
    const st = await t.ok(S1, 'prelabStatus', { expId: id });
    expect(st.doneStepIds).toContain(pre.id);
    expect(st.group).toMatchObject({ unlocked: true, canChoose: false });
    expect(await t.err(S1, 'prelabGroup', { expId: id, group: 4 })).toContain('已經開始實驗');
    await t.ok(S1, 'saveData', { expId: id, stepId: data.id, values: [] });
  });

  it('闖關系統本期原班分組優先，學生不能自己改；老師可以改組', async () => {
    const x = await ready();
    const { t, id, keyOf } = x;
    await t.db.insert('settings', [{ org_id: t.orgId, key: '目前分組期間', value: '2' }]);
    await t.db.insert('groups', [
      { org_id: t.orgId, period: '1', scene: '原班', cls: '810', student_key: keyOf('陳小明'), group_no: '1', role: '組長' },   // 舊期間不算
      { org_id: t.orgId, period: '2', scene: '原班', cls: '810', student_key: keyOf('陳小明'), group_no: '5', role: '組長' },
      { org_id: t.orgId, period: '2', scene: '原班', cls: '810', student_key: keyOf('林小華'), group_no: '5', role: '組員' },
    ]);
    await begin(t, s1, x);
    const g = await t.ok(S1, 'prelabStatus', { expId: id });
    expect(g.group).toMatchObject({ group: '5', source: 'quest', canChoose: false });
    expect(g.group.members.map((m: any) => m.name)).toEqual(['陳小明', '林小華']);
    expect(await t.err(S1, 'prelabGroup', { expId: id, group: 2 })).toContain('老師分的');
    await t.ok(TEACHER, 'prelabSetMember', { expId: id, key: keyOf('林小華'), group: '6' });
    expect((await t.ok(S1, 'prelabStatus', { expId: id })).group.members.map((m: any) => m.name)).toEqual(['陳小明']);
    await t.ok(TEACHER, 'prelabSetMember', { expId: id, key: keyOf('林小華'), group: '' });   // 回到闖關分組
    expect((await t.ok(S1, 'prelabStatus', { expId: id })).group.members).toHaveLength(2);
  });

  it('老師標缺席就不算；老師核可（學生端一樣只看到通過）；監看頁：重答次數提醒、每題答錯人數', async () => {
    const x = await ready();
    const { t, id, pre, keyOf } = x;
    const may = { email: TEACHER, as: keyOf('張小美') };
    for (const w of [s1, s2, may]) { await begin(t, w, x); await t.ok(w.email, 'prelabGroup', { expId: id, group: 1 }, w.as); }
    await submit(t, s1, x, correct(pre));
    const wrong = { ...correct(pre), [pre.content.questions[3].id]: 2 };
    for (let i = 0; i < 3; i++) await submit(t, may, x, wrong);
    let b = await t.ok(TEACHER, 'prelabBoard', { expId: id });
    expect(b.groups).toHaveLength(1);
    expect(b.groups[0]).toMatchObject({ cls: '810', group: '1', unlocked: false });
    expect(b.groups[0].members.map((m: any) => [m.name, m.passed, m.tries, m.alert])).toEqual([['陳小明', true, 1, false], ['林小華', false, 0, false], ['張小美', false, 3, true]]);
    expect(b.questions[3]).toMatchObject({ wrongStudents: 1, wrongTotal: 3 });
    expect(await t.err(S1, 'prelabBoard', { expId: id })).toContain('只有老師');
    // 林小華請假 → 缺席；張小美老師核可 → 整組解鎖
    await t.ok(TEACHER, 'prelabSetMember', { expId: id, key: keyOf('林小華'), absent: true });
    expect((await t.ok(S1, 'prelabStatus', { expId: id })).group.unlocked).toBe(false);
    await t.ok(TEACHER, 'prelabSetMember', { expId: id, key: keyOf('張小美'), approve: true });
    const st = await t.ok(S1, 'prelabStatus', { expId: id });
    expect(st.group.unlocked).toBe(true);
    expect(st.group.members.find((m: any) => m.name === '張小美')).toEqual({ name: '張小美', seat: '3', me: false, passed: true, absent: false });
    expect(st.doneStepIds).toContain(pre.id);
    expect((await t.ok(TEACHER, 'prelabStatus', { expId: id }, keyOf('張小美'))).doneStepIds).toContain(pre.id);
    b = await t.ok(TEACHER, 'prelabBoard', { expId: id });
    expect(b.groups[0].members.find((m: any) => m.name === '張小美')).toMatchObject({ approved: true, passedAuto: false, passed: true, alert: false });
    expect(b.groups[0].members.find((m: any) => m.name === '林小華')).toMatchObject({ absent: true, alert: false });
  });

  it('解鎖後才換進來的同學：組不會重新鎖住，但他自己要通過才能進', async () => {
    const x = await ready();
    const { t, id, pre, data, keyOf } = x;
    const may = { email: TEACHER, as: keyOf('張小美') };
    for (const w of [s1, s2]) { await begin(t, w, x); await t.ok(w.email, 'prelabGroup', { expId: id, group: 1 }); await submit(t, w, x, correct(pre)); }
    await t.ok(S1, 'prelabStatus', { expId: id });
    await t.ok(TEACHER, 'prelabSetMember', { expId: id, key: keyOf('張小美'), group: '1' });
    expect((await t.ok(S1, 'prelabStatus', { expId: id })).group.unlocked).toBe(true);
    await t.ok(S1, 'saveData', { expId: id, stepId: data.id, values: [] });
    await begin(t, may, x);
    expect((await t.ok(TEACHER, 'prelabStatus', { expId: id }, may.as)).doneStepIds).not.toContain(pre.id);
    const r = await submit(t, may, x, correct(pre));
    expect(r.doneStepIds).toContain(pre.id);
  });

  it('自由切換模式也鎖住課前檢核後面的步驟；開放時間前可以先做注意事項與課前檢核', async () => {
    const x = await ready({ unlockMode: 'free', openFrom: '2026-12-22T08:00' });
    const { t, id, pre, data } = x;
    const list = await t.ok(S1, 'myExps');
    expect(list[0]).toMatchObject({ open: false, preOnly: true, openFrom: '2026-12-22T08:00' });
    const g = await t.ok(S1, 'getExp', { expId: id });
    expect(g).toMatchObject({ open: false, openFrom: '2026-12-22T08:00' });
    await begin(t, s1, x);
    await t.ok(S1, 'prelabGroup', { expId: id, group: 2 });
    const r = await submit(t, s1, x, correct(pre));
    expect(r.doneStepIds).toContain(pre.id);   // 這組只有他一人
    expect(await t.err(S1, 'saveData', { expId: id, stepId: data.id, values: [] })).toContain('實驗還沒開始（2026-12-22 08:00 開放）');
    t.clock.now = Date.parse('2026-12-22T00:30:00Z');   // 台灣 08:30
    await t.ok(S1, 'saveData', { expId: id, stepId: data.id, values: [] });
    // 自由切換、還沒通過的同學一樣被擋
    expect(await t.err(S2, 'saveData', { expId: id, stepId: data.id, values: [] })).toContain('全組通過「課前檢核」');
  });

  it('編輯器：題型驗證、每個實驗只能一個課前檢核、id 穩定；AI 草稿整理成可存檔的題目', async () => {
    const x = await ready();
    const { t, e } = x;
    const save = (steps: any[]) => t.call(TEACHER, 'saveExp', { exp: { ...e, steps } });
    const withQ = (q: any) => [{ ...e.steps[1], content: { ...e.steps[1].content, questions: [q] } }];
    expect((await save(withQ({ kind: 'fill', stem: '操縱變因是＿', accepts: [' '] }))).error).toContain('至少填一個可接受的答案');
    expect((await save(withQ({ kind: 'fill', stem: '太陽＿北回歸線', options: ['直射', ' 直射'], answer: 0 }))).error).toContain('不可以重複');
    expect((await save(withQ({ kind: 'fill', stem: '太陽＿北回歸線', options: ['直射', '斜射'], answer: -1 }))).error).toContain('請選擇正確答案');
    expect((await save(withQ({ kind: 'order', stem: '排序', items: ['a', 'b'] }))).error).toContain('3～8 個項目');
    expect((await save(withQ({ kind: 'single', stem: '選', options: ['a', 'b'], answer: 5 }))).error).toContain('請選擇正確答案');
    expect((await save([e.steps[1], e.steps[1]])).error).toContain('只能有一個');
    await t.ok(TEACHER, 'saveExp', { exp: e });
    const again = await t.ok(TEACHER, 'getExpT', { expId: e.expId });
    expect(again.steps[1].content.questions.map((q: any) => q.id)).toEqual(e.steps[1].content.questions.map((q: any) => q.id));
    expect(again.steps[1].content.questions[4].items.map((o: any) => o.id)).toEqual(e.steps[1].content.questions[4].items.map((o: any) => o.id));
    // AI 草稿：逐題照編輯器目前的題型出；老師把填空改成單選，重出就是單選
    const blank = { options: [], answer: 0, items: [], hint: '' };
    const single = { ...blank, kind: 'single', options: ['甲', '乙', '丙'], answer: 2 };
    const fill = { ...blank, kind: 'fill', options: ['物質種類', '液體質量'], answer: 1 };
    const order = { ...blank, kind: 'order', items: ['一', '二', '三'] };
    const layout = [{ kind: 'single', stem: '目的？' }, { kind: 'single', stem: '操縱變因是＿', options: ['', ''], answer: -1 }, { kind: 'fill', stem: '' }, { kind: 'order', stem: '排序' }];
    const exp = { ...e, steps: [e.steps[0], { ...e.steps[1], content: { ...e.steps[1].content, questions: layout } }, ...e.steps.slice(2)] };
    t.setAi(() => ({ questions: [{ no: 4, stem: '排序', ...order }, { no: 1, stem: '目的？', ...single }, { no: 2, stem: '操縱變因是什麼？', ...single }, { no: 3, stem: '每隔＿秒', ...fill }] }));
    const qs = await t.ok(TEACHER, 'prelabDraft', { exp });
    expect(qs.map((q: any) => q.kind)).toEqual(['single', 'single', 'fill', 'order']);
    expect(qs[1]).toMatchObject({ stem: '操縱變因是什麼？', answer: 2 });
    expect(qs[2]).toMatchObject({ options: ['物質種類', '液體質量'], answer: 1 });
    expect(qs[3].items.map((o: any) => o.text)).toEqual(['一', '二', '三']);
    expect(qs.some((q: any) => q.kept)).toBe(false);
    const asked = t.ai.calls.at(-1)!.messages[0].content.at(-1).text;
    expect(asked).toContain('數據紀錄表：X 軸「加熱時間（秒）」');
    expect(asked).toContain('第 2 題｜題型：single 單選｜目前題目：操縱變因是＿');
    // AI 某題硬出填空、某題漏出：那幾題保留老師原本的，其他照用；全部不對才報錯
    t.setAi(() => ({ questions: [{ no: 1, stem: '新目的？', ...single }, { no: 2, stem: '操縱變因是＿', ...fill }, { no: 3, stem: '每隔＿秒', ...fill }] }));
    const part = await t.ok(TEACHER, 'prelabDraft', { exp });
    expect(part.map((q: any) => [q.kind, !!q.kept])).toEqual([['single', false], ['single', true], ['fill', false], ['order', true]]);
    t.setAi(() => ({ questions: [{ no: 2, stem: '操縱變因是＿', ...fill }] }));
    expect(await t.err(TEACHER, 'prelabDraft', { exp })).toContain('沒有照題型出題');
  });
});
