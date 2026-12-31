// 題庫執行時整理：詞庫填空題、實驗關（舊版 wordify_、expStage_、wordChips_）
import type { Question, ReviewUnit, Stage } from './types.ts';
import { EXP_STAGE, REVIEW_FROM, isReviewStage } from './types.ts';
import { autoOK } from './options.ts';
import { shuffle, unique } from './util.ts';

export interface BankConfig {
  wordBank: boolean;   // 設定「詞庫填空」
  expStage: boolean;   // 設定「實驗關」：是＝實驗題集中成 L4 一關；否＝留在題目原本的關卡（2026-12-25 老師決定分散，預設否）
  expMin: number;      // 設定「實驗關最少題數」
}
export const DEFAULT_BANK_CONFIG: BankConfig = { wordBank: true, expStage: false, expMin: 5 };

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

/** 實驗題（大單元複習的題目不移關卡） */
const isExpQ = (q: Question) => !isReviewStage(q.stage) && q.types.some(t => /實驗/.test(t));

/** 載入題庫後呼叫一次：詞庫題轉換；設定「實驗關」是「是」才把實驗題移到 L4。回傳新陣列，不改原資料。 */
export function prepareBank(rows: Question[], cfg: BankConfig = DEFAULT_BANK_CONFIG): Question[] {
  const out = rows.map(q => ({ ...q, stage0: q.stage0 ?? q.stage }));
  if (cfg.wordBank) out.forEach(q => {
    const p = wordParts(q);
    if (p) { q.form = 'word_bank'; q.wordAnswers = p; q.autoPaper = true; }
  });
  // 找不到干擾詞卡（詞卡＝答案，例如 0703H-228）就不當詞庫題，維持原本的簡答、不自動組卷
  const words = out.filter(q => q.wordAnswers);   // 干擾詞只會從詞庫題找：不用每題都翻整個題庫
  if (cfg.wordBank) out.forEach((q, i) => {
    if (q.form !== 'word_bank' || rows[i].form === 'word_bank') return;
    if (wordChips(q, words).length <= unique(q.wordAnswers!).length) {
      q.form = rows[i].form; q.wordAnswers = undefined; q.autoPaper = rows[i].autoPaper;
    }
  });
  if (cfg.expStage) {
    const n: Record<string, number> = {};
    out.forEach(q => { if (isExpQ(q) && autoOK(q)) n[q.unit] = (n[q.unit] || 0) + 1; });
    out.forEach(q => { if (isExpQ(q) && q.stage !== EXP_STAGE && (n[q.unit] || 0) >= cfg.expMin) q.stage = EXP_STAGE; });
  }
  return out;
}

/** 大單元複習引用題的 ID：大單元代碼~原題 ID */
export const REVIEW_SEP = '~';
export const origId = (id: string) => (id.includes(REVIEW_SEP) ? id.slice(id.indexOf(REVIEW_SEP) + 1) : id);

/**
 * 大單元複習：把成員單元可組卷的題目複製一份掛到大單元（L1、L2→R1；L3、L4→R2），
 * ID 改成「大單元~原題」，保留觀念、原關卡（stage0）、原單元（origUnit）。整合題（R3）是題庫裡本來就掛在大單元的題目。
 */
export function expandReviews(bank: Question[], reviews: ReviewUnit[]): Question[] {
  if (!reviews.length) return bank;
  // R3 引用題：題庫裡已存「大單元~原題」（2026-12-13）→ 補上原題、原單元（答錯顯示「出自 7-2」），
  // 不設 stage0（光譜照 R3→L5 算），而且這題不再複製到 R1、R2
  const byId: Record<string, Question> = {};
  bank.forEach(q => { byId[q.id] = q; });
  const out = bank.map(q => {
    const src = q.id.includes(REVIEW_SEP) ? byId[origId(q.id)] : undefined;
    return src ? { ...q, orig: src.id, origUnit: src.unit, stage0: undefined } : q;
  });
  reviews.forEach(r => r.members.forEach(m => bank.forEach(q => {
    const st = REVIEW_FROM[q.stage];
    if (q.unit !== m || !st || !autoOK(q) || byId[r.code + REVIEW_SEP + q.id]) return;
    out.push({ ...q, id: r.code + REVIEW_SEP + q.id, unit: r.code, stage: st, stage0: q.stage, orig: q.id, origUnit: m,
      dupGroup: q.dupGroup ? r.code + ':' + q.dupGroup : '', groupId: q.groupId ? r.code + ':' + q.groupId : '' });
  })));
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
  (q.stem.replace(/<\/?u>/g, '').match(/[（(]皆?填[^（）()]+[）)]/g) || []).forEach(h => h.replace(/^[（(]皆?填|[）)]$/g, '').split(/或|、|，|,|\//).forEach(add));
  ans.forEach(a => WB_PAIRS.forEach(g => { if (g.includes(a)) g.forEach(add); }));
  const others = bank.filter(x => x.id !== q.id && x.wordAnswers && x.unit === q.unit);
  const near = (a: string) => shuffle(others.filter(x => x.concept === q.concept)).concat(shuffle(others.filter(x => x.concept !== q.concept)))
    .flatMap(x => x.wordAnswers!).filter(w => Math.abs(w.length - a.length) <= 2);
  // 有指定干擾詞就只用指定的（老師 2026-12-11：干擾詞要合理，不要自動補詞）
  const need = fixed ? Math.min(4, fixed) : Math.max(2, Math.min(4, ans.length));
  ans.forEach(a => near(a).forEach(w => { if (cand.length < need + 6) add(w); }));
  if (cand.length < need) {
    const len = ans.reduce((n, a) => n + a.length, 0) / (ans.length || 1);
    shuffle(bank.filter(x => x.wordAnswers && x.unit !== q.unit).flatMap(x => x.wordAnswers!).concat(WB_PAIRS.flat()))
      .forEach(w => { if (cand.length < need && Math.abs(w.length - len) <= 1) add(w); });
  }
  return shuffle(ans.concat(cand.slice(0, need)));
}
