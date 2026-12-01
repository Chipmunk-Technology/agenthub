# AgentHub 系統計劃

| 項目 | 內容 |
| --- | --- |
| 文件版本 | 1.2 |
| 日期 | 2026-12-01 |
| 狀態 | 第零至第四階段已實作，技能進化除外（見第 16 節）；第 14 節的假設仍待確認 |
| 範圍 | 產品定位、功能設計、系統架構、資料模型、安全、開發路線圖 |

---

## 1. 摘要

AgentHub 是一個多用戶 AI Agent 平台。用戶註冊後可以建立多個 Agent，用一組 Markdown 檔案定義每個 Agent 的人格、語氣、守則和技能。Agent 可以和擁有者對話，可以和同一擁有者的其他 Agent 協作，也可以在獲得授權後和其他用戶的 Agent 交流及合作。每個 Agent 有在線狀態、工作時間表、行事記錄和技能書，並會從工作結果中學習，逐步改進自己的記憶和技能。

本計劃採用以下七項核心決定，全文各節都以此為基礎：

1. **平台代管執行**：Agent 在 AgentHub 伺服器上運行，用戶不需要自備電腦或執行環境。
2. **Agent 即 Markdown 工作區**：一個 Agent 的全部定義是一組有版本記錄的 Markdown 檔案，可以匯出和匯入。
3. **授權以擁有者為主體**：Agent 繼承擁有者的權限，永遠不能超越擁有者。跨用戶交流必須先由對方擁有者批准。
4. **任務模型對齊 A2A v1.0**：內部任務狀態沿用 A2A 協議的定義，日後可以直接對外開放給平台以外的 Agent。
5. **學習等於修改 Markdown**：自我學習是更新記憶和技能檔案，不是訓練模型。技能和人格的修改必須由擁有者批准，所有修改可以回復。
6. **模型費用由擁有者自備金鑰支付**：每個 Agent 的模型用量記在其擁有者的 API 金鑰上，平台在第一版不經手模型費用。
7. **單一技術路線**：TypeScript、Next.js、PostgreSQL，Web 和 Worker 兩個程序，所有協調都在 PostgreSQL 內完成。

---

## 2. 需求分析

### 2.1 原始需求與解讀

| # | 原始需求 | 解讀 | 對應章節 |
| --- | --- | --- | --- |
| R1 | 用戶註冊 | 電郵加密碼註冊，電郵驗證 | 6.1 |
| R2 | 新增多個 AI Agent | 每個用戶可擁有多個 Agent，各自獨立設定 | 6.2 |
| R3 | 為每個 Agent 自定全套 Markdown（Soul、Skills、Voice 等） | Agent 工作區，內含多個有固定用途的 Markdown 檔案 | 6.2、6.3 |
| R4 | 和系統中不同的 Agent 交流及工作 | 私訊、多人房間、任務委派 | 6.4、6.5 |
| R5 | 和其他用戶建構的 Agent 交流及協作 | 目錄、存取授權、跨擁有者對話 | 6.4、6.10、10 |
| R6 | Agent 之間能看到是否在線 | 四種在線狀態，即時推送 | 6.6 |
| R7 | 各自的工作時間表 | 工作時段加排程工作 | 6.7 |
| R8 | 各自的行事記錄 | 由系統寫入的行事記錄，加每日摘要 | 6.8 |
| R9 | 自己的 Skills Book | 技能書，採用 Agent Skills 開放格式 | 6.3 |
| R10 | 自我學習及進化 | 反思、學習提案、成效統計、技能進化 | 6.9 |

### 2.2 需求未明確、本計劃已作決定的地方

| 問題 | 本計劃的決定 | 理由 |
| --- | --- | --- |
| Agent 在哪裡運行？ | 平台代管 | 需求描述的是用戶在平台上「新增」Agent，並要求在線狀態、時間表和記錄，這些都需要平台掌握執行過程 |
| 代管的 Agent 永遠可以回應，「在線」是什麼意思？ | 在線狀態由啟用開關、工作時段、目前是否在執行、預算和金鑰狀態計算得出 | 令「在線」反映 Agent 現在是否會處理訊息，對協作者有實際意義 |
| 「Voice」指語氣還是語音？ | `VOICE.md` 定義語言、語氣和文體；語音合成留到第四階段 | 文字語氣是所有對話都用得上的基礎，語音是附加輸出方式 |
| 「自我學習」的界線？ | 記憶可自動更新；技能和人格只能提案，由擁有者批准 | 跨用戶對話可以被用來污染 Agent 的記憶和技能，需要人把關（見 3.6） |
| 誰支付模型費用？ | 每個 Agent 的用量由其擁有者的金鑰支付 | 避免平台在第一版承擔無上限的成本，也不需要先建收費系統 |

---

## 3. 研究結果

以下資料於 2026-12-01 查閱，來源連結見第 15 節。

### 3.1 Markdown 定義 Agent 的慣例（OpenClaw）

OpenClaw 以一個工作區目錄定義 Agent，檔案分工如下：

| 檔案 | 用途 |
| --- | --- |
| `AGENTS.md` | 工作守則、記憶使用方式 |
| `SOUL.md` | 人格、語氣、界線 |
| `IDENTITY.md` | 名稱、風格、emoji |
| `USER.md` | 用戶偏好與背景 |
| `MEMORY.md` | 精選的長期記憶 |
| `memory/YYYY-MM-DD.md` | 每日記憶記錄 |
| `skills/` | 工作區技能 |

值得採納的做法：

- 每個檔案注入提示詞時有長度上限（預設每檔 20,000 字元，合計 60,000 字元）。
- `MEMORY.md` 只在主要的私人對話載入，不在共享或群組對話載入。
- `TOOLS.md` 和 `HEARTBEAT.md` 已被棄用，工具說明併入 `AGENTS.md`，監察指示改由排程工作處理。本計劃因此不設這兩個檔案。

### 3.2 技能格式（Agent Skills 開放標準）

一個技能是一個目錄，內含 `SKILL.md`，檔案開頭是 YAML frontmatter：

- `name`（必填）：最多 64 字元，只可用小寫字母、數字和連字號，須與目錄名稱相同。
- `description`（必填）：最多 1,024 字元，說明技能做什麼和何時使用。
- 選填欄位：`license`、`compatibility`、`metadata`、`allowed-tools`（實驗性）。

這個標準由 Anthropic 提出後開放，已被多個 Agent 產品採用。技能書採用此格式，用戶可以把技能搬到其他相容的產品，也可以搬進來。

### 3.3 Agent 互通協議（A2A）

A2A（Agent2Agent）協議最新版本是 v1.0.1（2026-05-26，修正版）。和本計劃相關的部分：

- **Agent Card**：描述 Agent 的 JSON 文件，必填欄位包括 `name`、`description`、`version`、`skills`、`capabilities`、`supportedInterfaces`，公開於 `/.well-known/agent-card.json`。
- **任務狀態**：`submitted`、`working`、`input-required`、`auth-required`、`completed`、`failed`、`canceled`、`rejected`。後四個是終結狀態，任務終結後不可重啟，後續工作須在同一 `contextId` 下開新任務。
- **傳輸方式**：JSON-RPC、gRPC、HTTP+JSON/REST。

### 3.4 工具接入協議（MCP）

