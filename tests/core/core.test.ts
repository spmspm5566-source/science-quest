// 核心規則測試：移植自舊版 系統/測試/模擬測試.js 的純邏輯部分，確保新版和舊版算法一致。
import { describe, expect, it, beforeEach } from 'vitest';
import {
  type Question, type Detail, type Attempt, type Stage, ST,
  optionPerm, autoOK, prepareBank, wordChips, pool, srcLabel,
  sameConceptExtra, commonPaper, retakePaper, wrongPaper, reviewPaper, reviewShares, Picker, orderPaper,
  wrongInfo, keyWindowOf, WRONG_W, type KeyWindows,
  passedScore, stageGrade, unitGrade, unitGradeFor, noTopGradeFor, numList, examNoOf, DEFAULT_BASES,
  statusMap, nextStatus, gradeOne, spectrumOf, DEFAULT_SPEC, genFromTemplate, setRandom, seeded, termOf, termLabel, parseDates,
} from '../../supabase/functions/_shared/core/index.ts';
import { remapLetters } from '../../supabase/functions/api/student.ts';

let seq = 0;
function Q(o: Partial<Question> = {}): Question {
  return {
    id: 'Q' + (++seq), unit: '0402', stage: 'L2', form: 'single', types: ['概念'], concept: 'C1', stem: '題目',
    stemImages: [], groupText: '', groupImages: [],
    options: ['甲甲', '乙乙', '丙丙', '丁丁'].map(t => ({ text: t + seq, images: [], misconception: '' })),
    answer: 'A', tolerance: 0, explanation: '', explanationImages: [], dupGroup: '', autoPaper: true,
    sourceType: '康軒', sourceName: '', year: '', adapted: false, note: '', ...o,
  };
}
const opts = (...t: string[]) => t.map(x => ({ text: x, images: [], misconception: '' }));

beforeEach(() => setRandom(seeded(42)));

describe('選項順序', () => {
  const show = (q: Question) => optionPerm(q).map(i => q.options[i].text).join('|');
  it('以上皆非固定在最後', () => {
    const q = Q({ options: opts('大於5公斤重', '小於5公斤重', '等於5公斤重', '以上皆非') });
    for (let i = 0; i < 30; i++) { const p = optionPerm(q); expect(p[3]).toBe(3); expect(p.slice().sort().join()).toBe('0,1,2,3'); }
  });
  it('提到 A～D 代號不打亂', () => {
    expect(optionPerm(Q({ options: opts('圖中 A 組電路', '圖中 B 組電路', '圖中 C 組電路', '圖中 D 組電路') })).join()).toBe('0,1,2,3');
  });
  it('一般選項會打亂', () => {
    const q = Q({ options: opts('水', '鐵', '銅', '木') });
    expect(Array.from({ length: 30 }, () => optionPerm(q).join()).some(s => s !== '0,1,2,3')).toBe(true);
  });
  it('甲乙丙丁、數字、科學記號、F 倍數排序', () => {
    expect(show(Q({ options: opts('乙', '丁', '丙', '甲') }))).toBe('甲|乙|丙|丁');
    expect(show(Q({ options: opts('乙丙', '甲、丙', '甲乙', '丙丁') }))).toBe('甲乙|甲、丙|乙丙|丙丁');
    expect(show(Q({ options: opts('30 庫侖', '3 庫侖', '0.3 庫侖', '300 庫侖') }))).toBe('0.3 庫侖|3 庫侖|30 庫侖|300 庫侖');
    expect(show(Q({ options: opts('－6.4×10⁻¹⁰ 庫侖', '＋6.4×10⁻¹⁰ 庫侖', '－1.44×10⁻⁹ 庫侖', '－4×10⁹ 庫侖') })))
      .toBe('－4×10⁹ 庫侖|－1.44×10⁻⁹ 庫侖|－6.4×10⁻¹⁰ 庫侖|＋6.4×10⁻¹⁰ 庫侖');
    expect(show(Q({ options: opts('10¹⁹個', '1個', '1.6×10¹⁹個', '20個') }))).toBe('1個|20個|10¹⁹個|1.6×10¹⁹個');
    expect(show(Q({ options: opts('9F', 'F/3', 'F', 'F/9') }))).toBe('F/9|F/3|F|9F');
    expect(show(Q({ options: opts('F/3 的排斥力', 'F 的吸引力', '3F 的排斥力', '0') }))).toBe('0|F/3 的排斥力|F 的吸引力|3F 的排斥力');
    expect(show(Q({ options: opts('丙', '甲', '乙', '以上皆非') }))).toBe('甲|乙|丙|以上皆非');
  });
});

