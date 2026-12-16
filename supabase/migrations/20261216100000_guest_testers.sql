-- 校外測試帳號（2026-12-16 老師決定）：不是學校網域的 Google 帳號（例如 gmail），
-- 系統管理者加進這份名單後可以登入，但只能綁定名單備註有「測試」的座號（測試班 399）。
create table if not exists guest_testers (
  email text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null default '',
  added_at timestamptz not null default now(),
  added_by text not null default ''
);
alter table guest_testers enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on guest_testers to service_role;
  end if;
end $$;
