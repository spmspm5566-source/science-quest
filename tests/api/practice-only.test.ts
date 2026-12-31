// 高層次一份卷出不到 10 題 → 只練習、不記分、不影響過關與平時成績；夠 10 題的單元照舊（老師 2026-12-26）
import { beforeAll, describe, expect, it } from 'vitest';
import { DOMAIN, TEACHER, hasData, setup } from './harness.ts';

const FEW = '8-0604', ENOUGH = '0401';

describe.skipIf(!hasData)('高層次題目太少只練習', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const S = 'p1@' + DOMAIN;
  const unitOf = async (u: string) => (await t.ok(S, 'init')).units.find((x: any) => x.unit === u);
  const L5 = async (u: string) => (await unitOf(u)).stages.find((x: any) => x.stage === 'L5');
  const gradeOf = async (u: string) => {
    const g = await t.ok(TEACHER, 'grades', { view: '原班|303' });
    const row = g.rows.find((x: any) => x.seat === '1');
    // 三年級做二年級單元列在複習成績（老師 2026-12-31）
    return { score: row.scores[u] ?? row.rscores['low:' + u], detail: (row.detail[u] ?? row.rdetail['low:' + u]) as string };
  };

  beforeAll(async () => {
    t = await setup();
    await t.ok(S, 'bind', { cls: '303', seat: '1' });
    await t.db.update('roster', { cls: '303', seat: '1' }, { email: S, pending_email: null });
    await t.ok(S, 'setGroup', { group: '1', role: '組長' });
  }, 120_000);

  it('只有題目不足的單元標成只練習；前面的關卡沒過不能練', async () => {
    expect((await L5(FEW)).practiceOnly).toBe(true);
    expect((await L5(ENOUGH)).practiceOnly).toBe(false);
    expect((await unitOf(FEW)).stages.filter((x: any) => x.practiceOnly).length).toBe(1);
    expect(await t.err(S, 'start', { unit: FEW, stage: 'L5' })).toMatch(/未解鎖/);
  });

  it('過完前面的關卡後可以一直練習，不記分、狀態和平時成績都不變', async () => {
    const sts = (await unitOf(FEW)).stages.map((x: any) => x.stage).filter((x: string) => x !== 'L5');
    let last: any;
    for (const st of sts) last = await t.play(S, FEW, st, true);
    expect(last.message).toMatch(/全部完成/);
    const before = await gradeOf(FEW);
    expect(before.detail).not.toMatch(/綜合探究/);
    expect(before.score).toBe(100);   // 沒有正式高層次：過應用 82～100（老師 2026-12-27）
    expect((await t.ok(TEACHER, 'grades', { view: '原班|303' })).noTop).toMatchObject({ base: 82, units: [expect.any(String)] });
    for (const right of [false, true]) {
      const r = await t.play(S, FEW, 'L5', right);
      expect(r).toMatchObject({ kind: 'prep', practice: true, practiceOnly: true, counted: null, status: '可作答' });
      expect(r.message).toMatch(/只提供練習/);
      expect(r.message).not.toMatch(/挑戰中/);
    }
    expect(await L5(FEW)).toMatchObject({ status: '可作答', practices: 2, counted: null });
    expect(await gradeOf(FEW)).toEqual(before);
    expect((await t.ok(S, 'records')).stageAvg.find((x: any) => x.unit === FEW && x.stage === 'L5')).toMatchObject({ count: 0 });
    const d = await t.ok(TEACHER, 'dashboard', { view: '原班|303', unit: FEW });
    expect(d.stageSummary.find((x: any) => x.stage === 'L5')).toMatchObject({ practiceOnly: true, avg: null, attempts: 2 });
    expect(d.progress.find((x: any) => x.name && x.cells.L5.attempts === 2).cells.L5.last).toBeNull();
  });

  it('不組共同卷；題目足夠的單元照舊正式計分', async () => {
    expect(await t.err(TEACHER, 'rebuildPaper', { unit: FEW, stage: 'L5' })).toMatch(/只供練習/);
    await t.ok(TEACHER, 'buildPapers', { unit: FEW });
    expect(await t.db.select('common_papers', { unit: FEW, stage: 'L5' })).toEqual([]);
    for (const st of ['L1', 'L2', 'L3']) await t.play(S, ENOUGH, st, true);
    expect((await gradeOf(ENOUGH)).score).toBe(87);
    expect(await t.play(S, ENOUGH, 'L5', true)).toMatchObject({ kind: 'A', practice: false, status: '已過關', score: 100, practiceOnly: false });
    expect((await gradeOf(ENOUGH)).score).toBe(100);
  });

  it('以前已經有正式高層次成績的學生照舊採計，不會往下掉', async () => {
    const [a] = await t.db.select('quest_attempts', { unit: ENOUGH, stage: 'L5' });
    await t.db.insert('quest_attempts', [{ ...a, id: crypto.randomUUID(), unit: FEW }]);
    await t.ok(S, 'init');
    expect((await gradeOf(FEW)).score).toBe(100);
  });
});