describe('可自動出題', () => {
  it('以上皆是這類題目不出，內容選項照出', () => {
    const q = Q({ options: opts('a', 'b', 'c', '以上都正確') });
    expect(autoOK(q)).toBe(false);
    for (const t of ['以上皆非', '以上皆有可能', '以上說法皆不正確', '上述皆是', '全部均可能']) expect(autoOK(Q({ options: opts('a', 'b', 'c', t) }))).toBe(false);
    for (const t of ['全部都串聯', '兩人皆正確', '三者相同', '甲乙丙']) expect(autoOK(Q({ options: opts('a', 'b', 'c', t) }))).toBe(true);
    expect(autoOK(Q({ autoPaper: false }))).toBe(false);
  });
  it('出處標籤只標會考、基測', () => {
    expect(srcLabel(Q({ sourceType: '會考', year: '113' }))).toBe('113 會考');
    expect(srcLabel(Q({ sourceType: '會考', year: '110補考' }))).toBe('110 會考補考');
    expect(srcLabel(Q({ sourceType: '基測', year: '94', adapted: true }))).toBe('94 基測（改編）');
    expect(srcLabel(Q({ sourceType: '康軒' }))).toBe('');
  });
});

describe('詞庫題與實驗關', () => {
  it('記憶關填充題（空格數＝答案數）變成詞庫題', () => {
    const raw = [
      Q({ id: 'W1', stage: 'L1', form: 'short', stem: '電流的單位是（ ），電壓的單位是（ ）。', answer: '安培；伏特', options: [] }),
      Q({ id: 'W2', stage: 'L1', form: 'short', stem: '兩個空格（ ）（ ）只有一個答案', answer: '甲', options: [] }),
      Q({ id: 'W3', stage: 'L1', form: 'short', stem: '摩擦使（ ）轉移', answer: '電子', options: opts('質子', '中子', '原子核'), note: '原創詞庫題' }),
      Q({ id: 'W4', stage: 'L1', form: 'short', stem: '不要出（ ）', answer: '電子', options: [], note: '不出詞庫' }),
    ];
    const b = prepareBank(raw);
    const by = Object.fromEntries(b.map(q => [q.id, q]));
    expect(by.W1.form).toBe('word_bank');
    expect(by.W1.wordAnswers).toEqual(['安培', '伏特']);
    expect(by.W2.form).toBe('short');
    expect(by.W4.form).toBe('short');
    const chips = wordChips(by.W3, b);
    expect(chips).toEqual(expect.arrayContaining(['電子', '質子', '中子', '原子核']));
    expect(chips.length).toBe(4);   // 指定干擾詞數 ≥ 空格數：只有答案＋指定干擾詞
    const c1 = wordChips(by.W1, b);
    expect(c1).toEqual(expect.arrayContaining(['安培', '伏特']));
    expect(c1.length).toBeGreaterThanOrEqual(4);
    expect(raw[0].form).toBe('short');   // 不改原資料
  });
  it('實驗題 ≥5 題移到 L4，不足不設實驗關', () => {
    const many = Array.from({ length: 5 }, () => Q({ unit: 'U1', stage: 'L3', types: ['實驗'] }));
    const few = Array.from({ length: 4 }, () => Q({ unit: 'U2', stage: 'L3', types: ['實驗'] }));
    const b = prepareBank([...many, ...few], { wordBank: true, expStage: true, expMin: 5 });
    expect(b.filter(q => q.unit === 'U1').every(q => q.stage === 'L4' && q.stage0 === 'L3')).toBe(true);
    expect(b.filter(q => q.unit === 'U2').every(q => q.stage === 'L3')).toBe(true);
    expect(prepareBank(many).every(q => q.stage === 'L3')).toBe(true);   // 預設：實驗題分散在原本的關卡（2026-12-25）
  });
});

