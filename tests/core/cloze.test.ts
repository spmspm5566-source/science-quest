import { CELL6 } from '../../supabase/functions/_shared/core/clozeChoices6.ts';
import { CELL82 } from '../../supabase/functions/_shared/core/clozeChoices82.ts';
import { CELL92 } from '../../supabase/functions/_shared/core/clozeChoices92.ts';
// L0 背誦（2026-12-16）：格子拆解、答案比對、抽格、採計規則
import { describe, expect, it } from 'vitest';
import { type Question, ST, clozeAnswers, clozeChoices, clozeCorrect, clozeFigPerm, clozeGroups, clozePaper, clozeParts, clozePlain, clozeStem, nextStatus, normAns, reciteGrade, reciteSheet } from '../../supabase/functions/_shared/core/index.ts';

const SENT = '地球依{{逆}}時鐘方向自轉，由{{西向東|西往東}}自轉，日月星辰{{東}}升{{西}}落。';
const mk = (id: string, stem: string, answer: string, dup: string): Question => ({
  id, unit: '0702', stage: 'L0', form: 'cloze', types: ['背誦'], concept: '', stem, stemImages: [], groupText: '一、晝夜交替', groupImages: [],
  options: [], answer, tolerance: 0, explanation: '', explanationImages: [], dupGroup: dup, autoPaper: true,
  sourceType: '自編', sourceName: '', year: '', adapted: false, note: '',
});
const qs = [mk('0702-B101-1', SENT, '逆', '0702-B101'), mk('0702-B101-2', SENT, '西向東|西往東', '0702-B101'),
  mk('0702-B101-3', SENT, '東', '0702-B101'), mk('0702-B101-4', SENT, '西', '0702-B101'),
  mk('0702-B102-1', '地球繞太陽{{公}}轉，傾斜{{23.5}}度。', '公', '0702-B102'), mk('0702-B102-2', '地球繞太陽{{公}}轉，傾斜{{23.5}}度。', '23.5', '0702-B102')];

