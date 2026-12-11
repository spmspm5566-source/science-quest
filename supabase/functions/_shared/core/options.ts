// 選項順序、可自動出題判斷（舊版 optionPerm_、autoOK_）
import type { Question } from './types.ts';
import { shuffle, unique } from './util.ts';

/** 「以上皆非」這類選項固定在原位置 */
const FIXED_OPT_RE = /^(以上|上述)|皆非$|皆是$|都對$|都不對$|無法判斷|皆有可能/;
/** 選項文字提到 A～D 代號時整題不打亂 */
const LETTER_REF_RE = /(^|[^A-Za-z])[A-D]([^A-Za-z]|$)/;
/** 不出「以上皆是／以上皆非／全部均可能」這類題目（老師 2026-12-11） */
export const META_OPT_RE = /^(以上|上述|前述)|^全部(均|皆)/;

export function optionCount(q: Question): number {
  return q.options.filter(o => o.text !== '' || o.images.length > 0).length;
}
export function metaOptQ(q: Question): boolean {
  return q.options.some(o => META_OPT_RE.test(o.text.trim()));
}
export function autoOK(q: Question | undefined): boolean {
  // 單選題選項少於 2 個（轉檔時選項遺失）不出（新版 2026-12-11 加的防呆）
  return !!q && q.autoPaper && !metaOptQ(q) && !(q.form === 'single' && optionCount(q) < 2);
}

const ORDINALS = '甲乙丙丁戊己庚辛壬癸';
function cmpKey(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}
/** 「甲、乙丙、甲和丁」這類選項的排序鍵 */
export function ordinalKey(t: string): number[] | null {
  const core = t.replace(/[、，,\s和與及跟或]/g, '').replace(/^只有/, '');
  if (!core || [...core].some(ch => !ORDINALS.includes(ch))) return null;
  return [...core].map(ch => ORDINALS.indexOf(ch));
}
const SUP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' };
/** 數字選項的數值：一般數字、分數、科學記號，或「係數＋同一個符號」（F/9、3F、2q） */
export function numberKey(t: string): { v: number; sym: string } | null {
  let s = String(t).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[－−–]/g, '-').replace(/＋/g, '+').replace(/．/g, '.').replace(/／/g, '/').replace(/[（(]\s*/g, '(').trim();
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, m => '^' + [...m].map(c => SUP[c]).join(''));
  let m = s.match(/^([+-]?\d+(?:\.\d+)?)\s*[×xX*]\s*10\^?([+-]?\d+)/);
  if (m) return { v: Number(m[1]) * Math.pow(10, Number(m[2])), sym: '' };
  m = s.match(/^([+-]?)10\^([+-]?\d+)/);
  if (m) return { v: (m[1] === '-' ? -1 : 1) * Math.pow(10, Number(m[2])), sym: '' };
  m = s.match(/^([+-]?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)(?![A-Za-z\d])/);
  if (m) return { v: Number(m[1]) / Number(m[2]), sym: '' };
  m = s.match(/^([+-]?\d+(?:\.\d+)?)(?![\d.]*\s*[A-Za-z]\b)(?![A-Za-z])/);
  if (m && !/^[+-]?\d+(?:\.\d+)?\s*[A-Za-z](?![A-Za-z])/.test(s)) return { v: Number(m[1]), sym: '' };
  m = s.match(/^(?:\(?([+-]?\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?\)?)?\s*([A-Za-z])(?![A-Za-z])(?:\^(\d))?(?:\s*\/\s*(\d+(?:\.\d+)?))?/);
  if (m && (m[1] || m[5] || /^[A-Za-z](?![A-Za-z])/.test(s))) {
    const v = (m[1] ? Number(m[1]) / (m[2] ? Number(m[2]) : 1) : 1) / (m[5] ? Number(m[5]) : 1);
    return { v, sym: m[3] + (m[4] || '') };
  }
  return null;
}
export function optionSortKeys(texts: string[]): number[][] | null {
  if (texts.length < 2) return null;
  const ord = texts.map(ordinalKey);
  if (ord.every(Boolean)) return ord as number[][];
  const num = texts.map(numberKey);
  if (num.every(Boolean)) {
    const n = num as { v: number; sym: string }[];
    const syms = unique(n.filter(x => !(x.sym === '' && x.v === 0)).map(x => x.sym));
    if (syms.length === 1 && unique(n.map(x => x.v)).length === n.length) return n.map(x => [x.v]);
  }
  return null;
}
/**
 * 畫面上第 i 個位置放原本第 perm[i] 個選項。
 * 甲乙丙丁依序、數字由小到大（老師 2026-12-06）；其餘打亂。
 */
export function optionPerm(q: Question): number[] {
  const n = optionCount(q);
  const idx = Array.from({ length: n }, (_, i) => i);
  const texts = idx.map(i => q.options[i].text.trim());
  if (texts.some(t => LETTER_REF_RE.test(t))) return idx;
  const movable = idx.filter(i => !FIXED_OPT_RE.test(texts[i]));
  const keys = optionSortKeys(movable.map(i => texts[i]));
  const mixed = keys
    ? movable.slice().sort((a, b) => cmpKey(keys[movable.indexOf(a)], keys[movable.indexOf(b)]))
    : shuffle(movable);
  return idx.map(i => (movable.indexOf(i) < 0 ? i : mixed[movable.indexOf(i)]));
}

/** 學生畫面的出處標籤：只標會考、基測題（例如「113 會考」「94 基測（改編）」） */
export function srcLabel(q: Question): string {
  if (q.sourceType !== '會考' && q.sourceType !== '基測') return '';
  const m = q.year.trim().match(/^(\d+)(.*)$/);
  let label = q.sourceType === '會考'
    ? (m ? m[1] + ' 會考' + (m[2].includes('補考') ? '補考' : '') : '會考')
    : (m ? m[1] + ' 基測' : '基測');
  if (q.adapted) label += '（改編）';
  return label;
}
