// 密室逃脫 API（functions/escape）完整流程：身分、場次、抽題、伺服器判分、提示、接線關、計時、進度。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { S1, S2, S3, TEACHER, UNBOUND, setup } from './harness.ts';
import { CATALOG, inputSpec, levelPool, normCode } from '../../supabase/functions/escape/levels.ts';
import { KINGS, LOCAL_QUESTIONS } from '../../supabase/functions/escape/local.ts';
import { rowToQuestion } from '../../supabase/functions/api/context.ts';

vi.setConfig({ testTimeout: 30_000 });   // 每個案例都重建 PGlite

type T = Awaited<ReturnType<typeof setup>>;
const LV = [{ id: 'elec-quiz', units: ['0402'], stages: ['L1', 'L2'], n: 4 }, { id: 'elec-circuit' }];

async function newSession(t: T, extra: Record<string, unknown> = {}) {
  const id = await t.ok(TEACHER, 'saveSession', { session: { code: '1221-901', title: '電學複習', cls: '901', levels: LV, ...extra, settings: { minutes: 30, penalty: 30, king: false, ...(extra.settings as object || {}) } } });
  return id as string;
}

/** 答完目前這題（right＝答對） */
async function answerCurrent(t: T, email: string, teamId: string, right: boolean, extra: Record<string, unknown> = {}) {
  const q = await t.ok(email, 'question', { teamId });
  const answer = await t.answerFor(teamId, q.qid, right);
  return { q, r: await t.ok(email, 'answer', { teamId, qid: q.qid, answer, ...extra }) };
}

describe('身分與場次', () => {
  it('未綁定、校外、學生不能用老師功能', async () => {
    const t = await setup();
    await newSession(t);
    expect(await t.err(UNBOUND, 'join', { code: '1221-901', team: 'A' })).toContain('闖關系統');
    expect(await t.err('a@gmail.com', 'init')).toContain('不是學校帳號');
    expect(await t.err(S1, 'catalog')).toContain('只有老師');
    expect((await t.ok(S1, 'init')).me.student).toMatchObject({ cls: '901', seat: '1' });
  });

  it('關卡庫只算可用的題目；題數超過可用題數不能存', async () => {
    const t = await setup();
    const c = await t.ok(TEACHER, 'catalog');
    // 0402：L1 兩題單選（簡答不算）、L2 一題單選＋一題數值（題組不算）、L4 一題
    expect(c.units.find((u: any) => u.code === '0402').counts).toEqual({ L1: 2, L2: 2, L4: 1 });
    expect(c.units.find((u: any) => u.code === '0401').counts).toEqual({ L1: 1 });   // 停用的不算
    expect(c.levels.map((l: any) => l.id)).toContain('elec-circuit');
    expect(await t.err(TEACHER, 'saveSession', { session: { code: 'x1', levels: [{ id: 'elec-quiz', units: ['0402'], stages: ['L1'], n: 5 }] } })).toContain('只有 2 題');
    expect(await t.err(TEACHER, 'saveSession', { session: { code: 'x1', levels: [{ id: 'nope' }] } })).toContain('不認得');
    await newSession(t);
    expect(await t.err(TEACHER, 'saveSession', { session: { code: '1221-901', levels: LV } })).toContain('已經用過');
    expect(await t.ok(TEACHER, 'listSessions')).toHaveLength(1);
  });

  it('別班、已結束的場次不能加入', async () => {
    const t = await setup();
    const id = await newSession(t);
    expect(await t.err(S3, 'join', { code: '1221-901', team: 'A' })).toContain('901 班');
    expect(await t.err(S1, 'join', { code: 'nope', team: 'A' })).toContain('找不到場次');
    await t.ok(TEACHER, 'setSessionStatus', { id, status: 'closed' });
    expect(await t.err(S1, 'join', { code: '1221-901', team: 'A' })).toContain('已經結束');
  });
});

