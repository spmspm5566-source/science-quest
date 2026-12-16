// L0 背誦（2026-12-16）：格子拆解、答案比對、抽格、採計規則
import { describe, expect, it } from 'vitest';
import { type Question, ST, clozeCorrect, clozeGroups, clozePaper, clozeParts, clozeStem, nextStatus, normAns, reciteGrade } from '../../supabase/functions/_shared/core/index.ts';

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
    expect(g.parts.filter(p => 'qid' in p)).toEqual([{ qid: '0702-B101-2' }]);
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
  it('沒及格一律可再作答（不共學）', () => {
    expect(nextStatus({ kind: 'personal', passed: false, mode: 'solo', priorFails: 3, eighth: false, stage: 'L0' })).toBe(ST.RETRY);
    expect(nextStatus({ kind: 'personal', passed: false, mode: 'solo', priorFails: 3, eighth: false, stage: 'L1' })).toBe(ST.COOP);
  });
});