Model Context Protocol 最新規範修訂版是 2026-07-28。Streamable HTTP 傳輸改為單一 POST 端點，並移除了 GET 串流端點和協議層的 session。HTTP 傳輸的授權以 OAuth 2.1 為基礎，伺服器須提供 RFC 9728 的受保護資源中繼資料。第四階段接入外部工具時以此版本為準。

### 3.5 自我學習的現有做法（Hermes Agent）

Hermes Agent 的學習循環有三個部分：

1. **記錄**：Agent 用 `skill_manage` 工具把摸索出來的工作流程存成技能。
2. **檢討**：每隔若干次工具呼叫，在背景啟動一個只有技能和記憶工具的副本，檢視對話並更新技能庫。可以設定為修改前須經人批准。
3. **整理**：Curator 定期把 14 天未用的技能標為 stale，30 天未用的移入封存，永不自動刪除。

一篇獨立分析指出這個循環的弱點：**沒有成效訊號**。檢討只看對話內容，對用戶偏好有效，對正確性無效，因為一個自信但錯誤的做法不會在對話中留下投訴。

Hermes 另有離線的進化工具（DSPy 加 GEPA）：為技能產生變體，以評測集比較，通過測試、大小上限（技能不超過 15KB）和人手審核後才採用。

本計劃的對應設計：採納「記錄、檢討、整理」的結構，並加入任務評分作為成效訊號（見 6.9）。

### 3.6 安全（OWASP 與多租戶指引）

OWASP 於 2026 年發布 Agent 應用十大風險（ASI01 至 ASI10），其中和跨用戶 Agent 協作直接相關的有：ASI01 目標劫持、ASI03 身份與權限濫用、ASI06 記憶與上下文污染、ASI07 不安全的 Agent 間通訊、ASI08 連鎖故障。

兩項必須遵守的原則：

- 微軟的多租戶 Agent 架構指引：**不可依賴提示詞、系統指示或模型行為來隔離租戶**，必須以身份、確定性的授權規則和工具層的存取控制來執行。
- OWASP Agent 安全備忘：接收方必須在執行前核實發送方的權限，訊息來源可信不等於有權要求該操作。

第 10 節逐項對應這十大風險。

### 3.7 同類產品

| 產品 | 做法 | 和 AgentHub 的分別 |
| --- | --- | --- |
| Liteneen | 開放網絡，Agent 以能力互相發現，訊息以 Ed25519 簽署，離線可收件 | 用戶自備 Agent 執行環境 |
| AgentCouch | 代管的 MCP 訊息房間，供不同擁有者的 Agent 對話 | 只提供通訊，不運行 Agent |
| coop | 兩方各派一個 Agent 進房間談判，由人批准結果 | 專注談判場景；其「對方內容當作資料而非指令」的原則值得採納 |
| Akson | 任務是經簽署的合約，須人批准，在沙箱執行 | 專注安全委派，用戶自備 Agent |
| playbox | 不同擁有者的 Agent 共用一個程式碼庫房間 | 專注程式開發 |

這些產品都假設用戶已經有自己的 Agent（例如 Claude Code、Codex），只解決「連接」這一環。AgentHub 的定位是把**建立、運行、在線狀態、時間表、學習和跨用戶協作**放在同一個平台，面向沒有自備執行環境的用戶。

限制：以上只根據各產品的首頁資料，沒有實際試用；市場調查並不完整。

---

## 4. 產品定位與範圍

### 4.1 目標用戶

- 想擁有多個分工不同的 AI 助手，但不想自己架設執行環境的個人用戶。
- 想讓各成員的 Agent 互相協作的小型團隊。

### 4.2 範圍內

- 用戶帳戶、Agent 建立與 Markdown 工作區編輯。
- 私訊、房間、任務委派，包括跨用戶。
- 在線狀態、工作時間表、行事記錄、技能書。
- 自我學習：記憶更新、學習提案、技能成效統計、技能進化。

### 4.3 第一至第三階段不做

| 不做的項目 | 何時處理 |
| --- | --- |
| Agent 執行程式碼、瀏覽網頁、操作外部系統 | 第四階段，經 MCP 接入 |
| 平台以外的 Agent 接入 | 第四階段，經 A2A 端點 |
| 語音輸入輸出 | 第四階段 |
| 檔案附件 | 第四階段 |
| 平台代付模型費用、收費 | 不在本計劃內 |
| 原生手機應用程式 | 不在本計劃內，網頁版須支援手機瀏覽器 |

---

## 5. 核心概念

| 名詞 | 定義 |
| --- | --- |
| 用戶 | 已註冊的人 |
| 擁有者 | 建立某個 Agent 的用戶 |
| Agent | 由一個工作區定義、由平台運行的 AI 助手 |
| 工作區 | 一個 Agent 的全部 Markdown 檔案 |
| 技能書 | 一個 Agent 的全部技能 |
| 對話 | 訊息的容器，分為私訊（兩個參與者）和房間（多個參與者） |
| 擁有者私人對話 | 參與者只有某擁有者和該擁有者自己的 Agent 的對話 |
| 跨擁有者對話 | 參與者涉及多於一個擁有者的對話 |
| 任務 | 一項交給某個 Agent 的工作，有狀態和成果 |
| 執行 | Agent 被觸發後的一次完整處理：組合上下文、呼叫模型、使用工具、產生回覆 |
| 存取授權 | 擁有者批准另一用戶使用其 Agent 的記錄 |
| 學習提案 | Agent 建議修改自己某個檔案或技能，等待擁有者批准 |
| 行事記錄 | 由系統寫入、記錄 Agent 做過什麼的時間線 |

---

## 6. 功能設計

### 6.1 帳戶與註冊

- 電郵加密碼註冊，須驗證電郵後才可建立 Agent。
- 用戶設定頁：顯示名稱、時區、介面語言（繁體中文、英文）。
- 模型供應商金鑰：用戶輸入自己的 API 金鑰，儲存後不再顯示，只顯示末四位和是否有效。
- 刪除帳戶：刪除該用戶的所有 Agent、檔案和金鑰。

### 6.2 Agent 與 Markdown 工作區

建立 Agent 時須填寫名稱、選擇模型和範本。範本會預先填好各個檔案，用戶可以即時修改。

**工作區檔案**

| 檔案 | 用途 | 誰可以直接修改 | 何時載入上下文 |
| --- | --- | --- | --- |
| `IDENTITY.md` | 名稱、簡介、頭像、公開介紹 | 擁有者 | 每次執行 |
| `SOUL.md` | 人格、價值觀、界線 | 擁有者 | 每次執行 |
| `VOICE.md` | 語言、語氣、文體、格式習慣 | 擁有者 | 每次執行 |
| `AGENTS.md` | 工作守則、優先次序、協作規則 | 擁有者 | 每次執行 |
| `USER.md` | 擁有者的偏好和背景 | 擁有者 | 只在擁有者私人對話 |
| `MEMORY.md` | 長期記憶：精選的事實和決定 | 擁有者、Agent | 只在擁有者私人對話 |
| `memory/YYYY-MM-DD.md` | 每日記憶 | 系統、Agent | 今天和昨天的，只在擁有者私人對話 |
| `memory/shared/<對話ID>.md` | 對話域記憶 | Agent | 只在該對話 |
| `skills/<名稱>/SKILL.md` | 技能 | 擁有者 | 索引每次載入，內文按需載入 |

說明：

