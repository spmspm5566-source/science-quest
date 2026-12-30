// 每次請求的共用資料：設定、題庫（記憶體快取）、身分、場合（舊版 config_、bank_、me_、sceneOf_、studentOf_）
import type { Db, Row } from '../_shared/db.ts';
import {
  type BankConfig, type Question, type ReviewUnit, type Stage, type Status, type Template, type Scene, type UnitKind,
  LESSON_STAGES, REVIEW_STAGES, ST, expandReviews, prepareBank, paperCapacity, pool, statusMap, splitList, taipeiDate, termLabel, termOf, parseDates,
} from '../_shared/core/index.ts';

export class UserError extends Error {}
export const fail = (msg: string): never => { throw new UserError(msg); };

// ---------- 設定 ----------
export const DEFAULT_CONFIG: Record<string, string> = {
  '每卷題數': '10', '預設及格分數': '80', '基礎概念及格分數': '90', '低於幾分要共學': '60', '錯題上限比例': '0.7', '共學確認角色': '組長,準組長', '共學代理角色': '助教', '目前分組期間': '1',
  '本節課有效時數': '3', '組別上限': '10', '上課日': '一二三四五', '在校時段': '08:00-17:00', '實驗關': '否', '實驗關最少題數': '5', '高層次最少題數': '10',
  '段考日期': '', '詞庫填空': '是', '複習考日期': '', '段考加權期': '14,2', '複習考加權期': '14,7', '暑期輔導期間': '07-01~08-31',
  '第八節可跳過待共學': '是', '平時成績保底': '70,76,82,88,92', '平時成績級距': '5,5,5,3,8', '表現權重': '1.5,2.5,3,3,3',
  '複習成績保底': '70,80,90', '複習成績級距': '9,9,10', '複習表現權重': '2,3,3',
  '監看卡住分鐘': '3', '監看亂猜秒數': '10', '監看待共學分鐘': '5',   // 課堂即時監看的提醒條件（2026-12-20 老師定）
  '光譜門檻': '65,70,72,75,75', '光譜最少題數': '10', '光譜關鍵錯題數': '5', '光譜採計天數': '60',
  '名單學年度': '',   // 系統自動填，每年 7/1 起第一次打開時升年級
};
export type Cfg = Record<string, string>;
export const num = (cfg: Cfg, k: string) => { const n = Number(cfg[k]); return isNaN(n) ? Number(DEFAULT_CONFIG[k]) : n; };
export function windowCfg(cfg: Cfg, key: string, d: [number, number]): [number, number] {
  const w = String(cfg[key] || d.join()).split(/[,，、~～\s]+/).map(Number);
  return [isNaN(w[0]) ? d[0] : w[0], isNaN(w[1]) ? d[1] : w[1]];
}
export const keyWindows = (cfg: Cfg) => ({
  exam: parseDates(cfg['段考日期']), review: parseDates(cfg['複習考日期']),
  ew: windowCfg(cfg, '段考加權期', [14, 2]), rw: windowCfg(cfg, '複習考加權期', [14, 7]),
});

// ---------- 題庫快取（同一個 Edge Function 執行個體重複使用，5 分鐘重讀一次） ----------
/** 大單元的重點（子單元，名稱照 735 輕鬆讀、麻辣地科）：concepts 有填時只算這些觀念 */
export interface ReviewPoint { name: string; members: string[]; concepts?: string[] }
export interface UnitRow { code: string; name: string; display_name: string; grade: number; ord: number; kind?: UnitKind; subject?: string; points?: ReviewPoint[] }
export interface StageRow { org_id: string | null; unit: string; stage: Stage; ord: number; pass_score: number | null; per_paper: number | null; open: boolean }
export interface BankData {
  raw: Question[]; units: UnitRow[]; stageRows: StageRow[]; templates: Template[]; reviews: ReviewUnit[];
  concepts: Record<string, { name: string; figures: string[] }>;
  mis: Record<string, { name: string; student_idea: string; correct_idea: string }>;
}
const BANK_TTL = 5 * 60_000;
/** 過期不到這麼久：先用舊的、背景更新，不讓學生等 */
const BANK_STALE = 15 * 60_000;
interface BankCache { at: number; data: BankData; prepared: Record<string, { bank: Question[]; byId: Record<string, Question> }> }
let bankCache: BankCache | null = null;
let bankLoading: Promise<BankCache> | null = null;
export function dropBankCache() { bankCache = null; bankLoading = null; }

