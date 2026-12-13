// 把 export_bank.py 匯出的 JSON 寫進資料庫（正式用 Supabase、測試用 PGlite，都走 Db 介面）。
// 可以重複執行：題庫、觀念、迷思、範本依代碼更新；題庫拿掉的題目改成 RETIRED（作答紀錄還會用到，不刪）；
// 名單依「班級＋座號」更新姓名等欄位，已綁定的 email 不動。
import type { Db, Row } from '../supabase/functions/_shared/db.ts';

export interface ImportData {
  units: Row[]; unit_stages: Row[]; review_members?: Row[]; concepts: Row[]; misconceptions: Row[]; questions: Row[]; question_templates: Row[]; roster?: Row[];
}
export interface ImportOrg { name: string; domain: string; ownerEmail: string; ownerName?: string }

export async function importAll(db: Db, data: ImportData, org: ImportOrg, log: (s: string) => void = () => {}) {
  // 場域
  let [o] = await db.select('organizations', { email_domain: org.domain });
  if (!o) {
    await db.insert('organizations', [{ name: org.name, kind: 'SCHOOL', email_domain: org.domain }]);
    [o] = await db.select('organizations', { email_domain: org.domain });
  }
  const orgId = o.id as string;
  await db.upsert('org_members', [{ org_id: orgId, email: org.ownerEmail.toLowerCase(), name: org.ownerName || '', role: 'owner' }], ['org_id', 'email']);
  log('場域 ' + org.name + '（' + orgId + '）');

  // 題庫
  await db.upsert('units', data.units, ['code']);
  await db.upsert('concepts', data.concepts, ['code']);
  await db.upsert('misconceptions', data.misconceptions, ['code']);
  const now = new Date().toISOString();
  await db.upsert('questions', data.questions.map(q => ({ ...q, updated_at: now })), ['id']);
  const keep = new Set(data.questions.map(q => q.id));
  const gone = (await db.select('questions', { status: 'PUBLISHED' }, { columns: 'id' })).map(r => r.id).filter(id => !keep.has(id));
  for (let i = 0; i < gone.length; i += 200) await db.update('questions', { id: gone.slice(i, i + 200) }, { status: 'RETIRED', updated_at: now });
  await db.upsert('question_templates', data.question_templates, ['id']);
  const tk = new Set(data.question_templates.map(t => t.id));
  const tGone = (await db.select('question_templates', {}, { columns: 'id' })).map(r => r.id).filter(id => !tk.has(id));
  if (tGone.length) await db.delete('question_templates', { id: tGone });
  // 預設的關卡設定（org_id 空白）整批換新；老師在網頁上開關的（有 org_id）保留
  await db.delete('unit_stages', { org_id: null });
  await db.insert('unit_stages', data.unit_stages.map(r => ({ ...r, org_id: null })));
  const rm = data.review_members || [];
  const reviews = [...new Set(rm.map(r => r.review))];
  const oldRm = await db.select('review_members', {}, { columns: 'review' });
  if (oldRm.length) await db.delete('review_members', { review: [...new Set(oldRm.map(r => r.review))] });
  if (rm.length) await db.insert('review_members', rm);
  log(`題庫 ${data.questions.length} 題（停用 ${gone.length}）、單元 ${data.units.length}（大單元複習 ${reviews.length}）、觀念 ${data.concepts.length}、迷思 ${data.misconceptions.length}、範本 ${data.question_templates.length}`);

  // 名單
  if (data.roster?.length) {
    await db.upsert('roster', data.roster.map(r => ({ ...r, org_id: orgId, graduated: '' })), ['org_id', 'cls', 'seat', 'graduated']);
    log('名單 ' + data.roster.length + ' 人');
  }
  return orgId;
}
