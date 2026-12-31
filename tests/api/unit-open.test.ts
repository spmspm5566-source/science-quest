// 單元開放：依年級開放、關閉後成績保留、三年級做二年級單元算複習成績（老師 2026-12-31）
import { beforeAll, describe, expect, it } from 'vitest';
import { DOMAIN, TEACHER, hasData, setup } from './harness.ts';
import { DEFAULT_CONFIG, META_KEY, bankFor, dropBankCache } from '../../supabase/functions/api/context.ts';
import { handle } from '../../supabase/functions/api/handler.ts';

describe.skipIf(!hasData)('單元開放', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const A = 'o3@' + DOMAIN, B = 'o2@' + DOMAIN;
  const see = async (who: string) => (await t.ok(who, 'init')).units.map((u: any) => u.unit) as string[];
  const set = (grade: number, units: string[], open: boolean) => t.ok(TEACHER, 'setUnitOpen', { grade, units, open });
  const grades = async (view: string) => t.ok(TEACHER, 'grades', { view });
  let cls2 = '', seat2 = '';

  beforeAll(async () => {
    t = await setup();
    const r2 = (await t.db.select('roster')).find(r => /^2\d\d$/.test(r.cls) && r.name && !/自學|菁英/.test(r.note || ''))!;
    cls2 = r2.cls; seat2 = r2.seat;
    for (const [m, cls, seat] of [[A, '303', '1'], [B, cls2, seat2]]) {
      await t.ok(m, 'bind', { cls, seat });
      await t.ok(TEACHER, 'approveAll');
      await t.ok(m, 'setGroup', { group: '1', role: '組長' });
    }
  }, 120_000);

  it('還沒用過這一頁：照原本的預設；第一次改只動指定的年級和單元', async () => {
    const before3 = await see(A), before2 = await see(B);
    expect(before3).toContain('0401'); expect(before3).toContain('8-0501');
    expect(before2).toContain('8-0501'); expect(before2).not.toContain('0401');
    await set(2, ['8-0501'], false);
    expect(await see(A)).toEqual(before3);
    expect(await see(B)).toEqual(before2.filter(u => u !== '8-0501'));
    await set(2, ['8-0501'], true);
    expect(await see(B)).toEqual(before2);
    const h = await t.ok(TEACHER, 'openHome');
    expect(h.units.find((u: any) => u.unit === '8-0501')).toMatchObject({ open: [2, 3], chapterName: '第 5 章', term: '二上' });
    expect(h.units.some((u: any) => u.unit.endsWith('OL') || u.unit.startsWith('R'))).toBe(false);
  });

  it('關閉後：不能開始，平時成績、我的紀錄、闖關進度都還在；重新開放接著做', async () => {
    await t.play(A, '0401', 'L1', true); await t.play(A, '0401', 'L2', true);
    const g0 = await grades('原班|303'), r0 = await t.ok(A, 'records');
    const row = (g: any) => g.rows.find((x: any) => x.seat === '1');
    expect(row(g0).scores['0401']).toBeGreaterThan(0);
    await set(3, ['0401'], false);
    expect(await see(A)).not.toContain('0401');
    expect(await t.err(A, 'start', { unit: '0401', stage: 'L3' })).toMatch(/目前沒有開放/);
    for (let i = 0; i < 2; i++) {   // 第二次：題庫快取清空，只靠補讀
      const g1 = await grades('原班|303'), r1 = await t.ok(A, 'records');
      expect(row(g1).scores['0401']).toBe(row(g0).scores['0401']);
      expect(row(g1).detail['0401']).toBe(row(g0).detail['0401']);
      expect(r1.stageAvg.filter((x: any) => x.unit === '0401')).toEqual(r0.stageAvg.filter((x: any) => x.unit === '0401'));
      expect(r1.totalAvg).toBe(r0.totalAvg);
      dropBankCache();
    }
    const d = await t.ok(TEACHER, 'dashboard', { view: '原班|303', unit: '0401' });
    expect(d.units.find((u: any) => u.unit === '0401').name).toMatch(/已關閉/);
    expect(d.progress.find((x: any) => x.seat === '1').cells.L2.status).toBe('已過關');
    expect((await t.ok(TEACHER, 'history', { unit: '0401' })).items[0].stem).not.toMatch(/題庫已沒有/);
    await t.ok(TEACHER, 'spectrum', { view: '原班|303' });
    expect(await t.err(TEACHER, 'monitorStart', { view: '原班|303', unit: '0401' })).toMatch(/開放中/);
    const roster = await t.ok(TEACHER, 'teacherRoster', { view: '原班|303' });
    expect(roster.unitDone.find((x: any) => x.grade === 3).units.some((u: any) => u.unit === '0401')).toBe(false);
    await set(3, ['0401'], true);
    const u = (await t.ok(A, 'init')).units.find((x: any) => x.unit === '0401');
    expect(u.stages.find((s: any) => s.stage === 'L2').status).toBe('已過關');
    await t.play(A, '0401', 'L3', true);
  });

  it('寫到一半被關閉：還是可以看提示、交卷，成績照算', async () => {
    const p = await t.ok(A, 'start', { unit: '0402', stage: 'L1' });
    await set(3, ['0402'], false); dropBankCache();
    const r = await t.ok(A, 'submit', { attemptId: p.attemptId, answers: await t.answersFor(p.attemptId, true), mode: '獨立完成' });
    expect(r).toMatchObject({ score: 100, status: '已過關' });
    expect((await grades('原班|303')).rows.find((x: any) => x.seat === '1').scores['0402']).toBeGreaterThan(0);
  });

  it('三年級做二年級單元列在複習成績；二年級自己做算平時成績', async () => {
    await t.play(A, '8-0501', 'L1', true); await t.play(B, '8-0501', 'L1', true);
    const g3 = await grades('原班|303'), g2 = await grades('原班|' + cls2);
    expect(g3.units.map((u: any) => u.unit)).not.toContain('8-0501');
    expect(g3.reviews.map((u: any) => u.unit)).toContain('low:8-0501');
    const s2 = g2.rows.find((x: any) => x.seat === seat2).scores['8-0501'];
    expect(s2).toBeGreaterThan(0);
    expect(g3.rows.find((x: any) => x.seat === '1').rscores['low:8-0501']).toBe(s2);
    expect(g2.lowerReview).toBe(false);
  });

  it('開放未發布的單元：題目馬上能用；整冊開放只對那個年級；沒開放的題目不載入', async () => {
    const id = '8-0701', src = (await t.db.select('questions', { unit: '8-0501', stage: 'L1', auto_paper: true })).slice(0, 12);
    if (!(await t.db.select('units', { code: id })).length) await t.db.insert('units', [{ code: id, name: '二下1-1質量守恆定律', grade: 2, ord: 900, kind: 'lesson' }]);
    await t.db.insert('questions', src.map((q, i) => ({ ...q, id: 'DR-' + i, unit: id, dup_group: '', group_id: '', status: 'DRAFT' })));
    await t.db.delete('unit_stages', { unit: id });
    await t.db.insert('unit_stages', [{ org_id: null, unit: id, stage: 'L1', ord: 1, open: false }]);
    dropBankCache();
    const loaded = async () => (await bankFor(t.db, { ...DEFAULT_CONFIG }, t.clock.now)).loaded;
    expect([...(await loaded())].every(u => u.startsWith('R'))).toBe(true);   // 用過這一頁之後，一般單元都不先載入
    await set(3, [id], true);
    expect(await see(A)).toContain(id); expect(await see(B)).not.toContain(id);
    expect(await t.err(B, 'start', { unit: id, stage: 'L1' })).toMatch(/目前沒有開放/);
    expect((await t.ok(A, 'start', { unit: id, stage: 'L1' })).items.length).toBe(10);
    await set(3, [id], false);
  });

  it('全班同時開同一個單元，題目只讀一次；沒寫到的單元不讀；題庫改過會更新關卡清單', async () => {
    dropBankCache();
    const reads: string[][] = [];
    const db = new Proxy(t.db, { get: (o: any, k: string) => (...a: any[]) => { if (k === 'select' && a[0] === 'questions' && a[1]?.status === 'PUBLISHED') reads.push(a[1].unit); return o[k](...a); } }) as typeof t.db;
    const go = () => handle({ db, now: t.clock.now, images: async () => ({}) }, A, { action: 'recite', args: { unit: '0702' } });
    const rs = await Promise.all(Array.from({ length: 8 }, go));
    expect(rs.every(r => r.ok)).toBe(true);
    expect(reads.filter(u => u.includes('0702')).length).toBe(1);
    expect(reads.flat().filter(u => !u.startsWith('R'))).toEqual(['0702']);
    const meta = async () => JSON.parse((await t.db.select('settings', { key: META_KEY }))[0].value).units['0702'];
    const n = (await meta()).count;
    const [q] = await t.db.select('questions', { unit: '0702', stage: 'L1', auto_paper: true, status: 'PUBLISHED' });
    await t.db.insert('questions', [{ ...q, id: 'NEW-1', dup_group: '', group_id: '' }]);
    await t.ok(TEACHER, 'openHome');
    expect((await meta()).count).toBe(n + 1);
  });

  it('總複習：題目也是用到才讀，出處對得到', async () => {
    await t.ok(TEACHER, 'setReviewOpen', { unit: 'R9-SKY', open: true }); dropBankCache();
    expect(await see(A)).toContain('R9-SKY');
    const p = await t.ok(A, 'start', { unit: 'R9-SKY', stage: 'R1' });
    const r = await t.ok(A, 'submit', { attemptId: p.attemptId, answers: await t.answersFor(p.attemptId, false), mode: '獨立完成' });
    expect(r.wrong.length).toBeGreaterThan(0); expect(r.wrong.every((x: any) => x.from)).toBe(true);
  });

  it('只有老師能改；不能把三年級單元開給二年級；兩人同時改不會互相蓋掉', async () => {
    expect(await t.err(A, 'setUnitOpen', { grade: 3, units: ['0402'], open: true })).toMatch(/只有老師/);
    expect(await t.err(TEACHER, 'setUnitOpen', { grade: 2, units: ['0401'], open: true })).toMatch(/不能開放給二年級/);
    expect(await t.err(TEACHER, 'setUnitOpen', { grade: 3, units: ['沒有'], open: true })).toMatch(/沒有這個單元/);
    await Promise.all([set(3, ['0402'], true), set(2, ['8-0502'], false)]);
    expect(await see(A)).toContain('0402'); expect(await see(B)).not.toContain('8-0502');
  });
});