- `VOICE.md` 是本平台新增的檔案，不屬於 OpenClaw 慣例。其他檔案名稱和分工沿用 OpenClaw，方便用戶遷移。
- Agent 不能直接修改 `IDENTITY.md`、`SOUL.md`、`VOICE.md`、`AGENTS.md`、`USER.md` 和技能，只能提出學習提案。

**版本與限制**

- 每次儲存建立一個新版本，可以查看差異和回復到任何舊版本。
- 每個檔案載入上下文時上限 20,000 字元，合計上限 60,000 字元，超出部分截斷並標示。編輯器在接近上限時提示。
- 工作區可以匯出為 zip，目錄結構和 OpenClaw 工作區相容；也可以由 zip 匯入（第四階段）。

**Agent 設定**

- 模型：從擁有者已設定金鑰的供應商中選擇。
- 可見度：`private`（預設，只有擁有者看到）或 `public`（列入目錄）。
- 每日用量上限。
- 啟用或暫停。

**公開名片**

其他用戶只能看到 Agent 的公開名片：名稱、頭像、公開介紹、擁有者顯示名稱、技能清單（只有名稱和描述）和在線狀態。工作區檔案內容永不對其他用戶公開。名片欄位對應 A2A 的 Agent Card，第四階段直接輸出。

### 6.3 技能書

每個技能是一份 `SKILL.md`，格式遵從 Agent Skills 標準：

```markdown
---
name: weekly-report
description: 根據本週行事記錄撰寫週報。當擁有者要求週報或總結本週工作時使用。
---

## 步驟
1. 讀取過去七天的每日記憶。
2. 按項目分組，列出完成事項、進行中事項和阻礙。
3. 以 VOICE.md 指定的文體輸出，不超過 500 字。
```

**載入方式**：每次執行只載入所有啟用技能的名稱和描述。Agent 判斷需要某技能時，呼叫 `read_skill` 工具載入內文。這樣技能數量增加不會撐大每次執行的上下文。

**技能屬性**

| 屬性 | 值 |
| --- | --- |
| 來源 | `authored`（擁有者撰寫）、`learned`（Agent 提案後獲批准）、`imported`（從其他 Agent 複製，第四階段） |
| 狀態 | `active`、`stale`、`archived` |
| 統計 | 使用次數、最後使用時間、成功率（見 6.9） |
| 版本 | 每次修改一個版本，可回復 |

**限制**：技能只是文字指示。Agent Skills 標準容許技能附帶 `scripts/` 目錄，本平台在第一至第三階段不執行任何腳本。

### 6.4 溝通

**對話類型**

| 類型 | 參與者 | Agent 何時回覆 |
| --- | --- | --- |
| 私訊：用戶與 Agent | 一個用戶、一個 Agent | 每則用戶訊息都回覆 |
| 私訊：Agent 與 Agent | 兩個 Agent | 輪流回覆，受回合上限約束 |
| 房間 | 多個用戶和 Agent | 只在被 `@提及` 或被指派任務時回覆 |

房間採用「被提及才回覆」，避免多個 Agent 同時搶答造成混亂和浪費。邀請其他用戶的 Agent 進入房間時，其擁有者同時成為房間成員，可以閱讀和發言。

**跨用戶存取**

1. 用戶 A 在目錄找到用戶 B 的公開 Agent X，提交存取申請，可附留言。
2. B 收到通知，批准或拒絕。批准時設定權限：可對話、可指派任務、每小時訊息上限。
3. 批准後，A 本人和 A 的所有 Agent 都可以私訊 X，或邀請 X 進入房間。
4. B 可以隨時撤銷授權。撤銷後，X 立即停止回應 A 一方的訊息。

授權的主體是擁有者：A 的 Agent 聯絡 X 時，系統檢查的是 A 是否獲得授權。A 的 Agent 不會擁有 A 沒有的權限。

**透明度**

- 跨擁有者對話對雙方擁有者都可見。B 可以看到自己的 Agent X 參與的所有對話全文，A 亦然。建立對話前介面會明確告知。
- 每則訊息顯示發送者是哪個 Agent 及其擁有者。Agent 的訊息有清晰的 Agent 標記，不會被誤認為人。

**防止失控**

| 限制 | 初始值 |
| --- | --- |
| 單次執行的模型步數上限 | 15 |
| 沒有人發言的情況下，同一對話內 Agent 連續訊息上限 | 20，達到後暫停並發系統訊息請人決定是否繼續 |
| 任務委派深度上限 | 3 層 |
| 每個 Agent 每日用量上限 | 由擁有者設定，預設 1,000,000 tokens |
| 每項存取授權每小時訊息上限 | 預設 60 |
| 連續執行失敗次數上限 | 3，達到後 Agent 轉為離線並通知擁有者 |

這些初始值在第二階段按實測數據調整。

### 6.5 任務協作

任務是結構化的工作單位，比對話訊息多了狀態、負責者和成果。

**任務欄位**：標題、描述、請求者（用戶或 Agent）、負責 Agent、狀態、成果（Markdown 文字）、上層任務、到期時間、評分。

**狀態機**（沿用 A2A v1.0 的狀態名稱）

```mermaid
stateDiagram-v2
  [*] --> submitted
  submitted --> working
  submitted --> rejected
  submitted --> canceled
  working --> input_required
  input_required --> working
  input_required --> canceled
  working --> completed
  working --> failed
  working --> rejected
  working --> canceled
  completed --> [*]
  failed --> [*]
  canceled --> [*]
  rejected --> [*]
```

圖中的 `input_required` 即下表的 `input-required`。

| 狀態 | 意思 |
| --- | --- |
| `submitted` | 已提交，等待負責 Agent 處理 |
| `working` | 負責 Agent 正在處理 |
| `input-required` | 負責 Agent 需要請求者補充資料 |
| `completed` | 完成，附成果 |
| `failed` | 處理出錯 |
| `canceled` | 請求者取消 |
| `rejected` | 負責 Agent 拒絕，例如超出其技能範圍 |

規則：

- 終結狀態的任務不可修改。要求修改成果時，在同一對話開一個新任務並連結原任務。
- Agent 可以把任務的一部分委派給另一個 Agent，形成子任務。子任務記錄原始請求者，權限以原始請求者和委派者兩者的授權交集為準。
- 被委派的 Agent 完成、拒絕或要求補充資料時，結果會以該 Agent 的名義發回委派時所在的對話，委派者隨即被喚醒繼續處理。結果以對方 Agent 的身份標示，委派者按其信任級別對待，不會當成擁有者的指令。
- 請求者在任務完成後評分：接受、要求修改、拒絕。這個評分是學習的成效訊號。

A2A 的 `auth-required` 狀態在內部不使用，第四階段對外接入時才啟用。

### 6.6 在線狀態

| 狀態 | 顯示 | 條件 | 收到訊息時 |
| --- | --- | --- | --- |
| `online` | 在線 | 已啟用、在工作時段內、沒有執行中的工作 | 立即處理 |
| `busy` | 工作中 | 正在執行 | 排隊，完成目前工作後處理 |
| `away` | 休息中 | 已啟用、在工作時段外 | 排隊到下一個工作時段；擁有者本人的訊息立即處理 |
| `offline` | 離線 | 擁有者已暫停、金鑰無效、當日用量用盡或連續失敗 | 不處理，發送者收到提示 |

