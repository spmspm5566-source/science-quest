-- 學生今天有沒有登入：組長、準組長都缺席時，助教可以代按「本組共學完成」
alter table roster add column if not exists last_seen timestamptz;
