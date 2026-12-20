-- 課堂即時監看（2026-12-20 老師訪談定案，規格 docs/課堂即時監看.md）
-- 老師按「開始監看」建一場；「結束監看」時把摘要存在 summary（課堂紀錄）。

create table monitor_sessions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  view text not null,                      -- 檢視範圍：原班|303、第八節|303、菁英班|二菁、暑期輔導|暑期201
  label text not null default '',          -- 顯示用班級名稱
  unit text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_by text not null default '',
  pause jsonb,                             -- 全班停筆看這題：{ qid, at }；null＝沒有停筆
  summary jsonb                            -- 結束時的課堂紀錄
);
create index on monitor_sessions (org_id, ended_at);

-- 學生按「🙋 我需要幫忙」
create table help_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  monitor_id uuid not null references monitor_sessions(id) on delete cascade,
  student_key text not null,
  unit text not null default '',
  stage text not null default '',
  at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text not null default ''     -- 老師（姓名）或同組組長、助教的姓名；學生自己取消＝「自己取消」
);
create index on help_requests (org_id, monitor_id);

-- 作答中進度（只回報寫到第幾題，不含答案）、最後一次回報時間（判斷卡住、離線）
alter table active_attempts add column answered int not null default 0;
alter table active_attempts add column answered_at timestamptz;
alter table active_attempts add column seen_at timestamptz;

-- 作答花了多久（開卷到交卷的秒數；判斷交卷太快疑似亂猜）
alter table quest_attempts add column duration_s int;

alter table monitor_sessions enable row level security;
alter table help_requests enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on monitor_sessions, help_requests to service_role;
  end if;
end $$;