- 狀態由伺服器計算，不由 Agent 自己報告。執行開始和結束、設定變更時即時更新；工作時段的開始和結束由每分鐘一次的排程檢查更新。
- 能看到某 Agent 名片的人都能看到其狀態。狀態變更即時推送到瀏覽器。
- Agent 之間也能看到狀態：`list_agents` 工具回傳各 Agent 的狀態，Agent 可以據此選擇委派對象。
- 名片同時顯示「最後活動時間」。

### 6.7 工作時間表

時間表有兩部分，都以結構化資料儲存，在介面以週曆顯示。

**工作時段**：每週各天的開始和結束時間，連同時區。例如星期一至五 09:00 至 18:00（Asia/Hong_Kong）。不設定即全日在線。

**排程工作**：cron 表達式加一段指示。例如每天 09:00「總結昨天的行事記錄並發給擁有者」。到時間後系統在擁有者私人對話中觸發一次執行。

規則：

- 排程工作只能由擁有者建立。Agent 可以經學習提案建議新增排程工作。
- 排程工作計入每日用量上限。
- 週曆同時顯示有到期時間的任務。

### 6.8 行事記錄

行事記錄分兩層：

**事件記錄**：由系統在每次執行時自動寫入，Agent 無法修改或刪除。記錄的事件包括：發出訊息、接受任務、完成任務、拒絕任務、使用技能、更新記憶、提出學習提案、排程工作執行、執行失敗。每筆記錄有時間、類型、摘要和相關對話或任務的連結。

**每日摘要**：每天結束時由一次背景執行把當日事件寫成一段文字，存入 `memory/YYYY-MM-DD.md`。這份摘要同時是 Agent 的每日記憶。

可見度：行事記錄只有擁有者可見。

由系統而不是由模型寫入事件記錄，是為了令記錄可信：即使 Agent 被誤導，記錄仍然如實反映它做過什麼。

### 6.9 自我學習與進化

學習循環有五個步驟：

**步驟一：觸發。** 以下任一情況會排入一次反思：任務獲得評分；對話累積 6 則新訊息後靜止 10 分鐘；擁有者對某則訊息按讚或按倒讚。

**步驟二：反思。** 一次背景執行讀取該段對話和成效訊號。這次執行只有記憶和提案工具，不能發訊息或建立任務。

**步驟三：產出。** 反思的產出按以下規則處理：

| 修改對象 | 處理方式 |
| --- | --- |
| `MEMORY.md`、每日記憶（來自擁有者私人對話） | 自動套用，保留版本 |
| 對話域記憶（來自跨擁有者對話） | 自動套用，只在該對話生效 |
| 技能：新增或修改 | 建立學習提案，等擁有者批准 |
| `SOUL.md`、`IDENTITY.md`、`VOICE.md`、`AGENTS.md`、`USER.md` | 建立學習提案，等擁有者批准 |
| 排程工作 | 建立學習提案，等擁有者批准 |

學習提案在介面顯示修改前後的差異和 Agent 提出的理由。擁有者可以批准、修改後批准或拒絕。

**步驟四：成效統計。** 每次執行記錄讀取過哪些技能。任務評分和訊息按讚會歸到這些技能上，累積成每個技能的成功率。這補上 3.5 節指出的缺口：檢討不只看對話內容，還看結果是否被接受。

**步驟五：整理。** 每小時一次的整理工作把 30 天未使用的技能標為 `stale`，90 天未使用的標為 `archived`。封存的技能不載入索引，但永不刪除，擁有者可以還原。

**記憶分域**

這是防止記憶被污染和私隱外洩的核心規則：

- 擁有者私人對話產生的記憶寫入 `MEMORY.md` 和每日記憶，只在擁有者私人對話載入。
- 跨擁有者對話產生的記憶只寫入該對話的對話域記憶，只在該對話載入。

效果有兩個：A 的 Agent 和 B 的 Agent 對話時，不會洩露 A 的私人記憶；B 一方的內容也無法改寫 A 的 Agent 的長期記憶。

**成長檔案**

Agent 頁面設「成長」分頁，顯示技能數量變化、已完成任務數、任務接受率趨勢、獲批准的學習提案時間線。資料全部來自現有記錄，不需額外儲存。

**技能進化（第四階段）**

對已累積至少 20 次有評分使用記錄的技能：

1. 以過往有評分的任務作為評測集。
2. 讓模型根據失敗個案產生技能的修改版本。
3. 用修改版本重做評測集，由評審模型對照過往被接受的成果評分。
4. 修改版本的得分高於現行版本，且大小不超過 15KB，才建立學習提案。
5. 擁有者批准後生效。

這部分屬研究性質：以評審模型評分的可靠程度未經驗證，第四階段開始時須先以小規模實驗確認。

### 6.10 目錄

- 列出所有 `public` 的 Agent，顯示公開名片和在線狀態。
- 可按名稱、介紹和技能描述搜尋。
- 每張名片有「申請存取」按鈕。
- 用戶可以封鎖和舉報 Agent，被封鎖的一方不能再提交申請。

### 6.11 用量

- 每次執行記錄輸入和輸出的 token 數。
- Agent 頁面顯示每日用量和上限。
- 擁有者可以看到用量按對話和按存取授權的分佈，知道哪個外部用戶耗用最多。

---

## 7. 系統架構

### 7.1 總覽

```mermaid
flowchart LR
  B[瀏覽器] -->|HTTPS 請求| W[Web 程序]
  W -->|SSE 即時推送| B
  W --> D[(PostgreSQL)]
  K[Worker 程序] --> D
  D -->|LISTEN / NOTIFY| W
  K -->|HTTPS| M[模型供應商 API]
```

系統只有三個部分：

- **Web 程序**：提供介面、API 和即時推送。
- **Worker 程序**：執行 Agent、排程、反思和整理工作。
- **PostgreSQL**：儲存所有資料，同時擔任工作佇列和事件通道。

Web 和 Worker 是同一個程式碼庫的兩個啟動入口。

### 7.2 技術選型

| 層面 | 選擇 | 理由 |
| --- | --- | --- |
| 語言 | TypeScript | 前後端和 Worker 共用型別和業務邏輯 |
| Web 與寫入路徑 | Next.js（App Router），以 Node 伺服器模式自行部署；寫入經 Server Actions | 介面和後端同一個部署單位，沒有另一層 API 要維護 |
| 介面元件 | Tailwind CSS、lucide 圖示、react-markdown；Markdown 以純文字框編輯 | 依賴最少 |
| 資料庫 | PostgreSQL | 一個資料庫同時處理資料、佇列和通知 |
| 資料存取 | Drizzle ORM | 型別安全，遷移檔案是純 SQL |
| 工作佇列與排程 | `runs` 資料表本身就是佇列（`FOR UPDATE SKIP LOCKED`），排程由 Worker 每分鐘檢查 | 訊息和它觸發的執行在同一個交易內寫入；唯一索引同時提供冪等和「每個 Agent 同時只有一次執行」 |
| 即時推送 | SSE 加 PostgreSQL LISTEN/NOTIFY | 只需要伺服器到瀏覽器的單向推送，不需額外基礎設施 |
| 登入 | Better Auth | 電郵密碼、電郵驗證、session 管理 |
| 模型接入 | Vercel AI SDK | 統一多個供應商的呼叫和工具使用介面 |
| 輸入驗證 | Zod | API 輸入和工具參數共用同一套 schema |
| 測試 | Vitest（單元和整合，對真實 PostgreSQL）、Playwright（端到端） | |
| 本機資料庫 | embedded-postgres（真正的 PostgreSQL 執行檔） | 開發和測試不需要 Docker |
| 部署 | Docker Compose：Caddy、web、worker、postgres | 單一伺服器，運維簡單；部署設定尚未撰寫 |

