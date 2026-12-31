// 2026-12-30 課堂塞車後的保護：題庫不重複讀、classCheck 省查詢、交卷中途斷掉考卷還在
import { beforeAll, describe, expect, it } from 'vitest';
import { hasData, setup, DOMAIN, TEACHER } from './harness.ts';
import { DEFAULT_CONFIG, bankFor, dropBankCache } from '../../supabase/functions/api/context.ts';
import { handle } from '../../supabase/functions/api/handler.ts';
import type { Db } from '../../supabase/functions/_shared/db.ts';

const s = 's1@' + DOMAIN;
describe.skipIf(!hasData)('課堂塞車的保護', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const calls: string[] = [];
  let failOn = '';
  let db: Db;
  const run = (email: string, action: string, args: Record<string, unknown> = {}, pollCacheMs?: number, now = t.clock.now) =>
    handle({ db, now, images: async () => ({}), pollCacheMs }, email, { action, args }) as Promise<any>;
  beforeAll(async () => {
    t = await setup();
    db = new Proxy(t.db, { get: (o: any, k: string) => async (...a: any[]) => {
      calls.push(k + ' ' + a[0]);
      if (failOn === k + ' ' + a[0]) throw new Error('寫入：TimeoutError: Signal timed out.');
      return o[k](...a);
    } }) as Db;
    await t.ok(s, 'bind', { cls: '303', seat: '1' });
    await t.ok(TEACHER, 'approveAll');
    await t.ok(s, 'setGroup', { group: '1', role: '組長' });
  }, 60_000);

  it('全班同時進來，題庫只讀一次；過期先用舊的並在背景更新', async () => {
    dropBankCache(); calls.length = 0;
    const n = () => calls.filter(c => c === 'select questions').length;
    await Promise.all(Array.from({ length: 10 }, () => bankFor(db, { ...DEFAULT_CONFIG }, 1_000_000)));
    expect(n()).toBe(1);
    await Promise.all(Array.from({ length: 10 }, () => bankFor(db, { ...DEFAULT_CONFIG }, 1_000_000 + 6 * 60_000)));
    await expect.poll(n).toBe(2);   // 背景更新：先讀單元開放設定，再讀題目
    dropBankCache();
  });
  it('題庫讀取失敗不會留住，下一次會重讀', async () => {
    dropBankCache(); failOn = 'select questions';
    await expect(bankFor(db, { ...DEFAULT_CONFIG }, 1)).rejects.toThrow();
    failOn = '';
    expect((await bankFor(db, { ...DEFAULT_CONFIG }, 2)).bank.length).toBeGreaterThan(process.env.UNIT_OPEN ? 100 : 1000);   // 用過「單元開放」頁就不先載入各單元
  });
  it('classCheck 不讀題庫；快取期間沒開監看就不再查資料庫，過期會重讀', async () => {
    dropBankCache(); calls.length = 0;
    expect((await run(s, 'classCheck', {}, 20_000)).data).toEqual({ live: null, monitor: null, pause: null, help: null, helpQueue: [] });
    expect(calls).not.toContain('select questions');
    calls.length = 0;
    expect((await run(s, 'classCheck', {}, 20_000)).ok).toBe(true);
    expect(calls).toEqual([]);
    await run(s, 'classCheck', {}, 20_000, t.clock.now + 4_000);
    expect(calls.sort()).toEqual(['select live_sessions', 'select monitor_sessions']);
  });
  it('交卷寫到一半斷掉：考卷還在、成績不會留半份，再交一次成功；重複交卷被擋下', async () => {
    const p = await t.ok(s, 'start', { unit: '0401', stage: 'L1' });
    const answers = await t.answersFor(p.attemptId, true);
    const sub = (now?: number) => run(s, 'submit', { attemptId: p.attemptId, answers, mode: '獨立完成' }, undefined, now);
    for (const f of ['insert quest_attempts', 'insert attempt_items', 'upsert progress', 'delete active_attempts']) {
      failOn = f;
      const r = await sub();
      expect(r.ok).toBe(false); expect(r.error).toContain('使用的人很多');
      failOn = '';
      expect((await t.db.select('active_attempts', { id: p.attemptId })).length).toBe(1);
      expect((await t.db.select('quest_attempts', { id: p.attemptId })).length).toBe(0);
      expect((await t.db.select('attempt_items', { attempt_id: p.attemptId })).length).toBe(0);
    }
    // 連收回都失敗（程序被中止）：成績留半份、考卷還在 → 剛發生先擋，過一陣子可以重交
    const [act] = await t.db.select('active_attempts', { id: p.attemptId });
    const rs = await Promise.all([sub(), sub()]);
    expect(rs.filter(r => r.ok).length).toBe(1);
    expect((await t.db.select('quest_attempts', { id: p.attemptId })).length).toBe(1);
    await t.db.insert('active_attempts', [act]);
    await t.db.delete('attempt_items', { attempt_id: p.attemptId });
    expect((await sub()).error).toContain('正在處理');
    const again = await sub(t.clock.now + 200_000);
    expect(again.ok).toBe(true); expect(again.data.score).toBe(100);
    expect((await t.db.select('attempt_items', { attempt_id: p.attemptId })).length).toBe(10);
    expect((await t.db.select('active_attempts', { id: p.attemptId })).length).toBe(0);
  });
});
