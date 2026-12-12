// 老師端 API 流程：綁定確認、分組、本節課、進度、題目分析、課堂派題、組卷、練習開關、成績、光譜、設定、升年級、畢業彙總
import { beforeAll, describe, expect, it } from 'vitest';
import { DOMAIN, TEACHER, hasData, setup } from './harness.ts';

const S = (n: number) => 's' + n + '@' + DOMAIN;

describe.skipIf(!hasData)('老師端 API（真實題庫）', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await setup(); }, 120_000);

  it('學生不能用老師功能', async () => {
    await t.ok(S(1), 'bind', { cls: '303', seat: '1' });
    expect(await t.err(S(1), 'dashboard')).toMatch(/只有老師/);
  });

  it('名單：預排組別 → 確認綁定時自動分組；一次確認全部；退回', async () => {
    await t.ok(TEACHER, 'saveRoster', { list: [{ cls: '303', seat: '1', name: undefined, note: '', elite: '', eighth: false, prefGroup: '1', prefRole: '組長' }] });
    let r = await t.ok(TEACHER, 'teacherRoster', { view: '原班|303' });
    expect(r.pending.map((p: any) => p.email)).toEqual([S(1)]);
    await t.ok(TEACHER, 'approve', { cls: '303', seat: '1', ok: true });
    const me = (await t.ok(S(1), 'init')).me.student;
    expect(me.group).toBe('1');
    expect(me.role).toBe('組長');

    for (const [n, seat] of [[2, '2'], [3, '3'], [4, '4']] as const) await t.ok(S(n), 'bind', { cls: '303', seat });
    await t.ok(TEACHER, 'approve', { cls: '303', seat: '4', ok: false });
    expect((await t.ok(TEACHER, 'approveAll')).count).toBe(2);
    expect((await t.ok(S(4), 'init')).bind).toBeTruthy();   // 被退回：重新選座號
    r = await t.ok(TEACHER, 'teacherRoster', { view: '原班|303' });
    expect(r.students.filter((x: any) => x.email).length).toBe(3);

    const k2 = await t.rosterId('303', '2');
    await t.ok(TEACHER, 'setStudentGroup', { key: k2, scene: '原班', cls: '303', group: '1', role: '組員' });
    await t.ok(S(3), 'setGroup', { group: '2', role: '組長' });
    expect((await t.ok(S(1), 'group')).members.map((m: any) => m.name).length).toBe(2);
  });

  it('本節課：切第八節只影響名冊有標第八節的學生', async () => {
    await t.ok(TEACHER, 'saveRoster', { list: [{ cls: '303', seat: '3', name: undefined, note: '', elite: '', eighth: true }] });
    await t.ok(TEACHER, 'setSlot', { cls: '303', slot: '第八節' });
    expect((await t.ok(S(3), 'init')).me.student.scene).toBe('第八節');
    expect((await t.ok(S(1), 'init')).me.student.scene).toBe('原班');
    expect((await t.ok(TEACHER, 'dashboard', {})).view).toBe('第八節|303');   // 預設看正在上課的第八節
    await t.ok(TEACHER, 'setSlot', { cls: '303', slot: '原班' });
    expect((await t.ok(S(3), 'init')).me.student.scene).toBe('原班');
  });

  it('組卷、練習中／挑戰中', async () => {
    const b = await t.ok(TEACHER, 'buildPapers', { unit: '0401' });
    expect(b.built).toBe(5);
    expect((await t.ok(TEACHER, 'buildPapers', { unit: '0401' })).kept).toBe(5);
    expect((await t.ok(TEACHER, 'rebuildPaper', { unit: '0401', stage: 'L1' })).length).toBe(10);
    await t.ok(TEACHER, 'setPrepMode', { cls: '303', unit: '0401', stage: 'L3', mode: '練習中' });
    const p = await t.ok(S(1), 'start', { unit: '0401', stage: 'L3' });   // 還沒解鎖也可以練習
    expect(p.kind).toBe('prep');
    const r = await t.ok(S(1), 'submit', { attemptId: p.attemptId, answers: await t.answersFor(p.attemptId, true) });
    expect(r.status).toBe('未解鎖');   // 練習期不改過關狀態
    await t.ok(TEACHER, 'setPrepMode', { cls: '全部', unit: '0401', mode: '挑戰中' });
    expect(await t.err(S(1), 'start', { unit: '0401', stage: 'L3' })).toMatch(/未解鎖/);
  });

  it('闖關進度、待共學、老師確認共學、題目分析、個別學生', async () => {
    await t.play(S(1), '0401', 'L1', true);
    await t.play(S(2), '0401', 'L1', true);
    await t.play(S(2), '0401', 'L2', false);
    await t.play(S(2), '0401', 'L2', false);
    const d = await t.ok(TEACHER, 'dashboard', { view: '原班|303', unit: '0401' });
    expect(d.progress.length).toBe(3);
    expect(d.stageSummary[0].passed).toBe(2);
    expect(d.papers.every((p: any) => p.exists)).toBe(true);
    expect(d.pendingCoop).toEqual([expect.objectContaining({ stage: 'L2', names: [expect.any(String)], confirmers: [] })]);
    expect(d.items.length).toBeGreaterThan(0);
    const u = await t.ok(TEACHER, 'teacherCoop', { gk: d.pendingCoop[0].gk, unit: '0401', stage: 'L2' });
    expect(u.count).toBe(1);

    const it = await t.ok(TEACHER, 'teacherItem', { qid: d.items[0].qid, view: '原班|303' });
    expect(it.total).toBeGreaterThan(0);
    expect(it.stillWrong.length).toBeGreaterThan(0);
    const st = await t.ok(TEACHER, 'teacherStudent', { key: await t.rosterId('303', '2') });
    expect(st.attempts.length).toBe(3);
  });

  it('課堂派題：派給全班 → 學生作答 → 即時結果 → 結束', async () => {
    const q = (await t.ok(TEACHER, 'dashboard', { view: '原班|303', unit: '0402' })).unit;
    expect(q).toBe('0402');
    const qid = Object.values(t.bank).find(x => x.unit === '0402' && x.form === 'single' && x.options.length === 4)!.id;
    const v = await t.ok(TEACHER, 'teacherVariant', { qid });
    expect(v.qid).not.toBe(qid);
    const live = await t.ok(TEACHER, 'teacherPush', { unit: '0402', qid, target: '全班', view: '原班|303' });
    expect(live.total).toBe(3);
    const init = await t.ok(S(1), 'init');
    expect(init.live.liveId).toBe(live.liveId);
    const view = await t.ok(S(1), 'liveStart');
    expect(view.options.length).toBe(4);
    const r = await t.ok(S(1), 'liveSubmit', { liveId: live.liveId, answer: t.bank[qid].answer });
    expect(r.ok).toBe(true);
    expect(await t.err(S(1), 'liveSubmit', { liveId: live.liveId, answer: 'A' })).toMatch(/作答過/);
    expect(await t.ok(S(1), 'liveCheck')).toBe(null);
    const res = await t.ok(TEACHER, 'teacherLive', { id: live.liveId });
    expect(res.answered).toBe(1);
    expect(res.waiting.length).toBe(2);
    await t.ok(TEACHER, 'teacherEndLive', { id: live.liveId });
    expect(await t.ok(S(2), 'liveCheck')).toBe(null);
  });

  it('段考日期、平時成績、能力光譜、單元進度', async () => {
    expect(await t.err(TEACHER, 'setExamDates', { list: ['2027-03-01'], term: '115-1' })).toMatch(/不在/);
    expect(await t.ok(TEACHER, 'setExamDates', { list: ['2026-10-15', '2026-12-20'], term: '115-1' })).toEqual(['2026-10-15', '2026-12-20']);
    const g = await t.ok(TEACHER, 'grades', { view: '原班|303' });
    expect(g.exam).toBe(2);
    expect(g.units.map((u: any) => u.unit)).toContain('0401');
    const s1 = g.rows.find((r: any) => r.seat === '1');
    expect(s1.scores['0401']).toBeGreaterThanOrEqual(70);
    const sp = await t.ok(TEACHER, 'spectrum', { view: '原班|303' });
    expect(sp.rows.length).toBe(3);
    expect(sp.rows[0].cells.length).toBe(5);
    await t.ok(TEACHER, 'setUnitDone', { cls: '303', unit: '0402', done: true });
    const r = await t.ok(TEACHER, 'teacherRoster', { view: '原班|303' });
    expect(r.unitDone.find((x: any) => x.grade === 3).done['303']['0402']).toBe(true);
  });

  it('設定與老師名單：只有管理者能改', async () => {
    const s = await t.ok(TEACHER, 'getSettings');
    expect(s.items.find((x: any) => x.key === '每卷題數').default).toBe('10');
    await t.ok(TEACHER, 'saveSettings', { values: { '組別上限': '8', '名單學年度': '999' } });
    expect((await t.ok(TEACHER, 'getSettings')).items.find((x: any) => x.key === '名單學年度').value).not.toBe('999');
    await t.ok(TEACHER, 'addTeacher', { email: 'helper@' + DOMAIN, name: '助理' });
    expect((await t.ok('helper@' + DOMAIN, 'init')).me.isTeacher).toBe(true);
    expect(await t.err('helper@' + DOMAIN, 'saveSettings', { values: {} })).toMatch(/管理者/);
    expect(await t.err('helper@' + DOMAIN, 'newPeriod')).toMatch(/管理者/);
  });

  it('開始新的分組期間：學生要重新填組別', async () => {
    await t.ok(TEACHER, 'newPeriod');
    expect((await t.ok(S(1), 'init')).me.student.needGroup).toBe(true);
  });

  it('7/1 升年級：三年級畢業、其他班 +100；彙總畢業生後只留題目統計', async () => {
    const before = await t.ok(TEACHER, 'history', { unit: '0401' });
    expect(before.items.length).toBeGreaterThan(0);
    const n203 = (await t.db.select('roster', { cls: '203' })).length;
    const s1 = await t.rosterId('303', '1');
    t.clock.now = Date.parse('2027-07-02T02:00:00Z');
    await t.ok(TEACHER, 'getSettings');   // 第一次打開就升級
    const r = await t.db.select('roster', { graduated: '' });
    expect(r.some(x => x.id === s1)).toBe(false);
    expect(r.filter(x => x.cls === '303').length).toBe(n203);   // 原本的 203 升成 303
    expect(r.some(x => x.cls === '302')).toBe(true);
    expect(r.some(x => x.elite_class === '三菁')).toBe(true);
    await t.ok(TEACHER, 'getSettings');   // 再打開不會又升一次
    expect((await t.db.select('roster', { graduated: '' })).some(x => x.cls === '402')).toBe(false);
    expect((await t.ok(S(1), 'init')).me.student).toBe(null);   // 畢業生不能再登入

    const a = await t.ok(TEACHER, 'archiveGraduates');
    expect(a.count).toBe(3);
    expect(a.moved.quest_attempts).toBeGreaterThan(0);
    expect((await t.db.select('quest_attempts', { student_key: s1 })).length).toBe(0);
    const after = await t.ok(TEACHER, 'history', { unit: '0401' });
    expect(after.archived).toEqual([116]);
    expect(after.items.reduce((n: number, x: any) => n + x.n, 0)).toBe(before.items.reduce((n: number, x: any) => n + x.n, 0));
  });
});