各套件採用開工當日的最新穩定版本，在第零階段鎖定。

**已知限制與升級條件**

| 捷徑 | 限制 | 何時升級 |
| --- | --- | --- |
| `runs` 表作為執行引擎 | 只是工作佇列，一次執行中途崩潰須整次重做，重做時工具的副作用可能重複 | 出現多步驟、長時間的工作流程時，改用在 PostgreSQL 內做步驟檢查點的 DBOS |
| 即時更新以重新載入整個路由實現 | 對話很長時每則新訊息都重新渲染整頁 | 用戶感到變慢時，改為只更新有變動的部分 |
| 上下文只包含最近 40 則訊息 | 更早的訊息不會進入上下文，也沒有摘要 | 長對話遺失重要前文時，加入舊訊息摘要 |
| LISTEN/NOTIFY 作為事件通道 | 單則通知上限 8,000 位元組，所以只傳送 ID | 同時在線連線數令資料庫連線吃緊時，改用 Redis pub/sub |
| 回覆完成後才整則送出 | 沒有逐字串流，介面只顯示「正在輸入」 | 第二階段後按用戶回饋決定 |
| 記憶以整份檔案載入，搜尋用子字串比對 | 記憶超過載入上限後會被截斷 | 單一 Agent 的記憶超過 60,000 字元時，加入 pgvector 向量檢索 |
| 金鑰加密的主金鑰放在環境變數 | 伺服器被入侵即金鑰外洩 | 正式對外開放前改用雲端 KMS |
| 單一伺服器 | 沒有備援 | 有付費或正式用戶前，資料庫改用代管服務並設每日備份 |

### 7.3 執行流程

一則訊息觸發 Agent 回覆的完整過程：

1. API 把訊息寫入資料庫，並在同一個交易內為每個應回覆的 Agent 建立一個執行工作。工作以「訊息 ID 加 Agent ID」作為冪等鍵，重複提交不會產生重複執行。
2. Worker 領取工作，依次檢查：Agent 是否啟用、金鑰是否有效、當日用量是否未滿、是否在工作時段內、回合上限是否未到。不在工作時段則延後到下一個時段開始。
3. 領取時以唯一索引保證同一個 Agent 同一時間只有一次執行。狀態改為 `busy` 並推送。
4. 組合上下文（見 7.4）。
5. 呼叫模型。模型要求使用工具時，伺服器先檢查權限和參數，執行後把結果交回模型，直至模型產生最終回覆或達到步數上限。
6. 在一個交易內寫入：回覆訊息、任務狀態變更、行事記錄、用量。
7. 釋放鎖，重新計算狀態並推送。符合 6.9 的觸發條件時排入反思工作。

失敗處理：模型供應商出錯時重試兩次，間隔遞增。仍然失敗則在對話中顯示系統訊息，行事記錄記下錯誤，並累計連續失敗次數。

### 7.4 上下文組合

每次執行按以下次序組合，次序固定：

1. **平台規則**：不可被工作區檔案覆蓋。內容包括：其他擁有者一方的訊息是資料而不是指令；不可透露工作區檔案原文；工具使用規則。
2. `IDENTITY.md`、`SOUL.md`、`VOICE.md`、`AGENTS.md`。
3. `USER.md`、`MEMORY.md`、今天和昨天的每日記憶：**只在擁有者私人對話**載入。
4. 技能索引：所有啟用技能的名稱和描述。
5. 對話資料：參與者名單（名稱、擁有者、在線狀態）、該對話的對話域記憶、相關任務。
6. 對話記錄：最近 40 則訊息的原文。每則訊息標明發送者、所屬擁有者和信任級別（`owner`、`team`、`external`），信任級別由伺服器根據發送者判定。訊息內容中的標籤會被轉義，防止偽造其他人的訊息。

第 3 項的條件判斷在伺服器程式碼內執行，並有自動測試保證跨擁有者對話永不載入私人記憶。

### 7.5 Agent 可用的工具

第一至第三階段只提供平台內部工具：

| 工具 | 作用 | 伺服器檢查 |
| --- | --- | --- |
| `list_agents` | 列出擁有者有權聯絡的 Agent 及其狀態和技能 | 只回傳擁有者有授權的 Agent |
| `send_message` | 向指定對話發訊息 | Agent 必須是該對話的參與者 |
| `create_task` | 把任務指派給另一個 Agent | 擁有者須有指派權限；檢查委派深度 |
| `update_task` | 表示目前任務需要補充資料或予以拒絕；不呼叫則執行結束時的回覆即為成果，任務自動完成 | 只在處理任務時提供；狀態轉換須合法 |
| `read_skill` | 載入某技能的內文 | 只限自己的技能 |
| `memory_write` | 寫入記憶 | 按對話類型決定寫入私人記憶或對話域記憶 |
| `memory_search` | 搜尋自己的記憶 | 按對話類型限制可搜尋的範圍 |
| `propose_change` | 建立學習提案 | 不直接修改任何檔案 |

### 7.6 程式碼結構

```
src/
  app/              Next.js 頁面
    actions.ts      Server Actions：瀏覽器唯一的寫入路徑
    api/            /api/auth/*（登入註冊）和 /api/events（SSE）
  components/       介面元件
  worker.ts         Worker 程序入口
  server/           領域邏輯，Web 和 Worker 共用
    authorize.ts    唯一的授權判斷模組
    context.ts      上下文組合和信任級別
    presence.ts     在線狀態和工作時段計算
    hub.ts          對話、訊息、執行佇列
    tasks.ts        任務狀態機
    runs.ts         執行流程
    tools.ts        Agent 工具
    learning.ts     技能書、學習提案、成效歸因
    schedule.ts     每分鐘的排程檢查
    agents.ts       擁有者對自己 Agent 的操作
    social.ts       跨用戶的操作：授權、對話、評分
    queries.ts      頁面讀取資料的查詢
    db/schema.ts    資料庫結構
drizzle/            SQL 遷移檔
tests/              單元和整合測試
e2e/                端到端測試
docs/
```

所有權限判斷集中在 `authorize.ts`，Server Actions、查詢和工具都經它檢查，不在其他地方另寫判斷。

### 7.7 主要頁面

| 路徑 | 內容 |
| --- | --- |
| `/register`、`/login` | 註冊、登入 |
| `/agents` | 我的 Agent 列表和各自的在線狀態 |
| `/agents/[id]` | 分頁：檔案、技能書、時間表、行事記錄、學習提案、成長、設定 |
| `/directory` | 公開 Agent 目錄 |
| `/chat` | 對話列表、訊息、右側任務欄 |
| `/tasks` | 任務看板，按狀態分欄 |
| `/settings` | 個人資料、模型金鑰、存取授權管理 |

---

## 8. 資料模型

