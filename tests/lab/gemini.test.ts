// Gemini 轉接（gemini.ts）：請求／回覆格式轉換、錯誤處理、schema 不支援時的重試
import { describe, expect, it } from 'vitest';
import { callGemini, fromGemini, isGemini, toGemini } from '../../supabase/functions/lab/gemini.ts';

const body = {
  model: 'gemini-3.8-flash', max_tokens: 16000, system: '你是批改助理',
  output_config: { effort: 'medium', format: { type: 'json_schema', schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false } } },
  messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAA' } }, { type: 'text', text: '規準' }] }],
};

const res = (status: number, json: unknown) => new Response(JSON.stringify(json), { status });

describe('gemini 轉接', () => {
  it('判斷模型', () => {
    expect(isGemini('gemini-3.8-flash')).toBe(true);
    expect(isGemini('claude-sonnet-5-5')).toBe(false);
  });

  it('Claude 格式轉成 Gemini', () => {
    const g = toGemini(body);
    expect(g.systemInstruction).toEqual({ parts: [{ text: '你是批改助理' }] });
    expect(g.contents[0].parts).toEqual([{ inline_data: { mime_type: 'image/jpeg', data: 'AAA' } }, { text: '規準' }]);
    expect(g.generationConfig).toEqual({ maxOutputTokens: 16000, thinkingConfig: { thinkingLevel: 'low' }, responseMimeType: 'application/json', responseJsonSchema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } });
    const noSchema = toGemini(body, false);
    expect(noSchema.generationConfig.responseJsonSchema).toBeUndefined();
    expect(noSchema.contents[0].parts.at(-1).text).toContain('JSON Schema');
    expect(toGemini({ model: 'gemini-x', messages: [{ role: 'user', content: '你好' }] }).contents[0].parts).toEqual([{ text: '你好' }]);
  });

  it('回覆轉回 Claude 格式', () => {
    const r = fromGemini({ modelVersion: 'gemini-3.8-flash-001', candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '想', thought: true }, { text: '{"a":' }, { text: '"1"}' }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5 } }, 'gemini-3.8-flash');
    expect(r).toEqual({ model: 'gemini-3.8-flash-001', stop_reason: 'end_turn', content: [{ type: 'text', text: '{"a":"1"}' }], usage: { input_tokens: 100, output_tokens: 25 } });
    expect(fromGemini({ candidates: [{ finishReason: 'SAFETY' }] }, 'm').stop_reason).toBe('refusal');
    expect(fromGemini({ promptFeedback: { blockReason: 'OTHER' } }, 'm').stop_reason).toBe('refusal');
    expect(fromGemini({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'x' }] } }] }, 'm').stop_reason).toBe('max_tokens');
  });

  it('呼叫：帶金鑰標頭、schema 不支援就改用提示詞重試', async () => {
    const seen: { url: string; key: string; body: any }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      const b = JSON.parse(String(init.body));
      seen.push({ url, key: (init.headers as Record<string, string>)['x-goog-api-key'], body: b });
      if (b.generationConfig.responseJsonSchema) return res(400, { error: { message: 'Unknown name "responseJsonSchema"' } });
      return res(200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"a":"1"}' }] } }] });
    }) as typeof fetch;
    const r = await callGemini('k', body, f);
    expect(r.content[0].text).toBe('{"a":"1"}');
    expect(seen).toHaveLength(2);
    expect(seen[0].url).toContain('/models/gemini-3.8-flash:generateContent');
    expect(seen[0].key).toBe('k');
  });

  it('錯誤換成老師看得懂的訊息', async () => {
    const one = (status: number, message: string) => (async () => res(status, { error: { message } })) as unknown as typeof fetch;
    await expect(callGemini('k', body, one(400, 'API key not valid'))).rejects.toThrow('Gemini 金鑰無效');
    await expect(callGemini('k', body, one(404, 'not found'))).rejects.toThrow('找不到 Gemini 模型');
  }, 20_000);

  it('不支援思考設定就拿掉重試', async () => {
    const seen: any[] = [];
    const f = (async (_u: string, init: RequestInit) => {
      const b = JSON.parse(String(init.body)); seen.push(b);
      if (b.generationConfig.thinkingConfig) return res(400, { error: { message: 'thinking_level is not supported for this model' } });
      return res(200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"a":"1"}' }] } }] });
    }) as typeof fetch;
    expect((await callGemini('k', body, f)).content[0].text).toBe('{"a":"1"}');
    expect(seen).toHaveLength(2);
    expect(seen[1].generationConfig.thinkingConfig).toBeUndefined();
  });

  it('太久沒回應：在時限內中斷，改由老師批改', async () => {
    const hang = ((_u: string, init: RequestInit) => new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    })) as unknown as typeof fetch;
    const t0 = Date.now();
    await expect(callGemini('k', body, hang, { total: 5000, perTry: 300 })).rejects.toThrow('太久沒有回應');
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});
