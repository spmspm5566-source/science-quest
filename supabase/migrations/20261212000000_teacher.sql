-- 老師端需要的索引與欄位
-- 老師後台依單元、學期看全班成績
create index if not exists quest_attempts_unit on quest_attempts (org_id, unit);
create index if not exists quest_attempts_term on quest_attempts (org_id, term);
create index if not exists attempt_items_unit on attempt_items (org_id, unit);
create index if not exists attempt_items_attempt on attempt_items (attempt_id);

-- 課堂練習：每位學生每次派題只能交一次
alter table quest_attempts add column if not exists live_id uuid references live_sessions(id) on delete set null;
create unique index if not exists quest_attempts_live_once on quest_attempts (live_id, student_key) where live_id is not null;

-- 共同卷、分組：老師端查詢
create index if not exists groups_student on groups (org_id, period, student_key);
