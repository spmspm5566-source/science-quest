// 答案疑義（2026-12-17 老師決定）：學生交卷後對錯題「提出疑義」，老師審視後決定「算對」或「維持原判」。
// 算對＝這題改成答對、這次作答重新計分；如果因此及格、而且這次是這一關最新的正式作答，過關狀態跟著更新。
// 老師可以選「同樣答案的其他作答也一併算對」（答案本身有誤、或某種寫法應該接受時）。
import type { Row } from '../_shared/db.ts';
import { type Kind, type Stage, type Status, clozePlain, clozeStem, isPractice, nextStatus } from '../_shared/core/index.ts';
import { type Req, SCENE, fail } from './context.ts';
import { type Me, requireStudent } from './student.ts';
import { requireTeacher } from './teacher.ts';

const REASON_MAX = 300;
const STATUS_LABEL: Record<string, string> = { pending: '老師審核中', accepted: '老師判定算對', rejected: '老師維持原判' };

function stemOf(req: Req, qid: string): string {
  const q = req.bank.byId[qid];
  if (!q) return '';
  try { return q.form === 'cloze' ? clozeStem(q) : q.stem; } catch { return q.stem; }
}

// ---------- 學生 ----------
/** 學生對某次作答的某一題提出疑義（只能對自己答錯、沒看答案／提示的題目；同一題只能提一次） */
export async function dispute(req: Req, me: Me, a: Row) {
  const s = requireStudent(me, true);
  const attemptId = String(a.attemptId || ''), qid = String(a.qid || '');
  const reason = String(a.reason || '').trim().slice(0, REASON_MAX);
  if (!reason) fail('請寫下你認為答案可以接受的理由');
  const [item] = await req.db.select('attempt_items', { org_id: req.orgId, student_key: s.key, attempt_id: attemptId, question_id: qid });
  if (!item) fail('找不到這題的作答紀錄');
  if (item.is_correct) fail('這題已經算對了');
  if (item.peeked) fail('看過答案或提示的題目不計分，不能提出疑義');
  if (!String(item.given || '').trim()) fail('沒有作答的題目不能提出疑義');
  const [old] = await req.db.select('answer_disputes', { org_id: req.orgId, attempt_id: attemptId, question_id: qid });
  if (old) fail('這題已經提出過疑義（' + STATUS_LABEL[old.status as string] + '）');
  const [att] = await req.db.select('quest_attempts', { org_id: req.orgId, id: attemptId }, { columns: 'unit,stage' });
  await req.needQuestions([qid]);
  const stem = stemOf(req, qid) || String(a.stem || '').slice(0, 500);
  await req.db.insert('answer_disputes', [{
    id: crypto.randomUUID(), org_id: req.orgId, at: req.iso, student_key: s.key, name: s.name, cls: s.cls, seat: s.seat,
    attempt_id: attemptId, question_id: qid, unit: String(att?.unit || item.unit), stage: String(att?.stage || item.stage),
    stem, given: String(item.given || ''), right_answer: String(a.rightAnswer || item.correct_answer || '').slice(0, 200), reason,
  }]);
  return { ok: true, message: '已送出疑義，老師審核後會在「我的紀錄」顯示結果。' };
}

/** 學生自己的疑義（我的紀錄顯示） */
export async function myDisputes(req: Req, s: { key: string }) {
  const rows = await req.db.select('answer_disputes', { org_id: req.orgId, student_key: s.key }, { order: [['at', 'desc']], limit: 50 });
  return rows.map(r => ({
    id: r.id, at: r.at, attemptId: r.attempt_id, qid: r.question_id, unitName: req.unitName(String(r.unit)), stage: r.stage, stem: r.stem,
    given: r.given, rightAnswer: r.right_answer, reason: r.reason, status: r.status, statusLabel: STATUS_LABEL[r.status as string], reply: r.reply,
  }));
}

// ---------- 老師 ----------
/** 疑義清單：待審在前；status＝pending／done／all */
export async function teacherDisputes(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const want = String(a.status || 'pending');
  const rows = await req.db.select('answer_disputes', want === 'pending' ? { org_id: req.orgId, status: 'pending' } : { org_id: req.orgId },
    { order: [['at', 'desc']], limit: 300 });
  const list = want === 'done' ? rows.filter(r => r.status !== 'pending') : rows;
  // 同一題、同樣答案的其他錯誤作答有幾筆（算對時可以一併處理）
  const same: Record<string, number> = {};
  for (const r of list.filter(x => x.status === 'pending')) {
    const xs = await req.db.select('attempt_items', { org_id: req.orgId, question_id: r.question_id, given: r.given, is_correct: false }, { columns: 'attempt_id,peeked' });
    same[r.id as string] = xs.filter(x => !x.peeked && x.attempt_id !== r.attempt_id).length;
  }
  // 待審的題目如果在已關閉的單元，補讀題目才看得到詳解
  await req.needQuestions(list.filter(x => x.status === 'pending').map(x => String(x.question_id)));
  const pending = want === 'pending' ? list.length : (await req.db.select('answer_disputes', { org_id: req.orgId, status: 'pending' }, { columns: 'id' })).length;
  return {
    pending,
    list: list.map(r => {
      const q = req.bank.byId[String(r.question_id)];
      return {
        id: r.id, at: r.at, who: `${r.cls}-${r.seat} ${r.name}`, unitName: req.unitName(String(r.unit)), stage: r.stage, qid: r.question_id,
        stem: r.stem, given: r.given, rightAnswer: r.right_answer, reason: r.reason, status: r.status, statusLabel: STATUS_LABEL[r.status as string],
        reply: r.reply, decidedBy: r.decided_by, decidedAt: r.decided_at, regraded: r.regraded, sameCount: same[r.id as string] || 0,
        explanation: clozePlain(q?.explanation || ''),
      };
    }),
  };
}

