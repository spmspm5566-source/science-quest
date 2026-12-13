-- 大單元複習（2026-12-13 老師決定）：幾節合成一個大單元，3 關 R1 觀念總整理、R2 跨節混合、R3 整合題組。
-- R1、R2 引用成員單元的題目（執行時複製，題目 ID＝大單元~原題）；R3 是掛在大單元的整合題，可標多個觀念。

alter table units add column if not exists kind text not null default 'lesson'
  check (kind in ('lesson', 'review', 'mock', 'theme'));
alter table units add column if not exists subject text not null default '';

create table if not exists review_members (
  review text not null references units(code) on delete cascade,
  member text not null references units(code) on delete cascade,
  ord int not null default 0,
  primary key (review, member)
);
alter table review_members enable row level security;

alter table unit_stages drop constraint if exists unit_stages_stage_check;
alter table unit_stages add constraint unit_stages_stage_check check (stage in ('L1', 'L2', 'L3', 'L4', 'L5', 'R1', 'R2', 'R3'));
alter table questions drop constraint if exists questions_stage_check;
alter table questions add constraint questions_stage_check check (stage in ('L1', 'L2', 'L3', 'L4', 'L5', 'R1', 'R2', 'R3'));
alter table questions add column if not exists concepts text[] not null default '{}';

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on review_members to service_role;
  end if;
end $$;
