// 課堂尖峰模擬（2026-12-30 正式站塞車後加）。只用本機資料，不連正式站。
//   node scripts/load-test.ts <functions 資料夾> <new|old> [人數]
// 「old」＝修正前的前端行為（每 10 秒固定詢問、不等上一次、沒有逾時）。
// 模型：資料庫 10 條連線、CPU 一次算一個；耗時參考正式站 pg_stat_statements（讀題庫一頁 60ms、名單 3ms、其他 1ms）。
// 第 15～40 秒資料庫慢 30 倍（重現 2026-12-30 09:00 的情況）；放棄等待的查詢仍會在資料庫跑完。
// 後端每個執行個體同時處理 5 個請求，不夠就新開（要重讀題庫），處理 60 個後退役；等連線超過 10 秒算失敗。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'rolldown';
import { newPg, pgliteDb } from '../tests/api/pgliteDb.ts';
import { importAll } from './import-lib.ts';

const FN = path.resolve(process.argv[2] || 'supabase/functions'), OLD = process.argv[3] === 'old', N = Number(process.argv[4]) || 30;
const DATA = path.resolve(import.meta.dirname, '../../系統/部署資料/新版匯入');
/** LOAD_DATA＝題庫資料夾、LOAD_OPEN＝單元開放設定（JSON）：試不同開放量（老師 2026-12-31） */
const BANK = process.env.LOAD_DATA ? path.resolve(process.env.LOAD_DATA) : DATA;
const OPEN = process.env.LOAD_OPEN ? JSON.parse(process.env.LOAD_OPEN) as { open: Record<string, string[]>; past: string[] } : null;
const openUnits = new Set(OPEN ? Object.values(OPEN.open).flat() : []);
const UNITS = (process.env.LOAD_UNIT || '0401').split(',');   // 逗號分開：學生輪流分到不同單元
const read = (n: string) => JSON.parse(fs.readFileSync(path.join(DATA, n + '.json'), 'utf8'));
const D = 'school.test', T = 'teacher@' + D, RUN = 80_000, BASE = Date.parse('2026-12-14T02:00:00Z');
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'load-'));
await build({ input: path.join(FN, 'api/handler.ts'), output: { file: path.join(tmp, 'h.mjs'), format: 'esm' }, logLevel: 'silent' });
let boots = 0;
const boot = async () => ({ served: 0, handle: (await import(pathToFileURL(path.join(tmp, 'h.mjs')).href + '?i=' + ++boots)).handle as (...a: any[]) => Promise<any> });

const raw: any = pgliteDb(await newPg());
const roster = read('roster').filter((r: any) => r.cls === '303').slice(0, 1);
const all = [...Array(N)].map((_, i) => ({ ...roster[0], cls: '303', seat: String(i + 1), name: '學生' + (i + 1) }));
const bankOf = (n: string) => JSON.parse(fs.readFileSync(path.join(BANK, n + '.json'), 'utf8'));
const reviewsOf = new Set(bankOf('review_members').map((r: any) => r.review));
const qs = bankOf('questions').filter((x: any) => !OPEN || openUnits.has(x.unit) || reviewsOf.has(x.unit));
await importAll(raw, { units: bankOf('units'), unit_stages: bankOf('unit_stages'), review_members: bankOf('review_members'), concepts: bankOf('concepts'), misconceptions: bankOf('misconceptions'), questions: qs, question_templates: bankOf('question_templates'), roster: all } as any, { name: '測', domain: D, ownerEmail: T });
if (OPEN) await raw.insert('settings', [{ org_id: (await raw.select('organizations'))[0].id, key: '單元開放', value: JSON.stringify(OPEN) }]);
const cached = new Map<string, any[]>();   // 題目不會變：同一種查詢只真的讀一次，時間另外模擬
const warm = await boot();
const direct = async (e: string, action: string, args = {}) => { const r = await warm.handle({ db: raw, now: BASE, images: async () => ({}) }, e, { action, args }); if (!r.ok) throw new Error(action + r.error); return r.data; };
if (OPEN) await direct(T, 'openHome');   // 備好關卡清單（正式站是老師開放單元時就存好）
for (let i = 1; i <= N; i++) await direct(`s${i}@${D}`, 'bind', { cls: '303', seat: String(i) });
await direct(T, 'approveAll');
for (let i = 1; i <= N; i++) await direct(`s${i}@${D}`, 'setGroup', { group: String(1 + i % 6), role: i <= 6 ? '組長' : '組員' });

