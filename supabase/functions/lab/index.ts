// 實驗評量系統的 Edge Function 進入點：POST { action, args, as }，Authorization: Bearer <使用者登入的 JWT>
// 和闖關系統的 `api` 一樣用 secret key 建 client（繞過 RLS），身分在 handler 判斷。
// Secrets（supabase secrets set …）：
//   ANTHROPIC_API_KEY   Claude API 金鑰（沒設時 AI 模式自動改老師批改）
//   GEMINI_API_KEY      Gemini API 金鑰（AI 設定的模型填 gemini- 開頭時使用）
//   LAB_RELAY_URL       雲端硬碟上傳中繼站（Apps Script 網頁應用程式 /exec 網址）
//   LAB_RELAY_SECRET    和中繼站共用的簽章密鑰（中繼站指令碼屬性 RELAY_SECRET 填同一串）
import { createClient } from 'npm:@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk';
import { supabaseDb } from '../_shared/db.ts';
import { handle } from './handler.ts';
import { relayClient } from './relay.ts';
import { UserError, type AiClient } from './context.ts';
import { callGemini, isGemini, listGeminiModels } from './gemini.ts';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SECRET_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(URL_, KEY, { auth: { persistSession: false } });
const db = supabaseDb(admin);
const relay = relayClient(Deno.env.get('LAB_RELAY_URL') || '', Deno.env.get('LAB_RELAY_SECRET') || '');

const apiKey = Deno.env.get('ANTHROPIC_API_KEY') || '';
const anthropic = apiKey ? new Anthropic({ apiKey }) : null;   // SDK 內建重試 2 次（429／5xx／連線錯誤）
const geminiKey = Deno.env.get('GEMINI_API_KEY') || '';
const ai: AiClient = {
  hasKey: !!anthropic,
  hasGemini: !!geminiKey,
  listGemini: () => listGeminiModels(geminiKey),
  async create(body) {
    if (isGemini(String(body.model))) return await callGemini(geminiKey, body);
    try {
      // Edge Function 最多跑 150 秒：單次最多等 80 秒、只重試 1 次，逾時就讓副模型接手或轉老師
      return await anthropic!.beta.messages.create(body as any, { timeout: 80_000, maxRetries: 1 }) as any;
    } catch (e) {
      // 換成給老師看的原因（UserError 會原樣顯示）
      if (e instanceof Anthropic.APIConnectionTimeoutError) throw new UserError('Claude 太久沒有回應（超過 80 秒）');
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new UserError('AI 金鑰無效或沒有權限（' + e.status + '）');
      if (e instanceof Anthropic.RateLimitError) throw new UserError('AI 服務忙碌（429），改由老師批改');
      if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(e.message)) throw new UserError('Claude 額度已用完，請到 Claude Console 加值');
      if (e instanceof Anthropic.BadRequestError) throw new UserError('AI 請求失敗（400）：' + e.message);
      if (e instanceof Anthropic.APIError) throw new UserError('AI 服務錯誤（' + (e.status ?? '連線') + '）：' + e.message);
      throw e;
    }
  },
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (r: Request) => {
  if (r.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (r.method !== 'POST') return json({ ok: false, error: '只接受 POST' }, 405);
  const jwt = (r.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u, error } = jwt ? await admin.auth.getUser(jwt) : { data: null, error: true };
  if (error || !u?.user?.email) return json({ ok: false, error: '請先用學校的 Google 帳號登入（登入已過期請重新登入）' }, 401);
  let call: any;
  try { call = await r.json(); } catch { return json({ ok: false, error: '請求格式錯誤' }, 400); }
  return json(await handle({ db, now: Date.now(), relay, ai }, u.user.email, call));
});
