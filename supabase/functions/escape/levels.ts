// 關卡庫與抽題規則（純函式，測試直接呼叫）。
// 劇情文字（章節、NPC）放這裡，學生端和教師端都從 API 拿，只維護一份。
// 題目關（quiz）的題目從闖關系統題庫抽；接線關（circuit）、光路關（optics）的判定在學生端模擬器，這裡只記任務 id；
// 實體關（physical）＝學生到教室的實體道具前操作，把得到的密碼輸入平板，由伺服器比對（老師在場次設定密碼，不送到平板）。
import type { Question } from '../_shared/core/index.ts';
import { LETTERS, autoOK, numberKey, optionCount, optionPerm, shuffle } from '../_shared/core/index.ts';

export type LevelType = 'quiz' | 'circuit' | 'optics' | 'physical';
/** 判定在平板上的關卡（伺服器只記錄任務順序、計分、給碎片） */
export const isSimLevel = (t: LevelType) => t === 'circuit' || t === 'optics';
export interface CircuitTask { id: string; tag: string }
export interface LevelDef {
  id: string;
  type: LevelType;
  chapter: string;
  region: number;            // 城市區域 0～5（城市架構.md）
  title: string;
  npc: string;
  fragment: string;          // 預設密碼碎片（老師可以在場次改）
  units?: string[];          // quiz：題庫單元代碼
  stages?: string[];         // quiz：題庫關卡 L1～L5
  n?: number;                // quiz：每隊題數
  tasks?: CircuitTask[];     // circuit、optics
  steps?: string;            // physical：給學生看的任務說明（到哪裡、做什麼）
  format?: string;           // physical：密碼格式提示，例如「4 個方向字母」
  hint?: string;             // physical：提示文字
  answer?: string;           // physical：正確密碼（只在伺服器與教師端，不送到平板）
}

/** 場次裡的一關：老師可以改題目來源、題數、碎片 */
export interface SessionLevel {
  id: string; units?: string[]; stages?: string[]; n?: number; fragment?: string;
  answer?: string; steps?: string; format?: string; hint?: string;   // physical：老師依當天道具設定
}

