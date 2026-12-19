// 雲端硬碟上傳中繼站（F:\實驗評量系統\relay 的 Apps Script）的簽章與呼叫。
// 照片不經過 Supabase：Edge Function 發有時效的簽章憑證 → 瀏覽器帶著憑證把照片送到中繼站 → 中繼站存進
// 學校雲端硬碟，回傳檔案 id 與「收據」（也有簽章）→ 瀏覽器把收據交回 Edge Function 登記。
// 簽章：token = base64url(JSON) + '.' + hex(HMAC-SHA256(base64url 字串, 共用密鑰))，Apps Script 端照同樣算法驗證。

const enc = new TextEncoder();

function b64url(s: string) {
  const bytes = enc.encode(s);
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s: string) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}
async function hmac(secret: string, msg: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
  return Array.from(sig, b => b.toString(16).padStart(2, '0')).join('');
}

export async function sign(secret: string, payload: Record<string, unknown>) {
  const body = b64url(JSON.stringify(payload));
  return body + '.' + await hmac(secret, body);
}

/** 驗證簽章，成功回傳內容；失敗回傳 null */
export async function verify<T = Record<string, unknown>>(secret: string, token: string): Promise<T | null> {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const want = await hmac(secret, body);
  if (want.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff) return null;
  try { return JSON.parse(unb64url(body)) as T; } catch { return null; }
}

export interface RelayFile { id: string; mime: string }
export interface RelayClient {
  /** 中繼站網址；沒設定時為空字串 */
  url: string;
  secret: string;
  /** 讀檔（AI 批改用）：回傳 base64 */
  get(ids: string[]): Promise<{ id: string; mime: string; data: string }[]>;
  /** 丟到雲端硬碟垃圾桶（換照片時刪舊檔；失敗不影響流程） */
  trash(ids: string[]): Promise<void>;
}

const TTL = 5 * 60_000;

/** Edge Function 用：直接呼叫中繼站（伺服器對伺服器） */
export function relayClient(url: string, secret: string, now: () => number = Date.now): RelayClient {
  async function post(op: string, ids: string[]) {
    if (!url || !secret) throw new Error('還沒設定雲端硬碟中繼站（LAB_RELAY_URL、LAB_RELAY_SECRET）');
    const ticket = await sign(secret, { op, ids, exp: now() + TTL });
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ op, ticket }), redirect: 'follow' });
    const out = await res.json().catch(() => null);
    if (!out?.ok) throw new Error('雲端硬碟中繼站：' + (out?.error || 'HTTP ' + res.status));
    return out;
  }
  return {
    url, secret,
    async get(ids) { return ids.length ? (await post('get', ids)).files : []; },
    async trash(ids) { if (ids.length) await post('trash', ids); },
  };
}

/** 給瀏覽器的讀檔憑證（看照片用，10 分鐘有效） */
export const viewTicket = (secret: string, ids: string[], now: number) => sign(secret, { op: 'get', ids, exp: now + 10 * 60_000 });
