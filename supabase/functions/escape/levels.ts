// 關卡庫與抽題規則（純函式，測試直接呼叫）。
// 劇情文字（章節、NPC）放這裡，學生端和教師端都從 API 拿，只維護一份。
// 題目關（quiz）的題目從闖關系統題庫抽；接線關（circuit）、光路關（optics）的判定在學生端模擬器，這裡只記任務 id；
// 實體關（physical）＝學生到教室的實體道具前操作，把得到的密碼輸入平板，由伺服器比對（老師在場次設定密碼，不送到平板）。
import type { Question } from '../_shared/core/index.ts';
import { LETTERS, autoOK, numberKey, optionCount, optionPerm, shuffle } from '../_shared/core/index.ts';
import { KINGS, LEVEL_KINGS } from './local.ts';

/** 篇：台南篇（沒寫＝台南）、世界篇；一個場次只用一篇的關卡 */
export type Tour = 'tainan' | 'world';
export const TOURS: { id: Tour; name: string }[] = [{ id: 'tainan', name: '台南篇' }, { id: 'world', name: '世界篇' }];
export const tourOf = (L: Pick<LevelDef, 'tour'>): Tour => L.tour ?? 'tainan';

export type LevelType = 'quiz' | 'circuit' | 'optics' | 'physical';
/** 判定在平板上的關卡（伺服器只記錄任務順序、計分、給碎片） */
export const isSimLevel = (t: LevelType) => t === 'circuit' || t === 'optics';
export interface CircuitTask { id: string; tag: string }
export interface LevelDef {
  id: string;
  type: LevelType;
  tour?: Tour;               // 哪一篇（沒寫＝台南篇）
  chapter: string;
  region: number;            // 城市區域 0～5（城市架構.md）
  title: string;
  npc: string;
  fragment: string;          // 預設密碼碎片（老師可以在場次改）
  units?: string[];          // quiz：題庫單元代碼
  stages?: string[];         // quiz：題庫關卡 L1～L5
  concepts?: string[];       // quiz：只抽這些觀念的題目（有設定時單元固定，老師只能改能力層級與題數）
  n?: number;                // quiz：每隊題數
  tasks?: CircuitTask[];     // circuit、optics
  steps?: string;            // physical：給學生看的任務說明（到哪裡、做什麼）
  format?: string;           // physical：密碼格式提示，例如「4 個方向字母」
  hint?: string;             // physical：提示文字
  answer?: string;           // physical：正確密碼（只在伺服器與教師端，不送到平板）
  loc?: string;              // 府城科學趣的地點（學生端 map.js 的 LOCS）；連續同地點的關卡合成一站
  king?: boolean;            // 關卡王（每站最後的在地情境題，程式自動加在站尾）
  fixed?: string[];          // quiz：固定出這幾題（關卡王），不從題庫抽
}

/** 場次裡的一關：老師可以改題目來源、題數、碎片 */
export interface SessionLevel {
  id: string; units?: string[]; stages?: string[]; n?: number; fragment?: string;
  answer?: string; steps?: string; format?: string; hint?: string;   // physical：老師依當天道具設定
}

