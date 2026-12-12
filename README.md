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
| 1 資料 | 建 Supabase 專案（東京）、匯入腳本、學生 API（登入身分、綁定、分組、開卷、看答案、交卷、共學、綜合複習、紀錄） | 程式完成，待上線 |
| 2 學生端 | 登入、綁定、分組、闖關地圖、作答（單選／數值／詞庫填空）、看答案／提示、交卷詳解、錯題加強、綜合複習、紀錄、本組共學、課堂練習彈窗 | 畫面完成（假資料模式測過），待接上線 API |
| 3 老師端 | API 完成（名單綁定分組、本節課、進度、題目分析、共學確認、組卷、練習開關、單元進度、段考日期、平時成績、光譜、課堂派題、出類題、設定、老師名單、升年級、畢業彙總）；畫面完成（講解畫面＋類題＋派題，老師可用學生身分測試）；講解手寫板待做 | 畫面完成 |
| 4 切換 | 新舊並行、搬舊作答紀錄 | 待做 |
| 5 規格新功能 | 拖拉分組、A4／B4 列印、疑義試題、皇家實驗室、AI 組卷 | 之後 |

## 指令

```
npm install
npm test          # 核心規則測試
npm run dev       # 本機預覽（連 Supabase，要有 .env.local）
npm run dev:mock  # 本機假資料模式：PGlite＋真實題庫跑同一份 API，不用部署（需要 ../系統/部署資料）
npm run build
python scripts/export_bank.py      # 舊版合併題庫 → 新版 JSON（輸出到專案外，不進 GitHub）
node scripts/check-sql.mjs         # 用 PGlite 檢查資料表 SQL
node scripts/import.ts --owner 老師email --images   # 匯入題庫、名單、圖片（先設 $env:SUPABASE_SECRET_KEY）
```

題目、圖片有版權：只放在 Supabase（私有），不放在這個 repo。

## API（supabase/functions/api）

| 檔案 | 內容 |
|---|---|
| `index.ts` | Edge Function 進入點：驗證登入、圖片短期網址 |
| `handler.ts` | 依 action 分派；測試直接呼叫 |
| `context.ts` | 設定、題庫快取、場合、分組、進度 |
| `student.ts` | 學生 API：init、bindLookup、bind、cancelBind、setGroup、start、review、reveal、submit、records、group、coopDone |
| `teacher.ts` | 老師 API（30 個）＋學生課堂練習 liveCheck、liveStart、liveSubmit；升年級 ensureSchoolYear 在每次請求檢查 |

`tests/api` 用 PGlite 套正式 migration、匯入真實題庫，跑完整闖關流程。圖片在 Storage 的名稱用 `imageKey()`（中文檔名轉 base64url）。

## 網頁（src）

| 檔案 | 內容 |
|---|---|
| `api.ts` | Google 登入（supabase-js 用到才載入）、呼叫 Edge Function `api`；老師測試學生身分（`as`）存在分頁 |
| `App.tsx` | 外框：登入 → init → 綁定／分組／學生畫面／老師後台（老師後台分開打包） |
| `ui.tsx` | 共用元件：按鈕、卡片、彈窗、確認框、提示、圖片放大 |
| `student/` | 闖關地圖、作答與結果、我的紀錄、本組共學、課堂練習（每 10 秒檢查） |
| `teacher/` | 闖關進度、題目分析（講解畫面、出類題、派題）、本節課、名單分組、組卷練習、平時成績、能力光譜、歷屆統計、設定 |

假資料模式（`scripts/mock-server.ts`）預先種好 303 班 1～5 號（已綁定分組、有作答紀錄、一位待共學）和一個未綁定帳號；登入畫面直接選帳號。不同瀏覽器分頁可以登入不同帳號（老師派題、學生接題）。Google 登入上線前要在 Supabase Auth 加上 GitHub Pages 網址為 Redirect URL。