describe('組卷', () => {
  const bank = [
    ...Array.from({ length: 6 }, (_, i) => Q({ id: 'a' + i, concept: 'C1' })),
    ...Array.from({ length: 6 }, (_, i) => Q({ id: 'b' + i, concept: 'C2' })),
    ...Array.from({ length: 6 }, (_, i) => Q({ id: 'c' + i, concept: 'C3', dupGroup: i < 3 ? 'G' : '' })),
    Q({ id: 'meta', concept: 'C1', options: opts('a', 'b', 'c', '以上皆是') }),
  ];
  const by = Object.fromEntries(bank.map(q => [q.id, q]));
  it('依觀念輪流、同題群組只取一題', () => {
    const p = new Picker();
    p.balanced(pool(bank, '0402', 'L2'), 10);
    expect(p.chosen.length).toBe(10);
    const cnt = (c: string) => p.chosen.filter(id => by[id].concept === c).length;
    expect(Math.max(cnt('C1'), cnt('C2'), cnt('C3')) - Math.min(cnt('C1'), cnt('C2'), cnt('C3'))).toBeLessThanOrEqual(1);
    expect(p.chosen.filter(id => by[id].dupGroup === 'G').length).toBeLessThanOrEqual(1);
    expect(p.chosen).not.toContain('meta');
  });
  it('共同卷：沿用、換掉不出的題目、新建', () => {
    expect(commonPaper(bank, by, '0402', 'L2', 10, ['a0', 'b0']).changed).toBe(false);
    const r = commonPaper(bank, by, '0402', 'L2', 10, ['a0', 'meta']);
    expect(r.changed).toBe(true); expect(r.ids).toContain('a0'); expect(r.ids).not.toContain('meta'); expect(r.ids.length).toBe(2);
    expect(commonPaper(bank, by, '0402', 'L2', 10, null).ids.length).toBe(10);
    expect(() => commonPaper(bank, by, '0402', 'L5', 10, null)).toThrow();
  });
  it('舊課綱題每份卷最多 2 題', () => {
    const b5 = [
      ...Array.from({ length: 8 }, (_, i) => Q({ id: 'o' + i, stage: 'L5', concept: 'C' + i, types: ['概念', '舊課綱'] })),
      ...Array.from({ length: 4 }, (_, i) => Q({ id: 'n' + i, stage: 'L5', concept: 'N' + i })),
    ];
    const b5by = Object.fromEntries(b5.map(q => [q.id, q]));
    for (let k = 0; k < 10; k++) {
      const ids = commonPaper(b5, b5by, '0402', 'L5', 10, null).ids;
      expect(ids.filter(id => id.startsWith('o')).length).toBe(2);
      expect(ids.length).toBe(6);
    }
  });
  it('同觀念加題數量', () => {
    expect(sameConceptExtra(2, 2, 10)).toBe(2);
    expect(sameConceptExtra(5, 3, 10)).toBe(1);
    expect(sameConceptExtra(4, 3, 10)).toBe(2);
  });
  it('重新作答：上次錯題優先、最多 7 成', () => {
    const at: Attempt = { id: 'T1', at: 1, student: 's', unit: '0402', stage: 'L2', attemptNo: 1, kind: 'A', total: 10, correct: 0, revealed: 0, score: 0, passed: false, mode: 'solo', helper: '', statusAfter: ST.RETRY, scene: '原班', cls: '302', term: '115-1' };
    const ids = ['a0', 'a1', 'a2', 'b0', 'b1', 'b2', 'c0', 'c3', 'c4', 'c5'];
    const mine: Detail[] = ids.map((id, i) => ({ attemptId: 'T1', at: 1, student: 's', unit: '0402', stage: 'L2', questionId: id, concept: by[id].concept, given: '', correctAnswer: 'A', correct: i >= 9, revealed: false, misconception: '' }));
    const r = retakePaper(bank, '0402', 'L2', 10, mine, [at]);
    expect(r.length).toBe(10);
    expect(r.filter(id => ids.slice(0, 9).includes(id)).length).toBe(7);
  });
  it('錯題加強：錯題＋每題 2 題類題（有範本先出公式題）', () => {
    const info = [{ id: 'a0', w: 60, key: '' as const, t: 1 }, { id: 'b0', w: 100, key: 'REVIEW' as const, t: 1 }];
    const tpl = { id: 'P1', unit: '0402', concept: 'C2', type: '乘積' as const, context: '', constant: 1, formulaNote: '',
      vars: [{ name: '電量', unit: '庫侖', vals: [] }, { name: '電流', unit: '安培', vals: [1, 2] }, { name: '時間', unit: '秒', vals: [5, 10] }] };
    const w = wrongPaper(bank, by, '0402', 'L2', info, [tpl]);
    expect(w.ids.slice(0, 2)).toEqual(['b0', 'a0']);
    expect(w.ids.length).toBe(6);
    expect(Object.keys(w.gen).length).toBe(1);
  });
  it('綜合複習平均分配', () => {
    const b2 = [...bank, ...Array.from({ length: 8 }, (_, i) => Q({ id: 'x' + i, unit: '0401', stage: 'L1', concept: 'D' + (i % 2) }))];
    const r = reviewPaper(b2, [['0402', 'L2'], ['0401', 'L1']], 9);
    expect(r.length).toBe(9);
    expect(r.filter(id => id.startsWith('x')).length).toBe(4);
  });
  it('綜合複習：錯題多的單元多出幾題，錯題先放', () => {
    expect(reviewShares([0, 0], 10)).toEqual([5, 5]);
    expect(reviewShares([4, 0], 10)).toEqual([8, 2]);
    expect(reviewShares([3, 1, 0], 20).reduce((a, b) => a + b, 0)).toBe(20);
    expect(Math.min(...reviewShares([9, 0, 0], 5))).toBe(1);
    const b2 = Array.from({ length: 20 }, (_, i) => Q({ id: 'a' + i, unit: 'U1', stage: 'L1', concept: 'C' + (i % 4) }))
      .concat(Array.from({ length: 20 }, (_, i) => Q({ id: 'b' + i, unit: 'U2', stage: 'L1', concept: 'D' + (i % 4) })));
    const r = reviewPaper(b2, [['U1', 'L1'], ['U2', 'L1']], 10, [['a3', 'a7', 'a11', 'a15'], []]);
    expect(r.length).toBe(10);
    expect(r.filter(id => id.startsWith('a')).length).toBe(8);
    expect(r.slice(0, 4).sort()).toEqual(['a11', 'a15', 'a3', 'a7']);
  });
});

