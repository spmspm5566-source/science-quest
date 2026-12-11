-- 自然科差異化闖關系統（新版）資料表
-- 對應舊版 Google 試算表各工作表；多場域（學校／補習班／居家）共用一套結構，每張表都有 org_id。
-- 安全原則：所有資料表開 RLS 且不給 anon／authenticated 直接讀寫，
-- 學生與老師的操作全部經過 Edge Function（伺服器端驗證身分、計分），題目答案不會送到瀏覽器。


-- ---------- 場域與身分 ----------
create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'SCHOOL' check (kind in ('SCHOOL', 'CRAM_SCHOOL', 'PERSONAL_HOME')),
  email_domain text,                       -- 學校網域（例如 asjh.tn.edu.tw），登入時自動對應
  created_at timestamptz not null default now()
);

create table user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null default '',
  created_at timestamptz not null default now()
);

-- 老師、管理者（原「老師」工作表）；學生的身分在 roster
create table org_members (
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  email text not null,                     -- 還沒登入過的老師先用 email 對應
  name text not null default '',
  role text not null default 'teacher' check (role in ('owner', 'teacher')),
  primary key (org_id, email)
);

-- 設定（原「設定」工作表：每卷題數、及格分數、段考日期…）
create table settings (
  org_id uuid not null references organizations(id) on delete cascade,
  key text not null,
  value text not null default '',
  description text not null default '',
  primary key (org_id, key)
);

-- ---------- 名單與分組 ----------
-- 原「名單」＋「畢業生」：graduated 有值＝已畢業（不能登入）
create table roster (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  cls text not null,                       -- 班級 202、301
  seat text not null,
  name text not null,
  user_id uuid references auth.users(id) on delete set null,
  email text,                              -- 已綁定的帳號
  pending_email text,                      -- 學生申請綁定、等老師確認
  pending_at timestamptz,
  elite_class text not null default '',    -- 一菁／二菁／三菁
  elite_seat text not null default '',
  eighth boolean not null default false,   -- 第八節
  note text not null default '',           -- 自學、中輟、僅菁英班
  pre_group text not null default '',      -- 老師預排組別
  pre_role text not null default '',
  summer_class text not null default '',
  summer_seat text not null default '',
  graduated text not null default '',      -- 例如「116/6畢業303班」
  summarized text not null default '',     -- 已彙總作答統計的時間
  unique (org_id, cls, seat, graduated)
);
create index on roster (org_id, email);
create index on roster (org_id, pending_email);

-- 原「分組紀錄」
create table groups (
  id bigint generated always as identity primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  period text not null,                    -- 分組期間
  scene text not null,                     -- 原班、菁英班、暑期輔導
  cls text not null,
  student_key text not null,               -- roster.id，暑期身分加「#summer」
  group_no text not null,
  role text not null,
  at timestamptz not null default now()
);
create index on groups (org_id, period, scene, cls);

-- 原「本節課」：老師切換第八節、菁英班上課中
create table class_slots (
  org_id uuid not null references organizations(id) on delete cascade,
  cls text not null,
  slot text not null,
  updated_at timestamptz not null default now(),
  updated_by text not null default '',
  primary key (org_id, cls)
);

-- 原「單元進度」：某班某單元已上完（在家可寫到知識應用以後）
create table unit_done (
  org_id uuid not null references organizations(id) on delete cascade,
  cls text not null,                       -- 可填「全部」
  unit text not null,
  done boolean not null,
  updated_at timestamptz not null default now(),
  updated_by text not null default '',
  primary key (org_id, cls, unit)
);

-- 原「練習開關」：練習中／挑戰中
create table prep_modes (
  org_id uuid not null references organizations(id) on delete cascade,
  cls text not null,
  unit text not null,
  stage text not null,
  mode text not null check (mode in ('練習中', '挑戰中')),
  updated_at timestamptz not null default now(),
  updated_by text not null default '',
  primary key (org_id, cls, unit, stage)
);

-- ---------- 題庫（全平台共用，org_id 空白＝共用題庫） ----------
create table units (
  code text primary key,                   -- 0401、8-0501
  name text not null,                      -- 4-1靜電現象（作答紀錄靠它對應舊資料）
  display_name text not null default '',
  grade int not null default 3,
  ord int not null default 0
);

create table unit_stages (
  org_id uuid references organizations(id) on delete cascade,  -- null＝預設
  unit text not null references units(code) on delete cascade,
  stage text not null check (stage in ('L1', 'L2', 'L3', 'L4', 'L5')),
  ord int not null,
  pass_score int,
  per_paper int,
  open boolean not null default true
);
create unique index on unit_stages (coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid), unit, stage);

create table concepts (
  code text primary key,                   -- 0402-C01
  unit text not null,
  name text not null,
  figures text[] not null default '{}'     -- 觀念圖解（Storage 路徑）
);

create table misconceptions (
  code text primary key,                   -- M01
  name text not null,
  student_idea text not null default '',
  correct_idea text not null default ''
);