/** 老師審定：accept＝算對（all＝同答案的其他作答也一併算對）；否則維持原判。reply＝給學生的說明 */
export async function decideDispute(req: Req, me: Me, a: Row) {
  requireTeacher(me);
  const [d] = await req.db.select('answer_disputes', { org_id: req.orgId, id: String(a.id || '') });
  if (!d) fail('找不到這筆疑義');
  if (d.status !== 'pending') fail('這筆疑義已經審過了（' + STATUS_LABEL[d.status as string] + '）');
  const accept = !!a.accept, reply = String(a.reply || '').trim().slice(0, REASON_MAX);
  let regraded = 0;
  if (accept) {
    const targets = [String(d.attempt_id)];
    if (a.all) {
      const xs = await req.db.select('attempt_items', { org_id: req.orgId, question_id: d.question_id, given: d.given, is_correct: false }, { columns: 'attempt_id,peeked' });
      xs.forEach(x => { if (!x.peeked && !targets.includes(String(x.attempt_id))) targets.push(String(x.attempt_id)); });
    }
    for (const t of targets) if (await regrade(req, t, String(d.question_id))) regraded++;
  }
  // 同一題同答案、還在待審的其他疑義一起結案（算對時才一起；維持原判只結這一筆）
  const close = accept && a.all
    ? (await req.db.select('answer_disputes', { org_id: req.orgId, question_id: d.question_id, given: d.given, status: 'pending' })).map(x => String(x.id))
    : [String(d.id)];
  for (const id of close) {
    await req.db.update('answer_disputes', { org_id: req.orgId, id }, {
      status: accept ? 'accepted' : 'rejected', reply, decided_at: req.iso, decided_by: me.teacherName || me.email, regraded: id === d.id ? regraded : 0,
    });
  }
  return { ok: true, regraded, closed: close.length };
}

/**
 * 把某次作答的某一題改成答對並重新計分。回傳是否真的改了（已經對、看過答案的不改）。
 * 及格與否跟著分數重算；這次是這一關最新的正式作答、而且狀態還停在這次交卷後的狀態時，才更新過關狀態。
 */
export async function regrade(req: Req, attemptId: string, qid: string): Promise<boolean> {
  const [item] = await req.db.select('attempt_items', { org_id: req.orgId, attempt_id: attemptId, question_id: qid });
  if (!item || item.is_correct || item.peeked) return false;
  const [att] = await req.db.select('quest_attempts', { org_id: req.orgId, id: attemptId });
  if (!att) return false;
  await req.db.update('attempt_items', { org_id: req.orgId, id: item.id }, { is_correct: true, misconception: '' });
  const kind = att.kind as Kind, unit = String(att.unit), stage = String(att.stage);
  await req.needMeta([unit]);   // 單元已關閉也能改判
  const total = Number(att.total), correct = Math.min(total, Number(att.correct) + 1);
  const score = total ? Math.round(correct / total * 100) : 0;
  const passed = kind === 'review' ? !!att.passed : score >= req.passScore(unit, stage);
  const patch: Row = { correct, score, passed };
  const low = score < req.coopBelow, wasLow = Number(att.score) < req.coopBelow;   // 改分後不再低於共學門檻，也要重算狀態
  if (!att.passed && (passed || (wasLow && !low)) && !isPractice(kind) && kind !== 'review') {
    const key = String(att.student_key);
    const mine = (await req.db.select('quest_attempts', { org_id: req.orgId, student_key: key, unit, stage }, { columns: 'id,kind,at,passed' }))
      .filter(x => !isPractice(x.kind as Kind)).sort((x, y) => String(x.at).localeCompare(String(y.at)));
    await req.progressOf([key]);
    const current = req.statusMap(key, unit)[stage as Stage];
    if (mine.at(-1)?.id === attemptId && current === att.status_after) {
      const next = nextStatus({ kind, passed, mode: att.mode, priorFails: mine.filter(x => x.id !== attemptId && !x.passed).length, low, eighth: att.scene === SCENE.EIGHTH, current, stage }) as Status;
      if (next && next !== current) { await req.setStatus(key, unit, stage, next); patch.status_after = next; }
    }
  }
  await req.db.update('quest_attempts', { org_id: req.orgId, id: attemptId }, patch);
  return true;
}