describe('錯題消退與考期加權', () => {
  const qa = Q({ id: 'wa', concept: 'K' }), qb = Q({ id: 'wb', concept: 'K' }), qc = Q({ id: 'wc', concept: 'Z' });
  const by = { wa: qa, wb: qb, wc: qc };
  const kw: KeyWindows = { exam: ['2026-12-20'], review: ['2027-01-10'], ew: [14, 2], rw: [14, 7] };
  const day = (s: string) => Date.parse(s + 'T02:00:00Z');
  const D = (aid: string, id: string, ok: boolean, at = day('2026-11-01')): Detail =>
    ({ attemptId: aid, at, student: 's', unit: '0402', stage: 'L2', questionId: id, concept: by[id as keyof typeof by].concept, given: '', correctAnswer: '', correct: ok, revealed: false, misconception: '' });
  const has = () => true;
  it('考期窗', () => {
    expect(keyWindowOf('2026-12-06', kw)).toBe('EXAM');
    expect(keyWindowOf('2026-12-22', kw)).toBe('EXAM');
    expect(keyWindowOf('2026-12-23', kw)).toBe('');
    expect(keyWindowOf('2026-12-27', kw)).toBe('REVIEW');
    expect(keyWindowOf('2027-01-17', kw)).toBe('REVIEW');
    expect(keyWindowOf('2027-01-18', kw)).toBe('');
  });
  it('一般錯題：原題對 1＋類題對 1 才消退；答錯那份卷不算', () => {
    const base = [D('A1', 'wa', false), D('A1', 'wb', true)];
    expect(wrongInfo(base, by, kw, has).map(x => x.id)).toEqual(['wa']);
    expect(wrongInfo([...base, D('A2', 'wa', true)], by, kw, has).length).toBe(1);
    expect(wrongInfo([...base, D('A2', 'wa', true), D('A3', 'wb', true)], by, kw, has).length).toBe(0);
    expect(wrongInfo([...base, D('A2', 'wa', true), D('A3', 'wa', true)], by, kw, () => false).length).toBe(0);
  });
  it('權重：初學 30、一般 60、段考 85、複習考 100', () => {
    expect(wrongInfo([D('A1', 'wa', false)], by, kw, has)[0].w).toBe(WRONG_W.NEW);
    expect(wrongInfo([D('A0', 'wc', true), D('A1', 'wa', false, day('2026-11-20'))], by, kw, has)[0].w).toBe(WRONG_W.NORMAL);
    expect(wrongInfo([D('A1', 'wa', false, day('2026-12-15'))], by, kw, has)[0].w).toBe(WRONG_W.EXAM);
    expect(wrongInfo([D('A1', 'wa', false, day('2027-01-05'))], by, kw, has)[0].w).toBe(WRONG_W.REVIEW);
  });
  it('複習考錯題要連對 3 次、類題至少 2 次', () => {
    const w = D('A1', 'wa', false, day('2027-01-05'));
    expect(wrongInfo([w, D('A2', 'wa', true), D('A3', 'wb', true), D('A4', 'wa', true)], by, kw, has).length).toBe(1);
    expect(wrongInfo([w, D('A2', 'wa', true), D('A3', 'wb', true), D('A4', 'wb', true)], by, kw, has).length).toBe(0);
    expect(wrongInfo([w, D('A2', 'wa', true), D('A3', 'wb', false), D('A4', 'wb', true), D('A5', 'wb', true)], by, kw, has).map(x => x.id)).toContain('wa');  // 同觀念答錯：連對中斷
  });
});