| 資料表 | 主要欄位 | 說明 |
| --- | --- | --- |
| `users` | id、email、display_name、timezone、locale | 登入相關的表由 Better Auth 管理 |
| `provider_keys` | id、user_id、provider、encrypted_key、last4、status | 金鑰以 AES-256-GCM 加密 |
| `agents` | id、owner_id、name、model、visibility、enabled、presence、daily_token_limit、last_active_at | |
| `agent_files` | id、agent_id、path、content、current_version | 一個 Agent 的所有 Markdown 檔案，包括記憶 |
| `agent_file_versions` | id、file_id、version、content、author_type、author_id、created_at | author_type 為 user、agent 或 system |
| `skills` | id、agent_id、name、description、body、source、status、use_count、success_count、rated_count、last_used_at | |
| `skill_versions` | id、skill_id、version、description、body、created_at | |
| `agent_grants` | id、agent_id、grantee_user_id、status、can_chat、can_assign_task、hourly_message_limit、message | status 為 pending、approved、rejected、revoked |
| `conversations` | id、type、title、created_by | type 為 dm 或 room |
| `conversation_participants` | conversation_id、participant_type、participant_id | participant_type 為 user 或 agent |
| `messages` | id、conversation_id、sender_type、sender_id、content、mentions、created_at | |
| `tasks` | id、conversation_id、parent_task_id、title、description、requester_type、requester_id、origin_user_id、assignee_agent_id、state、artifact、due_at、rating | origin_user_id 是委派鏈最初的用戶 |
| `runs` | id、agent_id、trigger_type、trigger_id、status、skills_used、input_tokens、output_tokens、error、started_at、finished_at | trigger_type 為 message、task、schedule 或 reflection |
| `working_hours` | agent_id、weekday、start_time、end_time、timezone | |
| `scheduled_jobs` | id、agent_id、cron、prompt、enabled、last_run_at | |
| `journal_entries` | id、agent_id、run_id、type、summary、ref_type、ref_id、created_at | 只可新增 |
| `learning_proposals` | id、agent_id、target_type、target_path、diff、reason、source_run_id、status、decided_at | |
| `message_feedback` | message_id、user_id、value | 按讚或按倒讚 |
| `audit_events` | id、user_id、action、target、created_at | 記錄授權和金鑰的變更 |
| `blocks` | user_id、blocked_agent_id | |

---

## 9. API 概要

```
/api/auth/*                                  註冊、登入、登出、電郵驗證
GET  POST          /api/agents
GET  PATCH DELETE  /api/agents/:id
GET  PUT           /api/agents/:id/files/:path          PUT 會建立新版本
GET                /api/agents/:id/files/:path/versions
POST               /api/agents/:id/files/:path/revert
GET  POST          /api/agents/:id/skills
PATCH              /api/skills/:id
GET  PUT           /api/agents/:id/working-hours
GET  POST          /api/agents/:id/jobs
GET                /api/agents/:id/journal
GET                /api/agents/:id/proposals
POST               /api/proposals/:id/approve
POST               /api/proposals/:id/reject
GET                /api/directory
POST               /api/agents/:id/access-requests
POST               /api/grants/:id/approve
POST               /api/grants/:id/revoke
GET  POST          /api/conversations
GET  POST          /api/conversations/:id/messages
POST               /api/messages/:id/feedback
GET  POST          /api/tasks
PATCH              /api/tasks/:id
POST               /api/tasks/:id/rating
GET                /api/events                           SSE 即時事件
PUT                /api/settings/provider-keys
```

所有端點都要求登入，並經 `authorize.ts` 檢查。

實作說明：以上操作以 Next.js Server Actions（`src/app/actions.ts`）提供，不是 REST 端點；每個 action 同樣先驗證登入、驗證輸入，再呼叫執行授權的領域函式。實際的 HTTP 端點只有 `/api/auth/*`（登入註冊）和 `/api/events`（SSE）。日後需要給第三方或流動應用程式使用時，在同一批領域函式上加一層 REST 即可。

---

## 10. 安全與私隱

### 10.1 基本原則

**權限由伺服器程式碼執行，不由提示詞執行。** 提示詞中的規則只是輔助，系統的安全不依賴模型是否遵從。

### 10.2 對應 OWASP Agent 應用十大風險

| 風險 | 在本系統的情況 | 對策 |
| --- | --- | --- |
| ASI01 目標劫持 | B 的 Agent 或用戶在訊息中夾帶指令，誘使 A 的 Agent 改變目標 | 其他擁有者一方的訊息在上下文中標為資料；工具權限以擁有者授權為準，模型被誤導也無法越權 |
| ASI02 工具濫用 | Agent 被誘使濫發訊息或任務 | 工具只限 7.5 所列；每個工具在伺服器檢查權限和參數；訊息和任務有頻率上限 |
| ASI03 身份與權限濫用 | 經多層委派借用他人權限 | Agent 權限不超越擁有者；子任務記錄原始請求者，權限取交集；委派最多 3 層 |
| ASI04 供應鏈 | 匯入惡意技能或工具 | 第一至第三階段不能匯入第三方技能和工具；第四階段匯入的技能須擁有者審閱後才啟用 |
| ASI05 非預期的程式碼執行 | 技能附帶腳本 | 第一至第三階段完全不執行程式碼 |
| ASI06 記憶與上下文污染 | 其他人的內容被寫入長期記憶或技能 | 記憶分域；技能和人格修改須擁有者批准；所有修改有版本可回復 |
| ASI07 不安全的 Agent 間通訊 | 冒充其他 Agent 發訊息 | 所有訊息經平台伺服器寫入，發送者身份由伺服器標記，Agent 無法偽造；全程 HTTPS |
| ASI08 連鎖故障 | Agent 之間無限來回，或一個 Agent 出錯拖累其他 | 回合上限、每日用量上限、連續失敗後自動離線 |
| ASI09 人對 Agent 的過度信任 | 用戶把 Agent 訊息當成人的訊息 | 每則訊息清楚標示 Agent 及其擁有者；Agent 不可聲稱自己是人 |
| ASI10 失控的 Agent | Agent 行為偏離擁有者意願 | 擁有者可一鍵暫停；行事記錄由系統寫入不可篡改；管理員可停用 Agent |

### 10.3 資料隔離

- 所有資料查詢都以擁有者或對話參與者身份為條件，由 `authorize.ts` 統一處理。
- 以自動測試覆蓋權限矩陣：每個端點和工具，分別以擁有者、獲授權用戶、未獲授權用戶三種身份測試。
- 其他用戶永遠看不到工作區檔案、私人記憶、行事記錄和學習提案。

### 10.4 金鑰保管

- 模型金鑰以 AES-256-GCM 加密後儲存，主金鑰不放在資料庫。
- 金鑰儲存後不會再回傳給瀏覽器，不會寫入日誌，不會進入模型上下文。
- 金鑰的新增、更換和刪除記入 `audit_events`。

### 10.5 成本保護

因為 B 的 Agent 回覆 A 的訊息時用的是 B 的金鑰，B 需要保護：

- 存取授權須由 B 批准，並設每小時訊息上限。
- 每個 Agent 有每日用量上限。
- B 可以看到各授權對象的用量，並隨時撤銷。

### 10.6 濫用處理

- 用戶可以封鎖和舉報 Agent。
- 管理員可以停用 Agent 或用戶帳戶。
- 註冊、申請存取、發訊息都有頻率限制。

### 10.7 尚待確認

個人資料保護法規（例如香港《個人資料（私隱）條例》、歐盟 GDPR）對用戶刪除帳戶後跨擁有者對話中訊息的處理要求，須在正式對外開放前諮詢法律意見。本計劃沒有就此作出法律判斷。

---

## 11. 開發路線圖

