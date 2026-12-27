// 課堂即時監看：開始 → 作答進度、卡住、連續沒過、亂猜、錯題排行、求助（同組組長處理）、全班停筆例外 → 結束存課堂紀錄
import { beforeAll, describe, expect, it } from 'vitest';
import { DOMAIN, TEACHER, hasData, setup } from './harness.ts';

describe.skipIf(!hasData)('課堂即時監看', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const S = (n: number) => 'm' + n + '@' + DOMAIN;
  const join = async (n: number, group: string, role: string) => {
    await t.ok(S(n), 'bind', { cls: '303', seat: String(n) });
    await t.db.update('roster', { cls: '303', seat: String(n) }, { email: S(n), pending_email: null });
    await t.ok(S(n), 'setGroup', { group, role });
  };
  let id = '';
  const state = () => t.ok(TEACHER, 'monitorState', { id });

  beforeAll(async () => {
    t = await setup();
    await join(1, '1', '組長');
    await join(2, '1', '組員');
    await join(3, '1', '組員');
    await join(4, '2', '組長');
  }, 120_000);

  it('開始監看：選班級與單元，學生端看得到監看', async () => {
    const home = await t.ok(TEACHER, 'monitorHome', { view: '原班|303' });
    expect(home.views.some((v: any) => v.key === '原班|303')).toBe(true);
    expect(home.views.some((v: any) => v.key === '全部')).toBe(false);
    const st = await t.ok(TEACHER, 'monitorStart', { view: '原班|303', unit: '0401' });
    id = st.id;
    expect(st.students.length).toBe(4);
    expect(st.students.every((p: any) => p.state === 'idle')).toBe(true);
    expect(st.groups.map((g: any) => g.group)).toEqual(['1', '2']);
    const c = await t.ok(S(2), 'classCheck');
    expect(c.monitor.id).toBe(id);
  });

  it('作答中：回報寫到第幾題；3 分鐘沒動 → 卡住提醒', async () => {
    const p = await t.ok(S(2), 'start', { unit: '0401', stage: 'L1' });
    let st = await state();   // 剛開卷、還沒回報 → 不算離線
    expect(st.alerts.some((a: any) => a.type === 'offline')).toBe(false);
    await t.ok(S(2), 'classCheck', { attemptId: p.attemptId, answered: 3, changed: true });
    st = await state();
    const me = st.students.find((x: any) => x.name && x.state === 'doing');
    expect(me.answered).toBe(3);
    expect(me.online).toBe(true);
    expect(st.stageDist.find((x: any) => x.stage === 'L1').doing).toBe(1);
    t.clock.now += 4 * 60_000;
    await t.ok(S(2), 'classCheck', { attemptId: p.attemptId, answered: 3 });
    st = await state();
    expect(st.alerts.some((a: any) => a.type === 'stuck' && /4 分鐘沒有作答/.test(a.text))).toBe(true);
    t.clock.now += 2 * 60_000;   // 平板沒再回報 → 離線
    st = await state();
    expect(st.alerts.some((a: any) => a.type === 'offline')).toBe(true);
    await t.ok(S(2), 'submit', { attemptId: p.attemptId, answers: { ...await t.answersFor(p.attemptId, false), ...Object.fromEntries(Object.entries(await t.answersFor(p.attemptId, true)).slice(0, 6)) }, mode: '獨立完成' });   // 60 分：可以自己再作答
  });

  it('連續沒過、交卷太快、錯題排行（作答 3 人以上）', async () => {
    await t.play(S(2), '0401', 'L1', false);   // 第 2 次沒過 → 待共學；開卷馬上交 → 疑似亂猜
    await t.play(S(1), '0401', 'L1', true);
    await t.play(S(3), '0401', 'L1', true);
    const st = await state();
    expect(st.alerts.some((a: any) => a.type === 'fail' && /第 2 次沒過/.test(a.text))).toBe(true);
    expect(st.alerts.some((a: any) => a.type === 'guess')).toBe(true);
    expect(st.ranking.length).toBeGreaterThan(0);
    expect(st.ranking.every((r: any) => r.people >= 3)).toBe(true);
    const l1 = st.stageDist.find((x: any) => x.stage === 'L1');
    expect(l1.passedNow).toBe(2);
    expect(l1.coop).toBe(1);
    expect(st.groups[0].members.find((m: any) => m.state === 'coop')).toBeTruthy();
  });

  it('求助：同組已過關的組長收得到、可以處理；別組的不行', async () => {
    await t.ok(S(2), 'classHelp');
    let st = await state();
    expect(st.alerts[0].type).toBe('help');
    const q1 = await t.ok(S(1), 'classCheck');
    expect(q1.helpQueue.length).toBe(1);
    expect((await t.ok(S(4), 'classCheck')).helpQueue.length).toBe(0);
    expect(await t.err(S(4), 'helpResolve', { id: q1.helpQueue[0].id })).toMatch(/同組/);
    await t.ok(S(1), 'helpResolve', { id: q1.helpQueue[0].id });
    st = await state();
    expect(st.alerts.some((a: any) => a.type === 'help')).toBe(false);
    expect((await t.ok(S(2), 'classCheck')).help).toBe(null);
  });

  it('全班停筆：已過關且這題最近答對的學生可以繼續', async () => {
    const st = await state();
    const qid = st.ranking[0].qid;
    await t.ok(TEACHER, 'monitorPause', { id, qid });
    const [c1, c2, c4] = await Promise.all([t.ok(S(1), 'classCheck'), t.ok(S(2), 'classCheck'), t.ok(S(4), 'classCheck')]);
    expect(c1.pause.exempt).toBe(true);    // 過關、這題答對
    expect(c2.pause.exempt).toBe(false);   // 答錯
    expect(c4.pause.exempt).toBe(false);   // 沒寫過
    const q = await t.ok(S(2), 'classPauseQ');
    expect(q.qid).toBe(qid);
    expect(q.answer).toBeUndefined();
    const item = await t.ok(TEACHER, 'teacherItem', { qid, view: '原班|303', since: st.startedAt });
    expect(item.total).toBeGreaterThanOrEqual(3);
    await t.ok(TEACHER, 'monitorPause', { id, qid: '' });
    expect((await t.ok(S(2), 'classCheck')).pause).toBe(null);
  });

  it('停筆聽講的時間不算進卡住；恢復後從原本的時間接著算', async () => {
    const qid = (await state()).ranking[0].qid;
    const p = await t.ok(S(4), 'start', { unit: '0401', stage: 'L1' });
    const beat = () => t.ok(S(4), 'classCheck', { attemptId: p.attemptId, answered: 1 });
    await t.ok(S(4), 'classCheck', { attemptId: p.attemptId, answered: 1, changed: true });
    const mine = async () => { await beat(); const st = await state(); return { idle: st.students.find((x: any) => x.state === 'doing').idle, stuck: st.alerts.some((a: any) => a.type === 'stuck') }; };
    t.clock.now += 60_000;
    await t.ok(TEACHER, 'monitorPause', { id, qid });
    t.clock.now += 5 * 60_000;
    expect(await mine()).toEqual({ idle: 1, stuck: false });
    await t.ok(TEACHER, 'monitorPause', { id, qid: '' });
    expect((await state()).pause).toBe(null);
    t.clock.now += 60_000;
    expect(await mine()).toEqual({ idle: 2, stuck: false });
    await t.ok(TEACHER, 'monitorPause', { id, qid });   // 第二次停筆也要扣
    t.clock.now += 5 * 60_000;
    await t.ok(TEACHER, 'monitorPause', { id, qid: '' });
    t.clock.now += 60_000;
    expect(await mine()).toEqual({ idle: 3, stuck: true });   // 真的 3 分鐘沒動還是要提醒
  });

  it('結束監看：存成課堂紀錄，學生端不再有監看', async () => {
    const end = await t.ok(TEACHER, 'monitorEnd', { id });
    expect(end.endedAt).toBeTruthy();
    expect(end.summary.students).toBe(4);
    expect(end.summary.passedNow).toBe(2);
    const home = await t.ok(TEACHER, 'monitorHome', { view: '原班|303' });
    expect(home.open.length).toBe(0);
    expect(home.history[0].summary.ranking.length).toBeGreaterThan(0);
    expect((await t.ok(S(2), 'classCheck')).monitor).toBe(null);
    expect(await t.err(S(2), 'classHelp')).toMatch(/沒有開啟/);
  });
});