describe('L0 背誦', () => {
  it('拆句子、錯題回顧的題幹', () => {
    expect(clozeParts(SENT).filter(p => 'k' in p).length).toBe(4);
    expect(clozeStem(qs[1])).toBe('地球依逆時鐘方向自轉，由（　　）自轉，日月星辰東升西落。');
  });
  it('答案比對：多種寫法、全形、空白、連著前後一個字', () => {
    expect(clozeCorrect(qs[1], '西往東')).toBe(true);
    expect(clozeCorrect(qs[1], ' 西向東 ')).toBe(true);
    expect(clozeCorrect(qs[1], '東向西')).toBe(false);
    expect(clozeCorrect(qs[5], '２３．５')).toBe(true);
    expect(clozeCorrect(qs[4], '公轉')).toBe(true);
    expect(clozeCorrect(qs[0], '')).toBe(false);
    expect(normAns('台北')).toBe(normAns('臺北'));
  });
  it('用字放寬：偏南寫南、更偏南寫更南、迴歸線都算對；意思不同的仍算錯', () => {
    const stem = '春分正午太陽{{偏南}}方；冬至正午太陽{{更偏南}}方；直射{{南回歸線}}；從{{東偏南}}方升起；從{{正東}}方升起；陽光{{直射}}時。';
    const ans = ['偏南', '更偏南', '南回歸線', '東偏南', '正東', '直射'];
    const q = (i: number) => ({ id: 'T-B1-' + (i + 1), form: 'cloze', stem, answer: ans[i] }) as unknown as Question;
    const ok: [number, string][] = [[0, '偏南'], [0, '南'], [0, '南方'], [1, '更偏南'], [1, '更南'], [1, '更南方'], [2, '南迴歸線'], [2, '南回歸線'], [3, '東偏南']];
    const no: [number, string][] = [[0, '北'], [0, '更南'], [1, '南'], [1, '偏南'], [1, '更北'], [2, '北迴歸線'], [3, '東南'], [3, '南'], [4, '東'], [5, '直']];
    for (const [i, g] of ok) expect(clozeCorrect(q(i), g), ans[i] + '←' + g).toBe(true);
    for (const [i, g] of no) expect(clozeCorrect(q(i), g), ans[i] + '←' + g).toBe(false);
  });
  it('抽格：數量對、依學習單順序、上次錯的先放', () => {
    const ids = clozePaper(qs, 3, ['0702-B102-2']);
    expect(ids.length).toBe(3);
    expect(ids).toContain('0702-B102-2');
    expect(ids).toEqual(qs.map(q => q.id).filter(id => ids.includes(id)));
    expect(clozePaper(qs, 2).map(id => id.slice(0, 9)).sort()).toEqual(['0702-B101', '0702-B102']);   // 分散到不同句子
  });
  it('作答頁：沒抽到的格子直接給答案', () => {
    const byId = Object.fromEntries(qs.map(q => [q.id, q]));
    const [g] = clozeGroups(['0702-B101-2'], byId, qs);
    expect(g.parts.filter(p => 'qid' in p)).toMatchObject([{ qid: '0702-B101-2' }]);
    expect(g.parts.filter(p => 'a' in p).map(p => (p as { a: string }).a)).toEqual(['逆', '東', '西']);
  });
  it('採計：第 1 次及格照分數；補考及格最高 70；沒及格顯示最高分', () => {
    const at = (score: number, pass: boolean, t: number) => ({ at: t, score, passed: pass, statusAfter: pass ? ST.PASS : ST.RETRY });
    expect(reciteGrade([at(85, true, 1)], 70)!.score).toBe(85);
    expect(reciteGrade([at(50, false, 1), at(95, true, 2)], 70)!.score).toBe(70);
    expect(reciteGrade([at(50, false, 1), at(65, true, 2)], 70)).toBeTruthy();
    const ng = reciteGrade([at(50, false, 1), at(65, false, 2)], 70)!;
    expect([ng.score, ng.passed]).toEqual([65, false]);
  });
  it('60 分以上沒及格一律可再作答（不共學）', () => {
    expect(nextStatus({ kind: 'personal', passed: false, mode: 'solo', priorFails: 3, eighth: false, stage: 'L0' })).toBe(ST.RETRY);
    expect(nextStatus({ kind: 'personal', passed: false, mode: 'solo', priorFails: 3, eighth: false, stage: 'L1' })).toBe(ST.COOP);
  });
  it('月相圖排序題：圖不算格子、代號可加箭頭逗號、小寫', () => {
    const st = '[[月相:滿月,眉月,下弦月,新月,殘月,上弦月]]上圖從月初到月底的順序是{{DBFACE}}（只寫代號）。';
    const q = mk('0703-B110-1', st, 'DBFACE', '0703-B110');
    expect(clozeParts(st)[0]).toEqual({ fig: '月相:滿月,眉月,下弦月,新月,殘月,上弦月' });
    expect(clozeParts(st).filter(p => 'k' in p).length).toBe(1);
    expect(clozeStem(q)).toBe('（看圖）上圖從月初到月底的順序是（　　）（只寫代號）。');
    for (const g of ['DBFACE', 'd b f a c e', 'D→B→F→A→C→E', 'D,B,F,A,C,E', 'ＤＢＦＡＣＥ']) expect(clozeCorrect(q, g)).toBe(true);
    for (const g of ['DBFACF', 'DBFAC', 'BDFACE']) expect(clozeCorrect(q, g)).toBe(false);
    expect(clozeGroups(['0703-B110-1'], { '0703-B110-1': q }, [q])[0].parts[0]).toEqual({ fig: '月相:滿月,眉月,下弦月,新月,殘月,上弦月' });
  });
  it('月相排序：代號每份考卷打亂，答案跟著當次排列；背誦頁用固定排列', () => {
    const st = '[[月相:新月,眉月,上弦月,滿月,下弦月,殘月]]從月初到月底的順序是{{@順序}}。';
    const q = mk('0703-B110-1', st, '@順序', '0703-B110');
    // 圖上 A 畫第 3 個（滿月）、B 新月、C 下弦月、D 眉月、E 殘月、F 上弦月 → 正確順序 新月B 眉月D 上弦月F 滿月A 下弦月C 殘月E
    const perm = [3, 0, 4, 1, 5, 2];
    expect(clozeAnswers(q, perm)).toEqual(['BDFACE']);
    expect(clozeCorrect(q, 'B→D→F→A→C→E', perm)).toBe(true);
    expect(clozeCorrect(q, 'ABCDEF', perm)).toBe(false);
    const g = clozeGroups([q.id], { [q.id]: q }, [q], { [q.id]: perm })[0];
    expect(g.parts[0]).toEqual({ fig: '月相:滿月,新月,下弦月,眉月,殘月,上弦月' });
    for (let i = 0; i < 20; i++) {
      const p = clozeFigPerm(q)!;
      expect([...p].sort()).toEqual([0, 1, 2, 3, 4, 5]);
      expect(p).not.toEqual([0, 1, 2, 3, 4, 5]);
      expect(clozeCorrect(q, clozeAnswers(q, p)[0], p)).toBe(true);
    }
    const a1 = reciteSheet([q])[0].parts.find(x => 'a' in x), a2 = reciteSheet([q])[0].parts.find(x => 'a' in x);
    expect(a1).toEqual(a2);   // 背誦頁每次一樣
    expect((a1 as { a: string }).a).toMatch(/^[A-F]{6}$/);
  });
  it('多種問法：選到就整組考', () => {
    const v1 = mk('0702-B206-v1-1', '夏至在{{B}}；晝漸長是{{DAB}}。', 'B', '0702-B206~1'), v1b = mk('0702-B206-v1-2', '夏至在{{B}}；晝漸長是{{DAB}}。', 'DAB', '0702-B206~1');
    const v2 = mk('0702-B206-v2-1', '冬至在{{D}}；晝漸短是{{BCD}}。', 'D', '0702-B206~2'), v2b = mk('0702-B206-v2-2', '冬至在{{D}}；晝漸短是{{BCD}}。', 'BCD', '0702-B206~2');
    for (let i = 0; i < 30; i++) {
      const ids = clozePaper([...qs, v1, v1b, v2, v2b], 8).filter(id => id.includes('B206'));
      expect(ids.length).toBe(2);
      expect(ids[0].slice(0, 12)).toBe(ids[1].slice(0, 12));
    }
  });
  it('多種問法的句子：每份只考一種；上次那種錯了就換另一種；背誦頁顯示完整句子', () => {
    const full = '上弦月是{{西}}半邊亮，下弦月是{{東}}半邊亮。';
    const v1 = mk('0703-B109-v1-1', '上弦月是{{西}}半邊亮。', '西', '0703-B109~1');
    const v2 = mk('0703-B109-v2-1', '下弦月是{{東}}半邊亮。', '東', '0703-B109~2');
    v1.explanation = full; v2.explanation = full;
    const pool = [...qs, v1, v2];
    for (let i = 0; i < 30; i++) {
      const ids = clozePaper(pool, 7);
      expect(ids.filter(id => id.includes('B109')).length).toBe(1);
      const re = clozePaper(pool, 4, ['0703-B109-v1-1']);
      expect(re).toContain('0703-B109-v2-1');
      expect(re).not.toContain('0703-B109-v1-1');
    }
    const sheet = reciteSheet(pool);
    expect(sheet.length).toBe(3);
    expect(sheet[2].parts.filter(x => 'a' in x).length).toBe(2);
    expect(sheet[2].no).toBe(9);
  });
});

