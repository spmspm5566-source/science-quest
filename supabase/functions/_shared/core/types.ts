// 核心資料型別（前端、Edge Function、測試共用）。
// 由舊版 Apps Script（系統/Code.gs）的試算表欄位改寫成正規化欄位；規則見各模組註解。

/** 能力光譜 L1～L5；闖關預設 4 關（L1、L2、L3、L5），實驗題分散在各關（2026-12-25 老師決定），設定「實驗關」是「是」才有 L4 這一關 */
export const STAGES = ['L1', 'L2', 'L3', 'L4', 'L5'] as const;
/** 大單元複習 3 關（2026-12-13 老師決定）：觀念總整理、跨節混合、整合題組 */
export const REVIEW_STAGES = ['R1', 'R2', 'R3'] as const;
/** L0 背誦（2026-12-16 老師決定）：上單元前先背學習單填充，再考部分格子；成績另成一筆平時成績、不算能力光譜 */
export const RECITE = 'L0' as const;
/** 初學單元的關卡順序（L0 背誦有題目才出現） */
export const LESSON_STAGES = [RECITE, ...STAGES] as const;
export const ALL_STAGES = [RECITE, ...STAGES, ...REVIEW_STAGES] as const;
export type Stage = (typeof ALL_STAGES)[number];
export const STAGE_NAMES: Record<Stage, string> = {
  L0: '背誦', L1: '基礎概念', L2: '概念理解', L3: '知識應用', L4: '實驗與數據', L5: '綜合探究',
  R1: '觀念總整理', R2: '跨節混合', R3: '整合題組',
};
/** 初學單元的關卡 → 大單元複習的哪一關（L5 留給 R3 整合題組以後再決定） */
export const REVIEW_FROM: Partial<Record<Stage, Stage>> = { L1: 'R1', L2: 'R1', L3: 'R2', L4: 'R2' };
/** 大單元複習的關卡算在能力光譜哪一層（引用題用原本的關卡；整合題算 L5） */
export const REVIEW_LEVEL: Partial<Record<Stage, Stage>> = { R1: 'L2', R2: 'L3', R3: 'L5' };
export const isReviewStage = (s: string) => (REVIEW_STAGES as readonly string[]).includes(s);

/** 單元種類：初學單元、大單元複習（之後還有跨冊總複習 mock、跨科主題 theme） */
export type UnitKind = 'lesson' | 'review' | 'mock' | 'theme';
/** 大單元複習的成員（初學單元，依順序） */
export interface ReviewUnit { code: string; members: string[] }
/** 舊版內部關卡名 → 新版代碼（匯入舊資料用） */
export const LEGACY_STAGE: Record<string, Stage> = { '記憶': 'L1', '了解': 'L2', '應用': 'L3', '實驗': 'L4', '高層次': 'L5' };
export const EXP_STAGE: Stage = 'L4';

export type Form = 'single' | 'numeric' | 'word_bank' | 'short' | 'cloze';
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
  groupId?: string;          // 題組 ID：同題組的題目一起出、依序排（「承上題」不會單獨出現）
  options: QOption[];        // 單選題選項；詞庫題＝指定干擾詞
  answer: string;            // 單選＝A～D；數字＝數值；詞庫／簡答＝各格用「；」分隔；背誦格＝可接受的寫法用 | 分隔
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
  concepts?: string[];       // 整合題的多個觀念（可跨節）；沒有＝只有 concept
  orig?: string;             // 大單元複習引用的原題 ID（執行時產生）
  origUnit?: string;         // 原題所在的初學單元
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