export const CATALOG: LevelDef[] = [
  {
    id: 'static-quiz', type: 'quiz', chapter: '南科晶圓廠', region: 1, loc: 'sciencepark', title: '無塵室的靜電警報',
    npc: '我是晶圓廠工程師阿哲。晶片上的線路比頭髮細上千倍，一點點靜電放電就可能把它打壞！進無塵室之前，先證明你們懂靜電。',
    fragment: '19', units: ['0401'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
  {
    id: 'elec-quiz', type: 'quiz', chapter: '南科晶圓廠', region: 1, loc: 'sciencepark', title: '晶片測試台',
    npc: '晶片做好了，要上測試台量電流和電壓。只有懂電路的人，才能幫忙看懂測試結果！',
    fragment: '52', units: ['0402', '0403', '0404'], stages: ['L1', 'L2', 'L3'], n: 6,
  },
  {
    id: 'elec-circuit', type: 'circuit', chapter: '漁電共生光電場', region: 1, loc: 'solar', title: '魚塭上的太陽能板',
    npc: '我是光電場維修員阿蓮。太陽能板架在魚塭上方，上面發電、下面養魚。監控室的備用線路要重接，電池、燈泡、電表都在桌上，動手接接看！',
    fragment: '730', tasks: [{ id: 'E-C1', tag: '並聯電路' }, { id: 'E-C2', tag: '串聯與安培計' }, { id: 'E-C3', tag: '伏特計' }],
  },
  {
    id: 'matter-quiz', type: 'quiz', chapter: '井仔腳瓦盤鹽田', region: 2, loc: 'saltfield', title: '鹽田裡的元素',
    npc: '我是老鹽工阿伯。海水引進鹽田，要曬上半個月才結出鹽。鹽是由哪些元素組成的？海水裡還有什麼？先把元素、原子和分子弄清楚！',
    fragment: '64', units: ['8-0601', '8-0602', '8-0603', '8-0604', '8-0605'], stages: ['L1', 'L2', 'L3'], n: 6,
  },
  {
    id: 'heat-quiz', type: 'quiz', chapter: '關子嶺溫泉', region: 2, loc: 'hotspring', title: '泥漿溫泉的溫度',
    npc: '我是溫泉旅館老闆娘阿春。關子嶺的泥漿溫泉從地底冒出來大約 75°C，太燙了不能直接泡！用溫度和熱量的知識，幫忙把泉水調到剛剛好。',
    fragment: '38', units: ['8-0501', '8-0502', '8-0503', '8-0504', '8-0505'], stages: ['L1', 'L2', 'L3'], n: 6,
  },
  {
    id: 'sky-quiz', type: 'quiz', chapter: '南瀛天文館', region: 5, loc: 'observatory', title: '大內的星空',
    npc: '我是天文館解說員星星姐。大內光害少，是看星星的好地方。今晚要帶遊客觀星，先考考你們：星星、月亮和太陽是怎麼運行的？',
    fragment: '27', units: ['0701', '0702', '0703'], stages: ['L1', 'L2', 'L3'], n: 6,
  },
  {
    id: 'tide-quiz', type: 'quiz', chapter: '安平港', region: 3, loc: 'anping', title: '船長的潮汐表',
    npc: '我是安平漁港的船長阿財。船要等水位夠高才好進出港，算錯潮汐就得在外海乾等！先證明你們看得懂海水的漲退。',
    fragment: '12', units: ['0703'], concepts: ['0703-C05'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
  {
    id: 'buoyancy-quiz', type: 'quiz', chapter: '安平港', region: 3, loc: 'anping', title: '船長的浮沉考驗',
    npc: '我是安平漁港的船長阿財。船是鐵做的，為什麼不會沉？潛得越深，為什麼耳朵越痛？要上我的船，先過浮力和壓力這一關！',
    fragment: '83', units: ['8-1203', '8-1204'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
  {
    id: 'light-optics', type: 'optics', chapter: '國聖港燈塔', region: 3, loc: 'lighthouse', title: '最西燈塔的光路',
    npc: '我是燈塔守護員阿海。國聖港燈塔是台灣本島最西邊的燈塔，高 32.7 公尺。燈室裡的鏡子和透鏡歪掉了，用反射和透鏡把光導回正確的方向！',
    fragment: '307', tasks: [{ id: 'O-M1', tag: '反射定律' }, { id: 'O-M2', tag: '平面鏡導光' }, { id: 'O-L1', tag: '凸透鏡聚焦' }],
  },
  // ---------- 實體關：密碼由老師依道具設定（關卡庫不放預設密碼） ----------
  {
    id: 'magnet-physical', type: 'physical', chapter: '曾文水庫發電廠', region: 1, loc: 'reservoir', title: '發電機的磁場',
    npc: '我是電廠技師阿山。曾文電廠藏在山壁裡，靠水庫的水往下衝推動發電機。發電機裡有線圈和磁鐵，先用指北針找出電流產生的磁場方向！',
    fragment: '81', steps: '到「曾文電廠」桌，依任務卡接上電流磁效應教具，記下每一次指北針 N 極指的方向。',
    format: '方向字母 N／E／S／W，依任務卡順序，例如 NESW', hint: '右手定則：拇指指電流方向，四指彎曲的方向就是磁場方向。',
  },
  {
    id: 'electrolyte-physical', type: 'physical', chapter: '七股鹽山', region: 2, loc: 'saltmount', title: '會導電的鹽水',
    npc: '七股鹽山白得像雪！鹽溶在水裡會變成什麼？用導電裝置一瓶一瓶測，讓燈泡亮起來的瓶子編號就是密碼。',
    fragment: '06', steps: '到「七股鹽山」桌，用導電裝置測每一瓶水溶液，記下讓燈泡發亮的瓶子編號。',
    format: '燈泡會亮的瓶子編號，由小到大，例如 135', hint: '電解質溶在水中會解離出離子，離子能導電。',
  },
  {
    id: 'rgb-physical', type: 'physical', chapter: '國聖港燈塔', region: 3, loc: 'lighthouse', title: '燈號的顏色',
    npc: '船隻靠燈號的顏色辨認方向。用三原色 LED 調出任務卡上的色光，顏色對應的數字就是密碼！',
    fragment: '45', steps: '到「國聖港燈塔」桌，依任務卡用 RGB LED 教具混出指定色光，對照顏色密碼表寫下數字。',
    format: '依任務卡順序寫下數字', hint: '色光三原色是紅、綠、藍；紅＋綠＝黃、綠＋藍＝青、紅＋藍＝洋紅、三色＝白。',
  },
  {
    id: 'custom-physical', type: 'physical', chapter: '奇美博物館', region: 0, loc: 'chimei', title: '博物館的神祕寶箱',
    npc: '我是博物館的導覽員。館裡送來一個上鎖的寶箱，線索就藏在教室裡，找到密碼輸入平板！',
    fragment: '9', steps: '依老師的說明找到道具，解出密碼。', format: '', hint: '',
  },
  // ---------- 世界篇（2026-12-25 使用者審過 環球科學巡禮_世界篇_審稿.md）：都從現有題庫抽題，不用補題 ----------
  {
    id: 'paris-quiz', type: 'quiz', tour: 'world', chapter: '巴黎艾菲爾鐵塔', region: 0, loc: 'paris', title: '會長高的鐵塔',
    npc: '我是鐵塔維修員蘇菲。這座鐵塔有個祕密：它的高度會跟著天氣改變！先弄懂冷和熱對物體的影響，我就帶你們上塔頂看巴黎。',
    fragment: '', units: ['8-0504'], concepts: ['8-0504-C01'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
  {
    id: 'fundy-quiz', type: 'quiz', tour: 'world', chapter: '加拿大芬迪灣', region: 0, loc: 'fundy', title: '走在海底的六小時',
    npc: '我是海岸嚮導諾亞。芬迪灣的潮差最大約 16 公尺，差不多五層樓高！退潮時可以走在海底，漲潮時同一個地方要划船。想平安回來，就要先看懂潮汐。',
    fragment: '', units: ['0703'], concepts: ['0703-C05'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
  {
    id: 'deadsea-quiz', type: 'quiz', tour: 'world', chapter: '死海', region: 0, loc: 'deadsea', title: '沉不下去的湖',
    npc: '我是救生員莉娜。死海的湖面比海平面低四百多公尺，水比一般海水鹹非常多，人躺在水上就能浮著看書！為什麼會這樣？先通過浮力考驗。',
    fragment: '', units: ['8-1204'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
  {
    id: 'nordkapp-quiz', type: 'quiz', tour: 'world', chapter: '挪威北角', region: 0, loc: 'nordkapp', title: '不下山的太陽',
    npc: '我是燈塔民宿的老闆歐拉。這裡是北緯 71 度，每年大約 5 月中到 7 月底，半夜也看得到太陽！到了冬天，又有兩個月左右看不到日出。你們能解釋為什麼嗎？',
    fragment: '', units: ['0702'], concepts: ['0702-C03'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
  {
    id: 'philly-quiz', type: 'quiz', tour: 'world', chapter: '美國費城', region: 0, loc: 'philly', title: '風箏與雷電',
    npc: '我是科學館導覽員葛蕾絲。1752 年，富蘭克林在這座城市用風箏研究雷電。據說風箏其實沒有被閃電打中，不然他很可能會沒命！雷雨天千萬不要模仿。先用安全的方法挑戰靜電題吧。',
    fragment: '', units: ['0401'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
  {
    id: 'manchester-quiz', type: 'quiz', tour: 'world', chapter: '英國曼徹斯特', region: 0, loc: 'manchester', title: '打不穿的金箔',
    npc: '我是大學實驗室的助理艾瑪。一百多年前，拉塞福的團隊在曼徹斯特用很小的粒子撞擊金箔，結果出乎大家意料，改變了人類對原子的看法。先看看你們對原子認識多少！',
    fragment: '', units: ['8-0603'], concepts: ['8-0603-C01', '8-0603-C02'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
  {
    id: 'maunakea-quiz', type: 'quiz', tour: 'world', chapter: '夏威夷毛納基山', region: 0, loc: 'maunakea', title: '看見過去的星光',
    npc: '我是天文台的觀測員凱。毛納基山頂海拔約 4200 公尺，空氣乾燥又穩定，雲常常在我們腳下，是世界上看星星最好的地方之一。今晚的望遠鏡，留給懂宇宙的人！',
    fragment: '', units: ['0701'], concepts: ['0701-C01'], stages: ['L1', 'L2', 'L3'], n: 5,
  },
];
export const catalogById: Record<string, LevelDef> = Object.fromEntries(CATALOG.map(l => [l.id, l]));
/** 府城科學趣：在每一站（連續同地點的關卡）最後加上「關卡王」在地情境題；on＝場次設定 king。
 * 站裡最後一關有自己的關卡王（LEVEL_KINGS）就用它，否則用該地點的（KINGS） */
export function withKings(levels: LevelDef[], on: boolean): LevelDef[] {
  if (!on) return levels;
  const out: LevelDef[] = [];
  levels.forEach((L, i) => {
    out.push(L);
    const next = levels[i + 1], K = L.loc ? KINGS[L.loc] : undefined;
    if (K && (!next || next.loc !== L.loc)) {
      const own = LEVEL_KINGS[L.id] ?? K;
      out.push({
        id: 'king-' + L.loc + '-' + i, type: 'quiz', chapter: K.name, region: L.region, loc: L.loc, king: true,
        title: '關卡王：' + K.name, npc: own.npc, fragment: '', fixed: [own.qid], n: 1, units: [], stages: [],
      });
    }
  });
  return out;
}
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
    units: s.units?.length && !d.concepts ? s.units : d.units, stages: s.stages?.length ? s.stages : d.stages,
    n: Math.max(1, Math.min(20, Number(s.n) || d.n || 6)),
  };
}

// ---------- 抽題 ----------
/** 密室可用的題目：單選、數值；可自動組卷；不是題組（「承上題」不能單獨出） */
export function escapeOK(q: Question): boolean {
  return (q.form === 'single' || q.form === 'numeric') && autoOK(q) && !q.groupId && !q.groupText;
}
export function levelPool(bank: Question[], L: Pick<LevelDef, 'units' | 'stages' | 'concepts'>): Question[] {
  return bank.filter(q => L.units!.includes(q.unit) && L.stages!.includes(q.stage) && (!L.concepts || L.concepts.includes(q.concept)) && escapeOK(q));
}

/** 抽一關的題目：避開這隊其他關已經有的題目（同題群組也算）；剩下的不夠才允許重複 */
export function drawLevel(bank: Question[], L: LevelDef, used: Question[]): Question[] {
  const pool = levelPool(bank, L);
  const ids = new Set(used.map(q => q.id)), dups = new Set(used.map(q => q.dupGroup).filter(Boolean));
  const fresh = draw(pool.filter(q => !ids.has(q.id) && !dups.has(q.dupGroup)), L.n!);
  return fresh.length >= L.n! ? fresh : draw(pool, L.n!);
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
