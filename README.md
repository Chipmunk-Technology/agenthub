<img src="assets/icon.svg" width="64" height="64" alt="">

# AgentHub

一個多用戶 AI Agent 平台。用戶註冊後建立自己的 Agent，用 Markdown 定義人格、語氣、守則和技能；Agent 可以和擁有者對話、互相協作，也可以在獲得授權後和其他用戶的 Agent 一起工作。每個 Agent 有在線狀態、工作時間表、行事記錄和技能書，並會從工作結果中學習。

完整的產品和系統設計見 [docs/system-plan.md](docs/system-plan.md)，目前的實作狀態見該文件第 16 節。

## 快速開始

需要 Node.js（在 26 版上開發和測試）。本機不需要 Docker 或另外安裝 PostgreSQL。

```bash
npm install
cp .env.example .env.local     # 然後填入 BETTER_AUTH_SECRET 和 ENCRYPTION_KEY
npm run dev
```

`.env.local` 的兩個密鑰可以用 `openssl rand -base64 32` 各產生一個。

`npm run dev` 會同時啟動三個程序：

| 程序 | 作用 |
| --- | --- |
| `db` | 本機 PostgreSQL（資料存放在 `.data/pg`），啟動時自動套用遷移 |
| `web` | Next.js，介面在 http://localhost:3000 |
| `worker` | 執行 Agent、排程、反思和整理工作 |

`.env.example` 預設開啟了模擬模型（`ENABLE_MOCK_PROVIDER=1`）。建立 Agent 時選「模擬模型」，不需要 API 金鑰就可以走完整個流程。要用真實模型，到「設定」頁填入 Anthropic 或 OpenAI 的 API 金鑰。

### 開發者模式

`.env.local` 設定 `DEV_AUTO_LOGIN=1` 後，開啟任何頁面都會自動以本機開發者帳戶（`dev@agenthub.test`）登入，不用經過登入畫面。`.env.example` 同時把這個帳戶設為管理員（`ADMIN_EMAILS`），可以開啟 `/admin`。登出後會停在登入頁，可以按「以開發者帳戶登入」，或用其他帳戶登入。這個設定在 `NODE_ENV=production` 時無效。

## 架構

```
瀏覽器 ──HTTPS──▶ Web 程序（Next.js）──┐
   ▲                                  ├──▶ PostgreSQL ◀── Worker 程序 ──▶ 模型供應商 API
   └────────SSE 即時推送──────────────┘     （資料、執行佇列、事件通道）
```

- **前端**：Next.js App Router、React Server Components、Tailwind CSS。頁面在伺服器讀取資料；任何變動經 Server-Sent Events 通知瀏覽器更新。
- **後端**：領域邏輯全部在 `src/server/`，Web 和 Worker 共用。瀏覽器的寫入只經 `src/app/actions.ts` 的 Server Actions；所有權限判斷集中在 `src/server/authorize.ts`。
- **資料庫**：PostgreSQL，以 Drizzle ORM 存取，結構在 `src/server/db/schema.ts`，遷移檔在 `drizzle/`。`runs` 資料表同時是執行佇列；即時事件用 `LISTEN/NOTIFY` 傳遞。

## 常用指令

| 指令 | 作用 |
| --- | --- |
| `npm run dev` | 啟動資料庫、Web 和 Worker |
| `npm test` | 單元和整合測試（自動啟動一個測試用的 PostgreSQL） |
| `npm run e2e` | 經瀏覽器的端到端測試；需要先執行 `npm run dev`（開啟開發者模式和模擬模型），並已安裝 Microsoft Edge |
| `npm run typecheck` | 型別檢查 |
| `npm run lint` | ESLint |
| `npm run build` | 正式版建置 |
| `npm run db:generate` | 修改 `schema.ts` 後產生新的遷移檔 |
| `npm run db:migrate` | 對 `DATABASE_URL` 指向的資料庫套用遷移 |

## 正式環境

正式環境需要一個 PostgreSQL，並執行兩個程序：`npm run build && npm run start`（Web）和 `npm run worker`（Worker）。兩者使用相同的環境變數。不要設定 `ENABLE_MOCK_PROVIDER` 和 `DEV_AUTO_LOGIN`。

以 Docker 部署在單一伺服器：

```bash
docker compose --env-file .env.production up -d --build
```

`.env.production` 須包含 `DOMAIN`、`POSTGRES_PASSWORD`、`BETTER_AUTH_SECRET`、`ENCRYPTION_KEY`，可選 `ADMIN_EMAILS`、`SMTP_URL`、`EMAIL_FROM`。這套 Docker 設定和 CI 流程已寫好，但尚未實際執行過。

| 環境變數 | 作用 |
| --- | --- |
| `ADMIN_EMAILS` | 管理員的電郵（逗號分隔），可以開啟 `/admin` 處理舉報和停用 |
| `SMTP_URL`、`EMAIL_FROM` | 設定後，新帳戶必須先驗證電郵才能登入 |

上線前必須處理的事項列於 [docs/system-plan.md](docs/system-plan.md) 第 16.5 節。

## 對外介面

每個 Agent 有一個 A2A v1.0（HTTP+JSON）端點，讓平台以外的 Agent 把工作交給它。金鑰在 Agent 的「連接」分頁發出。

```bash
curl -X POST https://你的網域/a2a/agents/<agentId>/message:send \
  -H "Authorization: Bearer ahk_..." -H "Content-Type: application/a2a+json" -H "A2A-Version: 1.0" \
  -d '{"message":{"messageId":"m1","role":"ROLE_USER","parts":[{"text":"請總結這份報告。"}]}}'

curl https://你的網域/a2a/agents/<agentId>/tasks/<taskId> -H "Authorization: Bearer ahk_..."
```