describe('闖關流程', () => {
  it('同組兩台平板、伺服器判分、扣時、提示、過關碎片、接線關、完成', async () => {
    const t = await setup();
    const sid = await newSession(t);
    const j = await t.ok(S1, 'join', { code: '1221-901', mode: 'group', team: '第1組' });
    expect(j.resumed).toBe(false);
    expect(j.levels.map((l: any) => [l.id, l.size, l.fragment])).toEqual([['elec-quiz', 4, undefined], ['elec-circuit', 3, undefined]]);
    const teamId = j.team.id;
    const j2 = await t.ok(S2, 'join', { code: '1221-901', mode: 'group', team: '第1組' });
    expect(j2).toMatchObject({ resumed: true, team: { id: teamId } });

    // 題目不含正解；選項 4 個；圖片換成短期網址
    const q = await t.ok(S1, 'question', { teamId });
    expect(JSON.stringify(q)).not.toMatch(/"answer"|explanation|misconception/);
    expect(q.total).toBe(4);
    if (q.qid === '0402-001') expect(q.stemImages[0]).toMatch(/^https:\/\/img\.test\//);

    // 答錯：扣 30 秒、不加分、不給正解
    const end0 = j.team.endsAt;
    const bad = await answerCurrent(t, S1, teamId, false);
    expect(bad.r).toMatchObject({ correct: false, penalty: 30 });
    expect(bad.r.endsAt).toBe(end0 - 30_000);
    expect(JSON.stringify(bad.r)).not.toMatch(/explanation/);

    // 提示：扣一半（15 秒）只扣一次
    const h1 = await t.ok(S2, 'hint', { teamId });
    const h2 = await t.ok(S2, 'hint', { teamId });
    expect(h1.endsAt).toBe(end0 - 45_000);
    expect(h2.endsAt).toBe(end0 - 45_000);

    // 答對：答錯過一次 → 75 分，給詳解
    const good = await answerCurrent(t, S2, teamId, true);
    expect(good.r).toMatchObject({ correct: true, gained: 75, score: 75, qi: 1 });
    expect(typeof good.r.explanation).toBe('string');
    // 另一台平板還拿著上一題：拒絕
    expect(await t.err(S1, 'answer', { teamId, qid: good.q.qid, answer: 0 })).toContain('隊友');

    // 做完剩下 3 題 → 過關拿到碎片
    let last: any;
    for (let i = 0; i < 3; i++) last = (await answerCurrent(t, S1, teamId, true)).r;
    expect(last.cleared).toEqual({ fragment: '52' });
    expect(last).toMatchObject({ li: 1, qi: 0, score: 375 });
    const st = await t.ok(S1, 'state', { teamId });
    expect(st.levels[0].fragment).toBe('52');
    expect(st.levels[1].fragment).toBeUndefined();

    // 接線關（學生端判定）：任務順序要對
    expect(await t.err(S1, 'question', { teamId })).toContain('不是題目關');
    expect(await t.err(S1, 'circuit', { teamId, taskId: 'E-C2', correct: true })).toContain('隊友');
    const c1 = await t.ok(S1, 'circuit', { teamId, taskId: 'E-C1', correct: false, answer: 'B+-L1.a' });
    expect(c1.correct).toBe(false);
    expect((await t.ok(S1, 'circuit', { teamId, taskId: 'E-C1', correct: true })).gained).toBe(120);
    await t.ok(S1, 'circuit', { teamId, taskId: 'E-C2', correct: true });
    const fin = await t.ok(S1, 'circuit', { teamId, taskId: 'E-C3', correct: true });
    expect(fin).toMatchObject({ status: 'finish', cleared: { fragment: '730' } });
    expect((await t.ok(S1, 'state', { teamId })).team.frags).toEqual(['52', '730']);
    expect(await t.err(S1, 'circuit', { teamId, taskId: 'E-C3', correct: true })).toContain('完成');

    // 老師進度與錯題分析
    const p = await t.ok(TEACHER, 'progress', { id: sid });
    expect(p.teams).toHaveLength(1);
    expect(p.teams[0]).toMatchObject({ name: '第1組', status: 'finish', score: 375 + 120 + 150 + 150, attempts: 9, wrong: 2, hints: 1, members: ['陳小明', '林小華'] });
    const wq = p.questions.find((x: any) => x.qid === bad.q.qid);
    expect(wq).toMatchObject({ attempts: 2, wrong: 1 });
    expect(wq.right).toBeTruthy();
    const evs = await t.db.select('escape_events', { session_id: sid });
    expect(evs.map(e => e.event).filter(e => e !== 'attempt')).toEqual(['start', 'hint', 'levelClear', 'levelClear', 'finish']);
  });

  it('提示刪去的是錯誤選項', async () => {
    const t = await setup();
    await newSession(t);
    const { team } = await t.ok(S1, 'join', { code: '1221-901', team: 'A' });
    const q = await t.ok(S1, 'question', { teamId: team.id });
    const h = await t.ok(S1, 'hint', { teamId: team.id });
    if (q.options) {
      expect(h.remove).toBeGreaterThanOrEqual(0);
      expect(h.remove).not.toBe(await t.answerFor(team.id, q.qid, true));
    }
  });

  it('個人模式用座號姓名當隊名', async () => {
    const t = await setup();
    await newSession(t);
    const j = await t.ok(S1, 'join', { code: '1221-901', mode: 'solo' });
    expect(j.team).toMatchObject({ name: '901 1號 陳小明', mode: 'solo' });
  });

  it('輸入制：純數字選項的題目改輸入、數值題一律輸入', async () => {
    const t = await setup();
    await newSession(t, { settings: { input: 1 } });
    const { team } = await t.ok(S1, 'join', { code: '1221-901', team: 'A' });
    const seen: Record<string, any> = {};
    for (let i = 0; i < 4; i++) {
      const q = await t.ok(S1, 'question', { teamId: team.id });
      seen[q.qid] = q;
      const answer = q.qid === '0402-002' ? '12' : await t.answerFor(team.id, q.qid, true);
      expect((await t.ok(S1, 'answer', { teamId: team.id, qid: q.qid, answer })).correct).toBe(true);
    }
    expect(seen['0402-002']).toMatchObject({ options: null, input: { unit: 'Ω' } });
    expect(seen['0402-004']).toMatchObject({ options: null, input: { unit: '' } });
    expect(seen['0402-001'].options).toHaveLength(4);
  });

  it('需寫理由', async () => {
    const t = await setup();
    await newSession(t, { settings: { reason: 1 } });
    const { team } = await t.ok(S1, 'join', { code: '1221-901', team: 'A' });
    const q = await t.ok(S1, 'question', { teamId: team.id });
    const answer = await t.answerFor(team.id, q.qid, true);
    expect(await t.err(S1, 'answer', { teamId: team.id, qid: q.qid, answer, reason: '太短' })).toContain('8 個字');
    const r = await t.ok(S1, 'answer', { teamId: team.id, qid: q.qid, answer, reason: '因為串聯只有一條路徑' });
    expect(r.correct).toBe(true);
  });

  it('時間到：狀態改 timeout、不能再作答；不在隊上的人不能讀', async () => {
    const t = await setup();
    await newSession(t, { settings: { minutes: 10 } });
    const { team } = await t.ok(S1, 'join', { code: '1221-901', team: 'A' });
    expect(await t.err(S2, 'state', { teamId: team.id })).toContain('不在這一隊');
    t.clock.now += 11 * 60_000;
    const st = await t.ok(S1, 'state', { teamId: team.id });
    expect(st.team).toMatchObject({ status: 'timeout', timeLeft: 0 });
    expect(await t.err(S1, 'question', { teamId: team.id })).toContain('時間到');
    const evs = await t.db.select('escape_events', { team_id: team.id });
    expect(evs.filter(e => e.event === 'timeout')).toHaveLength(1);
  });

  it('老師重設隊伍、刪除場次', async () => {
    const t = await setup();
    const sid = await newSession(t);
    const { team } = await t.ok(S1, 'join', { code: '1221-901', team: 'A' });
    await t.ok(TEACHER, 'resetTeam', { teamId: team.id });
    expect((await t.ok(TEACHER, 'progress', { id: sid })).teams).toHaveLength(0);
    expect((await t.ok(S1, 'join', { code: '1221-901', team: 'A' })).resumed).toBe(false);
    await t.ok(TEACHER, 'deleteSession', { id: sid });
    expect(await t.db.select('escape_teams', {})).toHaveLength(0);
  });
});

describe('府城科學趣角色', () => {
  it('同組共用角色、只能選清單裡的、老師進度看得到', async () => {
    const t = await setup();
    const sid = await newSession(t);
    const { team } = await t.ok(S1, 'join', { code: '1221-901', team: 'A' });
    expect(team.avatar).toBe('');
    expect(await t.err(S1, 'setAvatar', { teamId: team.id, avatar: 'pikachu' })).toMatch('沒有這個角色');
    await t.ok(S1, 'setAvatar', { teamId: team.id, avatar: 'spoonbill' });
    expect((await t.ok(S2, 'join', { code: '1221-901', team: 'A' })).team.avatar).toBe('spoonbill');
    expect(await t.err(S3, 'setAvatar', { teamId: team.id, avatar: 'salt' })).toBeTruthy();
    expect((await t.ok(TEACHER, 'progress', { id: sid })).teams[0].avatar).toBe('spoonbill');
  });
});

describe('府城科學趣關卡王', () => {
  it('每站最後自動加關卡王（在地情境題）、答對才走下一站、沒有碎片；老師可以關掉', async () => {
    const t = await setup();
    const sid = await t.ok(TEACHER, 'saveSession', { session: { code: '1222-901', title: '府城', cls: '901', settings: { minutes: 30 },
      levels: [{ id: 'static-quiz', units: ['0401'], n: 1 }, { id: 'elec-quiz', units: ['0402'], n: 1 }, { id: 'elec-circuit' }] } });
    const d = await t.ok(S1, 'join', { code: '1222-901', team: 'A' });
    expect(d.levels.map((L: any) => L.id)).toEqual(['static-quiz', 'elec-quiz', 'king-sciencepark-1', 'elec-circuit', 'king-solar-2']);
    expect(d.levels[2]).toMatchObject({ king: true, loc: 'sciencepark', title: '關卡王：南科晶圓廠' });
    const tid = d.team.id;
    await answerCurrent(t, S1, tid, true);
    await answerCurrent(t, S1, tid, true);
    const q = await t.ok(S1, 'question', { teamId: tid });
    expect(q.qid).toBe('TN-01');
    const [row] = await t.db.select('escape_teams', { id: tid });
    const right = (row.perms['TN-01'] as number[]).indexOf(1);   // 正解 B
    expect((await t.ok(S1, 'answer', { teamId: tid, qid: 'TN-01', answer: (right + 1) % 4 })).correct).toBe(false);
    const r = await t.ok(S1, 'answer', { teamId: tid, qid: 'TN-01', answer: right });
    expect(r).toMatchObject({ correct: true, li: 3, cleared: { fragment: '' } });
    expect((await t.ok(S1, 'state', { teamId: tid })).team.frags).toHaveLength(2);
    const p = await t.ok(TEACHER, 'progress', { id: sid });
    expect(p.levels).toHaveLength(5);
    expect(p.questions.find((x: any) => x.qid === 'TN-01')).toMatchObject({ wrong: 1, attempts: 2 });
    await t.ok(TEACHER, 'saveSession', { session: { id: sid, code: '1222-901', title: '府城', cls: '901', settings: { minutes: 30, king: false },
      levels: [{ id: 'static-quiz', units: ['0401'], n: 1 }, { id: 'elec-circuit' }] } });
    expect((await t.ok(S2, 'join', { code: '1222-901', team: 'B' })).levels).toHaveLength(2);
  });

  it('情境題放進共用題庫（可自動組卷）後：一般題目關抽不到，關卡王用題庫的版本', async () => {
    const t = await setup();
    await t.db.insert('questions', [{ id: 'TN-01', unit: '0401', stage: 'L1', form: 'single', concept: '0401-C01', stem: '題庫版接地手環', auto_paper: true, status: 'PUBLISHED',
      options: ['甲', '乙', '丙', '丁'].map(text => ({ text, images: [], misconception: '' })), answer: 'B' }]);
    expect((await t.ok(TEACHER, 'catalog')).units.find((u: any) => u.code === '0401').counts).toEqual({ L1: 1 });
    await t.ok(TEACHER, 'saveSession', { session: { code: '1224-901', title: '府城', cls: '901', settings: { minutes: 30 }, levels: [{ id: 'static-quiz', units: ['0401'], stages: ['L1'], n: 1 }] } });
    const { team } = await t.ok(S1, 'join', { code: '1224-901', team: 'A' });
    const { q } = await answerCurrent(t, S1, team.id, true);
    expect(q.qid).toBe('0401-001');
    expect(await t.ok(S1, 'question', { teamId: team.id })).toMatchObject({ qid: 'TN-01', stem: '題庫版接地手環' });
  });
});

describe('安平港潮汐關（限定觀念）', () => {
  it('只抽潮汐觀念的題目、老師改單元無效、和同單元的其他關不重複、站尾接關卡王 TN-09', async () => {
    const t = await setup();
    const mk = (id: string, concept: string) => ({ id, unit: '0703', stage: 'L1', form: 'single', concept, stem: id, status: 'PUBLISHED',
      options: ['甲', '乙', '丙', '丁'].map(text => ({ text, images: [], misconception: '' })), answer: 'A' });
    await t.db.insert('units', [{ code: '0703', name: '7-3日地月相對運動', ord: 3 }]);
    await t.db.insert('concepts', [{ code: '0703-C05', unit: '0703', name: '潮汐' }]);
    await t.db.insert('questions', [mk('0703-T1', '0703-C05'), mk('0703-T2', '0703-C05'), mk('0703-T3', '0703-C05'), mk('0703-M1', '0703-C01')]);
    const tide = (await t.ok(TEACHER, 'catalog')).levels.find((l: any) => l.id === 'tide-quiz');
    expect(tide).toMatchObject({ scope: '潮汐', counts: { L1: 3, L2: 0 }, loc: 'anping' });
    const lv = (n: number) => [{ id: 'sky-quiz', units: ['0703'], stages: ['L1'], n: 2 }, { id: 'tide-quiz', units: ['0402'], stages: ['L1'], n }];
    const base = { title: '潮汐', cls: '901', settings: { minutes: 30 } };
    expect(await t.err(TEACHER, 'saveSession', { session: { ...base, code: '1230-901', levels: lv(4) } })).toContain('只有 3 題');
    await t.ok(TEACHER, 'saveSession', { session: { ...base, code: '1230-901', levels: lv(2) } });
    for (const team of ['A', 'B', 'C', 'D', 'E']) {
      const d = await t.ok(S1, 'join', { code: '1230-901', team });
      expect(d.levels.map((L: any) => L.id)).toEqual(['sky-quiz', 'king-observatory-0', 'tide-quiz', 'king-anping-1']);
      const [row] = await t.db.select('escape_teams', { id: d.team.id });
      const sky: string[] = row.questions['sky-quiz'], got: string[] = row.questions['tide-quiz'];
      expect(got).toHaveLength(2);
      got.forEach(id => { expect(id).toMatch(/^0703-T/); expect(sky).not.toContain(id); });
      expect(row.questions['king-anping-1']).toEqual(['TN-09']);
    }
  });
});

describe('安平港浮力與壓力關', () => {
  it('抽 8-1203、8-1204；同站兩關只有一個關卡王，跟著站裡最後一關（浮力 TN-10、潮汐 TN-09）', async () => {
    const t = await setup();
    const mk = (id: string, unit: string, concept: string) => ({ id, unit, stage: 'L1', form: 'single', concept, stem: id, status: 'PUBLISHED',
      options: ['甲', '乙', '丙', '丁'].map(text => ({ text, images: [], misconception: '' })), answer: 'A' });
    await t.db.insert('units', [{ code: '0703', name: '7-3日地月相對運動', ord: 3 }, { code: '8-1203', name: '6-3壓力', ord: 4 }, { code: '8-1204', name: '6-4浮力', ord: 5 }]);
    await t.db.insert('concepts', [{ code: '0703-C05', unit: '0703', name: '潮汐' }]);
    await t.db.insert('questions', [mk('0703-T1', '0703', '0703-C05'), mk('8-1203-P1', '8-1203', '8-1203-C01'), mk('8-1204-B1', '8-1204', '8-1204-C01')]);
    const buoy = { id: 'buoyancy-quiz', stages: ['L1'], n: 2 }, tide = { id: 'tide-quiz', stages: ['L1'], n: 1 };
    const cases: [string, object[], string, string][] = [
      ['1231-901', [buoy], 'king-anping-0', 'TN-10'],
      ['1232-901', [tide, buoy], 'king-anping-1', 'TN-10'],
      ['1233-901', [buoy, tide], 'king-anping-1', 'TN-09'],
    ];
    for (const [code, levels, king, qid] of cases) {
      await t.ok(TEACHER, 'saveSession', { session: { title: '浮力', cls: '901', settings: { minutes: 30 }, code, levels } });
      const d = await t.ok(S1, 'join', { code, team: 'A' });
      expect(d.levels.filter((L: any) => L.king).map((L: any) => L.id)).toEqual([king]);
      expect(d.levels.at(-1).id).toBe(king);
      const [row] = await t.db.select('escape_teams', { id: d.team.id });
      expect([...row.questions['buoyancy-quiz']].sort()).toEqual(['8-1203-P1', '8-1204-B1']);
      expect(row.questions[king]).toEqual([qid]);
    }
  });
});

describe('世界篇', () => {
  const WORLD = CATALOG.filter(L => L.tour === 'world');
  const mk = (id: string, unit: string, concept: string) => ({ id, unit, stage: 'L1', form: 'single', concept, stem: id, status: 'PUBLISHED',
    options: ['甲', '乙', '丙', '丁'].map(text => ({ text, images: [], misconception: '' })), answer: 'A' });
  const base = { title: '世界', cls: '901', code: '1225-901' };

  it('七站都有地點、題目範圍和自己的關卡王；關卡王題目完整', () => {
    expect(WORLD).toHaveLength(7);
    const qids = WORLD.map(L => KINGS[L.loc!].qid);
    expect(new Set(qids).size).toBe(7);
    qids.forEach(id => {
      const q = LOCAL_QUESTIONS.find(x => x.id === id)!;
      expect(q.options).toHaveLength(4);
      expect('ABCD').toContain(q.answer);
      expect(q.explanation && q.concept.startsWith(q.unit)).toBeTruthy();
    });
  });

  it('舊場次沒設定就是台南篇；兩篇的關卡不能混用', async () => {
    const t = await setup();
    await newSession(t);
    expect((await t.ok(TEACHER, 'listSessions'))[0].settings.tour).toBe('tainan');
    const c = await t.ok(TEACHER, 'catalog');
    expect(c.tours.map((x: any) => x.id)).toEqual(['tainan', 'world']);
    expect(await t.err(TEACHER, 'saveSession', { session: { ...base, levels: [{ id: 'paris-quiz' }] } })).toContain('不是台南篇');
    expect(await t.err(TEACHER, 'saveSession', { session: { ...base, settings: { tour: 'world' }, levels: [{ id: 'elec-circuit' }] } })).toContain('不是世界篇');
  });

  it('抽限定觀念的題目、站尾接當地關卡王、玩到破關', async () => {
    const t = await setup();
    await t.db.insert('units', [{ code: '8-0504', name: '5-4熱對物質的影響', ord: 3 }, { code: '0702', name: '7-2轉動的地球', ord: 4 }]);
    await t.db.insert('concepts', [{ code: '8-0504-C01', unit: '8-0504', name: '熱脹冷縮' }, { code: '0702-C03', unit: '0702', name: '晝夜長短' }]);
    await t.db.insert('questions', [mk('P1', '8-0504', '8-0504-C01'), mk('P2', '8-0504', '8-0504-C02'), mk('N1', '0702', '0702-C03'), mk('N2', '0702', '0702-C01')]);
    const id = await t.ok(TEACHER, 'saveSession', { session: { ...base, settings: { minutes: 30, tour: 'world' }, levels: [{ id: 'paris-quiz', n: 1 }, { id: 'nordkapp-quiz', n: 1 }] } });
    const d = await t.ok(S1, 'join', { code: base.code, team: 'A' });
    expect(d.session.settings.tour).toBe('world');
    expect(d.levels.map((L: any) => [L.id, L.loc])).toEqual([['paris-quiz', 'paris'], ['king-paris-0', 'paris'], ['nordkapp-quiz', 'nordkapp'], ['king-nordkapp-1', 'nordkapp']]);
    const teamId = d.team.id, [row] = await t.db.select('escape_teams', { id: teamId });
    expect(Object.values(row.questions).flat()).toEqual(expect.arrayContaining(['P1', 'WD-01', 'N1', 'WD-04']));
    let last: any;
    for (const [qid, right] of [['P1', 'A'], ['WD-01', 'B'], ['N1', 'A'], ['WD-04', 'C']]) {
      const q = await t.ok(S1, 'question', { teamId });
      expect(q.qid).toBe(qid);
      last = await t.ok(S1, 'answer', { teamId, qid, answer: row.perms[qid].indexOf('ABCD'.indexOf(right)) });
      expect(last.correct).toBe(true);
    }
    expect(last.status).toBe('finish');
    const p = await t.ok(TEACHER, 'progress', { id });
    expect(p.session.settings.tour).toBe('world');
    expect(p.levels.map((L: any) => L.loc)).toEqual(['paris', 'paris', 'nordkapp', 'nordkapp']);
  });
});

describe('實體關（密碼比對）', () => {
  it('密碼必填、不送到平板、寬鬆比對、扣時、提示、老師看得到正解', async () => {
    const t = await setup();
    expect(normCode(' n e-s，w ')).toBe('NESW');
    expect(normCode('ＮＥＳＷ')).toBe('NESW');
    expect(normCode('1、3、5')).toBe('135');
    // 沒填密碼不能存
    expect(await t.err(TEACHER, 'saveSession', { session: { code: '1221-901', levels: [{ id: 'magnet-physical' }] } })).toContain('密碼');
    const sid = await newSession(t, { levels: [{ id: 'magnet-physical', answer: 'SENW', hint: '右手定則' }, { id: 'custom-physical', answer: '2468', steps: '找講桌下的信封', fragment: '3' }] });
    // 老師看得到密碼；學生的狀態裡沒有
    expect((await t.ok(TEACHER, 'listSessions'))[0].levels[0].answer).toBe('SENW');
    const j = await t.ok(S1, 'join', { code: '1221-901', team: '第1組' });
    const teamId = j.team.id;
    expect(JSON.stringify(j)).not.toContain('SENW');
    expect(JSON.stringify(j)).not.toContain('2468');
    expect(j.levels[0]).toMatchObject({ type: 'physical', size: 1, format: expect.stringContaining('N／E／S／W') });
    expect(j.levels[1].steps).toBe('找講桌下的信封');

    expect(await t.err(S1, 'physical', { teamId, levelId: 'magnet-physical', answer: '  ' })).toContain('請輸入');
    expect(await t.err(S1, 'physical', { teamId, levelId: 'custom-physical', answer: '2468' })).toContain('隊友');
    expect(await t.err(S1, 'circuit', { teamId, taskId: 'E-C1', correct: true })).toContain('不是接線關');
    const before = (await t.ok(S1, 'state', { teamId })).team.endsAt;
    const w = await t.ok(S1, 'physical', { teamId, levelId: 'magnet-physical', answer: 'NEWS' });
    expect(w).toMatchObject({ correct: false, penalty: 30 });
    expect(w.endsAt).toBe(before - 30_000);
    const h = await t.ok(S1, 'hint', { teamId });
    expect(h.text).toBe('右手定則');
    const r1 = await t.ok(S1, 'physical', { teamId, levelId: 'magnet-physical', answer: 's e n w' });
    expect(r1).toMatchObject({ correct: true, gained: 120, cleared: { fragment: '81' }, li: 1 });
    const r2 = await t.ok(S1, 'physical', { teamId, levelId: 'custom-physical', answer: '２４６８' });
    expect(r2).toMatchObject({ correct: true, gained: 150, status: 'finish', cleared: { fragment: '3' } });
    expect((await t.ok(S1, 'state', { teamId })).team.frags).toEqual(['81', '3']);

    const p = await t.ok(TEACHER, 'progress', { id: sid });
    expect(p.teams[0]).toMatchObject({ status: 'finish', attempts: 3, wrong: 1, hints: 1 });
    const q = p.questions.find((x: any) => x.qid === 'magnet-physical');
    expect(q).toMatchObject({ attempts: 2, wrong: 1, right: 'SENW' });
    expect(q.stem).toContain('發電機的磁場');
  });
});

describe('光路關（平板判定）', () => {
  it('任務照順序、答錯扣時、做完三個任務拿碎片', async () => {
    const t = await setup();
    await newSession(t, { levels: [{ id: 'light-optics' }] });
    const j = await t.ok(S1, 'join', { code: '1221-901', team: '第1組' });
    const teamId = j.team.id;
    expect(j.levels[0]).toMatchObject({ type: 'optics', size: 3, tasks: [{ id: 'O-M1' }, { id: 'O-M2' }, { id: 'O-L1' }] });
    expect(await t.err(S1, 'circuit', { teamId, taskId: 'O-M2', correct: true })).toContain('隊友');
    expect((await t.ok(S1, 'circuit', { teamId, taskId: 'O-M1', correct: false, answer: '(5,1)/' })).penalty).toBe(30);
    expect((await t.ok(S1, 'hint', { teamId })).endsAt).toBeTruthy();
    expect((await t.ok(S1, 'circuit', { teamId, taskId: 'O-M1', correct: true })).gained).toBe(120);
    await t.ok(S1, 'circuit', { teamId, taskId: 'O-M2', correct: true });
    const fin = await t.ok(S1, 'circuit', { teamId, taskId: 'O-L1', correct: true });
    expect(fin).toMatchObject({ status: 'finish', cleared: { fragment: '307' } });
    // 結束時間固定在破關那一刻：之後再讀狀態，剩餘時間不會跟著現在減少
    const st1 = await t.ok(S1, 'state', { teamId });
    expect(st1.team.endedAt).toBe(t.clock.now);
    t.clock.now += 600_000;
    const st2 = await t.ok(S1, 'state', { teamId });
    expect(st2.team.endedAt).toBe(st1.team.endedAt);
    expect((await t.ok(S1, 'join', { code: '1221-901', team: '第1組' })).team.endedAt).toBe(st1.team.endedAt);
  });

  it('破關後老師加關卡：時間還沒到就接著玩新關卡，原本的碎片保留', async () => {
    const t = await setup();
    const sid = await newSession(t, { levels: [{ id: 'light-optics' }] });
    const teamId = (await t.ok(S1, 'join', { code: '1221-901', team: '第1組' })).team.id;
    for (const taskId of ['O-M1', 'O-M2', 'O-L1']) await t.ok(S1, 'circuit', { teamId, taskId, correct: true });
    expect((await t.ok(S1, 'state', { teamId })).team.status).toBe('finish');
    await t.ok(TEACHER, 'saveSession', { session: { id: sid, code: '1221-901', title: '電學複習', cls: '901', settings: { minutes: 30, penalty: 30, king: false }, levels: [{ id: 'light-optics' }, { id: 'elec-circuit' }] } });
    const j = await t.ok(S1, 'join', { code: '1221-901', team: '第1組' });
    expect(j.team).toMatchObject({ status: 'playing', li: 1, qi: 0, frags: ['307'], endedAt: null });
    const fin = await t.ok(S1, 'circuit', { teamId, taskId: j.levels[1].tasks[0].id, correct: true });
    expect(fin.status).toBe(j.levels[1].size === 1 ? 'finish' : 'playing');
  });
});

// 真實題庫（專案外，沒有就跳過）：關卡庫每個題目關的預設單元都抽得到足夠題數
const REAL = path.resolve(import.meta.dirname, '../../../系統/部署資料/新版匯入/questions.json');
describe.skipIf(!fs.existsSync(REAL))('真實題庫', () => {
  it('關卡庫的題目關都有足夠題目，輸入制可轉換的題目不少於 0', () => {
    const bank = JSON.parse(fs.readFileSync(REAL, 'utf8')).filter((q: any) => q.status === 'PUBLISHED').map(rowToQuestion);
    for (const L of CATALOG.filter(l => l.type === 'quiz')) {
      const pool = levelPool(bank, L);
      expect(pool.length, L.id).toBeGreaterThanOrEqual(L.n! * 3);
    }
    const elec = levelPool(bank, { units: ['0402', '0403', '0404'], stages: ['L1', 'L2', 'L3'] });
    expect(elec.filter(q => inputSpec(q, true)).length).toBeGreaterThan(0);
  });
});
