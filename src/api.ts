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
/** 等太久就放棄，不要讓畫面一直轉（2026-12-30 課堂塞車）；交卷要寫入，多等一下 */
const TIMEOUT_MS = 30_000, SUBMIT_TIMEOUT_MS = 45_000;
const BUSY = '伺服器忙碌，沒有收到回覆。請等 10 秒再試一次，不用一直重新整理';
const BUSY_SUBMIT = '伺服器忙碌，還沒確定有沒有交成功。答案都還在這台裝置上，請等 10 秒再按一次交卷';

export async function call<T = any>(action: string, args: Record<string, unknown> = {}, opts: { as?: string | null; timeoutMs?: number } = {}): Promise<T> {
  const as = opts.as === undefined ? getAs() : opts.as;
  const body = { action, args, ...(as ? { as } : {}) };
  let r: Resp<T>;
  // 不用 AbortSignal.timeout：舊平板的瀏覽器沒有
  const ac = new AbortController(), signal = ac.signal;
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? (action === 'submit' ? SUBMIT_TIMEOUT_MS : TIMEOUT_MS));
  const busy = action === 'submit' ? BUSY_SUBMIT : BUSY;
  try {
    if (MOCK) {
      const res = await fetch('/__mock/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: sessionStorage.getItem(MOCK_KEY), call: body }), signal });
      r = await res.json();
    } else {
      const { data } = await (await client()).auth.getSession();
      const jwt = data.session?.access_token;
      if (!jwt) throw new ApiError('請先用學校的 Google 帳號登入');
      const res = await fetch(URL_ + '/functions/v1/api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt, apikey: KEY! },
        body: JSON.stringify(body), signal,
      });
      if (res.status >= 500) throw new ApiError(busy);   // 503、504、546：後端超過負荷
      r = await res.json().catch(e => { if (signal.aborted) throw e; return { ok: false, error: '伺服器回應格式錯誤（' + res.status + '）' }; });
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (signal.aborted) throw new ApiError(busy);
    throw new ApiError('連不上伺服器，請檢查網路後再試一次');
  } finally { clearTimeout(timer); }
  if (!r.ok) throw new ApiError(r.error);
  return r.data;
}