it('詳解不露出填充符號，只留第一種寫法', () => {
  expect(clozePlain('鋅片是{{負}}極，外皮是{{活線|火線}}。')).toBe('鋅片是負極，外皮是活線。');
  expect(clozePlain('一般詳解')).toBe('一般詳解');
});

describe('L0 背誦點選（老師 2026-12-30）', () => {
  const q = (unit: string, sid: string, stem: string, answer: string, i = 1) => ({ ...mk(`${sid}-${i}`, stem, answer, sid), unit });
  const dir = q('0702', '0702-B202', '陽光{{直射}}時能量集中。', '直射');
  it('依答案給選項，剛好一個是對的；同一份考卷順序固定', () => {
    expect([...clozeChoices(dir)!].sort()).toEqual(['斜射', '直射'].sort());
    const day = q('0702', '0702-B204~v1', '夏至：北半球{{晝長夜短}}。', '晝長夜短');
    const c = clozeChoices(day, undefined, 'x')!;
    expect([...c].sort()).toEqual(['晝夜等長', '晝短夜長', '晝長夜短'].sort());
    expect(c.filter(o => clozeCorrect(day, o))).toEqual(['晝長夜短']);
    expect(clozeChoices(day, undefined, 'x')).toEqual(c);
  });
  it('正確答案不會固定在同一個位置（兩個選項也一樣）', () => {
    const at = new Set(Array.from({ length: 40 }, (_, i) => clozeChoices(dir, undefined, 'p' + i)!.indexOf('直射')));
    expect(at.size).toBe(2);
  });
  it('順序可以對調的句子，兩格的選項不含對方的答案', () => {
    const s = '主要成分為{{岩石}}、{{金屬}}。';
    expect(clozeChoices(q('0701', '0701-B301', s, '岩石', 1))).not.toContain('金屬');
    expect(clozeChoices(q('0701', '0701-B301', s, '金屬', 2))).not.toContain('岩石');
  });
  it('月相排序：四個不同的順序，只有一個對', () => {
    const o = q('0703', '0703-B110', '[[月相:新月,眉月,上弦月,滿月,下弦月,殘月]]順序是{{@順序}}。', '@順序');
    const perm = clozeFigPerm(o)!, c = clozeChoices(o, perm, 'z')!;
    expect(new Set(c).size).toBe(4);
    expect(c.filter(x => clozeCorrect(o, x, perm)).length).toBe(1);
  });
  it('還沒設計選項的單元維持打字', () => expect(clozeChoices(q('9999', '9999-B101', '電阻較{{大}}。', '大'))).toBeUndefined());
  it('二上第 6 章、二下、三下：每格都有 2 個以上不重複的選項', () => {
    for (const [id, c] of Object.entries({ ...CELL6, ...CELL82, ...CELL92 })) {
      expect(c.length, id).toBeGreaterThan(1);
      expect(new Set(c).size, id).toBe(c.length);
    }
    expect(Object.keys(CELL6).length).toBe(185);
    expect(Object.keys(CELL82).length).toBe(607);
    expect(Object.keys(CELL92).length).toBe(533);
  });
  it('化學式的數字不同要算錯（MgO₂ 不是 MgO）', () => {
    const x = q('8-0605', '8-0605-B403', '氧化鎂{{MgO}}。', 'MgO');
    expect(clozeCorrect(x, 'MgO')).toBe(true);
    expect(clozeCorrect(x, 'MgO₂')).toBe(false);
    expect(clozeCorrect(x, 'Mg₂O')).toBe(false);
  });
});