describe('計分與過關狀態', () => {
  it('狀態表', () => {
    const s: Stage[] = ['L1', 'L2', 'L3'];
    expect(statusMap(s, {})).toEqual({ L1: ST.READY, L2: ST.LOCKED, L3: ST.LOCKED });
    expect(statusMap(s, { L1: ST.PASS })).toEqual({ L1: ST.PASS, L2: ST.READY, L3: ST.LOCKED });
  });
  it('交卷後狀態', () => {
    expect(nextStatus({ kind: 'A', passed: true, mode: 'solo', priorFails: 0, eighth: false })).toBe(ST.PASS);
    expect(nextStatus({ kind: 'A', passed: true, mode: 'helped', priorFails: 0, eighth: false })).toBe(ST.SOLO);
    expect(nextStatus({ kind: 'A', passed: false, mode: 'solo', priorFails: 0, eighth: false })).toBe(ST.RETRY);
    expect(nextStatus({ kind: 'personal', passed: false, mode: 'solo', priorFails: 1, eighth: false })).toBe(ST.COOP);
    expect(nextStatus({ kind: 'personal', passed: false, mode: 'solo', priorFails: 3, eighth: true })).toBe(ST.RETRY);
    // 低於 60 分（low）第 1 次就要共學，第八節、背誦也一樣（老師 2026-12-25）
    expect(nextStatus({ kind: 'A', passed: false, mode: 'solo', priorFails: 0, eighth: false, low: true })).toBe(ST.COOP);
    expect(nextStatus({ kind: 'A', passed: false, mode: 'solo', priorFails: 0, eighth: true, low: true })).toBe(ST.COOP);
    expect(nextStatus({ kind: 'A', passed: false, mode: 'solo', priorFails: 0, eighth: false, low: true, stage: 'L0' })).toBe(ST.COOP);
    expect(nextStatus({ kind: 'practice', passed: false, mode: 'practice', priorFails: 0, eighth: false })).toBe(ST.PASS);
    expect(nextStatus({ kind: 'review', passed: true, mode: 'practice', priorFails: 0, eighth: false })).toBe('');
    expect(nextStatus({ kind: 'prep', passed: true, mode: 'practice', priorFails: 0, eighth: false, current: ST.READY })).toBe(ST.READY);
  });
  it('單題計分', () => {
    const q = Q({ answer: 'C', options: [{ text: 'a', images: [], misconception: 'M1' }, ...opts('b', 'c', 'd')] });
    const perm = [2, 0, 1, 3];
    expect(gradeOne(q, 0, perm).correct).toBe(true);
    const g = gradeOne(q, 1, perm);
    expect(g.correct).toBe(false); expect(g.given).toBe('A'); expect(g.misconception).toBe('M1'); expect(g.rightText).toBe('(A) c');
    expect(gradeOne(q, undefined, perm).givenText).toBe('（未作答）');
    const n = Q({ form: 'numeric', answer: '20', tolerance: 0.2 });
    expect(gradeOne(n, '20.1', []).correct).toBe(true);
    expect(gradeOne(n, '21', []).correct).toBe(false);
    const w = Q({ form: 'word_bank', wordAnswers: ['安培', '伏特'] });
    expect(gradeOne(w, ['安培', '伏特']).correct).toBe(true);
    expect(gradeOne(w, ['伏特', '安培']).correct).toBe(false);
  });
});

