// Supabase Edge Function 進入點：POST { action, args, as }，Authorization: Bearer <使用者登入的 JWT>
// 用 secret key 建 client（繞過 RLS）；題目答案只在伺服器端，平板只拿到題目與短期圖片網址。
import { createClient } from 'npm:@supabase/supabase-js@2';
import { supabaseDb } from '../_shared/db.ts';
import { imageKey } from '../_shared/imageKey.ts';
import { handle } from './handler.ts';

const URL_ = Deno.env.get('SUPABASE_URL')!;
// 新版金鑰（sb_secret_…）；舊專案只有 service_role 時用它
const KEY = Deno.env.get('SECRET_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(URL_, KEY, { auth: { persistSession: false } });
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

Deno.serve(async (r: Request) => {
  if (r.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (r.method !== 'POST') return json({ ok: false, error: '只接受 POST' }, 405);
  const jwt = (r.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u, error } = jwt ? await admin.auth.getUser(jwt) : { data: null, error: true };
  if (error || !u?.user?.email) return json({ ok: false, error: '請先用學校的 Google 帳號登入（登入已過期請重新登入）' }, 401);
  let call: any;
  try { call = await r.json(); } catch { return json({ ok: false, error: '請求格式錯誤' }, 400); }
  return json(await handle({ db, now: Date.now(), images }, u.user.email, call));
});
