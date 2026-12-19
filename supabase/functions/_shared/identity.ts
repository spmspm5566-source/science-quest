// 登入身分規則：闖關系統（functions/api）與實驗評量系統（functions/lab）共用同一份，規則才不會分岔。
// 見 docs/學生資料與登入.md 第三節。email＝Supabase Auth 驗證過的帳號（小寫）。
import type { Db, Row } from './db.ts';

export const normEmail = (s: unknown) => String(s ?? '').trim().toLowerCase();

export class IdentityError extends Error {}

export interface OrgIdentity {
  orgId: string;
  /** org_members 的那一列（老師／系統管理者）；不是老師為 null */
  teacher: Row | null;
  /** guest_testers 的那一列（校外測試帳號）；不是為 null */
  guest: Row | null;
}

/** 依登入的 email 找場域：1. 老師名單 2. 校外測試帳號 3. 學校網域；都不是就拒絕 */
export async function findOrg(db: Db, email: string): Promise<OrgIdentity> {
  const [m] = await db.select('org_members', { email });
  if (m) return { orgId: m.org_id as string, teacher: m, guest: null };
  const [g] = await db.select('guest_testers', { email });
  if (g) return { orgId: g.org_id as string, teacher: null, guest: g };
  const domain = email.split('@')[1] || '';
  const [o] = await db.select('organizations', { email_domain: domain });
  if (!o) throw new IdentityError('這個帳號（' + email + '）不是學校帳號，請改用學校的 Google 帳號登入（校外測試者請先請老師把這個帳號加進「校外測試帳號」）');
  return { orgId: o.id as string, teacher: null, guest: null };
}

/** 學生身分：roster 裡 email＝這個帳號、在學（graduated＝''）的那一列 */
export function rosterRowOf(roster: Row[], email: string): Row | undefined {
  return roster.find(r => r.email === email && (r.graduated ?? '') === '');
}