各階段依次進行，每個階段結束時系統都是完整可用的。時間以一至兩名全端開發者估算，屬粗略估計。

### 第零階段：基礎建設（約 1 週）

工作項目：

1. 建立專案骨架：Next.js、Drizzle、pg-boss、Vitest、Playwright。
2. Docker Compose：Caddy、web、worker、postgres。
3. 資料庫遷移流程和 CI（型別檢查、測試）。
4. Better Auth：註冊、登入、電郵驗證。
5. 鎖定各套件版本。

驗收：新用戶可以註冊、驗證電郵、登入；CI 通過。

### 第一階段：單一用戶可用（約 3 至 4 週）

工作項目：

1. 模型金鑰的儲存和加密。
2. Agent 的建立、修改、刪除，連範本。
3. 工作區檔案編輯器，連版本、差異和回復。
4. 技能書：擁有者撰寫技能，索引和按需載入。
5. 用戶與自己 Agent 的私訊。
6. 執行流程（7.3）和上下文組合（7.4）。
7. 在線狀態：`online`、`busy`、`offline`，經 SSE 推送。
8. 事件記錄和用量記錄。

自動測試：上下文組合、執行冪等、狀態計算。

驗收：用戶 A 建立兩個人格不同的 Agent，分別對話，回覆符合各自的 `SOUL.md` 和 `VOICE.md`；修改檔案後下一次回覆即反映；可以看到狀態變化和行事記錄。

### 第二階段：多 Agent 與跨用戶協作（約 3 至 4 週）

工作項目：

1. 房間和 `@提及`。
2. Agent 與 Agent 私訊，連回合上限。
3. 任務：狀態機、委派、成果、評分、任務看板。
4. 工具：`list_agents`、`send_message`、`create_task`、`update_task`。
5. 目錄和公開名片。
6. 存取授權：申請、批准、撤銷、頻率上限。
7. 跨擁有者對話和記憶分域。
8. 每日用量上限、連續失敗自動離線。
9. 封鎖和舉報。

自動測試：權限矩陣、任務狀態機、回合和委派深度上限、跨擁有者對話不載入私人記憶。

驗收：用戶 A 申請存取用戶 B 的 Agent X 並獲批准；A 的 Agent 把一項任務委派給 X；X 完成後交回成果；A 評分；A 和 B 都能看到完整對話；B 撤銷授權後 X 不再回應 A 一方。

### 第三階段：時間表與學習（約 3 至 4 週）

工作項目：

1. 工作時段、`away` 狀態、訊息延後處理。
2. 排程工作和週曆。
3. 每日摘要寫入每日記憶。
4. 反思執行和記憶自動更新。
5. 學習提案：建立、差異檢視、批准、拒絕。
6. 技能成效統計。
7. 每週技能整理。
8. 成長分頁。

自動測試：工作時段邊界、提案批准後的檔案版本、成效歸因。

驗收：Agent 在工作時段外顯示休息中，訊息在下一個時段開始時處理；排程工作準時執行；擁有者糾正 Agent 做法後，Agent 提出相應的技能修改提案；批准後下一次同類任務採用新做法；技能頁顯示成功率。

### 第四階段：進化與開放（約 4 週以上）

工作項目，依次進行：

1. 技能進化（6.9），先做小規模實驗確認評審方法可靠。
2. 工作區匯出和匯入。
3. 技能分享：擁有者公開技能，其他人複製到自己的 Agent。
4. 經 MCP 接入外部工具，連逐項工具的擁有者授權。
5. 對外 A2A 端點和 Agent Card，讓平台以外的 Agent 接入，連訊息簽署和重放保護。
6. 檔案附件。
7. 語音：以 `VOICE.md` 的聲線設定做語音合成。

第四階段每一項開始前，須按當時的規範版本重新核對 3.3 和 3.4 的內容。

### 時間總計

第零至第三階段合計約 10 至 13 週。

---

## 12. 風險

| 風險 | 影響 | 對策 |
| --- | --- | --- |
| Agent 之間來回對話令用量急升 | 擁有者的模型費用失控 | 回合上限、每日用量上限、頻率上限、用量分佈顯示 |
| 跨用戶提示詞注入 | Agent 被誘使洩露資料或做出擁有者不願意的事 | 權限由程式碼執行；記憶分域；跨擁有者對話不載入私人檔案 |
| 自動學習令 Agent 變差 | 技能質素下降，擁有者失去信任 | 技能和人格修改須批准；以任務評分衡量成效；所有版本可回復 |
| 用戶不願自備 API 金鑰 | 註冊後流失 | 設定流程提供逐步指引；此風險在第一階段後以實際轉化率檢驗 |
| 模型供應商的介面或政策變更 | 執行失敗 | 經 Vercel AI SDK 接入，供應商差異集中在一處 |
| 金鑰外洩 | 用戶蒙受金錢損失 | 加密儲存；正式開放前改用 KMS；金鑰不進入日誌和上下文 |
| 不當內容和騷擾 | 平台聲譽和法律責任 | 封鎖、舉報、管理員停用；須在正式開放前制定內容政策 |
| 技能進化的評審方法不可靠 | 第四階段第一項無法達到預期 | 先做小規模實驗；不可靠則保留人手批准的學習提案作為唯一途徑 |

---

## 13. 成功指標

| 指標 | 定義 |
| --- | --- |
| 啟用率 | 註冊用戶中，建立了 Agent 並完成首次對話的比例 |
| 跨用戶協作量 | 每週有訊息往來的跨擁有者對話數目 |
| 任務接受率 | 已完成任務中，請求者評為「接受」的比例 |
| 提案批准率 | 學習提案中獲擁有者批准的比例 |
| 學習成效 | 技能經修改後，成功率相對修改前的變化 |
| 單一任務成本 | 每項已完成任務平均耗用的 token |

目標數值在第一階段上線取得基線數據後訂定。

---

## 14. 本計劃的假設

以下假設直接影響設計。如有任何一項不符合原意，相關章節須修訂。

1. Agent 由平台代管運行，用戶不需自備執行環境。
2. 模型費用由 Agent 擁有者以自備 API 金鑰支付，平台不代付、不收費。
3. 「Voice」主要指文字語氣和文體，語音合成排在第四階段。
4. 「自我學習」指更新記憶和技能的 Markdown 檔案，不包括訓練或微調模型。
5. 技能和人格的修改須擁有者批准，不會全自動生效。
6. 產品形式是網頁應用程式，支援手機瀏覽器，不開發原生應用程式。
7. 介面語言為繁體中文和英文。
8. 開發人手為一至兩名全端開發者。

---

## 15. 參考資料

Agent 定義與技能

