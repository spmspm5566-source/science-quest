// 用真實題庫（本機匯出、不進 GitHub）檢查新版整理結果和舊版一致。沒有匯出檔就跳過。
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { prepareBank, autoOK, metaOptQ, pool, wordChips, type Question, type Stage } from '../../supabase/functions/_shared/core/index.ts';

const DIR = path.resolve(__dirname, '../../../系統/部署資料/新版匯入');
const has = fs.existsSync(path.join(DIR, 'questions.json'));

function load(): Question[] {
  const raw = JSON.parse(fs.readFileSync(path.join(DIR, 'questions.json'), 'utf8'));
  return raw.map((r: any) => ({
    id: r.id, unit: r.unit, stage: r.stage as Stage, form: r.form, types: r.types, concept: r.concept, stem: r.stem,
    stemImages: r.stem_images, groupText: r.group_text, groupImages: r.group_images, options: r.options, answer: r.answer,
    tolerance: r.tolerance, explanation: r.explanation, explanationImages: r.explanation_images, dupGroup: r.dup_group,
    autoPaper: r.auto_paper, sourceType: r.source_type, sourceName: r.source_name, year: r.year, adapted: r.adapted, note: r.note,
  }));
}

describe.skipIf(!has)('真實題庫', () => {
  const raw = has ? load() : [];
  const bank = prepareBank(raw);
  it('題數、詞庫題、排除題和舊版一致', () => {
    expect(raw.length).toBe(4024);   // 2026-12-30：加二上第 6 章 L0 背誦 185 格；2026-12-24：加府城情境 TN-10；2026-12-24：加二下 6-3 壓力、6-4 浮力 64 題（未開放）；2026-12-24：加府城情境 6 題；2026-12-16：0701/0702/0703 L0 背誦題庫 52+76+57 格（含多種問法）；2026-12-15：108 課綱調整後（刪 0403-S04、R3 拿掉 0703KJ-023）
    expect(bank.filter(q => q.form === 'word_bank').length).toBe(165);   // 2232 題時 118（舊版 119，老師刪了 0402-S52）；加第七章後 166（0703H-228 沒有干擾詞卡，維持簡答）；2026-12-15 0404-S45 改選擇題 → 165
    expect(raw.filter(q => q.autoPaper && metaOptQ(q)).length).toBe(32);   // 和舊版 metaOptQ_ 對目前題庫的結果相同
  });
  it('每題答案格式正確', () => {
    for (const q of raw) {
      if (q.form === 'single' && autoOK(q)) expect(q.options.map((_, i) => 'ABCD'[i])).toContain(q.answer);
      if (q.form === 'numeric') expect(Number.isNaN(Number(q.answer))).toBe(false);
    }
  });
  it('原本選項遺失的 8-0604H-129-3 已補齊四個選項，可以出題', () => {
    const q = raw.find(x => x.id === '8-0604H-129-3')!;
    expect(q.options.length).toBe(4);
    expect(autoOK(q)).toBe(true);
  });
  it('預設沒有 L4，實驗題留在原本的關卡；設定打開時題數夠的單元才有 L4', () => {
    expect(bank.some(q => q.stage === 'L4')).toBe(false);
    expect(bank.every(q => q.stage === q.stage0)).toBe(true);
    const on = prepareBank(raw, { wordBank: true, expStage: true, expMin: 5 });
    const l4 = [...new Set(on.filter(q => q.stage === 'L4').map(q => q.unit))];
    expect(l4.length).toBeGreaterThan(0);
    for (const u of l4) expect(pool(on, u, 'L4').length).toBeGreaterThanOrEqual(5);
    expect(l4).not.toContain('8-0601');
    expect(l4).not.toContain('8-0605');
  });
  it('每個詞庫題都產生得出詞卡、包含全部答案', () => {
    for (const q of bank.filter(x => x.form === 'word_bank')) {
      const c = wordChips(q, bank);
      for (const a of q.wordAnswers!) expect(c).toContain(a);
      expect(c.length).toBeGreaterThan(new Set(q.wordAnswers).size);
    }
  });
  it('可自動組卷題數', () => {
    console.log('可自動組卷', bank.filter(autoOK).length, '／', bank.length);
  });
});
