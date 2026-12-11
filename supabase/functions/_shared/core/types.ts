// 核心資料型別（前端、Edge Function、測試共用）。
// 由舊版 Apps Script（系統/Code.gs）的試算表欄位改寫成正規化欄位；規則見各模組註解。

/** 闖關 5 關＝能力光譜 L1～L5（2026-12-11 老師決定） */
export const STAGES = ['L1', 'L2', 'L3', 'L4', 'L5'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_NAMES: Record<Stage, string> = {
  L1: '基礎概念', L2: '概念理解', L3: '知識應用', L4: '實驗與數據', L5: '綜合探究',
};
/** 舊版內部關卡名 → 新版代碼（匯入舊資料用） */
export const LEGACY_STAGE: Record<string, Stage> = { '記憶': 'L1', '了解': 'L2', '應用': 'L3', '實驗': 'L4', '高層次': 'L5' };
export const EXP_STAGE: Stage = 'L4';

export type Form = 'single' | 'numeric' | 'word_bank' | 'short';
export const LETTERS = ['A', 'B', 'C', 'D'] as const;

export interface QOption { text: string; images: string[]; misconception: string }

export interface Question {
  id: string;
  unit: string;              // 單元代碼（例如 0402）
  stage: Stage;              // 執行時的關卡（實驗題可能被移到 L4）
  stage0?: Stage;            // 題庫原本的關卡
  form: Form;
  types: string[];           // 題型：概念、計算、實驗、素養…
  concept: string;           // 觀念代碼
  stem: string;
  stemImages: string[];
  groupText: string;
  groupImages: string[];
  options: QOption[];        // 單選題選項；詞庫題＝指定干擾詞
  answer: string;            // 單選＝A～D；數字＝數值；詞庫／簡答＝各格用「；」分隔
  tolerance: number;
  explanation: string;
  explanationImages: string[];
  dupGroup: string;          // 同題群組：同一份卷只取一題
  autoPaper: boolean;        // 題庫「自動組卷」不是「否」
  sourceType: string;        // 出處類別：會考、基測、康軒、翰林、自編…
  sourceName: string;
  year: string;
  adapted: boolean;
  note: string;
  wordAnswers?: string[];    // 詞庫題各格答案（執行時產生）
}

export const ST = {
  LOCKED: '未解鎖', READY: '可作答', COOP: '待共學', RETRY: '可再作答', SOLO: '待獨立作答', PASS: '已過關',
} as const;
export type Status = (typeof ST)[keyof typeof ST];

/** 卷別 */
export type Kind = 'A' | 'personal' | 'practice' | 'wrong' | 'review' | 'live' | 'prep';
export const PRACTICE_KINDS: Kind[] = ['practice', 'wrong', 'review', 'live', 'prep'];
export const isPractice = (k: Kind) => PRACTICE_KINDS.includes(k);

export type Scene = '原班' | '在家自學' | '第八節' | '菁英班' | '暑期輔導';
export const GRADE_SCENES: Scene[] = ['原班', '在家自學'];

/** 一次交卷（作答紀錄） */
export interface Attempt {
  id: string;
  at: number;                // epoch ms
  student: string;           // 學生代碼（user id 或暑期身分）
  unit: string;
  stage: Stage | string;     // 綜合複習時是標籤
  attemptNo: number;
  kind: Kind;
  total: number;
  correct: number;
  revealed: number;
  score: number;
  passed: boolean;
  mode: 'solo' | 'helped' | 'practice';
  helper: string;
  statusAfter: Status | '';
  scene: Scene;
  cls: string;
  term: string;
}

/** 一題作答（作答明細） */
export interface Detail {
  attemptId: string;
  at: number;
  student: string;
  unit: string;
  stage: Stage;
  questionId: string;
  concept: string;
  given: string;
  correctAnswer: string;
  correct: boolean;
  revealed: boolean;
  misconception: string;
}

/** 類題範本（公式變換題） */
export interface Template {
  id: string;
  unit: string;
  concept: string;
  type: '乘積' | '加總' | '庫侖';
  context: string;
  constant: number;
  vars: { name: string; unit: string; vals: number[] }[];
  formulaNote: string;
}
