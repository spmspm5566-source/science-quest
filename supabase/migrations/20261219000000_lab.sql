-- 實驗評量系統（F:\實驗評量系統 的網頁，Edge Function `lab`）的資料表。
-- 和闖關系統共用 organizations／roster／org_members／guest_testers，只讀名單、不改它們。
-- 規則（docs/學生資料與登入.md 第六節）：一律 lab_ 前綴、每張表有 org_id、開 RLS、只 grant 給 service_role。
-- 學生一律用 student_key（＝roster.id）；照片本身存學校 Google 雲端硬碟（上傳中繼站），這裡只存檔案 id。

-- 實驗：步驟與題目（含正解）整包存在 steps（jsonb），學生端由 Edge Function 拿掉正解後才送出
create table if not exists lab_experiments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  owner_email text not null,
  title text not null,
  tag text not null default '',
  description text not null default '',
  status text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  open_from text not null default '',          -- 台灣時間 'YYYY-MM-DDTHH:mm'，空白＝不限
  open_to text not null default '',
  unlock_mode text not null default 'sequential' check (unlock_mode in ('sequential', 'free')),
  classes text[] not null default '{}',        -- 指派班級（roster.cls）
  steps jsonb not null default '[]',
  config jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lab_experiments_org on lab_experiments (org_id);

-- 作答：一位學生一個實驗一筆
create table if not exists lab_attempts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  exp_id uuid not null references lab_experiments(id) on delete cascade,
  student_key text not null,
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted')),
  done_steps text[] not null default '{}',
  answers jsonb not null default '{}',          -- { 題目id: 選項索引 }
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  total_score numeric,
  unique (exp_id, student_key)
);
create index if not exists lab_attempts_org on lab_attempts (org_id, student_key);

-- 照片上傳：學生某步驟的第 round 次
create table if not exists lab_uploads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  attempt_id uuid not null references lab_attempts(id) on delete cascade,
  step_id text not null,
  round int not null,
  files jsonb not null default '[]',            -- [{ id: 雲端硬碟檔案 id, mime }]
  uploaded_at timestamptz not null default now(),
  grading_mode text not null default 'manual',
  ai_result jsonb,
  teacher_result jsonb,
  final_result jsonb,
  grade_status text not null default 'pending' check (grade_status in ('pending', 'draft', 'published')),
  unique (attempt_id, step_id, round)
);
create index if not exists lab_uploads_org on lab_uploads (org_id, grade_status);

-- 上傳憑證：Edge Function 發給學生、中繼站驗證；用過就不能再用（防止重送）
create table if not exists lab_upload_tickets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  attempt_id uuid not null references lab_attempts(id) on delete cascade,
  step_id text not null,
  round int not null,
  replace_id uuid,                              -- 取代的那次上傳（老師還沒批改時換照片）
  count int not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

-- AI 設定（模型、每日上限、信心門檻）；金鑰不在這裡，是 Edge Function 的 secret ANTHROPIC_API_KEY
create table if not exists lab_settings (
  org_id uuid not null references organizations(id) on delete cascade,
  key text not null,
  value text not null default '',
  primary key (org_id, key)
);

-- AI 用量（每日一列，台灣日期）
create table if not exists lab_ai_usage (
  org_id uuid not null references organizations(id) on delete cascade,
  day text not null,
  calls int not null default 0,
  tokens_in bigint not null default 0,
  tokens_out bigint not null default 0,
  primary key (org_id, day)
);

-- 操作紀錄
create table if not exists lab_audit (
  id bigint generated always as identity primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  at timestamptz not null default now(),
  actor text not null default '',
  action text not null,
  target text not null default '',
  detail text not null default ''
);
create index if not exists lab_audit_org on lab_audit (org_id, at);

alter table lab_experiments enable row level security;
alter table lab_attempts enable row level security;
alter table lab_uploads enable row level security;
alter table lab_upload_tickets enable row level security;
alter table lab_settings enable row level security;
alter table lab_ai_usage enable row level security;
alter table lab_audit enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on lab_experiments, lab_attempts, lab_uploads, lab_upload_tickets, lab_settings, lab_ai_usage, lab_audit to service_role;
  end if;
end $$;
