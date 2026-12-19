# 自然科差異化闖關系統（新版）

國中自然科的平板自學闖關系統。舊版是 Google Apps Script＋試算表，新版改成：

| 部分 | 技術 |
|---|---|
| 網頁 | React＋TypeScript＋Tailwind，GitHub Pages |
| 資料 | Supabase（PostgreSQL，所有資料表開 RLS） |
| 計分、組卷 | Supabase Edge Function（伺服器端，答案不送到平板） |
| 規則核心 | `supabase/functions/_shared/core/`（前端、Edge Function、測試共用） |

## 進度

已上線：https://spmspm5566-source.github.io/science-quest/ （詳細進度見專案根目錄 `../PROGRESS.md`）

| 階段 | 內容 | 狀態 |
|---|---|---|
| 0 準備 | 專案骨架、資料表、計分與組卷規則改寫＋測試、題庫匯出 | 完成 |
| 1 資料 | Supabase 專案（東京）、匯入腳本、學生 API | 已上線 |
| 2 學生端 | 闖關地圖、作答（單選／數值／詞庫／背誦填空）、交卷詳解、錯題加強、綜合複習、紀錄、本組共學、課堂練習 | 已上線 |
| 3 老師端 | 進度、題目分析（講解、類題、派題）、本節課、名單分組、組卷、平時成績、光譜、歷屆統計、設定、答案疑義 | 已上線（講解手寫板待做） |
| 3+ 新增 | L0 背誦、大單元總複習 R1～R3、校外測試帳號、答案疑義（2026-12-17） | 已上線 |
| 4 切換 | 新舊並行、搬舊作答紀錄 | 待做 |
| 5 規格新功能 | 拖拉分組、A4／B4 列印、皇家實驗室、AI 組卷 | 之後 |

**學生資料表結構與登入方式**（新系統要共用學生名單、Google 登入時看這份）：[docs/學生資料與登入.md](docs/學生資料與登入.md)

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
npx supabase db push --linked --yes                 # 套用新的 migration
npx supabase functions deploy api --project-ref pgwpmbskbrjbibiuaqnd --use-api --yes   # 部署 API
npx supabase functions deploy lab --project-ref pgwpmbskbrjbibiuaqnd --use-api --yes   # 部署實驗評量 API
git push origin HEAD:main                           # 推網頁（GitHub Actions 自動部署）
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
| `disputes.ts` | 答案疑義：學生 dispute；老師 teacherDisputes、decideDispute（算對＝regrade 改答對、重新計分、及格即過關，可一併改同答案）；學生結果在 records.disputes |

`tests/api` 用 PGlite 套正式 migration、匯入真實題庫，跑完整闖關流程。圖片在 Storage 的名稱用 `imageKey()`（中文檔名轉 base64url）。

## 實驗評量 API（supabase/functions/lab）

實驗評量系統（網頁在 `F:\實驗評量系統\web`）共用這個 Supabase：讀 `roster`／`org_members`／`guest_testers`，只寫自己的 `lab_` 資料表（migration `20261219000000_lab.sql`）。找場域的規則抽到 `_shared/identity.ts`，`api` 和 `lab` 共用。

| 檔案 | 內容 |
|---|---|
| `index.ts` | 進入點：驗證登入、Claude API（官方 SDK）、照片中繼站 |
| `handler.ts` | 依 action 分派；老師可用 `as` 以學生身分測試 |
| `experiments.ts` | 實驗 CRUD、範本、學生作答、計分、學習分析 |
| `uploads.ts` | 照片上傳（簽章憑證＋中繼站收據）、批改、發佈 |
| `ai.ts` | AI 批改、試批、用量上限、AI 設定 |
| `relay.ts` | 和 Google 雲端硬碟中繼站（GAS）之間的 HMAC 簽章 |

照片存學校 Google 雲端硬碟，資料庫只記檔案 id。Edge Function secrets：

```
npx supabase secrets set ANTHROPIC_API_KEY=... LAB_RELAY_URL=https://script.google.com/macros/s/.../exec LAB_RELAY_SECRET=... --project-ref pgwpmbskbrjbibiuaqnd
```

測試：`npx vitest run tests/lab`（PGlite＋假中繼站＋假 AI）。

## 密室逃脫 API（supabase/functions/escape）

自然密室逃脫系統「城市大停電」（網頁在 `F:\自然密室逃脫系統`，純 HTML）共用這個 Supabase：讀 `roster`／`org_members`／`guest_testers` 和題庫 `questions`／`units`／`concepts`，只寫自己的 `escape_` 資料表（migration `20261220000000_escape.sql`）。題目關從題庫依單元＋能力層級抽題，伺服器判分，正解不送到平板。

| 檔案 | 內容 |
|---|---|
| `index.ts` | 進入點：驗證登入、題目圖片短期網址 |
| `handler.ts` | 依 action 分派（身分規則用 `_shared/identity.ts`） |
| `levels.ts` | 關卡庫（劇情、預設題目來源、碎片）、抽題、輸入制、計分 |
| `play.ts` | 學生：join、state、question、answer、hint、circuit |
| `teacher.ts` | 老師：catalog、listSessions、saveSession、setSessionStatus、deleteSession、resetTeam、progress |

```
npx supabase functions deploy escape --project-ref pgwpmbskbrjbibiuaqnd --use-api --yes
npx vitest run tests/escape
node scripts/escape-mock.ts F:/自然密室逃脫系統   # 本機假資料：http://localhost:5180/
```

## 網頁（src）

| 檔案 | 內容 |
|---|---|
| `api.ts` | Google 登入（supabase-js 用到才載入）、呼叫 Edge Function `api`；老師測試學生身分（`as`）存在分頁 |
| `App.tsx` | 外框：登入 → init → 綁定／分組／學生畫面／老師後台（老師後台分開打包） |
| `ui.tsx` | 共用元件：按鈕、卡片、彈窗、確認框、提示、圖片放大；手機鍵盤打開時隱藏底部作答列、格子捲到鍵盤上方（useKeyboardFit） |
| `student/` | 闖關地圖、作答與結果（錯題可「提出疑義」）、我的紀錄（含疑義結果）、本組共學、課堂練習（每 10 秒檢查） |
| `teacher/` | 闖關進度、題目分析（講解畫面、出類題、派題）、答案疑義、本節課、名單分組、組卷練習、平時成績、能力光譜、歷屆統計、設定 |

假資料模式（`scripts/mock-server.ts`）預先種好 303 班 1～5 號（已綁定分組、有作答紀錄、一位待共學）和一個未綁定帳號；登入畫面直接選帳號。不同瀏覽器分頁可以登入不同帳號（老師派題、學生接題）。Google 登入上線前要在 Supabase Auth 加上 GitHub Pages 網址為 Redirect URL。