create table questions (
  id text primary key,                     -- 0402-011、0402H-128-2
  unit text not null references units(code),
  stage text not null check (stage in ('L1', 'L2', 'L3', 'L4', 'L5')),  -- 題庫原本的關卡（實驗關在執行時判斷）
  form text not null check (form in ('single', 'numeric', 'word_bank', 'short')),
  types text[] not null default '{}',
  concept text not null default '',
  stem text not null default '',
  stem_images text[] not null default '{}',
  group_id text not null default '',
  group_text text not null default '',
  group_images text[] not null default '{}',
  options jsonb not null default '[]',     -- [{text, images, misconception}]
  answer text not null default '',
  tolerance double precision not null default 0,
  explanation text not null default '',
  explanation_images text[] not null default '{}',
  explanation_source text not null default '',
  dup_group text not null default '',
  auto_paper boolean not null default true,
  difficulty text not null default '',
  source_type text not null default '',
  source_name text not null default '',
  year text not null default '',
  adapted boolean not null default false,
  note text not null default '',
  status text not null default 'PUBLISHED' check (status in ('DRAFT', 'PUBLISHED', 'RETIRED')),
  updated_at timestamptz not null default now()
);
create index on questions (unit, stage);

create table question_templates (
  id text primary key,
  unit text not null,
  concept text not null,
  type text not null check (type in ('乘積', '加總', '庫侖')),
  context text not null default '',
  constant double precision not null default 1,
  vars jsonb not null default '[]',        -- [{name, unit, vals}]
  formula_note text not null default '',
  open boolean not null default true
);

-- ---------- 組卷與作答 ----------
-- 原「組卷」：每關一份全班共同卷（A 卷）
create table common_papers (
  org_id uuid not null references organizations(id) on delete cascade,
  unit text not null,
  stage text not null,
  question_ids text[] not null,
  created_at timestamptz not null default now(),
  created_by text not null default '',
  primary key (org_id, unit, stage)
);

-- 原「進行中」：作答到一半的卷（每人每關最多一份）
create table active_attempts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  student_key text not null,
  unit text not null,
  stage text not null,
  attempt_no int not null,
  kind text not null check (kind in ('A', 'personal', 'practice', 'wrong', 'review', 'live', 'prep')),
  question_ids text[] not null,
  option_orders jsonb not null default '{}',   -- 單選＝選項順序、詞庫＝詞卡
  revealed text[] not null default '{}',       -- 看答案／看提示的題目
  generated jsonb not null default '{}',       -- 類題範本產生的題目
  created_at timestamptz not null default now(),
  unique (org_id, student_key, unit, stage)
);

-- 原「作答紀錄」
create table quest_attempts (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  at timestamptz not null default now(),
  student_key text not null,
  roster_id uuid references roster(id) on delete set null,
  name text not null default '',
  group_no text not null default '',
  seat text not null default '',
  unit text not null,
  stage text not null,
  attempt_no int not null,
  kind text not null,
  total int not null,
  correct int not null,
  revealed int not null default 0,
  score int not null,
  passed boolean not null,
  mode text not null,
  helper text not null default '',
  status_after text not null default '',
  scene text not null,
  scene_class text not null default '',    -- 班別（菁英班名稱、暑期班）
  cls text not null default '',
  term text not null
);
create index on quest_attempts (org_id, student_key, unit, stage);
create index on quest_attempts (org_id, at);

-- 原「作答明細」
create table attempt_items (
  id bigint generated always as identity primary key,
  attempt_id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  at timestamptz not null default now(),
  student_key text not null,
  unit text not null,
  stage text not null,
  question_id text not null,
  concept text not null default '',
  given text not null default '',
  correct_answer text not null default '',
  is_correct boolean not null,
  peeked boolean not null default false,
  misconception text not null default ''
);
create index on attempt_items (org_id, student_key, unit, stage, id);
create index on attempt_items (org_id, question_id);

-- 原「進度」
create table progress (
  org_id uuid not null references organizations(id) on delete cascade,
  student_key text not null,
  unit text not null,
  stage text not null,
  status text not null,
  updated_at timestamptz not null default now(),
  primary key (org_id, student_key, unit, stage)
);

-- 原「共學紀錄」
create table coop_logs (
  id bigint generated always as identity primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  at timestamptz not null default now(),
  group_key text not null,
  unit text not null,
  stage text not null,
  confirmer_key text not null default '',
  confirmer_name text not null default '',
  unlocked int not null default 0,
  unlocked_names text not null default '',
  scene text not null default '',
  scene_class text not null default ''
);

-- 原「課堂練習」：老師講解時派題到平板
create table live_sessions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  at timestamptz not null default now(),
  unit text not null,
  orig_question_id text not null default '',
  question_id text not null default '',
  custom jsonb,
  target text not null,
  status text not null default '進行中',
  created_by text not null default ''
);

-- 原「歷屆題目統計」：畢業生作答彙總（不留個人紀錄）
create table history_stats (
  id bigint generated always as identity primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  grad_year int not null,
  question_id text not null,
  unit text not null default '',
  stage text not null default '',
  concept text not null default '',
  answered int not null default 0,
  wrong int not null default 0,
  peeked int not null default 0,
  option_dist jsonb not null default '{}',
  misconception_dist jsonb not null default '{}',
  at timestamptz not null default now()
);

-- ---------- 安全：全部開 RLS，不開放直接讀寫（Edge Function 用 service role） ----------
do $$
declare t text;
begin
  foreach t in array array['organizations','user_profiles','org_members','settings','roster','groups','class_slots','unit_done',
    'prep_modes','units','unit_stages','concepts','misconceptions','questions','question_templates','common_papers',
    'active_attempts','quest_attempts','attempt_items','progress','coop_logs','live_sessions','history_stats']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- 使用者可以讀自己的基本資料
create policy "read own profile" on user_profiles for select using (auth.uid() = id);

-- 題目圖片放私有 bucket，由 Edge Function 產生短期網址
insert into storage.buckets (id, name, public) values ('question-images', 'question-images', false)
on conflict (id) do nothing;