describe('採計分數與平時成績', () => {
  const SG = (sc: number[], pi: number) => stageGrade(sc.map((v, i) => ({ at: i, score: v, statusAfter: i === pi ? ST.PASS : ST.RETRY })), 80);
  it('各次過關的採計分數', () => {
    expect(SG([85], 0)!.score).toBe(85);
    expect(SG([70, 95], 1)!.score).toBe(80);
    expect(SG([70, 75], 1)!.score).toBe(75);
    expect(SG([50, 79, 100], 2)!.score).toBe(72);
    expect(SG([50, 70, 70, 90], 3)!.score).toBe(64);
    expect(SG([1, 2, 3, 4, 85], 4)!.score).toBe(60);
    expect(SG([1, 2, 3, 4, 5, 6, 90], 6)!.score).toBe(60);
    expect(SG([60], -1)!.score).toBe(60); expect(SG([60], -1)!.passed).toBe(false);
    expect(SG([40, 60, 71], -1)!.score).toBe(57);
    expect(SG([70, 70, 70], -1)!.score).toBe(64);
    expect(SG([], -1)).toBeNull();
    for (let n = 1; n <= 6; n++) expect(SG(Array(n - 1).fill(79).concat([100]), n - 1)!.score).toBeGreaterThanOrEqual(SG(Array(n).fill(79).concat([100]), n)!.score);
    expect(passedScore(2, 95, 80)).toBe(80);
  });
  it('舊 4 關配分（相容）', () => {
    const UG = (cs: (number | null | { score: number; passed: boolean; rule: string; n: number })[]) =>
      unitGrade(cs.map(c => c == null ? null : typeof c === 'object' ? c : { score: c, passed: true, rule: '', n: 1 }), [60, 70, 80, 90], [9, 9, 9, 10], [1.5, 2.5, 3, 3], ['L1', 'L2', 'L3', 'L5']);
    expect(UG([80, null, null, null])!.score).toBe(64.5);
    expect(UG([100, 100, null, null])!.score).toBe(79);
    expect(UG([100, 80, null, null])!.score).toBe(76.2);
    expect(UG([100, 100, 100, null])!.score).toBe(89);
    expect(UG([60, 60, 60, 60])!.score).toBe(90);
    expect(UG([100, 100, 100, 100])!.score).toBe(100);
    expect(UG([{ score: 70, passed: false, rule: '', n: 1 }, null, null, null])!.score).toBe(42);
    expect(UG([null, null, null, null])).toBeNull();
  });
  it('5 關新配分：各級 70～75、76～81、82～87、88～91、92～100，沒有實驗關跳過', () => {
    const g = (s: number) => ({ score: s, passed: true, rule: '', n: 1 });
    const all: Stage[] = ['L1', 'L2', 'L3', 'L4', 'L5'];
    expect(unitGradeFor(all, { L1: g(60) })!.score).toBe(70);
    expect(unitGradeFor(all, { L1: g(100) })!.score).toBe(75);
    expect(unitGradeFor(all, { L1: g(100), L2: g(100), L3: g(100), L4: g(100) })!.score).toBe(91);
    expect(unitGradeFor(all, { L1: g(100), L2: g(100), L3: g(100), L4: g(100), L5: g(100) })!.score).toBe(100);
    expect(unitGradeFor(['L1', 'L2', 'L3', 'L5'], { L1: g(60), L2: g(60), L3: g(60), L5: g(60) })!.score).toBe(92);
    expect(unitGradeFor(all, { L1: { score: 50, passed: false, rule: '', n: 1 } })!.score).toBe(35);
    expect(numList('70,76,82,88', DEFAULT_BASES)).toEqual(DEFAULT_BASES);
  });
  it('沒有正式高層次的單元：過應用 82～100 分（老師 2026-12-27）', () => {
    const g = (score: number, passed = true) => ({ score, passed, rule: '', n: 1 });
    const three: Stage[] = ['L1', 'L2', 'L3'], four: Stage[] = [...three, 'L5'];
    const all = (x: number) => ({ L1: g(x), L2: g(x), L3: g(x) });
    expect([100, 90, 80, 60].map(x => noTopGradeFor(three, all(x))!.score)).toEqual([100, 95.5, 91, 82]);
    expect(noTopGradeFor(['L0', ...three], all(100))!.score).toBe(100);
    // 前面的關卡不變
    expect(noTopGradeFor(three, { L1: g(100) })!.score).toBe(75);
    expect(noTopGradeFor(three, { L1: g(100), L2: g(100), L3: g(50, false) })!.score).toBe(81);
    expect(noTopGradeFor(three, { L1: g(50, false) })!.score).toBe(35);
    expect(noTopGradeFor(three, {})).toBeNull();
    expect(noTopGradeFor(['L1', 'L2'], { L1: g(100), L2: g(100) })!.score).toBe(81);
    // 以前留有正式高層次成績：取高的
    expect(noTopGradeFor(four, { ...all(60), L5: g(60) })!.score).toBe(92);
    expect(noTopGradeFor(four, { ...all(100), L5: g(50, false) })!.score).toBe(100);
    // 有正式高層次的單元照舊
    expect(unitGradeFor(four, all(100))!.score).toBe(87);
  });
  it('設定值個數不同', () => {
    expect(numList('1,2,3,4,5', DEFAULT_BASES)).toEqual([1, 2, 3, 4, 5]);
  });
  it('段考分段、學期、日期', () => {
    expect(examNoOf('2026-10-10', ['2026-10-15', '2026-12-03'])).toBe(1);
    expect(examNoOf('2026-12-04', ['2026-10-15', '2026-12-03'])).toBe(3);
    expect(termLabel(termOf('2026-12-11'))).toBe('115-1');
    expect(termLabel(termOf('2027-01-20'))).toBe('115-1');
    expect(termLabel(termOf('2027-03-01'))).toBe('115-2');
    expect(parseDates('2026/12/3, 2026-10-15')).toEqual(['2026-10-15', '2026-12-03']);
  });
});

