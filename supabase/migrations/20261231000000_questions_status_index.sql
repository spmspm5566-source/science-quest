-- 題庫有大量未發布（DRAFT）題，後端只讀 PUBLISHED：不加索引會掃整張表（2026-12-31 正式站已加）
create index if not exists questions_status_id_idx on questions(status,id);
