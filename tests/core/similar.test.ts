// 同一份卷不出兩題同類題（考法相同，只是數字、情境不同；老師 2026-12-27）
import { describe, expect, it } from 'vitest';
import { type Question, Similar, commonPaper, retakePaper } from '../../supabase/functions/_shared/core/index.ts';

const q = (id: string, stem: string, explanation = '', o: Partial<Question> = {}): Question => ({
  id, unit: 'U', stage: 'L1', form: 'single', types: ['概念'], concept: 'C1', stem, stemImages: [], groupId: '', groupText: '', groupImages: [],
  options: ['甲' + id, '乙' + id, '丙' + id, '丁' + id].map(text => ({ text, images: [], misconception: '' })), answer: 'A', tolerance: null,
  explanation, explanationImages: [], dupGroup: '', autoPaper: true, sourceType: '', sourceName: '', year: '', adapted: false, note: '', ...o,
} as Question);
const topics = ['彩虹的顏色順序', '蝸牛爬行速度', '火山噴發岩漿', '樹葉製造養分', '船隻靠岸繩索', '鋼琴琴弦振動', '麵包發酵膨脹', '沙漠駱駝飲水', '冰箱壓縮馬達', '蜜蜂採集花粉'];
const others = topics.map((t, i) => q('N' + i, t + '是哪一種情形', t + '的說明'));
const A = q('A', '毛皮與氣球摩擦後，氣球的電量不可能是多少', '物體的帶電量必須是基本電荷的整數倍');
const B = q('B', '已知電子的電量，帶電體不可能帶有哪個電量', '帶電量必須為基本電荷的整數倍');
const both = (ids: string[]) => ids.includes('A') && ids.includes('B');

describe('同類題', () => {
  it('詳解的重點相同就是同類題；同一題組的小題不算', () => {
    const s = new Similar(); s.learn([A, B, ...others]);
    expect(s.same(A, B)).toBe(true);
    expect(s.same(A, others[0])).toBe(false);
    expect(s.same({ ...A, groupId: 'G' }, { ...B, groupId: 'G' })).toBe(false);
  });
  it('備註「同類題：名稱」也算，不同單元不算', () => {
    const s = new Similar(), x = { ...others[0], note: '同類題：電子轉移' }, y = { ...others[1], note: '圖要補；同類題：電子轉移' };
    s.learn(others);
    expect(s.same(x, y)).toBe(true);
    expect(s.same(x, { ...y, unit: 'V' })).toBe(false);
  });
  it('共同卷、重新作答卷都不會同時出現；題數不減少', () => {
    const bank = [A, B, ...others], byId = Object.fromEntries(bank.map(x => [x.id, x]));
    const wrong = [{ attemptId: 'a1', at: 0, student: 's', unit: 'U', stage: 'L1', questionId: 'N0', concept: 'C1', given: '', correctAnswer: 'A', correct: false, revealed: false, misconception: '' }] as any;
    const at = [{ id: 'a1', attemptNo: 1, unit: 'U', stage: 'L1' }] as any;
    for (let i = 0; i < 100; i++) {
      const c = commonPaper(bank, byId, 'U', 'L1', 10, null).ids, r = retakePaper(bank, 'U', 'L1', 10, wrong, at);
      expect(c.length).toBe(10); expect(r.length).toBe(10); expect(r).toContain('N0');
      expect(both(c) || both(r)).toBe(false);
    }
  });
  it('題庫真的不夠時才放寬，不會少出題', () => {
    const bank = [A, B], byId = { A, B };
    expect(commonPaper(bank, byId, 'U', 'L1', 10, null).ids.sort()).toEqual(['A', 'B']);
  });
});
