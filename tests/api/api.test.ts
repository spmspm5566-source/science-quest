// API 整段流程測試：PGlite 套正式 migration → 匯入真實題庫與名單 → 模擬學生登入、綁定、分組、闖關、共學。
// 真實資料在專案外（版權、個資），沒有匯出檔就跳過。
import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { newPg, pgliteDb } from './pgliteDb.ts';
import { importAll, type ImportData } from '../../scripts/import-lib.ts';
import { handle, type Call } from '../../supabase/functions/api/handler.ts';
import { dropBankCache, rowToQuestion } from '../../supabase/functions/api/context.ts';
import { LETTERS, prepareBank, type Question } from '../../supabase/functions/_shared/core/index.ts';
import { imageKey } from '../../supabase/functions/_shared/imageKey.ts';
import type { Db } from '../../supabase/functions/_shared/db.ts';

const DIR = path.resolve(__dirname, '../../../系統/部署資料/新版匯入');
const IMG = path.resolve(__dirname, '../../../系統/部署資料/images');
const has = fs.existsSync(path.join(DIR, 'roster.json'));
const read = (n: string) => JSON.parse(fs.readFileSync(path.join(DIR, n + '.json'), 'utf8'));

// 2026-12-14（星期一）台灣時間 10:00＝在校時間
let now = Date.parse('2026-12-14T02:00:00Z');
const DOMAIN = 'school.test';

