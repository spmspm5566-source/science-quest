-- 答案疑義（2026-12-17 老師決定）：學生交卷後看到錯題詳解，認為答案有問題或自己的寫法也可以接受，
-- 可以按「提出疑義」；老師審視後決定「算對」（這題改成答對、重新計分）或「維持原判」。
create table if not exists answer_disputes (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  at timestamptz not null default now(),
  student_key text not null,
  name text not null default '',
  cls text not null default '',
  seat text not null default '',
  attempt_id uuid not null,
  question_id text not null,
  unit text not null,
  stage text not null,
  stem text not null default '',             -- 題目（填空題是空著那一格的句子）
  given text not null default '',            -- 學生的答案（顯示用文字）
  right_answer text not null default '',     -- 當時顯示的正確答案
  reason text not null default '',           -- 學生的理由
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  reply text not null default '',            -- 老師的說明
  decided_at timestamptz,
  decided_by text not null default '',
  regraded int not null default 0,           -- 這次決定改成答對的作答題數（含同答案的其他學生）
  unique (attempt_id, question_id)
);
create index if not exists answer_disputes_org_status on answer_disputes (org_id, status, at);
create index if not exists answer_disputes_student on answer_disputes (org_id, student_key, at);
alter table answer_disputes enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on answer_disputes to service_role;
  end if;
end $$;