describe('能力光譜', () => {
  const qs = (st: Stage) => Array.from({ length: 3 }, () => Q({ stage: st }));
  const bankArr = [...qs('L1'), ...qs('L2'), ...qs('L3'), ...qs('L5'), Q({ id: 'lab', stage: 'L4', types: ['實驗'] }), Q({ id: 'lab3', stage: 'L3', types: ['實驗'] })];
  const B = Object.fromEntries(bankArr.map(q => [q.id, q]));
  const now = Date.parse('2026-12-11T02:00:00Z'), DAY = 86400000, split = now - 30 * DAY;
  const mk = (q: Question, ok: boolean, at = now - DAY): Detail => ({ attemptId: 'x', at, student: 's', unit: q.unit, stage: q.stage, questionId: q.id, concept: q.concept, given: '', correctAnswer: '', correct: ok, revealed: false, misconception: '' });
  const rep = (st: Stage, k: number, ok: boolean, at?: number) => Array.from({ length: k }, (_, i) => mk(bankArr.filter(q => q.stage === st && !q.types.includes('實驗'))[i % 3], ok, at));
  it('門檻、題數不足、實驗題、趨勢、關鍵錯題', () => {
    let sp = spectrumOf([...rep('L1', 6, true), ...rep('L1', 4, false)], DEFAULT_SPEC, B, split);
    expect(sp.cells[0].rate).toBe(60); expect(sp.focus.level).toBe('L1'); expect(sp.focus.st).toBe('weak');
    sp = spectrumOf([...rep('L1', 12, true), ...rep('L2', 3, true)], DEFAULT_SPEC, B, split);
    expect(sp.focus.label).toBe('L2 題數不足');
    sp = spectrumOf([mk(B.lab, true)], DEFAULT_SPEC, B, split);
    expect(sp.cells[3].n).toBe(1); expect(sp.cells.filter(c => c.n).length).toBe(1);
    sp = spectrumOf([mk(B.lab3, true)], DEFAULT_SPEC, B, split);
    expect(sp.cells[2].n).toBe(1); expect(sp.cells[3].n).toBe(1);
    const all = [...rep('L1', 10, true), ...rep('L2', 10, true), ...rep('L3', 10, true), ...rep('L5', 10, true), ...Array.from({ length: 10 }, () => mk(B.lab, true))];
    sp = spectrumOf(all, DEFAULT_SPEC, B, split);
    expect(sp.focus.st).toBe('top');
    expect(spectrumOf(all, DEFAULT_SPEC, B, split, 5).focus.level).toBe('L3');
    expect(spectrumOf(all, DEFAULT_SPEC, B, split, 4).focus.st).toBe('top');
    sp = spectrumOf([...rep('L1', 6, false, now - 40 * DAY), ...rep('L1', 6, true)], DEFAULT_SPEC, B, split);
    expect(sp.cells[0].trend).toBe('up');
    sp = spectrumOf([...rep('L1', 6, true, now - 40 * DAY), ...rep('L1', 6, false)], DEFAULT_SPEC, B, split);
    expect(sp.cells[0].trend).toBe('down');
  });
});

