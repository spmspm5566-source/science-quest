-- 實驗評量：課前檢核（prelab）用的「實驗分組」。
-- 一位學生在一個實驗一列：自己選的組號（闖關系統本期沒有分組時）、老師改的組號、缺席、老師核可通過。
-- 組號空白＝沿用闖關系統本期「原班」分組（groups 表，只讀）。
create table if not exists lab_members (
  org_id uuid not null references organizations(id) on delete cascade,
  exp_id uuid not null references lab_experiments(id) on delete cascade,
  student_key text not null,                    -- roster.id
  group_no text not null default '',
  group_by text not null default '',            -- 'self'（學生自選）／'teacher'（老師改）
  absent boolean not null default false,        -- 老師標缺席：不算進整組是否通過
  approved_at timestamptz,                      -- 老師核可通過（學生端一樣只顯示「已通過」）
  approved_by text not null default '',
  updated_at timestamptz not null default now(),
  primary key (exp_id, student_key)
);
create index if not exists lab_members_org on lab_members (org_id);

alter table lab_members enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on lab_members to service_role;
  end if;
end $$;
