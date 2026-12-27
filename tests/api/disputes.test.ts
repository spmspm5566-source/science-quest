// 答案疑義（2026-12-17）：學生對錯題提出疑義 → 老師算對（重新計分、可能因此過關）或維持原判
import { beforeAll, describe, expect, it } from 'vitest';
import { DOMAIN, TEACHER, hasData, setup } from './harness.ts';

const S = (n: number) => 'd' + n + '@' + DOMAIN;
const UNIT = '0401', STAGE = 'L1';

describe.skipIf(!hasData)('答案疑義', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    t = await setup();
    for (const [n, seat] of [[1, '6'], [2, '7']] as const) {
      await t.ok(S(n), 'bind', { cls: '303', seat });
      await t.ok(TEACHER, 'approve', { cls: '303', seat, ok: true });
      await t.ok(S(n), 'setGroup', { group: '3', role: '組員' });
    }
  }, 120_000);

  /** 開卷，答對 right 題、其餘答錯，交卷 */
  async function playWith(email: string, right: number) {
    const p = await t.ok(email, 'start', { unit: UNIT, stage: STAGE });
    const good = await t.answersFor(p.attemptId, true), bad = await t.answersFor(p.attemptId, false);
    // 有作答的錯答案（詞庫題的「全錯」是空白＝未作答，不能提疑義）排前面，方便挑來提疑義
    const filled = (id: string) => !(Array.isArray(bad[id]) && !(bad[id] as unknown[]).length);
    const all = Object.keys(good).sort((a, b) => Number(filled(a)) - Number(filled(b)));   // 詞庫題優先答對，留下能提疑義的題目
    const ids = [...all.slice(0, right), ...all.slice(right).reverse()];
    const answers = Object.fromEntries(ids.map((id, i) => [id, i < right ? good[id] : bad[id]]));
    const r = await t.ok(email, 'submit', { attemptId: p.attemptId, answers, mode: '獨立完成' });
    return { r, ids };
  }

  it('沒過關 → 提出疑義 → 老師算對：重新計分、及格就過關，學生看得到結果', async () => {
    const { r, ids } = await playWith(S(1), 8);   // 10 題對 8 題＝80，基礎概念及格 90
    expect(r.attemptId).toBeTruthy();
    expect(r.passed).toBe(false);
    expect(r.status).toBe('可再作答');
    const qid = ids[8];
    expect(r.wrong.map((w: any) => w.qid)).toContain(qid);
    expect(await t.err(S(1), 'dispute', { attemptId: r.attemptId, qid, reason: '' })).toMatch(/理由/);
    await t.ok(S(1), 'dispute', { attemptId: r.attemptId, qid, reason: '我的寫法意思一樣' });
    expect(await t.err(S(1), 'dispute', { attemptId: r.attemptId, qid, reason: '再一次' })).toMatch(/已經提出過/);
    expect(await t.err(S(1), 'dispute', { attemptId: r.attemptId, qid: ids[0], reason: 'x' })).toMatch(/已經算對/);
    expect(await t.err(S(1), 'teacherDisputes', {})).toMatch(/只有老師/);

    const list = await t.ok(TEACHER, 'teacherDisputes', {});
    expect(list.pending).toBe(1);
    const d = list.list[0];
    expect(d.who).toBe('303-6 ' + d.who.split(' ')[1]);
    expect(d.reason).toBe('我的寫法意思一樣');

    const res = await t.ok(TEACHER, 'decideDispute', { id: d.id, accept: true, reply: '可以接受' });
    expect(res.regraded).toBe(1);
    expect(await t.err(TEACHER, 'decideDispute', { id: d.id, accept: false })).toMatch(/已經審過/);

    const rec = await t.ok(S(1), 'records');
    expect(rec.attempts.at(-1).score).toBe(90);
    expect(rec.attempts.at(-1).passed).toBe(true);
    expect(rec.disputes[0]).toMatchObject({ status: 'accepted', reply: '可以接受' });
    const u = (await t.ok(S(1), 'init')).units.find((x: any) => x.unit === UNIT);
    expect(u.stages.find((s: any) => s.stage === STAGE).status).toBe('已過關');
    expect((await t.ok(TEACHER, 'teacherDisputes', {})).pending).toBe(0);
  });

  it('維持原判：分數不變；同答案一併算對會改到其他學生', async () => {
    const a = await playWith(S(2), 0);
    await t.ok(S(2), 'dispute', { attemptId: a.r.attemptId, qid: a.ids[0], reason: '答案有問題' });
    let d = (await t.ok(TEACHER, 'teacherDisputes', {})).list[0];
    await t.ok(TEACHER, 'decideDispute', { id: d.id, accept: false, reply: '題目問的是…' });
    let rec = await t.ok(S(2), 'records');
    expect(rec.attempts.at(-1).score).toBe(0);
    expect(rec.disputes[0]).toMatchObject({ status: 'rejected', statusLabel: '老師維持原判' });

    // 同一題、同樣錯的答案：再提一題，老師選「同答案的作答一併算對」
    await t.ok(S(2), 'dispute', { attemptId: a.r.attemptId, qid: a.ids[1], reason: '這題答案錯了' });
    d = (await t.ok(TEACHER, 'teacherDisputes', {})).list[0];
    const res = await t.ok(TEACHER, 'decideDispute', { id: d.id, accept: true, all: true });
    expect(res.regraded).toBeGreaterThanOrEqual(1);
    rec = await t.ok(S(2), 'records');
    expect(rec.attempts.at(-1).score).toBe(10);
    const done = await t.ok(TEACHER, 'teacherDisputes', { status: 'done' });
    expect(done.list.length).toBe(3);
  });
});
