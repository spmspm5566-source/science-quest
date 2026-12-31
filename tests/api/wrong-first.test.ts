// 錯題優先：不限日期、答對 1 題減輕、連對 2 題取消（老師 2026-12-31）
import { beforeAll, describe, expect, it } from 'vitest';
import { DOMAIN, TEACHER, hasData, setup } from './harness.ts';

describe.skipIf(!hasData)('錯題優先', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const A = 'w1@' + DOMAIN, DAY = 86400_000;
  const st = async () => (await t.ok(A, 'init')).units.find((u: any) => u.unit === '0401').stages.find((s: any) => s.stage === 'L1');
  const dets = async () => t.db.select('attempt_items', { unit: '0401', stage: 'L1' }, { order: [['id', 'asc']] });
  let wrong = '';
  beforeAll(async () => {
    t = await setup();
    await t.ok(A, 'bind', { cls: '303', seat: '1' }); await t.ok(TEACHER, 'approveAll'); await t.ok(A, 'setGroup', { group: '1', role: '組長' });
    expect((await t.play(A, '0401', 'L1', 9)).status).toBe('已過關');
    wrong = (await dets()).find(d => !d.is_correct)!.question_id;
  }, 120_000);

  it('沒設定考試日期、過了 40 天，錯題還在；重複練習會優先出', async () => {
    t.clock.now += 40 * DAY;
    expect(await st()).toMatchObject({ wrongCount: 1, wrongLight: 0 });
    for (let i = 0; i < 4; i++) {
      const p = await t.ok(A, 'start', { unit: '0401', stage: 'L1' });
      expect(p.kind).toBe('practice');
      const [act] = await t.db.select('active_attempts', { id: p.attemptId });
      expect(act.question_ids).toContain(wrong);
      await t.db.delete('active_attempts', { id: p.attemptId });
    }
  });

  it('綜合複習也會先放錯題；錯題加強全部答對後，連對 2 題就移除', async () => {
    const r = await t.ok(A, 'review', { units: ['0401'], stage: 'L1', n: 5 });
    const [act] = await t.db.select('active_attempts', { id: r.attemptId });
    expect(act.question_ids).toContain(wrong);
    await t.db.delete('active_attempts', { id: r.attemptId });
    await t.play(A, '0401', 'L1', true, { kind: 'wrong' });
    expect(await st()).toMatchObject({ wrongCount: 0, wrongLight: 0 });
    expect(await t.err(A, 'start', { unit: '0401', stage: 'L1', kind: 'wrong' })).toMatch(/沒有需要加強的錯題/);
  });

  it('又答錯會重新列入；設定頁不再有考期天數和複習考日期', async () => {
    await t.play(A, '0401', 'L1', false);
    expect((await st()).wrongCount).toBeGreaterThan(5);
    const keys = (await t.ok(TEACHER, 'getSettings')).items.map((x: any) => x.key);
    expect(keys).toContain('段考日期'); expect(keys).not.toContain('複習考日期'); expect(keys).not.toContain('段考加權期');
  });
});
