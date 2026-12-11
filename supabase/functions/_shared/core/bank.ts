// 題庫執行時整理：詞庫填空題、實驗關（舊版 wordify_、expStage_、wordChips_）
import type { Question, Stage } from './types.ts';
import { EXP_STAGE } from './types.ts';
import { autoOK } from './options.ts';
import { shuffle, unique } from './util.ts';

export interface BankConfig {
  wordBank: boolean;   // 設定「詞庫填空」
  expStage: boolean;   // 設定「實驗關」
  expMin: number;      // 設定「實驗關最少題數」
}
export const DEFAULT_BANK_CONFIG: BankConfig = { wordBank: true, expStage: true, expMin: 5 };

export const WB_RE = /（\s*）|\(\s*\)|＿{2,}|_{2,}/g;
export const WB_PAIRS = [['串', '並'], ['正', '負'], ['相同', '相反'], ['導體', '絕緣體'], ['通', '斷'], ['吸熱', '放熱'], ['升高', '降低'], ['增加', '減少'],
  ['大', '小'], ['高', '低'], ['多', '少'], ['快', '慢'], ['金屬', '非金屬'], ['元素', '化合物'], ['原子', '分子'], ['質子', '中子', '電子'],
  ['傳導', '對流', '輻射'], ['熔化', '凝固', '汽化', '液化', '昇華', '凝華'], ['攝氏', '華氏'], ['安培', '伏特', '歐姆'], ['安培計', '伏特計'],
  ['純物質', '混合物'], ['物理變化', '化學變化'], ['可以', '不可'], ['會', '不會'], ['吸引', '排斥'], ['得到', '失去'], ['溫度', '熱量']];

/** 記憶關填充題（空格數＝答案數）可以變成詞庫題時，回傳各格答案 */
export function wordParts(q: Question): string[] | null {
  if (q.form !== 'short' || (q.stage0 ?? q.stage) !== 'L1' || /不出詞庫/.test(q.note)) return null;
  const nb = (q.stem.match(WB_RE) || []).length;
  const parts = q.answer.split(/[；;]|\(\d+\)|（\d+）/).map(x => x.trim().replace(/[。．.、，,]+$/, '')).filter(Boolean);
  if (!nb || nb !== parts.length) return null;
  if (parts.some(x => /^[甲乙丙丁戊己庚辛壬癸A-Fa-f]+$/.test(x) || x.length > 12)) return null;
  return parts;
}

const isExpQ = (q: Question) => q.types.some(t => /實驗/.test(t));

/** 載入題庫後呼叫一次：詞庫題轉換＋實驗題移到 L4。回傳新陣列，不改原資料。 */
export function prepareBank(rows: Question[], cfg: BankConfig = DEFAULT_BANK_CONFIG): Question[] {
  const out = rows.map(q => ({ ...q, stage0: q.stage0 ?? q.stage }));
  if (cfg.wordBank) out.forEach(q => {
    const p = wordParts(q);
    if (p) { q.form = 'word_bank'; q.wordAnswers = p; q.autoPaper = true; }
  });
  if (cfg.expStage) {
    const n: Record<string, number> = {};
    out.forEach(q => { if (isExpQ(q) && autoOK(q)) n[q.unit] = (n[q.unit] || 0) + 1; });
    out.forEach(q => { if (isExpQ(q) && q.stage !== EXP_STAGE && (n[q.unit] || 0) >= cfg.expMin) q.stage = EXP_STAGE; });
  }
  return out;
}

/** 某單元某關可自動組卷的題目 */
export function pool(bank: Question[], unit: string, stage: Stage): Question[] {
  return bank.filter(q => q.unit === unit && q.stage === stage && autoOK(q));
}

/** 詞庫題的詞卡：正確答案＋干擾詞（指定干擾詞優先），打亂 */
export function wordChips(q: Question, bank: Question[]): string[] {
  const ans = unique(q.wordAnswers || wordParts(q) || []);
  const key = (x: string) => x.normalize('NFKC').replace(/\s+/g, '');
  const has: Record<string, boolean> = {};
  ans.forEach(a => { has[key(a)] = true; });
  const cand: string[] = [];
  const add = (x: unknown) => { const s = String(x ?? '').trim(); if (s && !has[key(s)]) { has[key(s)] = true; cand.push(s); } };
  q.options.forEach(o => add(o.text));
  const fixed = cand.length;
  (q.stem.match(/[（(]填[^（）()]+[）)]/g) || []).forEach(h => h.replace(/^[（(]填|[）)]$/g, '').split(/或|、|，|,|\//).forEach(add));
  ans.forEach(a => WB_PAIRS.forEach(g => { if (g.includes(a)) g.forEach(add); }));
  const others = bank.filter(x => x.id !== q.id && x.wordAnswers && x.unit === q.unit);
  const near = (a: string) => shuffle(others.filter(x => x.concept === q.concept)).concat(shuffle(others.filter(x => x.concept !== q.concept)))
    .flatMap(x => x.wordAnswers!).filter(w => Math.abs(w.length - a.length) <= 2);
  const need = Math.max(2, Math.min(4, ans.length), Math.min(4, fixed));
  ans.forEach(a => near(a).forEach(w => { if (cand.length < need + 6) add(w); }));
  if (cand.length < need) {
    const len = ans.reduce((n, a) => n + a.length, 0) / (ans.length || 1);
    shuffle(bank.filter(x => x.wordAnswers && x.unit !== q.unit).flatMap(x => x.wordAnswers!).concat(WB_PAIRS.flat()))
      .forEach(w => { if (cand.length < need && Math.abs(w.length - len) <= 1) add(w); });
  }
  return shuffle(ans.concat(cand.slice(0, need)));
}