describe.skipIf(!has)('API 流程（真實題庫）', () => {
  let db: Db;
  let bank: Record<string, Question>;
  const call = (email: string, action: string, args: Record<string, unknown> = {}, as?: string) =>
    handle({ db, now, images: async names => Object.fromEntries(names.map(n => [n, 'https://img/' + n])) }, email, { action, args, as } as Call);
  const ok = async (email: string, action: string, args: Record<string, unknown> = {}) => {
    const r = await call(email, action, args);
    if (!r.ok) throw new Error(action + '：' + r.error);
    return r.data as any;
  };
  const err = async (email: string, action: string, args: Record<string, unknown> = {}) => {
    const r = await call(email, action, args);
    expect(r.ok).toBe(false);
    return (r as any).error as string;
  };
  /** 依「進行中」的選項順序算出正確（或全錯）答案 */
  async function answersFor(attemptId: string, right: boolean) {
    const [act] = await db.select('active_attempts', { id: attemptId });
    const out: Record<string, unknown> = {};
    for (const id of act.question_ids as string[]) {
      const q = act.generated?.[id] || bank[id];
      const perm = act.option_orders?.[id] || [];
      if (q.form === 'single') {
        const pos = perm.indexOf((LETTERS as readonly string[]).indexOf(q.answer));
        out[id] = right ? pos : (pos + 1) % perm.length;
      } else if (q.form === 'word_bank') out[id] = right ? q.wordAnswers : [];
      else if (q.form === 'cloze') out[id] = right ? q.answer.split('|')[0] : '錯';
      else out[id] = right ? q.answer : '-99999';
    }
    return out;
  }
  async function bindAs(email: string, cls: string, seat: string, group: string, role: string) {
    await ok(email, 'bind', { cls, seat });
    await db.update('roster', { cls, seat }, { email, pending_email: null });   // 老師確認（老師端還沒做，直接寫）
    await ok(email, 'setGroup', { group, role });
  }

  beforeAll(async () => {
    dropBankCache();
    db = pgliteDb(await newPg());
    const data: ImportData = {
      units: read('units'), unit_stages: read('unit_stages'), concepts: read('concepts'), misconceptions: read('misconceptions'),
      questions: read('questions'), question_templates: read('question_templates'), roster: read('roster'),
    };
    await importAll(db, data, { name: '測試國中', domain: DOMAIN, ownerEmail: 'teacher@' + DOMAIN, ownerName: '老師' });
    await importAll(db, data, { name: '測試國中', domain: DOMAIN, ownerEmail: 'teacher@' + DOMAIN });   // 重複匯入不出錯
    bank = Object.fromEntries(prepareBank(data.questions.map(rowToQuestion)).map(q => [q.id, q]));
  }, 120_000);

  it('匯入：題數、名單、重複匯入不會多出資料', async () => {
    expect((await db.select('questions')).length).toBe(4024);   // 含 L0 背誦
    expect((await db.select('roster')).length).toBe(125);
    expect((await db.select('organizations')).length).toBe(1);
  });

  it('題庫用到的圖片都在圖片資料夾，而且 Storage 名稱不重複', () => {
    const files = new Set(fs.readdirSync(IMG));
    const used = new Set<string>();
    for (const q of read('questions')) [...q.stem_images, ...q.group_images, ...q.explanation_images, ...q.options.flatMap((o: any) => o.images)].forEach(n => used.add(n));
    for (const c of read('concepts')) c.figures.forEach((n: string) => used.add(n));
    const missing = [...used].filter(n => !files.has(n));
    expect(missing).toEqual([]);
    const keys = new Set([...files].map(imageKey));
    expect(keys.size).toBe(files.size);
    expect([...keys].every(k => /^[\w.-]+$/.test(k))).toBe(true);
  });

  it('不是學校網域的帳號不能登入', async () => {
    expect(await err('someone@gmail.com', 'init')).toMatch(/不是學校帳號/);
  });

  it('第一次登入：選班級座號 → 申請 → 等老師確認', async () => {
    const r = await ok('s1@' + DOMAIN, 'init');
    expect(r.bind.find((x: any) => x.cls === '303').seats).toContain('1');
    expect(r.bind.find((x: any) => x.cls === '202').seats).not.toContain('12');   // 自學不能登入
    const name = (await ok('s1@' + DOMAIN, 'bindLookup', { cls: '303', seat: '1' })).name;
    expect(name).toBeTruthy();
    await ok('s1@' + DOMAIN, 'bind', { cls: '303', seat: '1' });
    expect((await ok('s1@' + DOMAIN, 'init')).pending.name).toBe(name);
    expect(await err('s9@' + DOMAIN, 'bind', { cls: '303', seat: '1' })).toMatch(/已經有人申請/);
    await ok('s1@' + DOMAIN, 'cancelBind');
    expect((await ok('s1@' + DOMAIN, 'init')).bind).toBeTruthy();
  });

  it('闖關：共同卷過關 → 下一關解鎖 → 重複練習不改狀態', async () => {
    const s1 = 's1@' + DOMAIN;
    await bindAs(s1, '303', '1', '1', '組長');
    let r = await ok(s1, 'init');
    expect(r.me.student.scene).toBe('原班');
    const u = r.units.find((x: any) => x.unit === '0401');
    expect(u.stages.map((x: any) => x.stage)).toEqual(['L1', 'L2', 'L3', 'L5']);
    expect(u.stages[0].status).toBe('可作答');
    expect(u.stages[1].status).toBe('未解鎖');
    expect(r.units.some((x: any) => x.unit === '04OL')).toBe(false);   // 舊綱題不開放
    expect(r.units.some((x: any) => x.unit.startsWith('8-'))).toBe(true);   // 三年級看得到二年級單元

    const p = await ok(s1, 'start', { unit: '0401', stage: 'L1' });
    expect(p.kind).toBe('A');
    expect(p.items.length).toBe(10);
    expect(JSON.stringify(p.items)).not.toMatch(/"answer"/);   // 答案不會送到平板
    const again = await ok(s1, 'start', { unit: '0401', stage: 'L1' });
    expect(again.attemptId).toBe(p.attemptId);   // 重複按開始：同一份卷
    const res = await ok(s1, 'submit', { attemptId: p.attemptId, answers: await answersFor(p.attemptId, true), mode: '獨立完成' });
    expect(res.score).toBe(100);
    expect(res.status).toBe('已過關');
    expect(res.counted.score).toBe(100);
    expect(await err(s1, 'submit', { attemptId: p.attemptId, answers: {}, mode: '獨立完成' })).toMatch(/交過了|找不到/);

    r = await ok(s1, 'init');
    expect(r.units.find((x: any) => x.unit === '0401').stages[1].status).toBe('可作答');

    const pr = await ok(s1, 'start', { unit: '0401', stage: 'L1' });
    expect(pr.kind).toBe('practice');
    const pres = await ok(s1, 'submit', { attemptId: pr.attemptId, answers: await answersFor(pr.attemptId, false) });
    expect(pres.status).toBe('已過關');
    expect(pres.wrong.length).toBe(pres.total);
    const w = await ok(s1, 'start', { unit: '0401', stage: 'L1', kind: 'wrong' });
    expect(w.kind).toBe('wrong');
    expect(w.items.length).toBeGreaterThan(0);
  });

  it('同一份共同卷給全班；沒過 → 可再作答（只能看提示）→ 再沒過 → 待共學 → 組長共學解鎖', async () => {
    const s1 = 's1@' + DOMAIN, s2 = 's2@' + DOMAIN;
    await bindAs(s2, '303', '2', '1', '組員');
    const a = await ok(s2, 'start', { unit: '0401', stage: 'L1' });
    const [c] = await db.select('common_papers', { unit: '0401', stage: 'L1' });
    expect([...a.items.map((x: any) => x.qid)].sort()).toEqual([...c.question_ids].sort());
    await ok(s2, 'submit', { attemptId: a.attemptId, answers: await answersFor(a.attemptId, true), mode: '獨立完成' });

    let p = await ok(s2, 'start', { unit: '0401', stage: 'L2' });
    let r = await ok(s2, 'submit', { attemptId: p.attemptId, answers: Object.fromEntries(Object.entries(await answersFor(p.attemptId, true)).slice(0, 6)), mode: '獨立完成' });   // 60 分
    expect(r.status).toBe('可再作答');
    p = await ok(s2, 'start', { unit: '0401', stage: 'L2' });
    expect(p.kind).toBe('personal');
    expect(p.attemptNo).toBe(2);
    expect(p.canHint).toBe(true);
    const hint = await ok(s2, 'reveal', { attemptId: p.attemptId, qid: p.items[0].qid });
    expect(hint.hint).toBe(true);
    expect(hint.answer).toBeUndefined();
    const ans = await answersFor(p.attemptId, true);
    const wrongAns = await answersFor(p.attemptId, false);
    for (const id of Object.keys(ans).slice(0, 3)) ans[id] = wrongAns[id];   // 錯 3 題＋看提示 1 題 → 最多 60 分
    r = await ok(s2, 'submit', { attemptId: p.attemptId, answers: ans, mode: '獨立完成' });
    for (const w of r.wrong) expect(p.items[w.no - 1].qid).toBe(w.qid);   // 結果頁的題號＝考卷上的題號
    expect(r.wrong.find((x: any) => x.qid === p.items[0].qid).yourAnswer).toMatch(/看過提示/);   // 看了提示的題目不計分
    expect(r.status).toBe('待共學');
    expect(await err(s2, 'start', { unit: '0401', stage: 'L2' })).toMatch(/共學/);

    expect(await err(s1, 'coopDone', { unit: '0401', stage: 'L2' })).toMatch(/還沒通過/);
    const q = await ok(s1, 'start', { unit: '0401', stage: 'L2' });
    await ok(s1, 'submit', { attemptId: q.attemptId, answers: await answersFor(q.attemptId, true), mode: '獨立完成' });
    expect((await ok(s1, 'init')).coopTodo).toEqual([expect.objectContaining({ unit: '0401', stage: 'L2', n: 1 })]);
    const done = await ok(s1, 'coopDone', { unit: '0401', stage: 'L2' });
    expect(done.count).toBe(1);
    const st = (await ok(s2, 'init')).units.find((x: any) => x.unit === '0401').stages[1].status;
    expect(st).toBe('可再作答');
    expect((await ok(s1, 'group')).members.length).toBe(2);
  });

  it('被協助過關 → 待獨立作答', async () => {
    const s3 = 's3@' + DOMAIN;
    await bindAs(s3, '303', '3', '2', '組員');
    const p = await ok(s3, 'start', { unit: '0401', stage: 'L1' });
    expect(await err(s3, 'submit', { attemptId: p.attemptId, answers: {}, mode: '被協助' })).toMatch(/協助者/);
    const r = await ok(s3, 'submit', { attemptId: p.attemptId, answers: await answersFor(p.attemptId, true), mode: '被協助', helper: '王小明' });
    expect(r.status).toBe('待獨立作答');
  });

  it('在家自學：單元還沒上完只能做前兩關', async () => {
    const s1 = 's1@' + DOMAIN;
    const keep = now;
    now = Date.parse('2026-12-14T12:00:00Z');   // 台灣 20:00
    try {
      const r = await ok(s1, 'init');
      expect(r.me.student.scene).toBe('在家自學');
      const u = r.units.find((x: any) => x.unit === '0401');
      expect(u.stages[2].homeBlocked).toBe(true);
      await db.insert('unit_done', [{ org_id: (await db.select('organizations'))[0].id, cls: '303', unit: '0401', done: true }]);
      expect((await ok(s1, 'init')).units.find((x: any) => x.unit === '0401').stages[2].homeBlocked).toBe(false);
    } finally { now = keep; }
  });

  it('L0 背誦：看背誦內容 → 抽 25 格 → 沒及格補考（錯的優先、不共學）→ 補考及格最高 70 → 下一關解鎖、平時成績另一筆', async () => {
    const s8 = 's8@' + DOMAIN;
    await bindAs(s8, '303', '8', '3', '組員');
    let u = (await ok(s8, 'init')).units.find((x: any) => x.unit === '0702');
    expect(u.stages.map((x: any) => x.stage)[0]).toBe('L0');
    expect(u.stages[0].status).toBe('可作答');
    expect(u.stages[1].status).toBe('未解鎖');   // 背誦過了才開 L1
    const sheet = await ok(s8, 'recite', { unit: '0702' });
    expect(sheet.blanks).toBe(60);
    expect(sheet.perPaper).toBe(25);   // 48 格的一半超過 20 → 25 格
    expect(sheet.pass).toBe(70);
    expect(sheet.sheet[0].head).toBe('一、晝夜交替');

    const p1 = await ok(s8, 'start', { unit: '0702', stage: 'L0' });
    expect(p1.items.length).toBe(25);
    expect(p1.canReveal).toBe(false);
    expect(p1.canHint).toBe(false);
    const asked = p1.cloze.flatMap((g: any) => g.parts.filter((x: any) => x.qid).map((x: any) => x.qid));
    expect(asked.sort()).toEqual(p1.items.map((x: any) => x.qid).sort());
    expect(JSON.stringify(p1.cloze)).not.toMatch(/\{\{/);   // 抽到的格子不送答案
    // 對 16 格（64 分）→ 沒及格
    const a1 = await answersFor(p1.attemptId, true);
    const ids1 = Object.keys(a1);
    ids1.slice(16).forEach(id => { a1[id] = '錯'; });
    const r1 = await ok(s8, 'submit', { attemptId: p1.attemptId, answers: a1, mode: '獨立完成' });
    expect(r1.score).toBe(64);
    expect(r1.status).toBe('可再作答');
    expect(r1.counted.score).toBe(64);
    expect(r1.wrong[0].stem).toMatch(/（　　）/);
    const shown = p1.cloze.flatMap((g: any) => g.parts.filter((x: any) => x.qid).map((x: any) => x.qid));   // 結果頁的格號＝考卷上的格號
    for (const w of r1.wrong) expect(shown[w.no - 1]).toBe(w.qid);

    // 補考：上次錯的 9 格都會出（最多一半 12 格）；60 分以上沒及格不用共學，低於 60 分要老師或組長確認
    const p2 = await ok(s8, 'start', { unit: '0702', stage: 'L0' });
    expect(p2.items.length).toBe(25);
    // 有多種問法的句子換另一種問法（同一句、不同問法）
    const ids2 = p2.items.map((x: any) => x.qid) as string[];
    ids1.slice(16).forEach(id => {
      const m = id.match(/^(.+-B\d+)-v(\d+)-\d+$/);
      if (!m) expect(ids2).toContain(id);
      else expect(ids2.some(x => x.startsWith(m[1] + '-v') && !x.startsWith(m[1] + '-v' + m[2] + '-'))).toBe(true);
    });
    const r2 = await ok(s8, 'submit', { attemptId: p2.attemptId, answers: {}, mode: '獨立完成' });
    expect(r2.status).toBe('待共學');
    expect(r2.message).toMatch(/低於 60 分.*背誦內容/);
    expect((await call(s8, 'start', { unit: '0702', stage: 'L0' })).ok).toBe(false);
    const dl = await ok('teacher@' + DOMAIN, 'dashboard', { view: '原班|303', unit: '0702' });
    await ok('teacher@' + DOMAIN, 'teacherCoop', { gk: dl.pendingCoop.find((x: any) => x.stage === 'L0').gk, unit: '0702', stage: 'L0' });

    // 再補考 96 分 → 及格，採計最高 70
    const p3 = await ok(s8, 'start', { unit: '0702', stage: 'L0' });
    const a3 = await answersFor(p3.attemptId, true);
    a3[Object.keys(a3)[0]] = '';
    const r3 = await ok(s8, 'submit', { attemptId: p3.attemptId, answers: a3, mode: '獨立完成' });
    expect(r3.score).toBe(96);
    expect(r3.status).toBe('已過關');
    expect(r3.counted.score).toBe(70);
    u = (await ok(s8, 'init')).units.find((x: any) => x.unit === '0702');
    expect(u.stages[1].status).toBe('可作答');

    const g = await ok('teacher@' + DOMAIN, 'grades', { view: '原班|303' });
    expect(g.recites.map((x: any) => x.unit)).toEqual(['0702']);
    const row = g.rows.find((x: any) => x.seat === '8');
    expect(row.cscores['0702']).toBe(70);
    expect(row.cdetail['0702']).toMatch(/補考/);
    // 稽核 CTRL-01：背誦格不混進綜合複習（只過了背誦 → 還沒有可複習的階段）
    expect(await err(s8, 'review', { units: ['0702'], stage: '全部', n: 10 })).toMatch(/還沒有已過關/);
  });

  it('校外測試帳號：沒加入不能登入；加入後只能選測試座號；移除後不能登入、座號解除', async () => {
    const T = 'teacher@' + DOMAIN, G = 'tester@gmail.com';
    const [org] = await db.select('organizations', {});
    await db.insert('roster', [1, 2].map(i => ({ org_id: org.id, cls: '399', seat: String(i), name: '測試學生' + i, note: '測試用' })));
    expect(await err(G, 'init')).toMatch(/不是學校帳號/);
    expect(await err(T, 'addGuest', { email: 's20@' + DOMAIN })).toMatch(/學校帳號不用加/);
    await ok(T, 'addGuest', { email: 'Tester@Gmail.com', name: '朋友' });
    const n = await ok(G, 'init');
    expect(n.guestNotice.items.join()).toMatch(/不涉及任何商業行為/);
    expect(await err(G, 'bind', { cls: '399', seat: '2' })).toMatch(/測試須知/);
    expect(await err(G, 'guestAgree', { notice: 'old' })).toMatch(/已更新/);
    await ok(G, 'guestAgree', { notice: n.guestNotice.version });
    expect((await ok(T, 'guests'))[0].agreedAt).toBeTruthy();
    const r = await ok(G, 'init');
    expect(r.me.guest).toBe(true);
    expect(r.bind.map((x: any) => x.cls)).toEqual(['399']);
    expect(await err(G, 'bind', { cls: '303', seat: '21' })).toMatch(/只能選測試班/);
    await ok(G, 'bind', { cls: '399', seat: '2' });
    await db.update('roster', { cls: '399', seat: '2' }, { email: G, pending_email: null });
    await ok(G, 'setGroup', { group: '1', role: '組員' });
    const gi = await ok(G, 'init');
    expect(gi.me.student.cls).toBe('399');
    // 2026-12-16 起題庫全部開放（含出版社題庫），和本校學生一樣
    const st = gi.units.flatMap((u: any) => u.stages.filter((x: any) => x.status === '可作答').map((x: any) => [u.unit, x.stage]));
    expect(st.length).toBeGreaterThan(0);
    const gp = await ok(G, 'start', { unit: st[0][0], stage: st[0][1] });
    expect(gp.items.length).toBeGreaterThan(0);
    expect((await ok(T, 'guests')).map((x: any) => x.email)).toEqual([G]);
    await ok(T, 'removeGuest', { email: G });
    expect(await err(G, 'init')).toMatch(/不是學校帳號/);
    expect((await db.select('roster', { cls: '399', seat: '2' }))[0].email).toBeNull();
  });

  it('綜合複習、學習紀錄', async () => {
    const s1 = 's1@' + DOMAIN;
    expect(await err(s1, 'review', { units: ['0402'], stage: '全部', n: 10 })).toMatch(/還沒有已過關/);
    const p = await ok(s1, 'review', { units: ['0401'], stage: '全部', n: 12 });
    expect(p.kind).toBe('review');
    expect(p.items.length).toBe(12);
    const r = await ok(s1, 'submit', { attemptId: p.attemptId, answers: await answersFor(p.attemptId, true) });
    expect(r.score).toBe(100);
    const rec = await ok(s1, 'records');
    expect(rec.attempts.map((a: any) => a.kind)).toEqual(['A', 'practice', 'A', 'review']);
    expect(rec.stageAvg.length).toBeGreaterThan(0);
    // 稽核 CTRL-02：結果頁的錯題帶選項（含圖）、你選的和正解位置；詳解代號跟著洗牌
    const p2 = await ok(s1, 'review', { units: ['0401'], stage: '全部', n: 10 });
    const r2 = await ok(s1, 'submit', { attemptId: p2.attemptId, answers: {} });
    const singles = r2.wrong.filter((w: any) => bank[w.qid].form === 'single');
    expect(singles.length).toBeGreaterThan(0);
    singles.forEach((w: any) => {
      expect(w.options.length).toBeGreaterThanOrEqual(2);
      expect(w.rightPos).toBeGreaterThanOrEqual(0);
      expect(w.yourPos).toBe(-1);
      expect(w.rightAnswer.startsWith('(' + 'ABCD'[w.rightPos] + ')')).toBe(true);
    });
    expect(r2.images).toBeTypeOf('object');
  });

  it('老師可以冒用學生身分測試', async () => {
    const [row] = await db.select('roster', { cls: '303', seat: '1' });
    const r = await call('teacher@' + DOMAIN, 'init', {}, row.id);
    expect(r.ok).toBe(true);
    expect((r as any).data.me.impersonating).toBe(true);
    expect((await ok('teacher@' + DOMAIN, 'init')).me.isTeacher).toBe(true);
  });
});
