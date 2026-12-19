-- 自然密室逃脫系統「城市大停電」（F:\自然密室逃脫系統 的網頁，Edge Function `escape`）的資料表。
-- 和闖關系統共用 organizations／roster／org_members／guest_testers 與題庫 questions／units／concepts，只讀、不改。
-- 規則（docs/學生資料與登入.md 第六節）：一律 escape_ 前綴、每張表有 org_id、開 RLS、只 grant 給 service_role。
-- 題目與正解只在伺服器端；平板只拿到題目、打亂後的選項、短期圖片網址。

-- 場次：老師開一場，學生用場次代碼加入
create table if not exists escape_sessions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  code text not null,                          -- 場次代碼（學生輸入或掃 QR Code），例如 1219-901
  title text not null default '',
  cls text not null default '',                -- 班級（空白＝不限）
  owner_email text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  settings jsonb not null default '{}',        -- { minutes, penalty, cooldown, input, reason }
  levels jsonb not null default '[]',          -- [{ id, units, stages, n, fragment }]：關卡順序、題目來源、密碼碎片
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, code)
);

-- 隊伍：一場一組一筆（個人模式＝一人一隊）。進度、計時、計分都以伺服器這筆為準
create table if not exists escape_teams (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  session_id uuid not null references escape_sessions(id) on delete cascade,
  name text not null,                          -- 組別名稱（個人模式＝班級座號姓名）
  mode text not null default 'group' check (mode in ('group', 'solo')),
  cls text not null default '',
  members text[] not null default '{}',        -- 登入過這隊的 student_key（roster.id；老師測試＝T:email）
  status text not null default 'playing' check (status in ('playing', 'finish', 'timeout')),
  li int not null default 0,                   -- 目前關卡索引
  qi int not null default 0,                   -- 目前題目／任務索引
  score int not null default 0,
  frags text[] not null default '{}',          -- 已取得的密碼碎片
  ends_at timestamptz not null,                -- 結束時間（答錯扣時間＝往前移）
  questions jsonb not null default '{}',       -- { 關卡id: [題目id…] }：開始時抽好，之後固定
  perms jsonb not null default '{}',           -- { 題目id: [選項順序] }
  wrong jsonb not null default '{}',           -- { 題目或任務id: 答錯次數 }
  hinted text[] not null default '{}',         -- 看過提示的題目或任務id
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, name)
);
create index if not exists escape_teams_org on escape_teams (org_id, session_id);

-- 作答紀錄（取代 Apps Script 的 log 工作表）
create table if not exists escape_events (
  id bigint generated always as identity primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  session_id uuid not null references escape_sessions(id) on delete cascade,
  team_id uuid not null references escape_teams(id) on delete cascade,
  student_key text not null default '',
  at timestamptz not null default now(),
  event text not null check (event in ('start', 'attempt', 'hint', 'levelClear', 'finish', 'timeout')),
  level text not null default '',
  qid text not null default '',
  tag text not null default '',                -- 觀念名稱
  answer text not null default '',
  correct boolean,
  reason text not null default '',
  time_left int,
  score int
);
create index if not exists escape_events_session on escape_events (session_id, at);

alter table escape_sessions enable row level security;
alter table escape_teams enable row level security;
alter table escape_events enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on escape_sessions, escape_teams, escape_events to service_role;
    grant usage, select on sequence escape_events_id_seq to service_role;
  end if;
end $$;
