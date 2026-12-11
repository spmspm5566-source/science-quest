# 自然科差異化闖關系統（新版）

國中自然科的平板自學闖關系統。舊版是 Google Apps Script＋試算表，新版改成：

| 部分 | 技術 |
|---|---|
| 網頁 | React＋TypeScript＋Tailwind，GitHub Pages |
| 資料 | Supabase（PostgreSQL，所有資料表開 RLS） |
| 計分、組卷 | Supabase Edge Function（伺服器端，答案不送到平板） |
| 規則核心 | `supabase/functions/_shared/core/`（前端、Edge Function、測試共用） |

## 進度

| 階段 | 內容 | 狀態 |
|---|---|---|
| 0 準備 | 專案骨架、資料表、計分與組卷規則改寫＋測試、題庫匯出 | 完成 |
| 1 資料 | 建 Supabase 專案、匯入題庫與圖片、學校帳號登入 | 待做 |
| 2 學生端 | 登入、闖關地圖、作答、詳解提示、共學、錯題加強、綜合複習 | 待做 |
| 3 老師端 | 名單分組、進度、光譜、平時成績、組卷、課堂派題、講解手寫板、設定 | 待做 |
| 4 切換 | 新舊並行、搬舊作答紀錄 | 待做 |
| 5 規格新功能 | 拖拉分組、A4／B4 列印、疑義試題、皇家實驗室、AI 組卷 | 之後 |

## 指令

```
npm install
npm test          # 核心規則測試
npm run dev       # 本機預覽
npm run build
python scripts/export_bank.py      # 舊版合併題庫 → 新版 JSON（輸出到專案外，不進 GitHub）
node scripts/check-sql.mjs         # 用 PGlite 檢查資料表 SQL
```

題目、圖片有版權：只放在 Supabase（私有），不放在這個 repo。
