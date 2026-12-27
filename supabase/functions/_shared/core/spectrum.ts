// 老師端 L1～L5 能力光譜（舊版 spectrumOf_；學生看不到）
import type { Detail, Question, Stage } from './types.ts';
import { REVIEW_LEVEL, STAGES } from './types.ts';

export const SPEC_LEVELS = [
  { key: 'L1', name: '基礎概念', hint: '專有名詞、定義沒背熟', rx: '回到基礎概念關複習名詞與定義（錯題加強）' },
  { key: 'L2', name: '概念理解', hint: '原理因果混淆', rx: '看觀念圖解、針對迷思概念討論，再做概念理解關錯題加強' },
  { key: 'L3', name: '知識應用', hint: '公式應用、計算不熟', rx: '練知識應用關計算題與類題' },
  { key: 'L4', name: '實驗與數據', hint: '變因控制、圖表判讀卡關', rx: '加強各關裡的實驗題：變因控制、圖表判讀（錯題加強）' },
  { key: 'L5', name: '綜合探究', hint: '高層次整合題', rx: '挑戰綜合探究關、會考題' },
] as const;

export interface SpecConfig { cut: number[]; min: number; days: number; keyMax: number }
export const DEFAULT_SPEC: SpecConfig = { cut: [65, 70, 72, 75, 75], min: 10, days: 60, keyMax: 5 };

/** 題目屬於哪幾層：所在關卡；沒有實驗關的單元，實驗題同時算 L4 */
export function specDims(q: Question | undefined, stage: Stage): number[] {
  const out: number[] = [], i = (STAGES as readonly string[]).indexOf(stage);
  if (i >= 0) out.push(i);
  if (i !== 3 && q && q.types.some(t => /實驗/.test(t))) out.push(3);
  return out;
}

/** 題目算在光譜哪一層：大單元複習的引用題用原題關卡，整合題依 REVIEW_LEVEL */
export function levelOf(q: Question | undefined, stage: Stage): Stage {
  if (q?.orig && q.stage0) return q.stage0;
  const st = q ? q.stage : stage;
  return REVIEW_LEVEL[st] || st;
}

export type Cell = { n: number; ok: number; rate: number | null; st: 'few' | 'ok' | 'weak'; trend: '' | 'up' | 'down' | 'flat'; key?: boolean };

/** dets＝有效作答（最近 N 天、沒看答案／提示、非練習期）；splitMs 之後算「近期」用來比趨勢 */
export function spectrumOf(dets: Detail[], cfg: SpecConfig, bank: Record<string, Question>, splitMs: number, keyWrong = 0) {
  const dims = STAGES.map(() => ({ n: 0, ok: 0, rn: 0, rok: 0, on: 0, ook: 0 }));
  dets.forEach(d => {
    const q = bank[d.questionId];
    const recent = d.at >= splitMs;
    specDims(q, levelOf(q, d.stage)).forEach(k => {
      const x = dims[k];
      x.n++; if (d.correct) x.ok++;
      if (recent) { x.rn++; if (d.correct) x.rok++; } else { x.on++; if (d.correct) x.ook++; }
    });
  });
  const half = Math.ceil(cfg.min / 2);
  const cells: Cell[] = dims.map((x, k) => {
    const rate = x.n ? Math.round(x.ok / x.n * 100) : null;
    const st = x.n < cfg.min ? 'few' : (rate as number) >= cfg.cut[k] ? 'ok' : 'weak';
    let trend: Cell['trend'] = '';
    if (x.rn >= half && x.on >= half) {
      const diff = x.rok / x.rn * 100 - x.ook / x.on * 100;
      trend = diff >= 5 ? 'up' : diff <= -5 ? 'down' : 'flat';
    }
    return { n: x.n, ok: x.ok, rate, st, trend };
  });
  if (keyWrong >= cfg.keyMax && cells[2].st !== 'weak') { cells[2].st = 'weak'; cells[2].key = true; }
  const k = cells.findIndex(c => c.st !== 'ok');
  const focus = k < 0 ? { level: 'L5', st: 'top', label: '全部穩健', rx: '' }
    : { level: SPEC_LEVELS[k].key, st: cells[k].st, label: cells[k].st === 'weak' ? SPEC_LEVELS[k].key + ' 需加強' : SPEC_LEVELS[k].key + ' 題數不足',
      rx: cells[k].st === 'weak' ? (cells[k].key ? '先清段考／複習考錯題（錯題加強）；' : '') + SPEC_LEVELS[k].rx : '' };
  return { cells, focus };
}
