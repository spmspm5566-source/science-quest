-- 新建立的 Supabase 專案不再自動把 public 資料表的權限給 service_role，
-- Edge Function 與匯入腳本（都用 secret key）會出現 permission denied。
-- 這裡只開給 service_role；anon / authenticated 仍然不能直接讀寫（資料只透過 Edge Function）。
-- （本機測試的 PGlite 沒有 service_role，就略過。）
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant all on all tables in schema public to service_role;
    grant all on all sequences in schema public to service_role;
    grant all on all functions in schema public to service_role;
    alter default privileges in schema public grant all on tables to service_role;
    alter default privileges in schema public grant all on sequences to service_role;
    alter default privileges in schema public grant all on functions to service_role;
  end if;
end $$;
