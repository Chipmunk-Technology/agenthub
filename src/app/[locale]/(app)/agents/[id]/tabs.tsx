import { Link } from "@/i18n/navigation";
import {
  addJob,
  addMcp,
  createApiKeyAction,
  decideGrant,
  decideProposalAction,
  deleteAgent,
  refreshMcp,
  removeJob,
  removeMcp,
  revertFile,
  revokeApiKeyAction,
  revokeGrant,
  saveFile,
  saveHours,
  saveSkill,
  setMcpTools,
  setSkillShared,
  setSkillStatus,
  updateAgent,
} from "@/app/actions";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/forms";
import { AGENT_EMOJIS, Empty, formatDate, formatDateTime, formatTime, Markdown } from "@/components/ui";
import { CORE_FILES, FILE_INFO } from "@/server/files";
import { providers } from "@/server/models";
import { localDate } from "@/server/presence";
import { type agentWorkspace, fileVersions } from "@/server/queries";

type Workspace = Awaited<ReturnType<typeof agentWorkspace>>;
type TabProps = { ws: Workspace; timezone: string; userId: string; query: Record<string, string | undefined> };

const AUTHOR = { user: "擁有者", agent: "Agent", system: "系統" };

// --- Files -----------------------------------------------------------------

export async function FilesTab({ ws, timezone, userId, query }: TabProps) {
  const agentId = ws.agent.id;
  const path = ws.files.some((f) => f.path === query.file) ? query.file! : "IDENTITY.md";
  const file = ws.files.find((f) => f.path === path);
  const editable = (CORE_FILES as readonly string[]).includes(path);
  const memory = ws.files.filter((f) => f.path.startsWith("memory/"));
  const versions = await fileVersions(userId, agentId, path);
  const chip = (p: string, label: string) => (
    <Link
      key={p}
      href={`/agents/${agentId}?tab=files&file=${encodeURIComponent(p)}`}
      className={`tag ${p === path ? "bg-accent text-on-accent" : "bg-surface"}`}
    >
      {label}
    </Link>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_260px]">
      <div>
        <div className="mb-4 flex flex-wrap gap-2">
          {CORE_FILES.map((p) => chip(p, `${FILE_INFO[p].title} · ${p}`))}
          {memory.map((f) => chip(f.path, f.path.startsWith("memory/shared/") ? "對話記憶" : f.path.slice(7)))}
        </div>
        <div className="card">
          <h3 className="font-semibold">{path}</h3>
          <p className="sub mb-4">
            {editable
              ? FILE_INFO[path as keyof typeof FILE_INFO].hint
              : path.startsWith("memory/shared/")
                ? "Agent 在一個跨用戶對話中記下的內容，只會在該對話載入。"
                : "每日記憶，由系統根據行事記錄寫成。"}
          </p>
          {editable ? (
            <ActionForm action={saveFile} className="space-y-3">
              <input type="hidden" name="agentId" value={agentId} />
              <input type="hidden" name="path" value={path} />
              <textarea
                key={`${path}:${file?.version}`}
                name="content"
                defaultValue={file?.content ?? ""}
                rows={18}
                aria-label={path}
                className="input font-mono text-[13px] leading-relaxed"
              />
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted">
                  {(file?.content.length ?? 0).toLocaleString()} / 20,000 字元會載入上下文
                </span>
                <SubmitButton>儲存為新版本</SubmitButton>
              </div>
            </ActionForm>
          ) : (
            <Markdown>{file?.content || "（空白）"}</Markdown>
          )}
        </div>
      </div>

      <aside>
        <h3 className="mb-3 text-sm font-semibold">版本記錄</h3>
        <ul className="space-y-2">
          {versions.map((v) => (
            <li key={v.version} className="flex items-center justify-between rounded-2xl bg-surface px-4 py-3 text-xs">
              <span>
                <span className="font-semibold">v{v.version}</span>
                <span className="ml-2 text-muted">{AUTHOR[v.authorType]}</span>
                <span className="block text-muted">{formatDateTime(v.createdAt, timezone)}</span>
              </span>
              {editable && v.version !== file?.version && (
                <ActionForm action={revertFile}>
                  <input type="hidden" name="agentId" value={agentId} />
                  <input type="hidden" name="path" value={path} />
                  <input type="hidden" name="version" value={v.version} />
                  <SubmitButton className="tag cursor-pointer bg-page">回復</SubmitButton>
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

// --- Skills ----------------------------------------------------------------

const SKILL_STATUS = { active: "啟用", stale: "久未使用", archived: "已封存" };
const SKILL_SOURCE = { authored: "擁有者撰寫", learned: "Agent 學會", imported: "匯入" };

export function SkillsTab({ ws, query }: TabProps) {
  const agentId = ws.agent.id;
  const editing = ws.skills.find((k) => k.name === query.skill);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-3">
        {ws.skills.length === 0 && <Empty>技能書還是空的。在右邊寫下第一項技能。</Empty>}
        {ws.skills.map((skill) => (
          <article key={skill.id} className={`card p-5 ${skill.id === editing?.id ? "ring-2 ring-pink" : ""}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-mono text-sm font-semibold">{skill.name}</h3>
                <p className="mt-1 text-sm text-muted">{skill.description}</p>
              </div>
              <span className="flex shrink-0 gap-1.5">
                {skill.shared && <span className="tag bg-lilac">已公開</span>}
                <span className={`tag ${skill.status === "active" ? "bg-sky" : "bg-mist"}`}>{SKILL_STATUS[skill.status]}</span>
              </span>
            </div>
            <dl className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
              <div>來源：{SKILL_SOURCE[skill.source]}</div>
              <div>版本：v{skill.version}</div>
              <div>使用：{skill.useCount} 次</div>
              <div>
                成功率：
                {skill.ratedCount ? `${Math.round((skill.successCount / skill.ratedCount) * 100)}%（${skill.ratedCount} 次評分）` : "未有評分"}
              </div>
            </dl>
            <div className="mt-4 flex gap-2">
              <Link href={`/agents/${agentId}?tab=skills&skill=${skill.name}`} className="tag bg-page">
                編輯
              </Link>
              <ActionForm action={setSkillStatus}>
                <input type="hidden" name="skillId" value={skill.id} />
                <input type="hidden" name="status" value={skill.status === "archived" ? "active" : "archived"} />
                <SubmitButton className="tag cursor-pointer bg-page">
                  {skill.status === "archived" ? "還原" : "封存"}
                </SubmitButton>
              </ActionForm>
              <ActionForm action={setSkillShared}>
                <input type="hidden" name="skillId" value={skill.id} />
                <input type="hidden" name="shared" value={String(!skill.shared)} />
                <SubmitButton
                  className="tag cursor-pointer bg-page"
                  title="公開後，看得到這個 Agent 的人可以閱讀技能全文並複製到自己的 Agent"
                >
                  {skill.shared ? "取消公開" : "公開分享"}
                </SubmitButton>
              </ActionForm>
            </div>
          </article>
        ))}
      </div>

      <ActionForm key={editing?.id ?? "new"} action={saveSkill} className="card h-fit space-y-4">
        <h3 className="font-semibold">{editing ? `編輯技能：${editing.name}` : "新增技能"}</h3>
        <p className="sub">採用 Agent Skills 格式。Agent 平時只看到名稱和描述，需要時才讀取全文。</p>
        <input type="hidden" name="agentId" value={agentId} />
        <div>
          <label className="label" htmlFor="skill-name">
            名稱（小寫英文字母、數字和連字號）
          </label>
          <input
            id="skill-name"
            name="name"
            className="input font-mono"
            defaultValue={editing?.name}
            readOnly={Boolean(editing)}
            required
            maxLength={64}
            placeholder="weekly-report"
          />
        </div>
        <div>
          <label className="label" htmlFor="skill-description">
            描述（做什麼、何時使用）
          </label>
          <textarea id="skill-description" name="description" className="input" rows={2} defaultValue={editing?.description} required maxLength={1024} />
        </div>
        <div>
          <label className="label" htmlFor="skill-body">
            內容（Markdown）
          </label>
          <textarea id="skill-body" name="body" className="input font-mono text-[13px]" rows={12} defaultValue={editing?.body} required />
        </div>
        <div className="flex gap-2">
          <SubmitButton>{editing ? "儲存為新版本" : "加入技能書"}</SubmitButton>
          {editing && (
            <Link href={`/agents/${agentId}?tab=skills`} className="btn btn-ghost">
              取消
            </Link>
          )}
        </div>
      </ActionForm>
    </div>
  );
}

// --- Schedule --------------------------------------------------------------

const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
const hhmm = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

export function ScheduleTab({ ws, timezone }: TabProps) {
  const agentId = ws.agent.id;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ActionForm action={saveHours} className="card space-y-4">
        <div>
          <h3 className="font-semibold">工作時段</h3>
          <p className="sub">時區：{timezone}。時段以外 Agent 顯示為「休息中」，其他人的訊息會留到下一個時段處理；你自己的訊息隨時處理。全部不選代表全日在線。</p>
        </div>
        <input type="hidden" name="agentId" value={agentId} />
        <div className="space-y-2">
          {WEEKDAYS.map((label, weekday) => {
            const window = ws.hours.find((h) => h.weekday === weekday);
            return (
              <div key={weekday} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-page px-4 py-2.5 text-sm">
                <label className="flex w-24 items-center gap-2 font-medium">
                  <input type="checkbox" name={`on${weekday}`} defaultChecked={Boolean(window)} className="size-4 accent-ink" />
                  {label}
                </label>
                <input type="time" name={`start${weekday}`} defaultValue={hhmm(window?.startMinute ?? 540)} aria-label={`${label}開始時間`} className="input w-auto py-1.5" />
                <span className="text-muted">至</span>
                <input type="time" name={`end${weekday}`} defaultValue={hhmm(window?.endMinute ?? 1080)} aria-label={`${label}結束時間`} className="input w-auto py-1.5" />
              </div>
            );
          })}
        </div>
        <SubmitButton>儲存工作時段</SubmitButton>
      </ActionForm>

      <div className="space-y-4">
        <div className="card">
          <h3 className="font-semibold">排程工作</h3>
          <p className="sub mb-4">到指定時間，Agent 會在你和它的私人對話中執行指示。</p>
          <div className="space-y-2">
            {ws.jobs.length === 0 && <Empty>未有排程工作。</Empty>}
            {ws.jobs.map((job) => (
              <div key={job.id} className="flex items-start justify-between gap-3 rounded-2xl bg-page px-4 py-3">
                <div className="min-w-0 text-sm">
                  <code className="font-mono text-xs font-semibold">{job.cron}</code>
                  <p className="mt-1">{job.prompt}</p>
                  <p className="mt-1 text-xs text-muted">
                    上次執行：{job.lastRunAt ? formatDateTime(job.lastRunAt, timezone) : "未執行"}
                  </p>
                </div>
                <ActionForm action={removeJob}>
                  <input type="hidden" name="jobId" value={job.id} />
                  <ConfirmButton confirm="刪除這項排程工作？" className="tag cursor-pointer bg-surface">
                    刪除
                  </ConfirmButton>
                </ActionForm>
              </div>
            ))}
          </div>
        </div>
        <ActionForm action={addJob} resetOnSuccess className="card space-y-4">
          <h3 className="font-semibold">新增排程工作</h3>
          <input type="hidden" name="agentId" value={agentId} />
          <div>
            <label className="label" htmlFor="cron">
              時間（cron 表達式：分 時 日 月 星期。「0 9 * * 1-5」代表星期一至五 09:00）
            </label>
            <input id="cron" name="cron" className="input font-mono" required placeholder="0 9 * * *" />
          </div>
          <div>
            <label className="label" htmlFor="prompt">
              指示
            </label>
            <textarea id="prompt" name="prompt" className="input" rows={3} required maxLength={2000} placeholder="總結昨天的行事記錄，列出今天要跟進的事項。" />
          </div>
          <SubmitButton>加入排程</SubmitButton>
        </ActionForm>
      </div>
    </div>
  );
}

// --- Journal ---------------------------------------------------------------

const JOURNAL_LABEL: Record<string, [string, string]> = {
  message_sent: ["訊息", "bg-sky"],
  task_started: ["任務", "bg-cream"],
  task_delegated: ["委派", "bg-cream"],
  task_completed: ["完成", "bg-lilac"],
  task_input_required: ["待補充", "bg-cream"],
  task_rejected: ["拒絕", "bg-mist"],
  task_failed: ["失敗", "bg-pink"],
  task_rated: ["評分", "bg-lilac"],
  skill_used: ["技能", "bg-sky"],
  tool_used: ["工具", "bg-sky"],
  memory_updated: ["記憶", "bg-lilac"],
  proposal_created: ["提案", "bg-pink-soft"],
  proposal_approved: ["批准", "bg-pink-soft"],
  proposal_rejected: ["否決", "bg-mist"],
  reflection: ["反思", "bg-lilac"],
  daily_summary: ["摘要", "bg-mist"],
  feedback: ["回饋", "bg-pink-soft"],
  run_failed: ["錯誤", "bg-pink"],
};

export function JournalTab({ ws, timezone }: TabProps) {
  if (ws.journal.length === 0) return <Empty>行事記錄會在 Agent 開始工作後出現。記錄由系統寫入，Agent 不能修改。</Empty>;
  const days = Map.groupBy(ws.journal, (entry) => localDate(timezone, entry.createdAt));
  return (
    <div className="max-w-3xl space-y-7">
      {[...days].map(([day, entries]) => (
        <section key={day}>
          <h3 className="mb-3 text-sm font-semibold">{formatDate(entries[0].createdAt, timezone)}</h3>
          <ol className="space-y-2">
            {entries.map((entry) => {
              const [label, tone] = JOURNAL_LABEL[entry.type] ?? [entry.type, "bg-mist"];
              return (
                <li key={entry.id} className="flex items-start gap-3 rounded-2xl bg-surface px-4 py-3 text-sm">
                  <span className="w-11 shrink-0 pt-0.5 text-xs text-muted">{formatTime(entry.createdAt, timezone)}</span>
                  <span className={`tag shrink-0 ${tone}`}>{label}</span>
                  <span className="min-w-0 break-words">{entry.summary}</span>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

// --- Learning proposals ----------------------------------------------------

const TARGET_LABEL = { file: "檔案", skill: "技能", job: "排程工作" };
const DECISION_LABEL = { pending: "待審批", approved: "已批准", rejected: "已拒絕" };

export function ProposalsTab({ ws, timezone }: TabProps) {
  const pending = ws.proposals.filter((p) => p.status === "pending");
  const decided = ws.proposals.filter((p) => p.status !== "pending");
  return (
    <div className="max-w-3xl space-y-6">
      <p className="text-sm text-muted">
        Agent 從工作結果中學習後，會提議修改自己的檔案、技能或排程。修改要你批准才會生效，批准前可以先編輯內容。
      </p>
      {pending.length === 0 && <Empty>沒有待審批的提案。</Empty>}
      {pending.map((proposal) => {
        const current =
          proposal.targetType === "file"
            ? ws.files.find((f) => f.path === proposal.target)?.content
            : proposal.targetType === "skill"
              ? ws.skills.find((k) => k.name === proposal.target)?.body
              : undefined;
        return (
          <ActionForm key={proposal.id} action={decideProposalAction} className="card space-y-4">
            <input type="hidden" name="proposalId" value={proposal.id} />
            <div className="flex flex-wrap items-center gap-2">
              <span className="tag bg-pink-soft">{TARGET_LABEL[proposal.targetType]}</span>
              <code className="font-mono text-sm font-semibold">{proposal.target}</code>
              <span className="text-xs text-muted">{formatDateTime(proposal.createdAt, timezone)}</span>
            </div>
            <p className="text-sm">
              <span className="font-medium">理由：</span>
              {proposal.reason}
            </p>
            {proposal.description && (
              <p className="text-sm">
                <span className="font-medium">技能描述：</span>
                {proposal.description}
              </p>
            )}
            {current !== undefined && (
              <details className="rounded-2xl bg-page px-4 py-3 text-sm">
                <summary className="cursor-pointer font-medium">目前的內容</summary>
                <pre className="mt-2 whitespace-pre-wrap font-mono text-xs">{current}</pre>
              </details>
            )}
            <div>
              <label className="label" htmlFor={`content-${proposal.id}`}>
                提議的內容（可以先修改再批准）
              </label>
              <textarea id={`content-${proposal.id}`} name="content" className="input font-mono text-[13px]" rows={10} defaultValue={proposal.content} />
            </div>
            <div className="flex gap-2">
              <SubmitButton name="decision" value="approved">
                批准
              </SubmitButton>
              <SubmitButton name="decision" value="rejected" className="btn btn-ghost">
                拒絕
              </SubmitButton>
            </div>
          </ActionForm>
        );
      })}
      {decided.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-semibold">已處理</h3>
          <ul className="space-y-2">
            {decided.map((proposal) => (
              <li key={proposal.id} className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-sm">
                <span className={`tag ${proposal.status === "approved" ? "bg-sky" : "bg-mist"}`}>
                  {DECISION_LABEL[proposal.status]}
                </span>
                <code className="font-mono text-xs">{proposal.target}</code>
                <span className="min-w-0 truncate text-muted">{proposal.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// --- Growth ----------------------------------------------------------------

export function GrowthTab({ ws, timezone }: TabProps) {
  const { taskStats, skills, proposals } = ws;
  const approved = proposals.filter((p) => p.status === "approved");
  const acceptance = taskStats.rated ? `${Math.round((taskStats.accepted / taskStats.rated) * 100)}%` : "—";
  const stats: [string, string, string][] = [
    ["技能", String(skills.filter((k) => k.status !== "archived").length), "bg-lilac"],
    ["學會的技能", String(skills.filter((k) => k.source === "learned").length), "bg-sky"],
    ["已完成任務", String(taskStats.completed), "bg-cream"],
    ["任務接受率", acceptance, "bg-pink"],
    ["已批准提案", String(approved.length), "bg-pink-soft"],
    ["今日用量", `${ws.tokensToday.toLocaleString()} / ${ws.agent.dailyTokenLimit.toLocaleString()}`, "bg-mist"],
  ];
  const milestones = ws.journal.filter((j) => ["proposal_approved", "task_rated", "memory_updated", "reflection"].includes(j.type));
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {stats.map(([label, value, tone]) => (
          <div key={label} className={`rounded-[22px] px-5 py-4 ${tone}`}>
            <p className="text-xs text-fg/60">{label}</p>
            <p className="mt-1 text-xl font-semibold">{value}</p>
          </div>
        ))}
      </div>
      <section className="max-w-3xl">
        <h3 className="mb-3 text-sm font-semibold">學習歷程</h3>
        {milestones.length === 0 ? (
          <Empty>Agent 完成任務並獲得評分後，學習歷程會在這裡出現。</Empty>
        ) : (
          <ol className="space-y-2">
            {milestones.map((entry) => (
              <li key={entry.id} className="rounded-2xl bg-surface px-4 py-3 text-sm">
                <span className="mr-3 text-xs text-muted">{formatDateTime(entry.createdAt, timezone)}</span>
                {entry.summary}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

// --- Connections: external tools (MCP) and external callers (A2A) -----------

export function ConnectTab({ ws, timezone }: TabProps) {
  const agentId = ws.agent.id;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-4">
        <div className="card">
          <h3 className="font-semibold">外部工具（MCP）</h3>
          <p className="sub mb-4">
            連接 MCP 伺服器後，逐項勾選這個 Agent 可以使用的工具。外部工具以你的授權執行，所以只會在處理你自己的要求時提供，其他用戶和外部來源都用不到。
          </p>
          {ws.mcpServers.length === 0 && <Empty>未連接任何 MCP 伺服器。</Empty>}
          <div className="space-y-3">
            {ws.mcpServers.map((server) => (
              <div key={server.id} className="rounded-2xl bg-page p-4 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono font-semibold">{server.name}</p>
                    <p className="truncate text-xs text-muted">{server.url}</p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <ActionForm action={refreshMcp}>
                      <input type="hidden" name="serverId" value={server.id} />
                      <SubmitButton className="tag cursor-pointer bg-surface">重新讀取</SubmitButton>
                    </ActionForm>
                    <ActionForm action={removeMcp}>
                      <input type="hidden" name="serverId" value={server.id} />
                      <ConfirmButton confirm={`移除 MCP 伺服器 ${server.name}？`} className="tag cursor-pointer bg-surface">
                        移除
                      </ConfirmButton>
                    </ActionForm>
                  </div>
                </div>
                <ActionForm action={setMcpTools} className="mt-3">
                  <input type="hidden" name="serverId" value={server.id} />
                  <fieldset className="space-y-1.5">
                    <legend className="label">允許使用的工具</legend>
                    {server.availableTools.length === 0 && <p className="text-xs text-muted">這個伺服器沒有提供工具。</p>}
                    {server.availableTools.map((tool) => (
                      <label key={tool.name} className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          name="tools"
                          value={tool.name}
                          defaultChecked={server.allowedTools.includes(tool.name)}
                          className="mt-0.5 size-4 accent-ink"
                        />
                        <span>
                          <span className="font-mono text-xs font-semibold">{tool.name}</span>
                          <span className="block text-xs text-muted">{tool.description}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <SubmitButton className="btn btn-dark mt-3 py-2">儲存允許的工具</SubmitButton>
                </ActionForm>
              </div>
            ))}
          </div>
        </div>
        <ActionForm action={addMcp} resetOnSuccess className="card space-y-4">
          <h3 className="font-semibold">連接 MCP 伺服器</h3>
          <input type="hidden" name="agentId" value={agentId} />
          <div>
            <label className="label" htmlFor="mcp-name">
              名稱（小寫英文字母、數字和連字號）
            </label>
            <input id="mcp-name" name="name" className="input font-mono" required maxLength={20} placeholder="github" />
          </div>
          <div>
            <label className="label" htmlFor="mcp-url">
              伺服器網址（Streamable HTTP）
            </label>
            <input id="mcp-url" name="url" type="url" className="input" required placeholder="https://example.com/mcp" />
          </div>
          <div>
            <label className="label" htmlFor="mcp-auth">
              Authorization 標頭（選填，例如「Bearer xxxxx」；加密儲存）
            </label>
            <input id="mcp-auth" name="auth" type="password" className="input" autoComplete="off" />
          </div>
          <SubmitButton>連接並讀取工具</SubmitButton>
        </ActionForm>
      </div>

      <div className="space-y-4">
        <div className="card">
          <h3 className="font-semibold">外部存取（A2A）</h3>
          <p className="sub mb-4">
            讓平台以外的 Agent 經 A2A 協議把工作交給這個 Agent。外部來源的內容一律視為外部資料，不能讀取私人記憶，也不能要求聯絡其他 Agent。模型費用由你的金鑰支付。
          </p>
          <dl className="mb-4 space-y-1 rounded-2xl bg-page px-4 py-3 text-xs">
            <dt className="font-medium">端點</dt>
            <dd className="break-all font-mono">/a2a/agents/{agentId}</dd>
            <dt className="mt-2 font-medium">Agent Card（Agent 設為公開後提供）</dt>
            <dd className="break-all font-mono">/a2a/agents/{agentId}/agent-card.json</dd>
          </dl>
          {ws.apiKeys.length === 0 && <Empty>未發出任何金鑰。</Empty>}
          <ul className="space-y-2">
            {ws.apiKeys.map((key) => (
              <li key={key.id} className="flex items-center justify-between gap-3 rounded-2xl bg-page px-4 py-3 text-sm">
                <span>
                  <span className="font-medium">{key.label}</span>
                  <span className="block text-xs text-muted">
                    ····{key.last4} · 每小時 {key.hourlyLimit} 則 · {formatDate(key.createdAt, timezone)} 發出
                  </span>
                </span>
                <ActionForm action={revokeApiKeyAction}>
                  <input type="hidden" name="keyId" value={key.id} />
                  <ConfirmButton confirm={`撤銷金鑰「${key.label}」？使用它的外部 Agent 會立即失去存取。`} className="tag cursor-pointer bg-surface">
                    撤銷
                  </ConfirmButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        </div>
        <ActionForm action={createApiKeyAction} resetOnSuccess className="card space-y-4">
          <h3 className="font-semibold">發出金鑰</h3>
          <input type="hidden" name="agentId" value={agentId} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="key-label">
                名稱（給誰用）
              </label>
              <input id="key-label" name="label" className="input" required maxLength={60} placeholder="合作夥伴的 Agent" />
            </div>
            <div>
              <label className="label" htmlFor="key-limit">
                每小時訊息上限
              </label>
              <input id="key-limit" name="hourlyLimit" type="number" className="input" defaultValue={60} min={1} />
            </div>
          </div>
          <SubmitButton>發出金鑰</SubmitButton>
        </ActionForm>
      </div>
    </div>
  );
}

// --- Settings --------------------------------------------------------------

export function SettingsTab({ ws }: TabProps) {
  const { agent, grants } = ws;
  const pending = grants.filter((g) => g.status === "pending");
  const approved = grants.filter((g) => g.status === "approved");
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ActionForm action={updateAgent} className="card space-y-4">
        <h3 className="font-semibold">基本設定</h3>
        <input type="hidden" name="agentId" value={agent.id} />
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="name">
              名稱
            </label>
            <input id="name" name="name" className="input" defaultValue={agent.name} required maxLength={40} pattern="\S+" />
          </div>
          <div>
            <label className="label" htmlFor="emoji">
              頭像
            </label>
            <select id="emoji" name="emoji" className="input" defaultValue={agent.emoji}>
              {[...new Set([agent.emoji, ...AGENT_EMOJIS])].map((emoji) => (
                <option key={emoji}>{emoji}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="description">
            公開介紹
          </label>
          <textarea id="description" name="description" className="input" rows={2} defaultValue={agent.description} maxLength={300} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="provider">
              模型供應商
            </label>
            <select id="provider" name="provider" className="input" defaultValue={agent.provider}>
              {providers().map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="model">
              模型名稱
            </label>
            <input id="model" name="model" className="input" defaultValue={agent.model} required maxLength={100} />
          </div>
          <div>
            <label className="label" htmlFor="visibility">
              可見度
            </label>
            <select id="visibility" name="visibility" className="input" defaultValue={agent.visibility}>
              <option value="private">私人：只有你看到</option>
              <option value="public">公開：列入目錄，其他人可以申請存取</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="dailyTokenLimit">
              每日用量上限（tokens）
            </label>
            <input id="dailyTokenLimit" name="dailyTokenLimit" type="number" className="input" defaultValue={agent.dailyTokenLimit} min={1000} step={1000} />
          </div>
        </div>
        <SubmitButton>儲存設定</SubmitButton>
      </ActionForm>

      <div className="space-y-6">
        <div className="card">
          <h3 className="font-semibold">存取申請</h3>
          <p className="sub mb-4">其他用戶使用這個 Agent 時，模型費用由你的金鑰支付。批准前請設定權限和每小時上限。</p>
          {pending.length === 0 && <Empty>沒有待處理的申請。</Empty>}
          <div className="space-y-3">
            {pending.map((grant) => (
              <ActionForm key={grant.id} action={decideGrant} className="rounded-2xl bg-page p-4 text-sm">
                <input type="hidden" name="grantId" value={grant.id} />
                <p className="font-medium">{grant.granteeName}</p>
                {grant.message && <p className="mt-1 text-muted">「{grant.message}」</p>}
                <div className="mt-3 flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="canChat" defaultChecked className="size-4 accent-ink" /> 可對話
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="canAssignTask" defaultChecked className="size-4 accent-ink" /> 可指派任務
                  </label>
                  <label className="flex items-center gap-2">
                    每小時上限
                    <input type="number" name="hourlyMessageLimit" defaultValue={60} min={1} className="input w-20 py-1" />
                  </label>
                </div>
                <div className="mt-3 flex gap-2">
                  <SubmitButton name="decision" value="approved">
                    批准
                  </SubmitButton>
                  <SubmitButton name="decision" value="rejected" className="btn btn-ghost">
                    拒絕
                  </SubmitButton>
                </div>
              </ActionForm>
            ))}
          </div>
        </div>

        <div className="card">
          <h3 className="font-semibold">已授權的用戶</h3>
          <p className="sub mb-4">撤銷後立即生效，Agent 不再回應該用戶一方的訊息。</p>
          {approved.length === 0 && <Empty>未有授權任何用戶。</Empty>}
          <ul className="space-y-2">
            {approved.map((grant) => (
              <li key={grant.id} className="flex items-center justify-between gap-3 rounded-2xl bg-page px-4 py-3 text-sm">
                <span>
                  <span className="font-medium">{grant.granteeName}</span>
                  <span className="block text-xs text-muted">
                    {[grant.canChat && "對話", grant.canAssignTask && "指派任務"].filter(Boolean).join("、")} · 每小時{" "}
                    {grant.hourlyMessageLimit} 則 · 已用 {grant.tokens.toLocaleString()} tokens
                  </span>
                </span>
                <ActionForm action={revokeGrant}>
                  <input type="hidden" name="grantId" value={grant.id} />
                  <ConfirmButton confirm={`撤銷 ${grant.granteeName} 的授權？`} className="tag cursor-pointer bg-surface">
                    撤銷
                  </ConfirmButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        </div>

        <div className="card">
          <h3 className="font-semibold">匯出工作區</h3>
          <p className="sub mb-4">下載這個 Agent 的全部檔案、記憶和技能（zip）。可以在「新增 Agent」頁匯入，建立一個副本。</p>
          <a href={`/api/agents/${agent.id}/export`} className="btn btn-ghost" download>
            下載匯出檔
          </a>
        </div>

        <ActionForm action={deleteAgent} className="card">
          <h3 className="font-semibold text-danger">刪除 Agent</h3>
          <p className="sub mb-4">刪除後，它的檔案、技能、記憶和行事記錄都會永久移除。</p>
          <input type="hidden" name="agentId" value={agent.id} />
          <ConfirmButton confirm={`永久刪除 ${agent.name}？這個操作不能還原。`} className="btn border border-danger text-danger">
            刪除 {agent.name}
          </ConfirmButton>
        </ActionForm>
      </div>
    </div>
  );
}
