// API 測試共用：建 PGlite 資料庫、匯入真實題庫、呼叫 API、算出正確答案
import fs from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';
import { newPg, pgliteDb } from './pgliteDb.ts';
import { importAll, type ImportData } from '../../scripts/import-lib.ts';
import { handle, type Call } from '../../supabase/functions/api/handler.ts';
import { dropBankCache, rowToQuestion } from '../../supabase/functions/api/context.ts';
import { LETTERS, expandReviews, prepareBank, type Question } from '../../supabase/functions/_shared/core/index.ts';
import type { Db } from '../../supabase/functions/_shared/db.ts';

export const DIR = path.resolve(__dirname, '../../../系統/部署資料/新版匯入');
export const hasData = fs.existsSync(path.join(DIR, 'roster.json'));
export const read = (n: string) => JSON.parse(fs.readFileSync(path.join(DIR, n + '.json'), 'utf8'));
export const DOMAIN = 'school.test';
export const TEACHER = 'teacher@' + DOMAIN;

export async function setup() {
  dropBankCache();
  const db: Db = pgliteDb(await newPg());
  const data: ImportData = {
    units: read('units'), unit_stages: read('unit_stages'), review_members: read('review_members'), concepts: read('concepts'), misconceptions: read('misconceptions'),
    questions: read('questions'), question_templates: read('question_templates'), roster: read('roster'),
  };
  await importAll(db, data, { name: '測試國中', domain: DOMAIN, ownerEmail: TEACHER, ownerName: '老師' });
  const reviews: Record<string, string[]> = {};
  (data.review_members || []).forEach(r => (reviews[r.review] ||= []).push(r.member));
  const bank: Record<string, Question> = Object.fromEntries(expandReviews(prepareBank(data.questions.map(rowToQuestion)),
    Object.entries(reviews).map(([code, members]) => ({ code, members }))).map(q => [q.id, q]));
  const clock = { now: Date.parse('2026-12-14T02:00:00Z') };   // 星期一 台灣 10:00
  const call = (email: string, action: string, args: Record<string, unknown> = {}, as?: string) =>
    handle({ db, now: clock.now, images: async names => Object.fromEntries(names.map(n => [n, 'https://img/' + n])) }, email, { action, args, as } as Call);
  const ok = async (email: string, action: string, args: Record<string, unknown> = {}, as?: string) => {
    const r = await call(email, action, args, as);
    if (!r.ok) throw new Error(action + '：' + r.error);
    return r.data as any;
  };
  const err = async (email: string, action: string, args: Record<string, unknown> = {}) => {
    const r = await call(email, action, args);
    expect(r.ok).toBe(false);
    return (r as any).error as string;
  };
  async function answersFor(attemptId: string, right: boolean) {
    const [act] = await db.select('active_attempts', { id: attemptId });
    const out: Record<string, unknown> = {};
    for (const id of act.question_ids as string[]) {
      const q = act.generated?.[id] || bank[id];
      const perm = act.option_orders?.[id] || [];
      if (q.form === 'single') { const pos = perm.indexOf((LETTERS as readonly string[]).indexOf(q.answer)); out[id] = right ? pos : (pos + 1) % perm.length; }
      else if (q.form === 'word_bank') out[id] = right ? q.wordAnswers : [];
      else out[id] = right ? q.answer : '-99999';
    }
    return out;
  }
  /** 開卷並交卷（true＝全對、false＝全錯、數字＝答對前幾題） */
  async function play(email: string, unit: string, stage: string, right: boolean | number, extra: Record<string, unknown> = {}) {
    const p = await ok(email, 'start', { unit, stage, ...extra });
    const good = await answersFor(p.attemptId, true), bad = await answersFor(p.attemptId, false), n = right === true ? Infinity : Number(right);
    const answers = Object.fromEntries(Object.keys(good).map((id, i) => [id, i < n ? good[id] : bad[id]]));
    return ok(email, 'submit', { attemptId: p.attemptId, answers, mode: '獨立完成' });
  }
  // UNIT_OPEN=1：假裝老師已經用過「單元開放」頁（照目前預設開放），整套測試在兩種模式都要過
  if (process.env.UNIT_OPEN) await ok(TEACHER, 'setUnitOpen', { grade: 3, units: ['0401'], open: true });
  const rosterId = async (cls: string, seat: string) => (await db.select('roster', { cls, seat }))[0].id as string;
  return { db, bank, clock, call, ok, err, answersFor, play, rosterId };
}