// ---- 資料庫 ----
const t0 = Date.now(), el = () => Date.now() - t0;
let loaded = 0;
let used = 0, queries = 0, mb = 0, maxWait = 0;
const q: (() => void)[] = [];
const acquire = () => new Promise<void>((ok, no) => {
  if (used < 10) { used++; ok(); return; }
  const go = () => { clearTimeout(t); ok(); };
  const t = setTimeout(() => { q.splice(q.indexOf(go), 1); no(new Error('Timed out acquiring connection from connection pool.')); }, 10_000);
  q.push(go); maxWait = Math.max(maxWait, q.length);
});
const release = () => { const n = q.shift(); if (n) n(); else used--; };
let cpu = Promise.resolve(), cpuMs = 0;
const query = async (cost: number) => {
  await acquire(); queries++; cpuMs += cost;
  try { await (cpu = cpu.then(() => sleep(cost * (el() > 15_000 && el() < 40_000 ? 30 : 1)))); await sleep(7); } finally { release(); }
};
// 修正後的後端：讀 12 秒、寫 25 秒沒回應就放棄（index.ts timedFetch）
const once = (cost: number, limit = 12_000) => {
  const p = query(cost); if (OLD) return p;
  p.catch(() => {});
  return Promise.race([p, sleep(limit).then(() => { throw new Error('TimeoutError: Signal timed out.'); })]);
};
const db: any = new Proxy(raw, { get: (o, k: string) => async (...a: any[]) => {
  if (k === 'select' && a[0] === 'questions') {
    const key = JSON.stringify(a);
    if (!cached.has(key)) cached.set(key, await raw.select(...a));
    const rows = cached.get(key)!, pages = Math.floor(rows.length / 1000) + 1;
    loaded = Math.max(loaded, rows.length);
    for (let i = 0; i < pages; i++) { mb += JSON.stringify(rows.slice(i * 1000, i * 1000 + 1000)).length / 1e6; await once(60); }
    return rows;
  }
  await once(a[0] === 'roster' ? 3 : 1, k === 'select' ? 12_000 : 25_000);
  return o[k](...a);
} });
// ---- 後端 ----
interface Iso { served: number; busy: number; handle: (...a: any[]) => Promise<any> }
let pool: Iso[] = [];
const auth = new Map<string, number>();
const server = async (email: string, action: string, args: any) => {
  let iso = pool.find(p => p.busy < 5 && p.served < 60);
  if (!iso) { iso = { busy: 0, ...(await boot()) }; pool = [...pool.filter(p => p.served < 60), iso]; }
  iso.served++; iso.busy++;
  try {
    // 登入驗證：修正後同一個執行個體記 1 分鐘
    const k = pool.indexOf(iso) + email;
    if (OLD || (auth.get(k) || 0) < el()) { await once(3); auth.set(k, el() + 60_000); }
    return await iso.handle({ db, now: BASE + el(), images: async () => ({}), pollCacheMs: 20_000 }, email, { action, args });
  } finally { iso.busy--; }
};
// ---- 學生 ----
const lat: Record<string, { at: number; ms: number; ok: boolean }[]> = {};
let inflight = 0, peak = 0;
const call = async (e: string, action: string, args: any = {}) => {
  const s = Date.now(), at = el(); peak = Math.max(peak, ++inflight);
  const p = server(e, action, args).catch(x => ({ ok: false, error: String(x) })).finally(() => inflight--);
  const limit = OLD ? 150_000 : action === 'submit' ? 45_000 : action === 'classCheck' ? 20_000 : 30_000;
  const r: any = await Promise.race([p, sleep(limit).then(() => ({ ok: false, error: '逾時' }))]);
  (lat[action] ||= []).push({ at, ms: Date.now() - s, ok: r.ok });
  return r;
};
let submitted = 0;
const retry = async (e: string, a: string, args = {}) => { while (el() < RUN) { const r = await call(e, a, args); if (r.ok) return r.data; await sleep(3_000); } return null; };
const student = async (i: number) => {
  const e = `s${i}@${D}`;
  await sleep(Math.random() * 8_000);
  if (!(await retry(e, 'init'))) return;
  if (OLD) { const t = setInterval(() => { call(e, 'classCheck'); }, 10_000); setTimeout(() => clearInterval(t), RUN - el()); }
  else (async () => { let f = 0; while (el() < RUN) { await sleep(Math.min(60_000, 10_000 * 2 ** Math.min(f, 3)) * (0.85 + Math.random() * 0.3)); if (el() < RUN) f = (await call(e, 'classCheck')).ok ? 0 : f + 1; } })();
  await sleep(1_000 + Math.random() * 2_000);
  const p = await retry(e, 'start', { unit: UNITS[i % UNITS.length], stage: 'L1' });
  if (!p) return;
  await sleep(Math.max(0, 25_000 + Math.random() * 30_000 - el()));   // 交卷分散在第 25～55 秒，含資料庫變慢的時候
  if (await retry(e, 'submit', { attemptId: p.attemptId, answers: {}, mode: '獨立完成' })) submitted++;
};
await Promise.race([Promise.all([...Array(N)].map((_, i) => student(i + 1))).then(() => sleep(Math.max(0, RUN - el()))), sleep(RUN + 2_000)]);
console.log(`【${OLD ? '修正前' : '修正後'}】${N} 人、開放 ${loaded} 題，${Math.round(el() / 1000)} 秒：資料庫查詢 ${queries} 次、讀 ${mb.toFixed(0)} MB、最多同時 ${peak} 個請求、排隊等連線最多 ${maxWait}、資料庫工作量 ${(cpuMs / 1000).toFixed(1)} 秒、後端開機 ${boots - 1} 次、交卷成功 ${submitted}/${N}`);
for (const [a, l] of Object.entries(lat)) for (const [w, x, y] of [['變慢前', 0, 15], ['變慢中', 15, 40], ['恢復後', 40, 99]] as const) {
  const v = l.filter(z => z.at >= x * 1000 && z.at < y * 1000).sort((m, n) => m.ms - n.ms);
  if (v.length) console.log(`  ${a} ${w}：${v.length} 次、失敗 ${v.filter(z => !z.ok).length}、一半在 ${(v[v.length >> 1].ms / 1000).toFixed(1)} 秒內、最久 ${(v.at(-1)!.ms / 1000).toFixed(1)} 秒`);
}
const left = (await raw.select('active_attempts')).length, done = await raw.select('quest_attempts'), items = (await raw.select('attempt_items')).length;
console.log(`  資料核對：成績 ${done.length} 筆、明細 ${items} 筆、作答中 ${left} 份`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
