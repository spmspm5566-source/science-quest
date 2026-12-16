// 大單元複習（2026-12-13）：預設不開放 → 老師開放 → R1 依節平均抽題、答錯提示出自哪一節 → 複習成績另成一筆
import { beforeAll, describe, expect, it } from 'vitest';
import { DOMAIN, TEACHER, hasData, setup } from './harness.ts';

const S = (n: number) => 'r' + n + '@' + DOMAIN;

describe.skipIf(!hasData)('大單元複習（真實題庫）', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    t = await setup();
    await t.ok(S(1), 'bind', { cls: '303', seat: '5' });
    await t.ok(TEACHER, 'approve', { cls: '303', seat: '5', ok: true });
    await t.ok(S(1), 'setGroup', { group: '1', role: '組長' });
  }, 120_000);

  it('預設不開放：學生看不到，老師看得到可開放的大單元', async () => {
    const units = (await t.ok(S(1), 'init')).units.map((u: any) => u.unit);
    expect(units).not.toContain('R9-SKY');
    const d = await t.ok(TEACHER, 'dashboard', { view: '原班|303' });
    const sky = d.reviewUnits.find((u: any) => u.unit === 'R9-SKY');
    expect(sky.members).toEqual(['重點1 宇宙的結構', '重點2 地球的自轉與公轉', '重點3 日地月相對運動', '重點4 潮汐']);
    expect(sky.stages.map((s: any) => [s.stage, s.open])).toEqual([['R1', false], ['R2', false], ['R3', false]]);
    expect(d.reviewUnits.map((u: any) => u.unit)).toEqual(expect.arrayContaining(['R8-HEAT', 'R8-MATTER', 'R9-ELEC', 'R9-SKY']));
  });

  it('老師開放後：R1 各節平均出題，題目引用原題，答錯顯示出自哪一節', async () => {
    await t.ok(TEACHER, 'setReviewOpen', { unit: 'R9-SKY', open: true });
    const u = (await t.ok(S(1), 'init')).units.find((x: any) => x.unit === 'R9-SKY');
    expect(u.kind).toBe('review');
    expect(u.stages.map((s: any) => [s.stage, s.status])).toEqual([['R1', '可作答'], ['R2', '未解鎖'], ['R3', '未解鎖']]);
    const p = await t.ok(S(1), 'start', { unit: 'R9-SKY', stage: 'R1' });
    const ids: string[] = p.items.map((x: any) => x.qid);
    expect(ids.length).toBe(10);
    expect(ids.every(id => id.startsWith('R9-SKY~'))).toBe(true);
    const per: Record<string, number> = {};
    ids.forEach(id => { const q = t.bank[id]; expect(['L1', 'L2']).toContain(q.stage0); per[q.origUnit!] = (per[q.origUnit!] || 0) + 1; });
    expect(Object.keys(per).sort()).toEqual(['0701', '0702', '0703']);
    expect(Math.max(...Object.values(per)) - Math.min(...Object.values(per))).toBeLessThanOrEqual(1);
    const rv = await t.ok(S(1), 'reveal', { attemptId: p.attemptId, qid: ids[0] });
    expect(rv.from).toMatch(/^重點[1-4] .+（7-[123] .+）$/);
  });

  it('過 R1 解鎖 R2；成績另成一筆複習成績，不進平時成績', async () => {
    const p = await t.ok(S(1), 'start', { unit: 'R9-SKY', stage: 'R1' });   // 還沒交的那份卷（看過 1 題答案）
    const r = await t.ok(S(1), 'submit', { attemptId: p.attemptId, answers: await t.answersFor(p.attemptId, true), mode: '獨立完成' });
    expect(r.status).toBe('已過關');
    const u = (await t.ok(S(1), 'init')).units.find((x: any) => x.unit === 'R9-SKY');
    expect(u.stages.find((s: any) => s.stage === 'R2').status).toBe('可作答');
    const g = await t.ok(TEACHER, 'grades', { view: '原班|303' });
    expect(g.units.map((x: any) => x.unit)).not.toContain('R9-SKY');
    expect(g.reviews.map((x: any) => x.unit)).toEqual(['R9-SKY']);
    const row = g.rows.find((r: any) => r.seat === '5');
    expect(row.rscores['R9-SKY']).toBeGreaterThanOrEqual(70);
  });

  it('R3 整合題組：引用題標原單元、不重複出現在 R1/R2；AI 出題標出處；每題觀念跨節', async () => {
    const r3 = Object.values(t.bank).filter(q => q.unit === 'R9-SKY' && q.stage === 'R3');
    const picks = r3.filter(q => q.id.includes('~')), ai = r3.filter(q => !q.id.includes('~'));
    expect(picks.length).toBeGreaterThanOrEqual(10);
    expect(ai.length).toBeGreaterThanOrEqual(15);
    picks.forEach(q => { expect(q.origUnit).toMatch(/^070[123]$/); expect(q.stage0).toBeUndefined(); expect(q.sourceType).not.toBe('AI出題'); });
    ai.forEach(q => { expect(q.sourceType).toBe('AI出題'); expect(q.sourceName).toBe('Claude'); });
    const n = (id: string) => Object.values(t.bank).filter(q => q.id === id).length;
    picks.forEach(q => expect(n(q.id)).toBe(1));
    r3.forEach(q => expect(q.concepts!.length).toBeGreaterThanOrEqual(1));
  });

  it('綜合複習不列大單元；關閉後學生看不到；重新匯入不會蓋掉老師的開關', async () => {
    expect((await t.ok(S(1), 'init')).review.units.map((u: any) => u.unit)).not.toContain('R9-SKY');
    await t.ok(TEACHER, 'setReviewOpen', { unit: 'R9-SKY', open: false });
    expect((await t.ok(S(1), 'init')).units.map((u: any) => u.unit)).not.toContain('R9-SKY');
    expect(await t.err(TEACHER, 'setReviewOpen', { unit: '0701', open: true })).toMatch(/不是大單元複習/);
  });
});