/** 轉檔殘留的「[IMG:image186.jpg]」文字標籤（圖已放在 *_images 欄位）：顯示時拿掉（稽核 VIS-03） */
const stripImgTags = (s: unknown) => String(s ?? '').replace(/\s*\[IMG:[^\]]*\]\s*/g, ' ').replace(/ {2,}/g, ' ').trim();

export function rowToQuestion(r: Row): Question {
  return {
    id: r.id, unit: r.unit, stage: r.stage, form: r.form, types: r.types || [], concept: r.concept || '', stem: stripImgTags(r.stem),
    stemImages: r.stem_images || [], groupText: stripImgTags(r.group_text), groupImages: r.group_images || [], groupId: r.group_id || '', options: r.options || [],
    answer: r.answer || '', tolerance: Number(r.tolerance) || 0, explanation: stripImgTags(r.explanation), explanationImages: r.explanation_images || [],
    dupGroup: r.dup_group || '', autoPaper: !!r.auto_paper, sourceType: r.source_type || '', sourceName: r.source_name || '',
    year: r.year || '', adapted: !!r.adapted, note: r.note || '', concepts: r.concepts?.length ? r.concepts : undefined,
  };
}

async function loadBankData(db: Db): Promise<BankData> {
  const [qs, units, stageRows, tpls, concepts, mis, rm] = await Promise.all([
    db.select('questions', { status: 'PUBLISHED' }, { order: [['id', 'asc']] }),
    db.select<UnitRow>('units', {}, { order: [['ord', 'asc']] }),
    db.select<StageRow>('unit_stages'),
    db.select('question_templates', { open: true }),
    db.select('concepts'),
    db.select('misconceptions'),
    db.select('review_members', {}, { order: [['ord', 'asc']] }),
  ]);
  const reviews: Record<string, string[]> = {};
  rm.forEach(r => (reviews[r.review] ||= []).push(r.member));
  return {
    raw: qs.map(rowToQuestion), units, stageRows, reviews: Object.entries(reviews).map(([code, members]) => ({ code, members })),
    templates: tpls.map(t => ({ id: t.id, unit: t.unit, concept: t.concept, type: t.type, context: t.context, constant: Number(t.constant) || 1, vars: t.vars || [], formulaNote: t.formula_note || '' })),
    concepts: Object.fromEntries(concepts.map(c => [c.code, { name: c.name, figures: c.figures || [] }])),
    mis: Object.fromEntries(mis.map(m => [m.code, m])),
  };
}

/**
 * 校外測試帳號看得到的題目（2026-12-16 老師要求避免版權問題）：會考、基測公開試題（依法令舉行之考試試題，
 * 著作權法第 9 條不受保護）、老師自編、AI 出題（沒有圖片的；圖片可能取自課本）。出版社題庫一律不出。
 */
export const GUEST_SOURCES = ['會考', '基測', '自編', 'AI出題'];
export const guestOK = (q: Question) => GUEST_SOURCES.includes(q.sourceType)
  && !(q.sourceType === 'AI出題' && (q.stemImages.length || q.groupImages.length || q.explanationImages.length || q.options.some(o => o.images.length)));

/** 讀題庫：同一個執行個體同時只讀一份（以前每個請求各讀一次，全班同時進來就塞住，2026-12-30） */
function refreshBank(db: Db, now: number): Promise<BankCache> {
  if (bankLoading) return bankLoading;
  const p: Promise<BankCache> = loadBankData(db).then(data => {
    const c: BankCache = { at: now, data, prepared: {} };
    if (bankLoading === p) { bankCache = c; bankLoading = null; }   // 讀的途中被 dropBankCache 就不留
    return c;
  }, e => { if (bankLoading === p) bankLoading = null; throw e; });
  return (bankLoading = p);
}

