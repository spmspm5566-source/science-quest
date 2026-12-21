-- 府城科學趣：每隊選一個台南在地角色（地圖上代表這隊）。空字串＝還沒選
alter table escape_teams add column if not exists avatar text not null default '';