describe('類題範本', () => {
  it('乘積、加總、庫侖都算得對', () => {
    const base = { unit: '0402', concept: 'C', context: '', constant: 1, formulaNote: '' };
    for (let i = 0; i < 30; i++) {
      const a = genFromTemplate({ ...base, id: 'P', type: '乘積', vars: [{ name: '電量', unit: '庫侖', vals: [] }, { name: '電流', unit: '安培', vals: [2, 3] }, { name: '時間', unit: '秒', vals: [10, 20] }] }, '0402', 'L3');
      const nums = [...a.stem.matchAll(/為 ([\d.]+)/g)].map(m => Number(m[1]));
      expect(nums.length).toBe(2);
      expect(a.form).toBe('numeric');
      const ans = Number(a.answer);
      const ok = /則電量/.test(a.stem) ? ans === nums[0] * nums[1] : Math.abs(ans * Math.min(...nums) - Math.max(...nums)) < 1e-9 || Math.abs(nums[0] / nums[1] - ans) < 1e-9 || Math.abs(nums[1] / nums[0] - ans) < 1e-9;
      expect(ok).toBe(true);
      const c = genFromTemplate({ ...base, id: 'K', type: '庫侖', vars: [] }, '0401', 'L3');
      expect(Number(c.answer)).toBeGreaterThan(0);
    }
  });
});

// 稽核報告（2026-12-19）CTRL-03：「承上題」不能單獨出現、題組要排在一起
describe('題組（承上題）', () => {
  const grp = (gid: string, n: number, stage: Stage = 'L3') => Array.from({ length: n }, (_, i) =>
    Q({ id: gid + '-' + (i + 1), groupId: gid, stage, concept: 'G' + gid, stem: i ? '承上題，再問一題' : '第一題' }));
  it('只抽到「承上題」時會連同前面的題目一起出，而且排在一起、依序', () => {
    const bank = [...grp('G1', 3), ...Array.from({ length: 12 }, (_, i) => Q({ stage: 'L3', concept: 'C' + i }))];
    for (let k = 0; k < 40; k++) {
      setRandom(seeded(k));
      const r = commonPaper(bank, Object.fromEntries(bank.map(q => [q.id, q])), '0402', 'L3', 10, null);
      const g = r.ids.filter(id => id.startsWith('G1-'));
      if (g.includes('G1-3')) expect(g).toEqual(expect.arrayContaining(['G1-1', 'G1-2']));
      if (g.includes('G1-2')) expect(g).toContain('G1-1');
      const byId = Object.fromEntries(bank.map(q => [q.id, q]));
      const o = orderPaper(r.ids, byId).filter(id => id.startsWith('G1-'));
      const all = orderPaper(r.ids, byId);
      expect(o).toEqual(o.slice().sort());
      if (o.length) expect(all.indexOf(o.at(-1)!) - all.indexOf(o[0])).toBe(o.length - 1);
    }
  });
  it('前面的題目在別的關卡（題組跨關卡）時，「承上題」不出', () => {
    const [a, b] = grp('G2', 2);
    const bank = [{ ...a, stage: 'L2' as Stage }, b, ...Array.from({ length: 12 }, (_, i) => Q({ stage: 'L3', concept: 'C' + i }))];
    const r = commonPaper(bank, Object.fromEntries(bank.map(q => [q.id, q])), '0402', 'L3', 10, null);
    expect(r.ids).not.toContain('G2-2');
  });
  it('舊的共同卷裡單獨出現的「承上題」會被換掉', () => {
    const g = grp('G3', 2);
    const bank = [...g, ...Array.from({ length: 12 }, (_, i) => Q({ stage: 'L3', concept: 'C' + i }))];
    const byId = Object.fromEntries(bank.map(q => [q.id, q]));
    const old = ['G3-2', ...bank.slice(2, 11).map(q => q.id)];
    const r = commonPaper(bank, byId, '0402', 'L3', 10, old);
    expect(r.changed).toBe(true);
    expect(!r.ids.includes('G3-2') || r.ids.includes('G3-1')).toBe(true);
  });
});

// 稽核報告 CTRL-02：詳解的選項代號跟著洗牌
describe('詳解選項代號', () => {
  it('括號裡的代號換成畫面上的位置；沒括號的標記不動', () => {
    const q = Q({ answer: 'C', explanation: '只有(C)形成通路，（A）錯；A 球帶正電' });
    // 畫面第 0 個放原本 C、第 1 個放 A、第 2 個放 B、第 3 個放 D
    expect(remapLetters(q.explanation, q, [2, 0, 1, 3])).toBe('只有(A)形成通路，（B）錯；A 球帶正電');
    expect(remapLetters(q.explanation, q, [0, 1, 2, 3])).toBe(q.explanation);
  });
});
