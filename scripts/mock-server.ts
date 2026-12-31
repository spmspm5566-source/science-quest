// 本機假資料伺服器（npm run dev:mock）：PGlite 套正式 migration、匯入專案外的真實題庫與名單，跑同一份 handle()。
// 只在自己電腦上用；題庫、名單、圖片都從 ../系統/部署資料 讀，不會打包進網頁。
import fs from 'node:fs';
import path from 'node:path';
import { newPg, pgliteDb } from '../tests/api/pgliteDb.ts';
import { importAll, type ImportData } from './import-lib.ts';
import { handle, type Call } from '../supabase/functions/api/handler.ts';
import { dropBankCache, rowToQuestion } from '../supabase/functions/api/context.ts';
import { LETTERS, expandReviews, prepareBank, type Question } from '../supabase/functions/_shared/core/index.ts';
import type { Db } from '../supabase/functions/_shared/db.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
/** MOCK_DATA＝待匯入資料夾（內含 新版匯入、images），上線前先看新題庫；MOCK_DATA 有設時，還沒開放的單元也全部打開（只影響本機假資料） */
const PREVIEW = process.env.MOCK_DATA;
const BASE_DIR = PREVIEW ? path.resolve(ROOT, PREVIEW) : path.resolve(ROOT, '../系統/部署資料');
const DATA = path.join(BASE_DIR, '新版匯入');
const IMG = path.join(BASE_DIR, 'images');
export const DOMAIN = 'school.test';
export const TEACHER = 'teacher@' + DOMAIN;

/** 假時鐘：預設從 2026-12-14（星期一）台灣 10:00 開始走，在校時間＝原班。MOCK_NOW 可改。 */
const BASE = Date.parse(process.env.MOCK_NOW || '2026-12-14T02:00:00Z'), STARTED = Date.now();
const now = () => BASE + (Date.now() - STARTED);

let db: Db;
let bank: Record<string, Question> = {};
const images = async (names: string[]) => Object.fromEntries(names.map(n => [n, '/__mock/img/' + encodeURIComponent(n)]));
const run = (email: string, call: Call) => handle({ db, now: now(), images }, email, call);

async function ok(email: string, action: string, args: Record<string, unknown> = {}) {
  const r = await run(email, { action, args });
  if (!r.ok) throw new Error(action + '：' + r.error);
  return r.data as any;
}
/** 依卷上的選項順序算出全對或全錯的答案（種資料用） */
async function answers(attemptId: string, right: boolean) {
  const [act] = await db.select('active_attempts', { id: attemptId });
  const out: Record<string, unknown> = {};
  for (const id of act.question_ids as string[]) {
    const q: Question = act.generated?.[id] || bank[id];
    const perm: number[] = act.option_orders?.[id] || [];
    if (q.form === 'single') { const pos = perm.indexOf((LETTERS as readonly string[]).indexOf(q.answer)); out[id] = right ? pos : (pos + 1) % perm.length; }
    else if (q.form === 'word_bank') out[id] = right ? q.wordAnswers : [];
    else out[id] = right ? q.answer : '-99999';
  }
  return out;
}
async function play(email: string, unit: string, stage: string, right: boolean) {
  const p = await ok(email, 'start', { unit, stage });
  return ok(email, 'submit', { attemptId: p.attemptId, answers: await answers(p.attemptId, right), mode: '獨立完成' });
}

/** 示範用帳號：303 班 1～5 號已綁定分組，new 還沒綁定 */
export const ACCOUNTS = [
  { email: TEACHER, label: '老師（系統管理者）' },
  { email: 's1@' + DOMAIN, label: '303 班 1 號（第 1 組組長）' },
  { email: 's2@' + DOMAIN, label: '303 班 2 號（第 1 組組員，待共學）' },
  { email: 's3@' + DOMAIN, label: '303 班 3 號（第 1 組助教，已過第 2 關）' },
  { email: 's4@' + DOMAIN, label: '303 班 4 號（第 2 組組長）' },
  { email: 's5@' + DOMAIN, label: '303 班 5 號（第 2 組組員，待共學）' },
  { email: 'new@' + DOMAIN, label: '還沒綁定的新學生' },
];

async function seed() {
  const seats: [string, string, string, string][] = [['s1', '1', '1', '組長'], ['s2', '2', '1', '組員'], ['s3', '3', '1', '助教'], ['s4', '4', '2', '組長'], ['s5', '5', '2', '組員']];
  for (const [u, seat] of seats) await ok(u + '@' + DOMAIN, 'bind', { cls: '303', seat });
  await ok(TEACHER, 'approveAll');
  for (const [u, , g, role] of seats) await ok(u + '@' + DOMAIN, 'setGroup', { group: g, role });
  const s = (n: number) => 's' + n + '@' + DOMAIN;
  await play(s(1), '0401', 'L1', true);
  await play(s(2), '0401', 'L1', true);
  await play(s(2), '0401', 'L2', false);   // 低於 60 分 → 第 1 次就待共學
  await play(s(3), '0401', 'L1', true);
  await play(s(3), '0401', 'L2', true);   // 助教已過關：組長今天沒登入時可以代按共學完成
  await play(s(4), '0401', 'L1', true);
  await play(s(4), '0401', 'L2', true);
  await play(s(5), '0401', 'L1', false);   // 低於 60 分 → 待共學
}

let ready: Promise<void> | null = null;
export function init() {
  return (ready ||= (async () => {
    if (!fs.existsSync(path.join(DATA, 'roster.json'))) throw new Error('找不到 ' + DATA + '（假資料模式需要匯出的題庫與名單）');
    const t0 = Date.now();
    dropBankCache();
    db = pgliteDb(await newPg());
    const read = (n: string) => JSON.parse(fs.readFileSync(path.join(DATA, n + '.json'), 'utf8'));
    const data: ImportData = {
      units: read('units'), unit_stages: read('unit_stages'), review_members: fs.existsSync(path.join(DATA, 'review_members.json')) ? read('review_members') : [],
      concepts: read('concepts'), misconceptions: read('misconceptions'),
      questions: read('questions'), question_templates: read('question_templates'), roster: read('roster'),
    };
    if (PREVIEW && !process.env.MOCK_KEEP_OPEN) data.unit_stages.forEach(u => { u.open = true; });
    await importAll(db, data, { name: '測試國中', domain: DOMAIN, ownerEmail: TEACHER, ownerName: '測試老師' });
    const rv: Record<string, string[]> = {};
    (data.review_members || []).forEach(r => (rv[r.review] ||= []).push(r.member));
    bank = Object.fromEntries(expandReviews(prepareBank(data.questions.map(rowToQuestion)), Object.entries(rv).map(([code, members]) => ({ code, members })))
      .map(q => [q.id, q]));
    await seed();
    console.log('[mock] 假資料就緒（' + Math.round((Date.now() - t0) / 1000) + ' 秒）');
  })());
}

export async function api(email: string, call: Call) {
  await init();
  return run(String(email || ''), call);
}

/** 圖片檔路徑（只允許圖片資料夾內的檔名） */
export function imageFile(name: string) {
  const f = path.resolve(IMG, name);
  return path.dirname(f) === IMG && fs.existsSync(f) ? f : null;
}
