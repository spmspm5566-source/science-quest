// 實驗評量 API 的共用資料：每次請求的身分、時間、資料庫、外部服務（雲端硬碟中繼站、Claude API）。
// 外部服務都從 Ctx 注入，測試時換成假的。
import type { Db, Row } from '../_shared/db.ts';
import type { RelayClient } from './relay.ts';

// 跨模組共用常數放這裡（uploads.ts ↔ ai.ts 互相 import，常數放在任一邊會在載入時還沒初始化）
export const RESULT_OPTIONS = ['正確', '需修正', '無法判讀'];
export const AI_MODES = ['manual', 'ai', 'ai_review'];
export const STRICTNESS_TEXT: Record<string, string> = {
  strict: '嚴格：數據、計算、單位、圖形細節都要正確才算「正確」。',
  normal: '一般：主要概念與數據正確即可；小筆誤可在評語提醒，不影響結果。',
  lenient: '寬鬆：方向正確、大致完成就算「正確」，評語以鼓勵為主。',
};

export class UserError extends Error {}
export const fail = (msg: string): never => { throw new UserError(msg); };

/**
 * AI：create 收 Claude 格式的請求（測試時換成假的）。模型 gemini- 開頭時由 index.ts 轉給 Gemini。
 * hasKey＝有 Claude 金鑰；hasGemini＝有 Gemini 金鑰
 */
export interface AiClient { hasKey: boolean; hasGemini?: boolean; create(body: Row): Promise<Row>; listGemini?(): Promise<string[]> }

export interface Ctx {
  db: Db;
  now: number;
  relay: RelayClient;
  ai: AiClient;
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

export class Req {
  orgId = '';
  orgName = '';
  roster: Row[] = [];
  ctx: Ctx;
  constructor(ctx: Ctx) { this.ctx = ctx; }
  get db() { return this.ctx.db; }
  get now() { return this.ctx.now; }
  get iso() { return new Date(this.ctx.now).toISOString(); }
  /** 台灣時間 'YYYY-MM-DD HH:mm'（開放時段比較、檔名用） */
  get taipei() { return new Date(this.ctx.now + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' '); }
  get today() { return this.taipei.slice(0, 10); }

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

  async audit(me: Me | string, action: string, target = '', detail = '') {
    const actor = typeof me === 'string' ? me : me.email;
    try { await this.db.insert('lab_audit', [{ org_id: this.orgId, actor, action, target, detail }]); } catch (e) { console.error('audit', e); }
  }
}

export function requireTeacher(me: Me) { if (!me.isTeacher) fail('只有老師可以使用這個功能'); }
export function requireOwner(me: Me) { requireTeacher(me); if (!me.isOwner) fail('這個功能只有系統管理者可以使用'); }
export function requireStudent(me: Me): Student {
  if (!me.student) fail(me.isTeacher ? '老師帳號沒有學生身分（可在後台「以學生身分測試」）' : '你的帳號還沒綁定座號，請先到闖關系統完成綁定、等老師確認');
  return me.student!;
}

export const newId = (prefix: string) => prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
