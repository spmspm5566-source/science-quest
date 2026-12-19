// 密室逃脫 API 測試共用：PGlite 套正式 migration、種一個場域、名單和一小份題庫、假的圖片網址。
import { newPg, pgliteDb } from '../api/pgliteDb.ts';
import { handle, type Call } from '../../supabase/functions/escape/handler.ts';
import { dropEscBankCache } from '../../supabase/functions/escape/context.ts';
import type { Db, Row } from '../../supabase/functions/_shared/db.ts';

export const DOMAIN = 'school.test';
export const TEACHER = 'teacher@' + DOMAIN;
export const S1 = 's1@' + DOMAIN, S2 = 's2@' + DOMAIN, S3 = 's3@' + DOMAIN, UNBOUND = 'new@' + DOMAIN;

const opt = (text: string, misconception = '', images: string[] = []) => ({ text, images, misconception });

/** 小題庫：0402 有 4 題單選（其中 1 題純數字選項）、1 題數值、1 題題組、1 題簡答；0401 有 2 題 */
export const QUESTIONS: Row[] = [
  { id: '0402-001', unit: '0402', stage: 'L1', form: 'single', concept: '0402-C01', stem: '串聯電路斷一燈，另一燈？', stem_images: ['0402-001_圖1.jpg'],
    options: [opt('更亮'), opt('不變', 'M01'), opt('熄滅'), opt('變暗')], answer: 'C', explanation: '只有一條路徑。', explanation_images: ['0402-001_詳解.jpg'] },
  { id: '0402-002', unit: '0402', stage: 'L1', form: 'single', concept: '0402-C02', stem: '6 V、0.5 A 的電阻是多少？',
    options: [opt('3 Ω'), opt('6 Ω'), opt('12 Ω'), opt('24 Ω')], answer: 'C', explanation: 'R=V/I=12。' },
  { id: '0402-003', unit: '0402', stage: 'L2', form: 'single', concept: '0402-C01', stem: '家電為什麼並聯？',
    options: [opt('電阻變大'), opt('電壓相同可獨立開關'), opt('電流變小'), opt('省電')], answer: 'B', explanation: '並聯電壓相同。' },
  { id: '0402-004', unit: '0402', stage: 'L2', form: 'numeric', concept: '0402-C02', stem: '1000 W 用 3 小時幾度？', answer: '3', tolerance: 0.01, explanation: '3 度。' },
  { id: '0402-005', unit: '0402', stage: 'L2', form: 'single', concept: '0402-C03', stem: '承上題，……', group_id: 'G1', group_text: '題組',
    options: [opt('甲'), opt('乙'), opt('丙'), opt('丁')], answer: 'A' },
  { id: '0402-006', unit: '0402', stage: 'L1', form: 'short', concept: '0402-C01', stem: '電流的單位是（　）', answer: '安培' },
  { id: '0402-007', unit: '0402', stage: 'L4', form: 'single', concept: '0402-C04', stem: 'L4 的題', options: [opt('a'), opt('b')], answer: 'A' },
  { id: '0401-001', unit: '0401', stage: 'L1', form: 'single', concept: '0401-C01', stem: '摩擦起電是什麼移動？',
    options: [opt('質子'), opt('電子'), opt('中子'), opt('原子核')], answer: 'B' },
  { id: '0401-002', unit: '0401', stage: 'L1', form: 'single', concept: '0401-C01', stem: '停用的題', options: [opt('a'), opt('b')], answer: 'A', status: 'RETIRED' },
];

export async function setup() {
  dropEscBankCache();
  const db: Db = pgliteDb(await newPg());
  const orgId = crypto.randomUUID();
  await db.insert('organizations', [{ id: orgId, name: '測試國中', email_domain: DOMAIN }]);
  await db.insert('org_members', [{ org_id: orgId, email: TEACHER, name: '王老師', role: 'owner' }]);
  await db.insert('roster', [
    { org_id: orgId, cls: '901', seat: '1', name: '陳小明', email: S1 },
    { org_id: orgId, cls: '901', seat: '2', name: '林小華', email: S2 },
    { org_id: orgId, cls: '902', seat: '1', name: '李大同', email: S3 },
  ]);
  await db.insert('units', [{ code: '0401', name: '4-1靜電現象', ord: 1 }, { code: '0402', name: '4-2電流', ord: 2 }]);
  await db.insert('concepts', [
    { code: '0402-C01', unit: '0402', name: '串並聯' }, { code: '0402-C02', unit: '0402', name: '歐姆定律' }, { code: '0401-C01', unit: '0401', name: '摩擦起電' },
  ]);
  await db.insert('questions', QUESTIONS.map(q => ({ status: 'PUBLISHED', ...q })));
  const clock = { now: Date.parse('2026-12-21T02:00:00Z') };
  const images = async (names: string[]) => Object.fromEntries(names.map(n => [n, 'https://img.test/' + encodeURIComponent(n)]));
  const call = (email: string, action: string, args: Row = {}, as?: string) => handle({ db, now: clock.now, images }, email, { action, args, as } as Call);
  const ok = async (email: string, action: string, args: Row = {}, as?: string) => {
    const r = await call(email, action, args, as);
    if (!r.ok) throw new Error(action + '：' + r.error);
    return r.data as any;
  };
  const err = async (email: string, action: string, args: Row = {}) => {
    const r = await call(email, action, args);
    if (r.ok) throw new Error(action + ' 應該失敗卻成功');
    return r.error;
  };
  /** 依伺服器存的選項順序算出這隊目前這題的正確（或錯誤）作答 */
  async function answerFor(teamId: string, qid: string, right: boolean) {
    const [t] = await db.select('escape_teams', { id: teamId });
    const q = QUESTIONS.find(x => x.id === qid)!;
    if (q.form === 'numeric') return right ? q.answer : '999';
    const perm: number[] = t.perms[qid];
    const pos = perm.indexOf('ABCD'.indexOf(q.answer));
    return right ? pos : (pos + 1) % perm.length;
  }
  return { db, orgId, clock, call, ok, err, answerFor };
}