export async function bankFor(db: Db, cfg: Cfg, now: number, guest = false) {
  let cache = bankCache;
  if (!cache || now - cache.at > BANK_STALE) cache = await refreshBank(db, now);
  else if (now - cache.at > BANK_TTL) refreshBank(db, now).catch(e => console.error('更新題庫快取', e));
  const bc: BankConfig = { wordBank: cfg['詞庫填空'] !== '否', expStage: cfg['實驗關'] === '是', expMin: num(cfg, '實驗關最少題數') };
  const key = JSON.stringify(bc) + (guest ? '|guest' : '');
  if (!cache.prepared[key]) {
    // 2026-12-16 老師決定：校外測試只開放給認識的老師、不對學生公開，題庫全部開放（含出版社題庫）；guestOK 留著備用
    const raw = cache.data.raw;
    const bank = expandReviews(prepareBank(raw, bc), cache.data.reviews);
    cache.prepared[key] = { bank, byId: Object.fromEntries(bank.map(q => [q.id, q])) };
  }
  return { ...cache.data, ...cache.prepared[key] };
}
export type Bank = Awaited<ReturnType<typeof bankFor>>;

// ---------- 場合 ----------
export const SCENE = { CLASS: '原班', EIGHTH: '第八節', ELITE: '菁英班', HOME: '在家自學', SUMMER: '暑期輔導' } as const;
export const SCENE_ORDER = ['原班', '在家自學', '第八節', '菁英班', '暑期輔導'];
export const SUMMER_TAG = '#summer';
export const SUMMER_SELF = '暑期自學';
export const ROLES = ['組長', '準組長', '助教', '組員'];
export const ELITE_ONLY = '僅菁英班';
export const PRE_STAGES: Stage[] = ['L0', 'L1', 'L2'];   // 課前自學（單元還沒上完）在家只能做背誦和前兩關

export const clsKey = (v: unknown) => String(v ?? '').trim();
export const seatKey = (v: unknown) => { const s = String(v ?? '').trim(); const n = Number(s); return s === '' || isNaN(n) ? s : String(n); };
const CN_NUM = '一二三四五六七八九十';
export function cmpCls(a: string, b: string) {
  const ka = CN_NUM.indexOf(String(a).charAt(0)), kb = CN_NUM.indexOf(String(b).charAt(0));
  if (ka >= 0 && kb >= 0 && ka !== kb) return ka - kb;
  return String(a).localeCompare(String(b), 'zh-Hant', { numeric: true });
}
export const eliteOnly = (r: Row) => String(r.note || '').includes(ELITE_ONLY) && !!clsKey(r.elite_class);
/** 測試用座號（名單備註有「測試」，例如測試班 399）：校外測試帳號只能綁這些 */
export const isTestSeat = (r: Row) => String(r.note || '').includes('測試');
export const inactiveNote = (r: Row) => (String(r.note || '').includes('自學') ? '自學' : '');

export function inSummer(cfg: Cfg, now: number) {
  const m = String(cfg['暑期輔導期間'] || '').match(/(\d{1,2})\D(\d{1,2})\s*[~～\-－到至]+\s*(\d{1,2})\D(\d{1,2})/);
  if (!m) return false;
  const md = (a: string, b: string) => a.padStart(2, '0') + '-' + b.padStart(2, '0');
  const t = taipeiDate(now).slice(5), a = md(m[1], m[2]), b = md(m[3], m[4]);
  return a <= b ? t >= a && t <= b : t >= a || t <= b;
}
export function inSchool(cfg: Cfg, now: number) {
  const t = new Date(now + 8 * 3600_000);
  if (!String(cfg['上課日'] || '一二三四五').includes('日一二三四五六'.charAt(t.getUTCDay()))) return false;
  const m = String(cfg['在校時段'] || '08:00-17:00').match(/(\d+)\s*[:：]\s*(\d+)\s*[-~～－到至]\s*(\d+)\s*[:：]\s*(\d+)/);
  if (!m) return true;
  const x = t.getUTCHours() * 60 + t.getUTCMinutes();
  return x >= +m[1] * 60 + +m[2] && x < +m[3] * 60 + +m[4];
}
export const termNow = (now: number) => termLabel(termOf(taipeiDate(now)));

export interface Stu {
  key: string;            // 學生代碼＝roster.id；暑期身分加 #summer
  rosterId: string;
  cls: string; seat: string; name: string; elite: string;
  scene: Scene; sceneCls: string; sceneLabel: string;
  group: string; role: string; gk: string; needGroup: boolean; groupScene: Scene; summer: boolean;
  eliteOnly: boolean; eliteLive: boolean;
}
export const sceneLabel = (scene: string, cls: string) =>
  scene === SCENE.ELITE ? cls + ' 菁英班' : scene === SCENE.SUMMER ? (cls === SUMMER_SELF ? '暑期自學' : cls + ' 暑期輔導') : cls + ' ' + scene;
