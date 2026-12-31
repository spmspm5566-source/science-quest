-- 「單元開放」頁顯示每個單元有幾題可以出（老師 2026-12-31）。只給後端讀。
create or replace view unit_question_counts with (security_invoker = true) as
  select unit, count(*)::int as n from questions where status in ('PUBLISHED', 'DRAFT') and auto_paper group by unit;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on unit_question_counts from anon, authenticated; end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant select on unit_question_counts to service_role; end if;
end $$;
