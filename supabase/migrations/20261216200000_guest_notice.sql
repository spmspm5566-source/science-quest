-- 校外測試須知（2026-12-16）：第一次登入要同意；記下同意時間與須知版本
alter table guest_testers add column if not exists agreed_at timestamptz;
alter table guest_testers add column if not exists notice_version text not null default '';
