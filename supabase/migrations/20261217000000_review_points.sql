-- 大單元的「重點」（2026-12-17 老師定：子單元名稱照 735 輕鬆讀、麻辣地科）
-- [{"name": "溫度、溫度計與溫標", "members": ["8-0501"], "concepts": []}]；concepts 有填時，同一節可分到不同重點（例如 7-3 的潮汐）
alter table units add column if not exists points jsonb not null default '[]'::jsonb;
