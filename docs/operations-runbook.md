# AgentHub 營運手冊

| 項目 | 內容 |
| --- | --- |
| 版本 | 1.0（2026-12-02） |
| 狀態 | 其中標示「未執行」的步驟，是在沒有 Docker 的機器上寫成的，**第一次實際執行就是第一次測試** |

## 1. 啟動正式環境

```
docker compose --env-file .env.production up -d --build
```

`.env.production` 必填：`DOMAIN`、`POSTGRES_PASSWORD`、`BETTER_AUTH_SECRET`、`ENCRYPTION_KEY`。選填項目見 `docker-compose.yml` 開頭和 `.env.example`。不得設定 `ENABLE_MOCK_PROVIDER` 或 `DEV_AUTO_LOGIN`。

`web` 容器有健康檢查（`/api/health`）：資料庫連不上，或「已到時間的排隊工作超過 5 分鐘沒人處理」（即 worker 停了），就回報 unhealthy。

## 2. 監控（未執行）

```
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.monitoring.yml up -d
```

額外必填：`METRICS_TOKEN`、`GLITCHTIP_SECRET_KEY`、`GLITCHTIP_DB_PASSWORD`、`GRAFANA_PASSWORD`。所有介面只綁定 `127.0.0.1`，用 SSH 通道存取，例如 `ssh -L 3001:localhost:3001 -L 8000:localhost:8000 -L 3002:localhost:3002 -L 9090:localhost:9090 伺服器`。

| 工具 | 網址（通道後） | 用途 | 第一次設定 |
| --- | --- | --- | --- |
| Uptime Kuma | http://localhost:3001 | 可用性、告警、狀態頁 | 建立管理員；新增 HTTP 監控 `http://web:3000/api/health`；新增一個 Push 監控給備份，把它的網址填入 `BACKUP_PING_URL`；設定通知方式（電郵等）；需要公開狀態頁時再加 |
| GlitchTip | http://localhost:8000 | 錯誤追蹤 | 建立帳戶、組織、專案，把專案的 DSN 填入 `ERROR_DSN`，重啟 `web` 和 `worker` |
| Prometheus | http://localhost:9090 | 指標、規則（見 `monitoring/alerts.yml`） | 無；到 Status → Targets 確認 `agenthub` 為 UP |
| Grafana | http://localhost:3002 | 圖表 | 資料來源已預設為 Prometheus；儀表板要自己建（我沒有寫，也沒有驗證過任何現成的） |

通知只經 Uptime Kuma 發出。Prometheus 的規則只顯示在它自己的介面；要把規則也送出通知，需另加 Alertmanager（目前沒有）。

## 3. 備份和還原

- `backup` 服務每 24 小時（`BACKUP_INTERVAL_HOURS`）用 `pg_dump` 備份一次到 `backups` 磁碟區，保留 14 天（`BACKUP_KEEP_DAYS`）。成功後呼叫 `BACKUP_PING_URL`，備份漏跑或失敗時 Uptime Kuma 會告警。
- **RPO（最多遺失的資料）= 備份間隔**，預設 24 小時。要更短就縮短間隔；要接近零需要持續歸檔（WAL），目前沒有。
- **備份要離開這台伺服器**：`backups` 磁碟區在同一台主機，主機毀壞時一起消失。請另外定時複製到別處（例如 `docker run --rm -v agenthub_backups:/b -v /somewhere:/out alpine cp -r /b /out` 加上你的異地儲存）。這一步我沒有設定，需要你決定儲存位置。
- **還原演練**（每月至少一次，結果留紀錄）：

  ```
  docker compose run --rm backup sh /scripts/restore-drill.sh
  ```

  它把最新備份還原到一個臨時資料庫、核對資料表和遷移數量、再刪除臨時資料庫，並印出耗時。**那個耗時就是目前資料量下的 RTO**，把它填進你的可用性目標（commercial-readiness-plan 的 C0.2）。

- **真正的還原**（資料庫毀損時）：

  1. `docker compose stop web worker backup`
  2. `docker compose exec postgres psql -U agenthub -d postgres -c 'drop database agenthub' -c 'create database agenthub'`
  3. `docker compose run --rm -v <備份檔所在目錄>:/in backup sh -c 'pg_restore --no-owner --exit-on-error --dbname="$DATABASE_URL" /in/<檔名>.dump'`
  4. `docker compose up -d`

**在沒有 Docker 的 Windows 開發機上驗證腳本**：下載 PostgreSQL 的 Windows 二進位壓縮檔（EDB 提供），把 `pgsql/bin` 和 `pgsql/lib` 取出放到 `.data/tools/`（已被 git 忽略）；`PATH` 加入 `.data/tools/pgsql/bin` 和 `C:\Program Files\Git\usr\bin`（Git 附帶的 `sh`），設定 `DATABASE_URL` 與 `BACKUP_DIR`，執行 `sh scripts/backup-loop.sh once`，再執行 `sh scripts/restore-drill.sh`。`pg_dump` 的主版本要不低於資料庫（本機是 18.7）。

CI 的 `docker` 工作會在每次提交時建置映像、啟動 `web`、`worker`、`backup`，並實際做一次備份和還原演練。

## 4. 加密金鑰輪替

用於加密用戶的模型 API 金鑰和 MCP 憑證。

1. `openssl rand -base64 32` 產生新金鑰。
2. 把 `ENCRYPTION_KEY` 改成新金鑰，把舊金鑰填入 `ENCRYPTION_KEY_PREVIOUS`，重啟 `web` 和 `worker`（此時舊資料仍可讀取）。
3. 執行 `docker compose run --rm web npm run rotate-key`，直到它回報 `0 remaining`。
4. 移除 `ENCRYPTION_KEY_PREVIOUS`，再重啟。

## 5. 事件處理（最小版）

| 現象 | 先看 | 常見原因 |
| --- | --- | --- |
| Uptime Kuma 報 `/api/health` 503，狀態為 `degraded` | `docker compose logs worker`；`docker compose ps` | worker 停了或卡住；`docker compose restart worker` |
| 狀態為 `database unreachable` | `docker compose ps postgres`、磁碟空間 | 資料庫容器停了、磁碟滿 |
| 用戶回報無法登入 | `docker compose logs web`；是否 429 | 速率限制、SMTP 設定錯誤（驗證與重設電郵寄不出） |
| 備份告警 | `docker compose logs backup` | 磁碟滿、資料庫連線設定錯誤 |
| 錯誤追蹤出現新錯誤 | GlitchTip 內容含錯誤訊息和堆疊，不含用戶資料和查詢字串 | 依堆疊處理 |

CSP 改動的第一次上線，先設 `CSP_MODE=report-only`，確認瀏覽器主控台沒有違規再移除。

## 6. 已知缺口

- 沒有 Alertmanager；沒有結構化日誌的集中收集（Loki）；沒有 WAL 歸檔。
- 備份沒有加密、沒有異地複製。
- 容器映像未固定版本標籤（`prom/prometheus`、`grafana/grafana-oss`）；首次成功啟動後請固定。
- Docker 相關檔案（compose、監控堆疊）尚未在 Docker 上執行；備份和還原腳本已在本機用真正的 `pg_dump`／`pg_restore` 驗證過。