export const groupSceneOf = (scene: Scene): Scene => (scene === SCENE.HOME ? SCENE.CLASS : scene);
export const gKey = (scene: string, cls: string, group: string) => scene + '|' + clsKey(cls) + '|' + group;
export const gParse = (gk: string) => { const p = gk.split('|'); return { scene: p[0], cls: p[1] || '', group: p.slice(2).join('|') }; };
export const gLabel = (gk: string) => { const g = gParse(gk); return (g.scene === SCENE.ELITE || g.scene === SCENE.SUMMER ? g.cls : g.cls + '班') + ' 第' + g.group + '組'; };

// ---------- 一次請求的資料 ----------
export interface Ctx {
  db: Db;
  now: number;
  /** 圖片檔名 → 短期網址 */
  images: (names: string[]) => Promise<Record<string, string>>;
  /** 每 10 秒的 classCheck 可以共用幾秒內讀過的資料（毫秒）；沒給＝每次都重讀（測試） */
  pollCacheMs?: number;
}

// ---------- classCheck 短期快取：全班每 10 秒都來問，名單、設定、分組不用每次重讀 ----------
const pollCache = new Map<string, { exp: number; value: Promise<any> }>();
export function polled<T>(ctx: Ctx, key: string, ms: number, load: () => Promise<T>): Promise<T> {
  if (!ctx.pollCacheMs) return load();
  const hit = pollCache.get(key);
  if (hit && hit.exp > ctx.now) return hit.value;
  if (pollCache.size > 500) pollCache.clear();
  const value = load();
  pollCache.set(key, { exp: ctx.now + ms, value });
  value.catch(() => { if (pollCache.get(key)?.value === value) pollCache.delete(key); });   // 失敗的不留
  return value;
}

export class Req {
  cfg: Cfg = { ...DEFAULT_CONFIG };
  orgId = '';
  /** 校外測試帳號登入（只能綁測試座號、只出沒有版權問題的題目） */
  guest = false;
  guestRow: Row | null = null;
  bank!: Bank;
  roster: Row[] = [];
  slots: Row[] = [];
  groups: Row[] = [];
  private memo: Record<string, any> = {};
  ctx: Ctx;
  constructor(ctx: Ctx) { this.ctx = ctx; }
  get db() { return this.ctx.db; }
  get now() { return this.ctx.now; }
  get iso() { return new Date(this.ctx.now).toISOString(); }

  /** light＝classCheck 用：名單等共用短期快取、先不讀題庫（要用到再 needBank） */
  async load(orgId: string, light = false) {
    this.orgId = orgId;
    const get = <T>(what: string, f: () => Promise<T>) => (light ? polled(this.ctx, what + orgId, this.ctx.pollCacheMs || 0, f) : f());
    const [settings, roster, slots] = await get('org:', () => Promise.all([
      this.db.select('settings', { org_id: orgId }),
      this.db.select('roster', { org_id: orgId, graduated: '' }),
      this.db.select('class_slots', { org_id: orgId }),
    ]));
    settings.forEach(s => { if (String(s.value).trim() !== '') this.cfg[s.key] = String(s.value); });
    this.roster = roster; this.slots = slots;
    this.groups = await get('groups:' + this.period + ':', () => this.db.select('groups', { org_id: orgId, period: this.period }, { order: [['id', 'asc']] }));
    if (!light) await this.needBank();
  }
  async needBank() { this.bank ||= await bankFor(this.db, this.cfg, this.now, this.guest); }
  get period() { return String(this.cfg['目前分組期間'] || '1'); }

