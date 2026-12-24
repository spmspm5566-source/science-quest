// 密室逃脫 API 的共用資料：每次請求的身分、時間、資料庫、圖片網址；題庫快取（只讀闖關系統的 questions）。
// 外部服務都從 Ctx 注入，測試時換成假的。
import type { Db, Row } from '../_shared/db.ts';
import type { Question } from '../_shared/core/index.ts';
import { rowToQuestion } from '../api/context.ts';
import { LOCAL_QUESTIONS } from './local.ts';

export class UserError extends Error {}
export const fail = (msg: string): never => { throw new UserError(msg); };

export interface Ctx {
  db: Db;
  now: number;
  /** 圖片檔名 → 短期網址（Storage 簽章網址；測試用假的） */
  images(names: string[]): Promise<Record<string, string>>;
}

export interface Student { key: string; cls: string; seat: string; name: string }
export interface Me {
  email: string;
  isTeacher: boolean;      // 老師本人（不是以學生身分測試中）
  isOwner: boolean;
  teacherName: string;
  impersonating: boolean;
  student: Student | null;
}

// ---------- 題庫快取（同一個執行個體 5 分鐘重讀一次） ----------
export interface EscBank {
  byId: Record<string, Question>;
  list: Question[];
  units: { code: string; name: string; display_name: string; ord: number }[];
  concepts: Record<string, string>;
}
const BANK_TTL = 5 * 60_000;
let cache: { at: number; data: EscBank } | null = null;
export function dropEscBankCache() { cache = null; }

export async function escBank(db: Db, now: number): Promise<EscBank> {
  if (cache && now - cache.at <= BANK_TTL) return cache.data;
  const [qs, units, concepts] = await Promise.all([
    db.select('questions', { status: 'PUBLISHED' }, { order: [['id', 'asc']] }),
    db.select('units', {}, { order: [['ord', 'asc']] }),
    db.select('concepts'),
  ]);
  const all = qs.map(rowToQuestion);
  const kingIds = new Set(LOCAL_QUESTIONS.map(q => q.id));
  const data: EscBank = {
    // 關卡王在地情境題：題庫有同 id 就用題庫的（審題後的修改），沒有就用 local.ts。
    // 這些題在題庫是「可自動組卷」（闖關系統會抽），所以要從 list 拿掉：一般題目關抽不到，才不會和關卡王重複
    list: all.filter(q => !kingIds.has(q.id)),
    byId: { ...Object.fromEntries(LOCAL_QUESTIONS.map(q => [q.id, q])), ...Object.fromEntries(all.map(q => [q.id, q])) },
    units: units.map(u => ({ code: u.code, name: u.name, display_name: u.display_name || '', ord: u.ord })),
    concepts: Object.fromEntries(concepts.map(c => [c.code, c.name])),
  };
  cache = { at: now, data };
  return data;
}

export class Req {
  orgId = '';
  orgName = '';
  roster: Row[] = [];
  ctx: Ctx;
  private bankP: Promise<EscBank> | null = null;
  constructor(ctx: Ctx) { this.ctx = ctx; }
  get db() { return this.ctx.db; }
  get now() { return this.ctx.now; }
  get iso() { return new Date(this.ctx.now).toISOString(); }
  bank() { return (this.bankP ||= escBank(this.db, this.now)); }

  async load(orgId: string) {
    this.orgId = orgId;
    const [[org], roster] = await Promise.all([
      this.db.select('organizations', { id: orgId }),
      this.db.select('roster', { org_id: orgId, graduated: '' }),
    ]);
    this.orgName = String(org?.name || '學校');
    this.roster = roster;
  }
  studentOf(r: Row): Student { return { key: String(r.id), cls: String(r.cls ?? ''), seat: String(r.seat ?? ''), name: String(r.name ?? '') }; }
  studentByKey(key: string) { const r = this.roster.find(x => x.id === key); return r ? this.studentOf(r) : null; }
}

export function requireTeacher(me: Me) { if (!me.isTeacher) fail('只有老師可以使用這個功能'); }

/** 玩家身分：學生用 roster.id；老師本人可以直接試玩（記成 T:email） */
export function playerOf(me: Me): Student {
  if (me.student) return me.student;
  if (me.isTeacher) return { key: 'T:' + me.email, cls: '', seat: '', name: '老師' };
  return fail('你的帳號還沒綁定座號，請先到自然科闖關系統完成綁定、等老師確認');
}