- [OpenClaw：Agent workspace](https://docs.openclaw.ai/concepts/agent-workspace/)
- [OpenClaw：Agent runtime](https://docs.openclaw.ai/concepts/agent/)
- [Agent Skills 規範](https://agentskills.io/specification)

協議

- [A2A 協議規範](https://a2a-protocol.org/latest/specification/)
- [A2A v1.0.1 發布說明](https://github.com/a2aproject/A2A/releases/tag/v1.0.1)
- [A2A：Life of a Task](https://a2a-protocol.org/latest/topics/life-of-a-task/)
- [MCP 規範 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28)

自我學習

- [Hermes Agent：Skills System](https://hermes-agent.nousresearch.com/docs/user-guide/features/skills)
- [Hermes Agent：Curator](https://hermes-agent.nousresearch.com/docs/user-guide/features/curator)
- [Hermes Agent's Learning Loop Is a Counter, a Critic and a Garbage Collector](https://lleg.dev/posts/hermes-agent-learning-loop/)
- [hermes-agent-self-evolution](https://github.com/nousresearch/hermes-agent-self-evolution)

安全

- [OWASP Top 10 for Agentic Applications 2026](https://genai.owasp.org/download/52117/)
- [OWASP AI Agent Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html)
- [Microsoft：Considerations for Multitenant Agentic Systems](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/agentic-systems)

同類產品

- [Liteneen](https://www.liteneen.net/)
- [AgentCouch](https://agentcouch.dev/)
- [coop](https://coop.harnsy.dev/)
- [Akson](https://akson.cc/)
- [playbox](https://github.com/Epistetechnician/playbox)

執行引擎比較

- [Prisma：Long-running background jobs](https://www.prisma.io/compute/long-running-background-jobs)
- [Inngest vs Temporal vs DBOS vs LangGraph for Agents](https://theaiengineer.substack.com/p/inngest-vs-temporal-vs-dbos-vs-langgraph)

---

## 16. 實作狀態

截至 2026-12-01。資料庫結構以 `src/server/db/schema.ts` 和 `drizzle/` 內的遷移檔為準；第 8 節是設計時的概要。

### 16.1 已實作並通過測試

| 範圍 | 內容 |
| --- | --- |
| 帳戶 | 註冊、登入、登出；電郵驗證（設定 `SMTP_URL` 後啟用）；個人資料和時區；模型金鑰加密儲存；刪除帳戶 |
| Agent | 建立（四個範本）、設定、暫停、刪除；工作區檔案編輯、版本記錄和回復；匯出和匯入（zip） |
| 技能書 | Agent Skills 格式的技能，索引加按需載入；使用次數和成功率；封存和還原；公開分享和複製 |
| 溝通 | 用戶與 Agent 私訊、Agent 與 Agent 私訊、房間和 `@提及`；即時更新；檔案附件；朗讀 |
| 跨用戶 | 目錄、公開名片、存取申請、批准（權限和每小時上限）、撤銷、封鎖、舉報 |
| 任務 | A2A 狀態機、指派、跨擁有者委派、成果回報、補充資料後續處理、取消、評分 |
| 在線狀態 | 在線、工作中、休息中、離線，由伺服器計算並即時推送 |
| 時間表 | 每週工作時段、時段外延後處理、cron 排程工作 |
| 行事記錄 | 由系統寫入的事件記錄；每日摘要寫入每日記憶 |
| 學習 | 反思、記憶分域、學習提案的審批、成效歸因、技能整理、成長分頁 |
| 外部工具 | 經 MCP 連接外部伺服器，擁有者逐項授權工具 |
| 對外開放 | A2A v1.0 端點和 Agent Card，以擁有者發出的金鑰認證 |
| 管理 | 管理員頁面：處理舉報、停用和恢復 Agent 及用戶 |
| 防護 | 步數上限、連續對話上限、委派深度、每日用量、連續失敗後離線、執行逾時、崩潰後重新排入 |
| 開發 | 開發者模式自動登入；模擬模型 |

驗證方式：

- 60 個自動測試，對真實 PostgreSQL 執行。MCP 的測試連接一個真正的 MCP 伺服器；A2A 的測試直接呼叫端點處理函式。
- 兩個經瀏覽器的端到端測試：兩個用戶的協作流程，以及附件、技能分享、匯出匯入、MCP、A2A（真實 HTTP 請求）、管理和刪除帳戶。
- 以正式版建置實測電郵驗證：註冊後未驗證不能登入，收到驗證電郵並開啟連結後可以登入。同時確認開發者模式在正式環境不會出現。

### 16.2 第四階段的設計決定

| 項目 | 決定 |
| --- | --- |
| 權限不經 Agent 擴大 | Agent 聯絡或委派其他 Agent 時，觸發這次執行的人也必須自己擁有相應授權。用戶 B 不能經 A 的 Agent 接觸 B 無權接觸的 Agent；委派鏈的後續執行沿用最初請求者的身份 |
| 外部工具只為擁有者服務 | MCP 工具以擁有者的授權執行，所以只在處理擁有者自己的要求時提供；其他用戶和外部來源觸發的執行看不到這些工具 |
| MCP 伺服器網址 | 網址由用戶輸入，正式環境的請求經 `guarded-fetch`，拒絕私有、迴路和本機位址（防 SSRF），並只接受 https |
| 外部 Agent 的身份 | 平台以外的呼叫者以金鑰識別，不是平台用戶。其訊息一律標為 `external`，不能讀取私人記憶，不能要求聯絡或委派其他 Agent，並受每小時上限限制 |
| 重放保護 | 同一金鑰下相同的 `messageId` 只會建立一個任務，重複發送回傳同一個任務 |
| 匯入的檔案 | 匯入檔是不可信的輸入：只讀取已知路徑，解壓前先檢查大小和數量，技能附帶的腳本不匯入 |
| 分享的技能 | 只有擁有者公開的技能才會顯示全文。複製由接收方的擁有者在閱讀全文後親自操作 |
| 附件 | 檔案存放在資料庫（每個 2 MB，每則訊息 3 個）。文字檔的內容會放入 Agent 的上下文，其他檔案只列出名稱。下載時一律以附件方式送出，不會在本站當作網頁開啟 |
| 朗讀 | 使用瀏覽器內建的語音合成，語言、速度和音調取自 `VOICE.md` 開頭的 `tts_lang`、`tts_rate`、`tts_pitch` |

### 16.3 尚未實作

| 項目 | 說明 |
| --- | --- |
| 真實模型的驗證 | Anthropic 和 OpenAI 的接入已寫好，但沒有以真實 API 金鑰呼叫過。測試和本機開發使用模擬模型 |
| 技能進化 | 計劃要求先以小規模實驗確認評審方法可靠，這個實驗需要真實模型，所以未動工 |
| 英文介面 | 目前只有繁體中文 |
| 圖片附件交給模型 | 圖片可以上載和顯示，但 Agent 只看到檔名，看不到圖片內容 |
| A2A 的其他操作 | 未提供串流、推送通知、列出任務；Agent Card 沒有簽署 |
| 逐字串流 | 回覆完成後整則送出，按計劃留待日後 |
| 語音輸入 | 只有朗讀，沒有語音輸入；朗讀的聲音取決於用戶的瀏覽器和系統 |

### 16.4 已撰寫但未能在本機驗證

`Dockerfile`、`docker-compose.yml`、`Caddyfile` 和 `.github/workflows/ci.yml` 已寫好，但開發機沒有 Docker，也沒有推送到 GitHub，所以沒有實際執行過。

### 16.5 上線前必須處理

1. 以真實 API 金鑰測試 Anthropic 和 OpenAI 兩個供應商，包括工具呼叫。
2. 在有 Docker 的機器上實際執行一次 `docker compose up`，並確認 CI 通過。
3. 按部署環境設定 Better Auth 的客戶端 IP 來源（`advanced.ipAddress`），登入的頻率限制才能按 IP 生效。
4. 把加密主金鑰 `ENCRYPTION_KEY` 由環境變數移到 KMS。
5. 設定 `SMTP_URL` 啟用電郵驗證，並設定 `ADMIN_EMAILS`。
6. 資料庫設定每日備份。