  // ---------- 單元與關卡 ----------
  private stageRow(unit: string, stage: Stage): StageRow | undefined {
    const rows = this.bank.stageRows.filter(r => r.unit === unit && r.stage === stage);
    return rows.find(r => r.org_id === this.orgId) || rows.find(r => r.org_id === null);
  }
  /** 開放中、而且有可自動組卷題目的關卡（初學單元 L1～L5、大單元複習 R1～R3） */
  stagesOf(unit: string): Stage[] {
    return (this.memo['st:' + unit] ||= this.allStagesOf(unit).filter(s => this.stageRow(unit, s)?.open !== false));
  }
  /** 有題目的關卡（不管開放與否） */
  allStagesOf(unit: string): Stage[] {
    const list: readonly Stage[] = this.isReview(unit) ? REVIEW_STAGES : LESSON_STAGES;
    return (this.memo['all:' + unit] ||= list.filter(s => pool(this.bank.bank, unit, s).length));
  }
  /** 高層次（L5）一份卷出不到「高層次最少題數」（預設 10 題）→ 只練習、不記分、不影響過關（老師 2026-12-26） */
  practiceOnly(unit: string, stage: string): boolean {
    if (stage !== 'L5' || this.isReview(unit)) return false;
    return (this.memo['po:' + unit] ??= paperCapacity(pool(this.bank.bank, unit, 'L5')) < num(this.cfg, '高層次最少題數'));
  }
  /** 單元有沒有會記分的高層次。還沒開放的也算有，免得開放後平時成績往下掉（老師 2026-12-27） */
  hasScoredTop(unit: string): boolean { return this.allStagesOf(unit).includes('L5') && !this.practiceOnly(unit, 'L5'); }
  /** 要過關、會記分的關卡（不含只練習的高層次） */
  scoredStages(unit: string): Stage[] { return this.stagesOf(unit).filter(s => !this.practiceOnly(unit, s)); }
  unitKind(unit: string): UnitKind { return this.bank.units.find(u => u.code === unit)?.kind || 'lesson'; }
  isReview(unit: string) { return this.unitKind(unit) === 'review'; }
  reviewMembers(unit: string) { return this.bank.reviews.find(r => r.code === unit)?.members || []; }
  reviewPoints(unit: string): ReviewPoint[] { return this.bank.units.find(u => u.code === unit)?.points || []; }
  /** 大單元的範圍：有重點就列「重點1 名稱」，沒有就列成員節 */
  reviewScope(unit: string): string[] {
    const pts = this.reviewPoints(unit);
    return pts.length ? pts.map((p, i) => `重點${i + 1} ${p.name}`) : this.reviewMembers(unit).map(m => this.unitName(m));
  }
  /** 大單元題目屬於哪個重點：先看觀念，再看原本的節 */
  pointOf(unit: string, concepts: string[], origUnit?: string): string {
    const pts = this.reviewPoints(unit);
    const i = pts.findIndex(p => p.concepts?.some(c => concepts.includes(c)));
    const j = i >= 0 ? i : pts.findIndex(p => !p.concepts?.length && (origUnit ? p.members.includes(origUnit) : concepts.some(c => p.members.some(m => c.startsWith(m + '-')))));
    return j >= 0 ? `重點${j + 1} ${pts[j].name}` : '';
  }
  passScore(unit: string, stage: string) { return this.stageRow(unit, stage as Stage)?.pass_score || num(this.cfg, stage === 'L1' ? '基礎概念及格分數' : '預設及格分數'); }
  /** 正式作答低於這個分數（多半是亂猜）→ 第一次就要共學、經組長或老師確認才能再作答（老師 2026-12-25） */
  get coopBelow() { return num(this.cfg, '低於幾分要共學'); }
  perPaper(unit: string, stage: Stage) { return this.stageRow(unit, stage)?.per_paper || num(this.cfg, '每卷題數'); }
  unitGrade(unit: string) { return this.bank.units.find(u => u.code === unit)?.grade || 0; }
  unitName(unit: string) {
    const u = this.bank.units.find(x => x.code === unit);
    return u ? u.display_name || u.name.replace(/^[一二三][上下]/, '').replace(/^(\d+-\d+)/, '$1 ') : unit;
  }
  /** 單元屬於哪一冊（選單分組用）：大單元＝「理化總複習」「地科總複習」；初學單元看名稱開頭（二上…），沒寫的照年級算上學期 */
  unitTerm(unit: string): string {
    const u = this.bank.units.find(x => x.code === unit);
    if (!u) return '';
    if (u.kind && u.kind !== 'lesson') return (u.subject || '') + '總複習';   // 理化總複習、地科總複習（2026-12-17 老師要求分開）
    const m = u.name.match(/^([一二三][上下])/);
    return m ? m[1] : (['', '一', '二', '三'][u.grade] || '') + '上';
  }
  unitOpt(unit: string) { return { unit, name: this.unitName(unit), term: this.unitTerm(unit) }; }
  /** 學生看得到的單元：自己年級以下，本年級在前（老師看全部） */
  unitsFor(grade: number): string[] {
    const us = this.bank.units.filter(u => this.stagesOf(u.code).length && (!grade || u.grade <= grade));
    return us.sort((a, b) => (grade ? b.grade - a.grade : 0) || a.ord - b.ord).map(u => u.code);
  }
  conceptName(code: string) { return this.bank.concepts[code]?.name || code; }

