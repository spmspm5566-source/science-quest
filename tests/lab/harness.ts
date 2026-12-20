// 實驗評量 API 測試共用：PGlite 套正式 migration、種一個場域與名單、假的雲端硬碟中繼站與假的 Claude API。
import { newPg, pgliteDb } from '../api/pgliteDb.ts';
import { handle, type Call } from '../../supabase/functions/lab/handler.ts';
import { sign, verify, type RelayClient } from '../../supabase/functions/lab/relay.ts';
import type { AiClient } from '../../supabase/functions/lab/context.ts';
import type { Db, Row } from '../../supabase/functions/_shared/db.ts';

export const DOMAIN = 'school.test';
export const OWNER = 'owner@' + DOMAIN;
export const TEACHER = 'teacher@' + DOMAIN;
export const S1 = 's1@' + DOMAIN, S2 = 's2@' + DOMAIN, UNBOUND = 'new@' + DOMAIN;
export const SECRET = 'test-secret';

/** 假的中繼站：照 Apps Script 版的規則驗證憑證、存在記憶體、回傳簽章收據 */
export function fakeRelay(now: () => number) {
  const files: Record<string, { mime: string; data: string; name: string; path: string[]; trashed?: boolean }> = {};
  let seq = 0;
  const client: RelayClient = {
    url: 'https://relay.test/exec', secret: SECRET,
    async get(ids) { return ids.map(id => ({ id, mime: files[id].mime, data: files[id].data })); },
    async trash(ids) { ids.forEach(id => { if (files[id]) files[id].trashed = true; }); },
  };
  /** 瀏覽器 → 中繼站 put */
  async function put(ticket: string, imgs: { mime: string; data: string }[]) {
    const p = await verify<Row>(SECRET, ticket);
    if (!p || p.op !== 'put') throw new Error('憑證不正確');
    if (p.exp < now()) throw new Error('憑證過期');
    if (imgs.length !== p.n) throw new Error('張數不對');
    const out = imgs.map((im, k) => { const id = 'f' + ++seq; files[id] = { ...im, name: p.names[k], path: p.path }; return { id, mime: im.mime }; });
    return { files: out, receipt: await sign(SECRET, { t: p.t, files: out }) };
  }
  return { client, files, put };
}

/** 假的 Claude：回傳固定的批改 JSON；把收到的請求記下來 */
export function fakeAi(reply: (body: Row) => Row) {
  const calls: Row[] = [];
  const client: AiClient = {
    hasKey: true,
    async create(body) {
      calls.push(body);
      const r = reply(body);
      if (r instanceof Error) throw r;
      return { model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(r) }], usage: { input_tokens: 1000, output_tokens: 200 } };
    },
  };
  return { client, calls };
}

export async function setup() {
  const db: Db = pgliteDb(await newPg());
  const orgId = crypto.randomUUID();
  await db.insert('organizations', [{ id: orgId, name: '測試國中', email_domain: DOMAIN }]);
  await db.insert('org_members', [{ org_id: orgId, email: OWNER, name: '管理老師', role: 'owner' }, { org_id: orgId, email: TEACHER, name: '王老師', role: 'teacher' }]);
  await db.insert('roster', [
    { org_id: orgId, cls: '810', seat: '1', name: '陳小明', email: S1 },
    { org_id: orgId, cls: '810', seat: '2', name: '林小華', email: S2 },
    { org_id: orgId, cls: '810', seat: '3', name: '張小美' },
    { org_id: orgId, cls: '811', seat: '1', name: '李大同', email: 'x811@' + DOMAIN },
  ]);
  const clock = { now: Date.parse('2026-12-21T02:00:00Z') };   // 台灣 10:00
  const relay = fakeRelay(() => clock.now);
  let aiReply: (body: Row) => Row = () => ({ items: [], summary: '', overall: '', confidence: 0 });
  const ai = fakeAi(b => aiReply(b));
  const ctx = () => ({ db, now: clock.now, relay: relay.client, ai: ai.client });
  const call = (email: string, action: string, args: Row = {}, as?: string) => handle(ctx(), email, { action, args, as } as Call);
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
  /** 學生上傳 n 張照片（走完整的 uploadStart → 中繼站 → uploadFinish） */
  async function upload(email: string, expId: string, stepId: string, n = 1) {
    const t = await ok(email, 'uploadStart', { expId, stepId, count: n });
    const r = await relay.put(t.ticket, Array.from({ length: n }, (_, i) => ({ mime: 'image/jpeg', data: 'AAAA' + i })));
    return ok(email, 'uploadFinish', { ticket: t.ticket, receipt: r.receipt });
  }
  return { db, orgId, clock, relay, ai, setAi: (f: (body: Row) => Row) => { aiReply = f; }, call, ok, err, upload };
}
