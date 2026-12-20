// Gemini API 轉接：ai.ts 一律組 Claude 格式的請求，模型名稱是 gemini- 開頭時在這裡轉成 Gemini generateContent，
// 回覆再轉回 Claude 格式（model / stop_reason / content / usage），ai.ts 其他邏輯不用改。
// 金鑰是 Edge Function 的 secret GEMINI_API_KEY。注意：Gemini 免費版的內容可能被 Google 用來改善產品。
import type { Row } from '../_shared/db.ts';
import { UserError } from './context.ts';

export const GEMINI_DEFAULT_MODEL = 'gemini-3.8-flash';
export const isGemini = (model: string) => /^gemini-/.test(model);

/** Gemini 的 schema 不一定接受 additionalProperties，先拿掉（items 數量與順序靠提示詞和 normalizeAi 把關） */
function stripSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(stripSchema);
  if (!s || typeof s !== 'object') return s;
  const out: Row = {};
  for (const [k, v] of Object.entries(s as Row)) if (k !== 'additionalProperties') out[k] = stripSchema(v);
  return out;
}

/** Claude 格式 → Gemini generateContent 的 body。useSchema＝false 時只要求回 JSON（給不支援 schema 欄位時重試用） */
export function toGemini(body: Row, useSchema = true): Row {
  const parts: Row[] = [];
  for (const m of body.messages || []) {
    const content = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content || [];
    for (const b of content) {
      if (b.type === 'image') parts.push({ inline_data: { mime_type: b.source.media_type, data: b.source.data } });
      else if (b.type === 'text') parts.push({ text: b.text });
    }
  }
  const schema = body.output_config?.format?.schema;
  const gen: Row = { maxOutputTokens: body.max_tokens || 8000 };
  if (schema) {
    gen.responseMimeType = 'application/json';
    if (useSchema) gen.responseJsonSchema = stripSchema(schema);
    else parts.push({ text: '請只回覆符合以下 JSON Schema 的 JSON，不要加其他文字：\n' + JSON.stringify(schema) });
  }
  const out: Row = { contents: [{ role: 'user', parts }], generationConfig: gen };
  if (body.system) out.systemInstruction = { parts: [{ text: body.system }] };
  return out;
}

/** Gemini 回覆 → Claude 格式；被安全機制擋下當作拒答 */
export function fromGemini(res: Row, model: string): Row {
  const c = res.candidates?.[0];
  const reason = String(c?.finishReason || '');
  let stop = 'end_turn';
  if (res.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION/.test(reason)) stop = 'refusal';
  else if (reason === 'MAX_TOKENS') stop = 'max_tokens';
  const text = (c?.content?.parts || []).filter((p: Row) => typeof p.text === 'string' && !p.thought).map((p: Row) => p.text).join('');
  const u = res.usageMetadata || {};
  return {
    model: res.modelVersion || model,
    stop_reason: stop,
    content: text ? [{ type: 'text', text }] : [],
    usage: { input_tokens: Number(u.promptTokenCount || 0), output_tokens: Number(u.candidatesTokenCount || 0) + Number(u.thoughtsTokenCount || 0) },
  };
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** 呼叫 Gemini：429／5xx 重試 2 次；錯誤換成給老師看的原因 */
export async function callGemini(apiKey: string, body: Row, fetcher: typeof fetch = fetch): Promise<Row> {
  const model = String(body.model);
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  let useSchema = true;
  for (let i = 0; ; i++) {
    let r: Response;
    try {
      r = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey }, body: JSON.stringify(toGemini(body, useSchema)) });
    } catch (e) {
      if (i < 2) { await sleep(1000 * (i + 1)); continue; }
      throw new UserError('AI 服務連線失敗：' + (e instanceof Error ? e.message : String(e)));
    }
    if (r.ok) return fromGemini(await r.json(), model);
    const t = await r.text();
    let msg = t;
    try { msg = JSON.parse(t)?.error?.message || t; } catch { /* 不是 JSON 就用原文 */ }
    msg = String(msg).slice(0, 300);
    if (r.status === 400 && useSchema && /responseJsonSchema|response_json_schema|schema/i.test(msg)) { useSchema = false; continue; }
    if ((r.status === 429 || r.status >= 500) && i < 2) { await sleep(1500 * (i + 1)); continue; }
    if (r.status === 400 && /API key|API_KEY/i.test(msg)) throw new UserError('Gemini 金鑰無效（400）');
    if (r.status === 401 || r.status === 403) throw new UserError('Gemini 金鑰無效或沒有權限（' + r.status + '）');
    if (r.status === 404) throw new UserError('找不到 Gemini 模型「' + model + '」，請到 AI 設定改模型名稱');
    if (r.status === 429) throw new UserError('Gemini 免費額度已滿或太忙（429），改由老師批改');
    throw new UserError('AI 服務錯誤（' + r.status + '）：' + msg);
  }
}