  // ---------- 場合與分組 ----------
  slotOf(cls: string) {
    const r = this.slots.find(p => clsKey(p.cls) === clsKey(cls));
    if (!r) return '';
    if (this.now - Date.parse(r.updated_at) > num(this.cfg, '本節課有效時數') * 3600_000) return '';
    return String(r.slot || '');
  }
  sceneOf(r: Row): { scene: Scene; cls: string } {
    const elite = clsKey(r.elite_class);
    if (elite && (this.slotOf(elite) === SCENE.ELITE || eliteOnly(r))) return { scene: SCENE.ELITE, cls: elite };
    if (inSummer(this.cfg, this.now)) return { scene: SCENE.SUMMER, cls: clsKey(r.summer_class) || SUMMER_SELF };
    const c = clsKey(r.cls);
    if (this.slotOf(c) === SCENE.EIGHTH && r.eighth) return { scene: SCENE.EIGHTH, cls: c };
    return { scene: inSchool(this.cfg, this.now) ? SCENE.CLASS : SCENE.HOME, cls: c };
  }
  /** 目前分組期間某場合某班別的分組（每人最後一筆） */
  groupRows(scene: string, cls: string): Row[] {
    const last: Record<string, Row> = {};
    this.groups.forEach(g => { if (g.scene === scene && clsKey(g.cls) === clsKey(cls)) last[g.student_key] = g; });
    return Object.values(last);
  }
  student(r: Row): Stu {
    const sc = this.sceneOf(r);
    const key = sc.scene === SCENE.SUMMER ? r.id + SUMMER_TAG : r.id;
    const gs = groupSceneOf(sc.scene);
    const noGroup = sc.scene === SCENE.EIGHTH || (sc.scene === SCENE.SUMMER && sc.cls === SUMMER_SELF);
    const g = noGroup ? null : this.groupRows(gs, sc.cls).find(x => x.student_key === key) || null;
    return {
      key, rosterId: r.id, cls: clsKey(r.cls), seat: seatKey(r.seat), name: String(r.name), elite: clsKey(r.elite_class),
      scene: sc.scene, sceneCls: sc.cls, sceneLabel: sceneLabel(sc.scene, sc.cls),
      group: g ? String(g.group_no) : '', role: g ? String(g.role || '') : '', gk: g ? gKey(gs, sc.cls, String(g.group_no)) : '',
      needGroup: !noGroup && !g, groupScene: gs, summer: sc.scene === SCENE.SUMMER,
      eliteOnly: eliteOnly(r), eliteLive: sc.scene === SCENE.ELITE && this.slotOf(sc.cls) === SCENE.ELITE,
    };
  }
  rosterOfKey(key: string) { const id = key.replace(SUMMER_TAG, ''); return this.roster.find(r => r.id === id); }
  groupMembers(gk: string) {
    const g = gParse(gk);
    return this.groupRows(g.scene, g.cls).filter(x => String(x.group_no) === g.group && this.rosterOfKey(x.student_key)).map(x => {
      const r = this.rosterOfKey(x.student_key)!;
      const seat = g.scene === SCENE.ELITE && r.elite_seat ? r.elite_seat : g.scene === SCENE.SUMMER && r.summer_seat ? r.summer_seat : r.seat;
      return { key: x.student_key as string, name: String(r.name), seat: seatKey(seat), cls: clsKey(r.cls), role: String(x.role || ''), group: String(x.group_no) };
    }).sort((a, b) => (g.scene === SCENE.ELITE || g.scene === SCENE.SUMMER ? 0 : cmpCls(a.cls, b.cls)) || Number(a.seat) - Number(b.seat));
  }

