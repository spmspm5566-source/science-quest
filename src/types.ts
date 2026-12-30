// API 回傳形狀（只列畫面用到的欄位；來源見 supabase/functions/api/student.ts、teacher.ts）
export interface Student {
  key: string; rosterId: string; cls: string; seat: string; name: string; scene: string; sceneCls: string; sceneLabel: string;
  group: string; role: string; gk: string; needGroup: boolean;
}
export interface StageInfo {
  stage: string; status: string; pass: number; attempts: number; practices: number; wrongCount: number; wrongExam: number; wrongReview: number;
  activeKind: string; inProgress: boolean; best: number | null; avg: number | null; counted: { score: number; passed: boolean; rule?: string } | null;
  coopBy: string[]; coopLow?: boolean; homeBlocked: boolean; prep: boolean;
  /** 高層次題目太少：只練習、不記分 */
  practiceOnly?: boolean;
}
export interface UnitInfo { unit: string; name: string; term?: string; done: boolean | null; stages: StageInfo[]; kind?: string; members?: string[] }
export interface InitData {
  me: { email: string; isTeacher: boolean; impersonating: boolean; teacherName: string; student: Student | null; guest?: boolean };
  /** 校外測試帳號還沒同意測試須知 */
  guestNotice?: { version: string; items: string[] };
  term: string;
  pending?: { cls: string; seat: string; name: string };
  graduated?: string;
  bind?: { cls: string; seats: string[] }[];
  roles?: string[]; groupMax?: number; period?: string; eighthSkip?: boolean; coopBelow?: number;
  units?: UnitInfo[];
  review?: { active: string; units: { unit: string; name: string; passed: string[] }[] };
  live?: { liveId: string; unit: string } | null;
  groupMates?: string[]; canCoop?: boolean;
  coopTodo?: { unit: string; name: string; stage: string; n: number }[];
}
export interface PaperItem {
  qid: string; form: 'single' | 'numeric' | 'word_bank' | 'short' | 'cloze'; stem: string; src: string; stemImgs: string[]; groupText: string; groupImgs: string[];
  options: { text: string; imgs: string[] }[]; chips?: string[]; segs?: string[];
}
export interface RevealInfo { hint?: boolean; answer?: string; detail?: string; concept: string; figs: string[]; from?: string }
export interface Paper {
  attemptId: string; unit: string; unitName: string; stage: string; attemptNo: number; kind: string; practice: boolean; practiceOnly?: boolean;
  canReveal: boolean; canHint: boolean; revealed: Record<string, RevealInfo>; eighth: boolean; failsBefore: number;
  items: PaperItem[]; images: Record<string, string>; passScore: number; coopBelow: number;
  /** L0 背誦：依句子分組，{ qid }＝要填的格子、{ a }＝沒抽到、直接顯示的答案 */
  cloze?: ClozeGroup[];
}
export interface ClozeGroup { head: string; sid: string; no: number; parts: ({ t: string } | { qid: string; choices?: string[] } | { a: string } | { fig: string })[] }
export interface ReciteData { unit: string; unitName: string; blanks: number; perPaper: number; pass: number; sheet: { head: string; no: number; parts: ({ t: string } | { a: string } | { fig: string })[] }[] }
export interface Mis { code: string; name: string; idea: string; correct: string }
export interface SubmitResult {
  attemptId?: string;
  unit: string; stage: string; attemptNo: number; score: number; correct: number; total: number; pass: number; passed: boolean;
  practice: boolean; practiceOnly?: boolean; kind: string; status: string; message: string; counted: { score: number; passed: boolean; rule?: string } | null;
  /** no＝作答時的題號（背誦＝第幾格） */
  wrong: { no?: number; qid: string; stem: string; src: string; groupText: string; revealed: boolean; yourAnswer: string; rightAnswer: string; concept: string; from?: string; misconception: Mis | null; detail: string; figs: string[];
    stemImgs?: string[]; groupImgs?: string[]; options?: { text: string; imgs: string[] }[]; yourPos?: number; rightPos?: number }[];
  /** 結果頁題目圖、選項圖的短期網址 */
  images?: Record<string, string>;
}
export interface ViewOpt { key: string; label: string }
