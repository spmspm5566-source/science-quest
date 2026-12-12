// 前端呼叫後端：Google 登入（Supabase Auth）＋ Edge Function `api`（body { action, args, as }）。
// 本機假資料模式（npm run dev:mock）改呼叫 Vite dev server 上的 /__mock/api，用 PGlite 跑同一份 handle()。
import type { SupabaseClient } from '@supabase/supabase-js';

export const MOCK = import.meta.env.VITE_MOCK === '1';
const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

let sb: Promise<SupabaseClient> | null = null;
/** supabase-js 用到才載入（假資料模式不載入，首頁也比較快） */
function client() {
  if (!URL_ || !KEY) return Promise.reject(new ApiError('沒有設定 Supabase 網址（.env.local 的 VITE_SUPABASE_URL、VITE_SUPABASE_ANON_KEY）'));
  return (sb ||= import('@supabase/supabase-js').then(m => m.createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })));
}

export class ApiError extends Error {}

// ---------- 登入 ----------
const MOCK_KEY = 'mock-email';   // 存在分頁：不同分頁可以登入不同帳號（老師派題、學生作答）
/** 目前登入的 email；沒登入回 null */
export async function currentEmail(): Promise<string | null> {
  if (MOCK) return sessionStorage.getItem(MOCK_KEY);
  const { data } = await (await client()).auth.getSession();
  return data.session?.user.email ?? null;
}
export async function signIn(mockEmail?: string) {
  if (MOCK) { sessionStorage.setItem(MOCK_KEY, String(mockEmail || '').trim().toLowerCase()); return; }
  const redirectTo = location.origin + location.pathname;
  const { error } = await (await client()).auth.signInWithOAuth({ provider: 'google', options: { redirectTo, queryParams: { prompt: 'select_account' } } });
  if (error) throw new ApiError('Google 登入失敗：' + error.message);
}
export async function signOut() {
  setAs(null);
  if (MOCK) { sessionStorage.removeItem(MOCK_KEY); return; }
  await (await client()).auth.signOut();
}
/** 登入狀態改變（OAuth 轉回來、token 過期）時通知 */
export function onAuthChange(cb: () => void) {
  if (MOCK) return () => {};
  let off = () => {};
  let gone = false;
  client().then(c => { if (gone) return; const { data } = c.auth.onAuthStateChange(() => cb()); off = () => data.subscription.unsubscribe(); }, () => {});
  return () => { gone = true; off(); };
}

// ---------- 老師用學生身分測試（as＝roster.id） ----------
const AS_KEY = 'impersonate-as';
export const getAs = () => sessionStorage.getItem(AS_KEY);
export function setAs(id: string | null) {
  if (id) sessionStorage.setItem(AS_KEY, id); else sessionStorage.removeItem(AS_KEY);
}

// ---------- 呼叫 API ----------
type Resp<T> = { ok: true; data: T } | { ok: false; error: string };

export async function call<T = any>(action: string, args: Record<string, unknown> = {}, opts: { as?: string | null } = {}): Promise<T> {
  const as = opts.as === undefined ? getAs() : opts.as;
  const body = { action, args, ...(as ? { as } : {}) };
  let r: Resp<T>;
  try {
    if (MOCK) {
      const res = await fetch('/__mock/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: sessionStorage.getItem(MOCK_KEY), call: body }) });
      r = await res.json();
    } else {
      const { data } = await (await client()).auth.getSession();
      const jwt = data.session?.access_token;
      if (!jwt) throw new ApiError('請先用學校的 Google 帳號登入');
      const res = await fetch(URL_ + '/functions/v1/api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt, apikey: KEY! },
        body: JSON.stringify(body),
      });
      r = await res.json().catch(() => ({ ok: false, error: '伺服器回應格式錯誤（' + res.status + '）' }));
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError('連不上伺服器，請檢查網路後再試一次');
  }
  if (!r.ok) throw new ApiError(r.error);
  return r.data;
}