  // ---------- 進度 ----------
  private progressCache: Record<string, Row[]> = {};
  async progressOf(keys: string[]) {
    const need = keys.filter(k => !this.progressCache[k]);
    if (need.length) {
      const rows = await this.db.select('progress', { org_id: this.orgId, student_key: need });
      need.forEach(k => { this.progressCache[k] = rows.filter(r => r.student_key === k); });
    }
  }
  /** 先 progressOf 讀進來才能用 */
  statusMap(key: string, unit: string): Partial<Record<Stage, Status>> {
    const prog: Partial<Record<Stage, Status>> = {};
    (this.progressCache[key] || []).forEach(p => { if (p.unit === unit) prog[p.stage as Stage] = p.status; });
    return statusMap(this.stagesOf(unit), prog);
  }
  async setStatus(key: string, unit: string, stage: string, status: string) {
    await this.db.upsert('progress', [{ org_id: this.orgId, student_key: key, unit, stage, status, updated_at: this.iso }], ['org_id', 'student_key', 'unit', 'stage']);
    const list = (this.progressCache[key] ||= []);
    const p = list.find(r => r.unit === unit && r.stage === stage);
    if (p) p.status = status; else list.push({ student_key: key, unit, stage, status });
  }

  // ---------- 單元進度（在家自學）與練習開關 ----------
  private unitDoneRows: Row[] | null = null;
  private prepRows: Row[] | null = null;
  async loadHomeAndPrep() {
    if (!this.unitDoneRows) [this.unitDoneRows, this.prepRows] = await Promise.all([
      this.db.select('unit_done', { org_id: this.orgId }), this.db.select('prep_modes', { org_id: this.orgId }),
    ]);
  }
  unitDone(cls: string, unit: string) {
    const rows = (this.unitDoneRows || []).filter(r => r.unit === unit);
    const own = rows.find(r => clsKey(r.cls) === clsKey(cls)), all = rows.find(r => r.cls === '全部');
    return own ? !!own.done : !!all?.done;
  }
  atHome(s: Stu) { return s.scene === SCENE.HOME || (s.scene === SCENE.ELITE && s.eliteOnly && !s.eliteLive); }
  gradeOf(s: Stu) { const m = s.cls.match(/^([1-3])\d\d$/); return m ? Number(m[1]) : 0; }
  homeDone(s: Stu, unit: string) {
    const g = this.gradeOf(s);
    if (g && this.unitGrade(unit) < g) return true;
    if (s.eliteOnly) return this.unitDone(s.elite, unit);
    return this.unitDone(s.cls, unit) || (!!s.elite && this.unitDone(s.elite, unit));
  }
  homeBlock(s: Stu, unit: string, stage: Stage) {
    if (!this.atHome(s) || PRE_STAGES.includes(stage) || this.isReview(unit) || this.homeDone(s, unit)) return '';
    return '「' + this.unitName(unit) + '」老師還沒上完，在家只能先做基礎概念和概念理解（課前自學）；老師上完這個單元後，在家才可以寫後面的關卡';
  }
  prepOn(s: Stu, unit: string, stage: string) {
    const rows = (this.prepRows || []).filter(r => r.unit === unit && r.stage === stage);
    const r = rows.find(x => clsKey(x.cls) === clsKey(s.sceneCls || s.cls)) || rows.find(x => x.cls === '全部');
    return r?.mode === '練習中';
  }
  isCoopRole(role: string) { return splitList(this.cfg['共學確認角色'] || '組長').some(r => role.includes(r)); }
  isProxyRole(role: string) { return splitList(this.cfg['共學代理角色'] || '').some(r => role.includes(r)); }
  /** 今天（台灣日期）有登入過系統 */
  seenToday(key: string) {
    const t = this.rosterOfKey(key)?.last_seen;
    return !!t && taipeiDate(Date.parse(t)) === taipeiDate(this.now);
  }
  /** 能不能按「本組共學完成」：組長、準組長；他們今天都沒登入（缺席）時，助教也可以 */
  canCoop(m: { key: string; role: string }, members: { key: string; role: string }[]) {
    if (this.isCoopRole(m.role)) return true;
    return this.isProxyRole(m.role) && !members.some(x => x.key !== m.key && this.isCoopRole(x.role) && this.seenToday(x.key));
  }
  coopRule() {
    const proxy = this.cfg['共學代理角色'] || '';
    return '只有' + (this.cfg['共學確認角色'] || '組長') + '可以按「本組共學完成」' + (proxy ? '；他們今天都沒登入時，' + proxy + '也可以按' : '');
  }
  /** 第八節可以跳過待共學 */
  eighthSkip(s: Stu) { return s.scene === SCENE.EIGHTH && this.cfg['第八節可跳過待共學'] !== '否'; }
}

export { ST };
