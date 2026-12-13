// 組長、準組長今天都沒登入（缺席）時，助教可以代按「本組共學完成」
import { beforeAll, describe, expect, it } from 'vitest';
import { DOMAIN, TEACHER, hasData, setup } from './harness.ts';

describe.skipIf(!hasData)('助教代理共學確認', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const leader = 'p10@' + DOMAIN, ta = 'p11@' + DOMAIN, kid = 'p12@' + DOMAIN;
  const join = async (email: string, seat: string, role: string) => {
    await t.ok(email, 'bind', { cls: '303', seat });
    await t.db.update('roster', { cls: '303', seat }, { email, pending_email: null });
    await t.ok(email, 'setGroup', { group: '5', role });
  };

  beforeAll(async () => {
    t = await setup();
    await join(leader, '10', '組長');
    await join(ta, '11', '助教');
    await join(kid, '12', '組員');
    for (const e of [ta, kid]) await t.play(e, '0401', 'L1', true);
    await t.play(ta, '0401', 'L2', true);
    await t.play(kid, '0401', 'L2', false);
    expect((await t.play(kid, '0401', 'L2', false)).status).toBe('待共學');
  }, 120_000);

  it('組長今天有登入 → 助教不能按', async () => {
    await t.ok(leader, 'init');
    expect((await t.ok(ta, 'init')).canCoop).toBe(false);
    expect(await t.err(ta, 'coopDone', { unit: '0401', stage: 'L2' })).toMatch(/助教也可以按/);
  });

  it('隔天組長沒登入 → 助教可以按，老師端也列出助教', async () => {
    t.clock.now += 24 * 3600_000;
    const me = await t.ok(ta, 'init');
    expect(me.canCoop).toBe(true);
    expect(me.coopTodo).toEqual([expect.objectContaining({ unit: '0401', stage: 'L2', n: 1 })]);
    const g = await t.ok(ta, 'group');
    expect(g.canCoop).toBe(true);
    expect(g.confirm['0401'].L2.me).toBe(true);
    const r = await t.ok(ta, 'coopDone', { unit: '0401', stage: 'L2' });
    expect(r.names.length).toBe(1);
  });

  it('組員不論如何都不能按；老師以學生身分開啟不算登入', async () => {
    t.clock.now += 24 * 3600_000;
    expect((await t.ok(kid, 'init')).canCoop).toBe(false);
    const id = await t.rosterId('303', '10');
    await t.ok(TEACHER, 'init', {}, id);
    expect((await t.ok(ta, 'init')).canCoop).toBe(true);
  });
});
