// 圖形檢測題（prelab.ts）：有圖的排序、選器材（equip）、配物質與用量（mix）——不洩漏答案、判分、錯在哪一類、設定檢查、AI 出題不動圖形題
import { describe, expect, it, vi } from 'vitest';
import { S1, TEACHER, setup } from './harness.ts';
import { picNote } from '../../supabase/functions/lab/prelab.ts';

vi.setConfig({ testTimeout: 30_000 });

async function ready() {
  const t = await setup();
  const id = await t.ok(TEACHER, 'fromTemplate', { id: 'glycerin51' });
  const e0 = await t.ok(TEACHER, 'getExpT', { expId: id });
  await t.ok(TEACHER, 'saveExp', { exp: { ...e0, classes: ['810'], status: 'open' } });
  const e = await t.ok(TEACHER, 'getExpT', { expId: id });
  const pre = e.steps[1], qs: any[] = pre.content.questions;
  const [order, equip, mix] = ['order', 'equip', 'mix'].map(k => qs.find(q => q.kind === k));
  await t.ok(S1, 'completeInfo', { expId: id, stepId: e.steps[0].id });
  const right = Object.fromEntries(qs.map(q => [q.id, q.kind === 'single' ? q.answer : q.kind === 'fill' ? q.accepts[0]
    : q.kind === 'mix' ? q.cups.map((c: any) => ({ item: q.items[c.item].id, amount: c.amount, unit: c.unit })) : q.items.filter((o: any) => q.kind === 'order' || o.need).map((o: any) => o.id)]));
  const submit = (patch: object) => t.ok(S1, 'prelabSubmit', { expId: id, stepId: pre.id, answers: { ...right, ...patch } });
  const save = (q: object): Promise<any> => t.call(TEACHER, 'saveExp', { exp: { ...e, steps: [e.steps[0], { ...pre, content: { ...pre.content, questions: [q] } }, ...e.steps.slice(2)] } });
  return { t, id, e, pre, qs, order, equip, mix, right, submit, save };
}

describe('圖形檢測題', () => {
  it('考卷有圖、不洩漏哪些需要、放什麼、用量', async () => {
    const { t, id, equip, mix } = await ready();
    const paper: any[] = (await t.ok(S1, 'getExp', { expId: id })).steps[1].prelab.paper;
    const p = (k: string) => paper.find(q => q.kind === k);
    expect(paper).toHaveLength(9);
    expect(p('order').items.every((o: any) => o.pic)).toBe(true);
    expect(p('equip').items).toHaveLength(equip.items.length);
    expect(Object.keys(p('equip').items[0]).sort()).toEqual(['id', 'pic', 'text']);
    expect(p('mix')).toEqual({ id: mix.id, kind: 'mix', stem: mix.stem, items: expect.any(Array), cups: ['燒杯一', '燒杯二'], units: ['g', 'mL'] });
    expect(JSON.stringify(paper.map(q => [q.stem, q.items?.map((o: any) => o.text), q.options?.map((o: any) => o.text)]))).not.toContain('50');
    expect(JSON.stringify(paper)).not.toContain('need');
  });

  it('選器材：缺、多、都有各有說明；沒選算沒作答；全對通過', async () => {
    const { submit, equip, right, t, id, pre } = await ready();
    const ids: string[] = right[equip.id], extra = equip.items.find((o: any) => !o.need).id;
    const note = async (v: string[]) => { const r = await submit({ [equip.id]: v }); expect(r.prelab.wrong).toEqual([equip.id]); return r.prelab.notes[equip.id]; };
    expect(await note(ids.slice(1))).toBe('還缺需要的器材');
    expect(await note([...ids, extra])).toBe('多選了不需要的器材');
    expect(await note([...ids.slice(1), extra])).toBe('還缺需要的器材，也多選了不需要的器材');
    expect(await t.err(S1, 'prelabSubmit', { expId: id, stepId: pre.id, answers: { ...right, [equip.id]: [] } })).toContain('題沒作答');
    expect((await submit({ [equip.id]: [...ids].reverse() })).prelab).toMatchObject({ passed: true, notes: {} });
  });

  it('配物質：對調算對；說出物質、數字、單位哪一類不對；沒填完算沒作答', async () => {
    const { submit, mix, right, t, id, pre } = await ready();
    const [w, g] = right[mix.id], oil = mix.items[2].id;
    const note = async (v: any) => (await submit({ [mix.id]: v })).prelab.notes[mix.id];
    expect(await note([w, { ...g, unit: 'mL' }])).toBe('單位不對');
    expect(await note([{ ...g, amount: 40 }, w])).toBe('數字不對');
    expect(await note([w, { item: oil, amount: 5, unit: 'mL' }])).toBe('物質、數字、單位不對');
    expect(await note([w, w])).toBe('物質不對');
    for (const bad of [{ ...g, amount: '' }, { ...g, item: '' }, { ...g, unit: 'kg' }])
      expect(await t.err(S1, 'prelabSubmit', { expId: id, stepId: pre.id, answers: { ...right, [mix.id]: [w, bad] } })).toContain('題沒作答');
    expect(picNote({ ...mix, swap: false }, [g, w])).toBe('物質不對');
    expect((await submit({ [mix.id]: [{ ...g, amount: '50' }, w] })).prelab.passed).toBe(true);
  });

  it('老師設定檢查；重新存檔 id 與圖不變', async () => {
    const { t, id, e, equip, mix, order, save } = await ready();
    const err = async (q: object) => (await save(q)).error;
    expect(await err({ ...equip, items: equip.items.filter((o: any) => o.need) })).toContain('也要有不需要的器材');
    expect(await err({ ...equip, items: [...equip.items, { text: '燒杯' }] })).toContain('不可以重複');
    expect(await err({ ...mix, cups: [{ ...mix.cups[0], item: 9 }] })).toContain('請選擇要放的物質');
    expect(await err({ ...mix, cups: [{ ...mix.cups[0], amount: 0 }] })).toContain('用量要大於 0');
    expect(await err({ ...mix, cups: [{ ...mix.cups[0], unit: '' }] })).toContain('請選擇單位');
    expect(await err({ ...mix, cups: [] })).toContain('容器要 1～4 個');
    await t.ok(TEACHER, 'saveExp', { exp: e });
    const qs = (await t.ok(TEACHER, 'getExpT', { expId: id })).steps[1].content.questions;
    for (const q of [order, equip, mix]) expect(qs.find((x: any) => x.id === q.id)).toEqual(q);
  });

  it('AI 出題只重出文字題，圖形題原樣保留在原位置', async () => {
    const { t, e, qs, pre } = await ready();
    const blank = { options: ['甲', '乙'], answer: 0, accepts: ['丙'], items: [], hint: '' };
    t.setAi(b => ({ questions: [...String(b.messages[0].content.at(-1).text).matchAll(/^第 (\d+) 題｜題型：(\w+)/gm)].map(m => ({ no: Number(m[1]), kind: m[2], stem: '新題', ...blank })) }));
    const out: any[] = await t.ok(TEACHER, 'prelabDraft', { exp: e });
    expect(out.map(q => q.kind)).toEqual(qs.map(q => q.kind));
    out.forEach((q, i) => (['order', 'equip', 'mix'].includes(q.kind) ? expect(q).toEqual({ ...qs[i], kept: 'pic' }) : expect(q.stem).toBe('新題')));
    const only = { ...e, steps: [{ ...pre, content: { ...pre.content, questions: qs.filter(q => q.kind === 'mix') } }] };
    expect(await t.err(TEACHER, 'prelabDraft', { exp: only })).toContain('AI 只能出文字題');
  });
});
