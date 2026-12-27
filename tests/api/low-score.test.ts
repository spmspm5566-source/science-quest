// 基礎概念 90 分及格；任何一關第 1 次低於 60 分就要共學，組長或老師確認後才能再作答（老師 2026-12-25）
import { beforeAll, describe, expect, it } from 'vitest';
import { DOMAIN, TEACHER, hasData, setup } from './harness.ts';

describe.skipIf(!hasData)('低於 60 分要共學、基礎概念 90 分', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const S = (n: number) => 'w' + n + '@' + DOMAIN;
  const status = async (n: number, stage: string) => (await t.ok(S(n), 'init')).units.find((u: any) => u.unit === '0401').stages.find((s: any) => s.stage === stage);

  beforeAll(async () => {
    t = await setup();
    for (const [n, role] of [[1, '組長'], [2, '組員'], [3, '組員']] as const) {
      await t.ok(S(n), 'bind', { cls: '303', seat: String(n) });
      await t.db.update('roster', { cls: '303', seat: String(n) }, { email: S(n), pending_email: null });
      await t.ok(S(n), 'setGroup', { group: '1', role });
    }
  }, 120_000);

  it('基礎概念 80 分不算過、90 分過關；其他關仍是 80 分', async () => {
    const a = await t.play(S(1), '0401', 'L1', 8);
    expect(a).toMatchObject({ score: 80, pass: 90, passed: false, status: '可再作答' });
    expect(await t.play(S(1), '0401', 'L1', 9)).toMatchObject({ score: 90, passed: true, status: '已過關' });
    expect(await t.play(S(1), '0401', 'L2', 8)).toMatchObject({ score: 80, pass: 80, passed: true, status: '已過關' });
  });

  it('第 1 次 50 分 → 待共學、不能再作答 → 組長確認後可以；再低於 60 又要共學 → 老師確認', async () => {
    const r = await t.play(S(2), '0401', 'L1', 5);
    expect(r).toMatchObject({ score: 50, status: '待共學' });
    expect(r.message).toMatch(/低於 60 分/);
    expect(await t.err(S(2), 'start', { unit: '0401', stage: 'L1' })).toMatch(/共學/);
    expect(await t.err(S(2), 'coopDone', { unit: '0401', stage: 'L1' })).toBeTruthy();   // 自己不能替自己確認
    expect((await t.ok(S(1), 'coopDone', { unit: '0401', stage: 'L1' })).count).toBe(1);
    expect((await status(2, 'L1')).status).toBe('可再作答');
    expect((await t.play(S(2), '0401', 'L1', 3)).status).toBe('待共學');
    const d = await t.ok(TEACHER, 'dashboard', { view: '原班|303', unit: '0401' });
    expect((await t.ok(TEACHER, 'teacherCoop', { gk: d.pendingCoop[0].gk, unit: '0401', stage: 'L1' })).count).toBe(1);
    expect((await status(2, 'L1')).status).toBe('可再作答');
  });

  it('第八節低於 60 分也要鎖住，沒有組別→老師後台逐人確認；60 分以上沒過照舊可再作答', async () => {
    const [r] = await t.db.select('roster', { cls: '303', seat: '4' });
    await t.db.update('roster', { id: r.id }, { email: S(4), pending_email: null, eighth: true });
    await t.ok(TEACHER, 'setSlot', { cls: '303', slot: '第八節' });
    try {
      expect((await t.ok(S(4), 'init')).me.student.scene).toBe('第八節');
      const x = await t.play(S(4), '0401', 'L1', 5);
      expect(x).toMatchObject({ score: 50, status: '待共學' });
      expect(x.message).toMatch(/老師確認/);
      expect(await status(4, 'L1')).toMatchObject({ status: '待共學', coopLow: true });
      expect(await t.err(S(4), 'start', { unit: '0401', stage: 'L1' })).toMatch(/老師確認/);   // 「第八節可跳過待共學」不能跳過低分
      const d = await t.ok(TEACHER, 'dashboard', { view: '第八節|303', unit: '0401' });
      const p = d.pendingCoop.find((y: any) => y.names.includes(r.name));
      expect((await t.ok(TEACHER, 'teacherCoop', { gk: p.gk, unit: '0401', stage: 'L1', view: d.view })).names).toEqual([r.name]);
      expect(await t.err(TEACHER, 'teacherCoop', { gk: p.gk, unit: '0401', stage: 'L1', view: d.view })).toMatch(/不需要/);
      for (let i = 0; i < 2; i++) expect((await t.play(S(4), '0401', 'L1', 7)).status).toBe('可再作答');
    } finally { await t.ok(TEACHER, 'setSlot', { cls: '303', slot: '原班' }); }
  });

  it('疑義算對後從 50 變 60 分：第 1 次不再需要共學', async () => {
    const p = await t.ok(S(3), 'start', { unit: '0401', stage: 'L1' });
    const good = await t.answersFor(p.attemptId, true), bad = await t.answersFor(p.attemptId, false);
    const filled = (id: string) => Number(!(Array.isArray(bad[id]) && !(bad[id] as unknown[]).length));
    const ids = Object.keys(good).sort((a, b) => filled(a) - filled(b));
    const r = await t.ok(S(3), 'submit', { attemptId: p.attemptId, answers: Object.fromEntries(ids.map((id, i) => [id, i < 5 ? good[id] : bad[id]])), mode: '獨立完成' });
    expect(r.status).toBe('待共學');
    await t.ok(S(3), 'dispute', { attemptId: r.attemptId, qid: ids[9], reason: '意思一樣' });
    const d = (await t.ok(TEACHER, 'teacherDisputes', {})).list[0];
    await t.ok(TEACHER, 'decideDispute', { id: d.id, accept: true });
    expect((await status(3, 'L1')).status).toBe('可再作答');
  });
});
