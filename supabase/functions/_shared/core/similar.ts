// 同類題：考同一個重點、解法相同的題目（數字、情境或問法不同也算）。同一份卷盡量只出一題（老師 2026-12-27）。
// 題目幾乎一樣的是「同題群組」（dupGroup），一定只出一題；這裡處理的是沒有標群組、但考法相同的題目。
import type { Question } from './types.ts';

/** 題目（題幹＋選項）或詳解的相似度達到這個值，就當作同類題 */
export const SIMILAR_MIN = 0.3;
/** 人工標記：題目備註寫「同類題：名稱」，同單元同名稱的就是同類題（自動判斷抓不到時用） */
const kindOf = (q: Question) => { const m = (q.note || '').match(/同類題[：:]\s*([^；;，,\s]+)/); return m ? m[1] : ''; };

type Grams = Map<string, number>;
interface Feat { stem: Grams; all: Grams; why: Grams }
const NOISE = /<\/?u>|\[\[.*?\]\]|下列|何者|正確|錯誤|敘述|關於|有關|附圖|如圖|所示|請問|為何|哪一|選項|故選|[\s，。？?（）()、：:；;「」．.＿_｜|]/g;
const cache = new WeakMap<Question, Feat>();

function grams(t: string): Grams {
  const s = t.replace(NOISE, ''), m: Grams = new Map();
  for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
  return m;
}
function feat(q: Question): Feat {
  let f = cache.get(q);
  if (!f) {
    f = { stem: grams(q.stem), all: grams(q.stem + ' ' + q.options.map(o => o.text).join(' ')), why: grams(q.explanation || '') };
    cache.set(q, f);
  }
  return f;
}
const size = (g: Grams) => { let n = 0; g.forEach(v => { n += v; }); return n; };

/** 用一批題目算出常見詞的權重（大家都有的詞不算數），回傳「兩題像不像」的判斷 */
export class Similar {
  private df = new Map<string, number>();
  private seen = new Set<string>();
  learn(qs: Question[]) {
    for (const q of qs) {
      if (this.seen.has(q.id)) continue;
      this.seen.add(q.id);
      const f = feat(q);
      new Set([...f.all.keys(), ...f.why.keys()]).forEach(g => this.df.set(g, (this.df.get(g) || 0) + 1));
    }
  }
  private w(g: string) { return Math.log((this.seen.size + 1) / (1 + (this.df.get(g) || 0))) + 0.1; }
  private cos(a: Grams, b: Grams): number {
    let n = 0, x = 0, y = 0;
    a.forEach((v, g) => { const w = this.w(g) ** 2; x += v * w; const u = b.get(g); if (u) n += Math.min(u, v) * w; });
    b.forEach((v, g) => { y += v * this.w(g) ** 2; });
    return x && y ? n / Math.sqrt(x * y) : 0;
  }
  score(a: Question, b: Question): number {
    if (a.groupId && a.groupId === b.groupId) return 0;   // 同一題組的小題本來就要一起出
    const ka = kindOf(a);
    if (ka && a.unit === b.unit && ka === kindOf(b)) return 1;
    const x = feat(a), y = feat(b);
    const why = size(x.why) > 5 && size(y.why) > 5 ? this.cos(x.why, y.why) : 0;
    return Math.max(this.cos(x.stem, y.stem), this.cos(x.all, y.all), why);
  }
  same(a: Question, b: Question): boolean { return this.score(a, b) >= SIMILAR_MIN; }
}