export const CATALOG: LevelDef[] = [
  {
    id: 'static-quiz', type: 'quiz', chapter: '第一章　變電所', region: 1, title: '靜電警報',
    npc: '我是值班工程師阿哲。地震後變電所的靜電警報響個不停，先判斷是哪裡累積了電荷，才能安全進入控制室！',
    fragment: '19', units: ['0401'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
  {
    id: 'elec-quiz', type: 'quiz', chapter: '第一章　變電所', region: 1, title: '控制室的電路密碼',
    npc: '變電所跳電了，控制台被鎖住。只有真正懂電路的人，才能解開這些安全問題！',
    fragment: '52', units: ['0402', '0403', '0404'], stages: ['L1', 'L2', 'L3'], n: 6,
  },
  {
    id: 'elec-circuit', type: 'circuit', chapter: '第一章　變電所', region: 1, title: '緊急供電線路',
    npc: '控制台解開了！但備用線路全斷了。電池、燈泡、電表都在桌上，用導線把它們接起來，恢復緊急供電！',
    fragment: '730', tasks: [{ id: 'E-C1', tag: '並聯電路' }, { id: 'E-C2', tag: '串聯與安培計' }, { id: 'E-C3', tag: '伏特計' }],
  },
  {
    id: 'matter-quiz', type: 'quiz', chapter: '第二章　淨水廠', region: 2, title: '水中的元素',
    npc: '我是水質分析師小雯。停電後藥劑投放失控，水裡混進了不明物質。先搞清楚元素、原子和分子，才能分析水質！',
    fragment: '64', units: ['8-0601', '8-0602', '8-0603', '8-0604', '8-0605'], stages: ['L1', 'L2', 'L3'], n: 6,
  },
  {
    id: 'heat-quiz', type: 'quiz', chapter: '第二章　淨水廠', region: 2, title: '鍋爐溫控室',
    npc: '淨水廠的加熱鍋爐失去溫控，水溫一直飆高。用溫度和熱量的知識，手動把鍋爐調回安全範圍！',
    fragment: '38', units: ['8-0501', '8-0502', '8-0503', '8-0504', '8-0505'], stages: ['L1', 'L2', 'L3'], n: 6,
  },
  {
    id: 'sky-quiz', type: 'quiz', chapter: '第五章　災後生態站', region: 5, title: '夜空導航',
    npc: '我是生態研究員 Dr. 葉。山區的 GPS 全斷了，只能靠星空、月亮和太陽判斷方位與時間，帶居民避難！',
    fragment: '27', units: ['0701', '0702', '0703'], stages: ['L1', 'L2', 'L3'], n: 6,
  },
  {
    id: 'light-optics', type: 'optics', chapter: '第三章　燈塔', region: 3, title: '燈塔的光路',
    npc: '我是燈塔守護員阿海。地震把燈塔裡的鏡子和透鏡全震歪了，救援船看不到燈光！用反射和透鏡，把光重新導到該去的地方。',
    fragment: '307', tasks: [{ id: 'O-M1', tag: '反射定律' }, { id: 'O-M2', tag: '平面鏡導光' }, { id: 'O-L1', tag: '凸透鏡聚焦' }],
  },
  // ---------- 實體關：密碼由老師依道具設定（關卡庫不放預設密碼） ----------
  {
    id: 'magnet-physical', type: 'physical', chapter: '第一章　變電所', region: 1, title: '變壓器的磁場',
    npc: '變壓器旁的指北針全亂了！用電流磁效應教具，依任務卡改變電流方向，看指北針偏向哪裡，組出方向密碼。',
    fragment: '81', steps: '到「變電所」桌，依任務卡接上電流磁效應教具，記下每一次指北針 N 極指的方向。',
    format: '方向字母 N／E／S／W，依任務卡順序，例如 NESW', hint: '右手定則：拇指指電流方向，四指彎曲的方向就是磁場方向。',
  },
  {
    id: 'electrolyte-physical', type: 'physical', chapter: '第二章　淨水廠', region: 2, title: '電解質感測器',
    npc: '水質感測器壞了，只能用導電裝置一瓶一瓶測。哪些水溶液能讓燈泡亮？亮的瓶子編號就是密碼！',
    fragment: '06', steps: '到「淨水廠」桌，用導電裝置測每一瓶水溶液，記下讓燈泡發亮的瓶子編號。',
    format: '燈泡會亮的瓶子編號，由小到大，例如 135', hint: '電解質溶在水中會解離出離子，離子能導電。',
  },
  {
    id: 'rgb-physical', type: 'physical', chapter: '第三章　燈塔', region: 3, title: '求救訊號的顏色',
    npc: '救援船只認得特定顏色的燈號。用三原色 LED 調出任務卡上的色光，顏色對應的數字就是密碼！',
    fragment: '45', steps: '到「燈塔」桌，依任務卡用 RGB LED 教具混出指定色光，對照顏色密碼表寫下數字。',
    format: '依任務卡順序寫下數字', hint: '色光三原色是紅、綠、藍；紅＋綠＝黃、綠＋藍＝青、紅＋藍＝洋紅、三色＝白。',
  },
  {
    id: 'custom-physical', type: 'physical', chapter: '特別任務', region: 0, title: '神祕道具箱',
    npc: '指揮中心送來一個上鎖的道具箱，線索就藏在教室裡。找到密碼，輸入平板！',
    fragment: '9', steps: '依老師的說明找到道具，解出密碼。', format: '', hint: '',
  },
];
export const catalogById: Record<string, LevelDef> = Object.fromEntries(CATALOG.map(l => [l.id, l]));
export const DEFAULT_LEVELS: SessionLevel[] = [{ id: 'elec-quiz' }, { id: 'elec-circuit' }];

/** 場次的一關＋關卡庫預設值 */
export function resolveLevel(s: SessionLevel): LevelDef | null {
  const d = catalogById[s.id];
  if (!d) return null;
  if (isSimLevel(d.type)) return { ...d, fragment: s.fragment ?? d.fragment };
  if (d.type === 'physical') {
    const pick = (k: 'answer' | 'steps' | 'format' | 'hint') => (s[k] != null && String(s[k]).trim() !== '' ? String(s[k]).trim() : d[k]);
    return { ...d, fragment: s.fragment ?? d.fragment, answer: pick('answer'), steps: pick('steps'), format: pick('format'), hint: pick('hint') };
  }
  return {
    ...d, fragment: s.fragment ?? d.fragment,
    units: s.units?.length ? s.units : d.units, stages: s.stages?.length ? s.stages : d.stages,
    n: Math.max(1, Math.min(20, Number(s.n) || d.n || 6)),
  };
}

// ---------- 抽題 ----------
/** 密室可用的題目：單選、數值；可自動組卷；不是題組（「承上題」不能單獨出） */
export function escapeOK(q: Question): boolean {
  return (q.form === 'single' || q.form === 'numeric') && autoOK(q) && !q.groupId && !q.groupText;
}
export function levelPool(bank: Question[], units: string[], stages: string[]): Question[] {
  return bank.filter(q => units.includes(q.unit) && stages.includes(q.stage) && escapeOK(q));
}

/** 抽 n 題：觀念輪流抽（盡量不同觀念），同題群組只取一題 */
export function draw(pool: Question[], n: number): Question[] {
  const byConcept: Record<string, Question[]> = {};
  shuffle(pool).forEach(q => (byConcept[q.concept || q.id] ||= []).push(q));
  const groups = shuffle(Object.values(byConcept));
  const out: Question[] = [], dup = new Set<string>();
  for (let round = 0; out.length < n && groups.some(g => g.length); round++) {
    for (const g of groups) {
      if (out.length >= n) break;
      while (g.length) {
        const q = g.shift()!;
        if (q.dupGroup && dup.has(q.dupGroup)) continue;
        if (q.dupGroup) dup.add(q.dupGroup);
        out.push(q);
        break;
      }
    }
  }
  return out;
}

// ---------- 輸入制 ----------
/** 數值選項的單位：每個選項去掉數字後剩下的字一樣才算（例如「12 Ω」→「Ω」） */
function optionUnit(texts: string[]): string | null {
  const rest = texts.map(t => t.replace(/^\s*[+-]?\d+(?:\.\d+)?/, '').trim());
  return rest.every(r => r === rest[0]) ? rest[0] : null;
}
/**
 * 這題要不要改成輸入制：數值題一律輸入；開了「輸入制」時，選項全是純數字的單選題也改輸入（答案＝正確選項的數值）。
 * 回傳 null＝用選項作答。
 */
export function inputSpec(q: Question, inputMode: boolean): { value: number; tol: number; unit: string } | null {
  if (q.form === 'numeric') {
    const v = Number(q.answer);
    return isNaN(v) ? null : { value: v, tol: q.tolerance || 0, unit: '' };
  }
  if (!inputMode || q.form !== 'single') return null;
  const n = optionCount(q);
  const texts = q.options.slice(0, n).map(o => o.text.trim());
  if (q.options.slice(0, n).some(o => o.images.length)) return null;
  const keys = texts.map(numberKey);
  if (keys.some(k => !k || k.sym !== '')) return null;
  const unit = optionUnit(texts);
  if (unit === null || /[一-鿿]{3,}/.test(unit)) return null;   // 「12 個電子」這種句子不改
  const ai = (LETTERS as readonly string[]).indexOf(q.answer.trim());
  if (ai < 0 || ai >= n) return null;
  const v = keys[ai]!.v;
  return { value: v, tol: Math.abs(v) * 0.01, unit };
}

export function gradeInput(spec: { value: number; tol: number }, raw: unknown): { ok: boolean; given: string } {
  const given = raw == null ? '' : String(raw).trim();
  const x = parseFloat(given.replace(/[，,]/g, ''));
  return { ok: given !== '' && !isNaN(x) && Math.abs(x - spec.value) <= spec.tol + 1e-9, given };
}

/** 單選題：畫面位置 → 原選項代號（A～D）；不合法回傳 '' */
export function letterAt(perm: number[], pos: unknown): string {
  const p = pos === '' || pos == null ? -1 : Number(pos);
  return Number.isInteger(p) && p >= 0 && p < perm.length ? LETTERS[perm[p]] : '';
}

export { optionPerm };

// ---------- 計分（設計概念.md 第 5 節） ----------
export const quizPoints = (wrong: number) => Math.max(25, 100 - 25 * wrong);
export const circuitPoints = (wrong: number) => Math.max(50, 150 - 30 * wrong);
export const physicalPoints = circuitPoints;

// ---------- 實體關密碼比對 ----------
/** 全形轉半形、去空白與「-／,」、英文轉大寫：學生打「n e s w」「ＮＥＳＷ」「1-3-5」都算同一組 */
export function normCode(v: unknown): string {
  return String(v ?? '').replace(/[\uFF01-\uFF5E]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[\s\u3000\-－,，、.。/]/g, '').toUpperCase();
}
