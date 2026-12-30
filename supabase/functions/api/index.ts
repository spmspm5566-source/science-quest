// Supabase Edge Function 進入點：POST { action, args, as }，Authorization: Bearer <使用者登入的 JWT>
// 用 secret key 建 client（繞過 RLS）；題目答案只在伺服器端，平板只拿到題目與短期圖片網址。
import { createClient } from 'npm:@supabase/supabase-js@2';
import { supabaseDb } from '../_shared/db.ts';
import { imageKey } from '../_shared/imageKey.ts';
import { handle } from './handler.ts';

const URL_ = Deno.env.get('SUPABASE_URL')!;
// 新版金鑰（sb_secret_…）；舊專案只有 service_role 時用它
const KEY = Deno.env.get('SECRET_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
// 資料庫塞住時不要乾等兩分鐘：讀取 12 秒、寫入 25 秒沒回應就放棄，把連線讓出來（2026-12-30）
const timedFetch: typeof fetch = (input, init) => {
  const read = (init?.method || 'GET').toUpperCase() === 'GET';
  const t = AbortSignal.timeout(read ? 12_000 : 25_000);
  return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, t]) : t });
};
const admin = createClient(URL_, KEY, { auth: { persistSession: false }, global: { fetch: timedFetch }, db: { retry: false } });   // 不自動重試：塞車時重試只會更塞
const db = supabaseDb(admin);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// 圖片短期網址快取（網址 1 小時有效，50 分鐘內重複使用）
const BUCKET = 'question-images';
const signed: Record<string, { url: string; exp: number }> = {};
async function images(names: string[]) {
  const now = Date.now(), out: Record<string, string> = {};
  const need = [...new Set(names.filter(Boolean))].filter(n => { const c = signed[n]; if (c && c.exp > now) { out[n] = c.url; return false; } return true; });
  if (need.length) {
    const byKey = Object.fromEntries(need.map(n => [imageKey(n), n]));
    const { data, error } = await admin.storage.from(BUCKET).createSignedUrls(Object.keys(byKey), 3600);
    if (error) console.error('圖片網址', error.message);
    (data || []).forEach((d: any) => {
      const n = byKey[d.path];
      if (d.signedUrl && n) { out[n] = d.signedUrl; signed[n] = { url: d.signedUrl, exp: now + 50 * 60_000 }; }
    });
  }
  return out;
}

// 登入驗證結果記 1 分鐘：每個請求都問一次 Auth 太重
const verified = new Map<string, { email: string; exp: number }>();
async function emailOf(jwt: string): Promise<string | null> {
  const hit = verified.get(jwt);
  if (hit && hit.exp > Date.now()) return hit.email;
  const { data, error } = await admin.auth.getUser(jwt);
  // 驗證服務沒回應不等於登入過期，不要叫學生重新登入
  if (error && !(error.status && error.status >= 400 && error.status < 500)) throw error;
  const email = data?.user?.email;
  if (error || !email) return null;
  if (verified.size > 500) verified.clear();
  verified.set(jwt, { email, exp: Date.now() + 60_000 });
  return email;
}

Deno.serve(async (r: Request) => {
  if (r.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (r.method !== 'POST') return json({ ok: false, error: '只接受 POST' }, 405);
  const jwt = (r.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  let email: string | null;
  try { email = jwt ? await emailOf(jwt) : null; } catch (e) { console.error('登入驗證', e); return json({ ok: false, error: '現在使用的人很多，請等 10 秒再試一次' }, 503); }
  if (!email) return json({ ok: false, error: '請先用學校的 Google 帳號登入（登入已過期請重新登入）' }, 401);
  let call: any;
  try { call = await r.json(); } catch { return json({ ok: false, error: '請求格式錯誤' }, 400); }
  return json(await handle({ db, now: Date.now(), images, pollCacheMs: 20_000 }, email, call));
});
