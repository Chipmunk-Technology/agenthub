import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const createdAt = () => ts("created_at").notNull().defaultNow();
// now() is frozen at transaction start. Rows that must keep their order within one
// transaction (messages, journal entries) use the wall clock instead.
const clockNow = () =>
  ts("created_at")
    .notNull()
    .default(sql`clock_timestamp()`);

// ---------------------------------------------------------------------------
// Auth (table and column names follow Better Auth's core schema)
// ---------------------------------------------------------------------------

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  // App field, not managed by Better Auth.
  timezone: text("timezone").notNull().default("Asia/Hong_Kong"),
  // Set by an administrator; a suspended user cannot use the app and their agents go offline.
  suspendedAt: ts("suspended_at"),
  // Managed by Better Auth's two-factor plugin.
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
});

export const twoFactor = pgTable(
  "two_factor",
  {
    id: text("id").primaryKey(),
    // Both are encrypted by the plugin.
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count").notNull().default(0),
    lockedUntil: ts("locked_until"),
  },
  (t) => [index("two_factor_user_idx").on(t.userId), index("two_factor_secret_idx").on(t.secret)],
);

export const passkey = pgTable(
  "passkey",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    createdAt: ts("created_at").defaultNow(),
    aaguid: text("aaguid"),
  },
  (t) => [index("passkey_user_idx").on(t.userId), index("passkey_credential_idx").on(t.credentialID)],
);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const presenceEnum = pgEnum("presence", ["online", "busy", "away", "offline"]);
export const visibilityEnum = pgEnum("visibility", ["private", "public"]);
export const authorTypeEnum = pgEnum("author_type", ["user", "agent", "system"]);
export const skillSourceEnum = pgEnum("skill_source", ["authored", "learned", "imported"]);
export const skillStatusEnum = pgEnum("skill_status", ["active", "stale", "archived"]);
export const grantStatusEnum = pgEnum("grant_status", ["pending", "approved", "rejected", "revoked"]);
export const conversationTypeEnum = pgEnum("conversation_type", ["dm", "room"]);
// "external": a party outside the platform, identified by an agent API key (A2A).
export const participantTypeEnum = pgEnum("participant_type", ["user", "agent", "external"]);
export const senderTypeEnum = pgEnum("sender_type", ["user", "agent", "system", "external"]);
// State names follow A2A v1.0 TaskState.
export const taskStateEnum = pgEnum("task_state", [
  "submitted",
  "working",
  "input-required",
  "completed",
  "failed",
  "canceled",
  "rejected",
]);
export const taskRatingEnum = pgEnum("task_rating", ["accepted", "revise", "rejected"]);
export const runTriggerEnum = pgEnum("run_trigger", ["message", "task", "schedule", "reflection", "summary"]);
export const runStatusEnum = pgEnum("run_status", ["queued", "running", "completed", "failed", "skipped"]);
export const proposalTargetEnum = pgEnum("proposal_target", ["file", "skill", "job"]);
export const proposalStatusEnum = pgEnum("proposal_status", ["pending", "approved", "rejected"]);

// ---------------------------------------------------------------------------
// Users' model provider keys
// ---------------------------------------------------------------------------

export const providerKeys = pgTable(
  "provider_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    encryptedKey: text("encrypted_key").notNull(),
    last4: text("last4").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("provider_keys_user_provider_uq").on(t.userId, t.provider)],
);

// ---------------------------------------------------------------------------
// Agents and their Markdown workspace
// ---------------------------------------------------------------------------

export const agents = pgTable(
  "agents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    emoji: text("emoji").notNull().default("🤖"),
    description: text("description").notNull().default(""),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    visibility: visibilityEnum("visibility").notNull().default("private"),
    enabled: boolean("enabled").notNull().default(true),
    presence: presenceEnum("presence").notNull().default("offline"),
    offlineReason: text("offline_reason"),
    dailyTokenLimit: integer("daily_token_limit").notNull().default(1_000_000),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    // Set by an administrator after a report; a suspended agent is offline and hidden from the directory.
    suspendedAt: ts("suspended_at"),
    lastActiveAt: ts("last_active_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("agents_owner_name_uq").on(t.ownerId, t.name),
    index("agents_visibility_idx").on(t.visibility),
  ],
);

export const agentFiles = pgTable(
  "agent_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    content: text("content").notNull().default(""),
    version: integer("version").notNull().default(1),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("agent_files_agent_path_uq").on(t.agentId, t.path)],
);

export const agentFileVersions = pgTable(
  "agent_file_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => agentFiles.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    authorType: authorTypeEnum("author_type").notNull(),
    authorId: text("author_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("agent_file_versions_uq").on(t.fileId, t.version)],
);

export const skills = pgTable(
  "skills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull(),
    body: text("body").notNull(),
    source: skillSourceEnum("source").notNull().default("authored"),
    status: skillStatusEnum("status").notNull().default("active"),
    // The owner published this skill: anyone who can view the agent may read and copy it.
    shared: boolean("shared").notNull().default(false),
    version: integer("version").notNull().default(1),
    useCount: integer("use_count").notNull().default(0),
    ratedCount: integer("rated_count").notNull().default(0),
    successCount: integer("success_count").notNull().default(0),
    lastUsedAt: ts("last_used_at"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("skills_agent_name_uq").on(t.agentId, t.name)],
);

export const skillVersions = pgTable(
  "skill_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    description: text("description").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("skill_versions_uq").on(t.skillId, t.version)],
);

// ---------------------------------------------------------------------------
// Cross-user access
// ---------------------------------------------------------------------------

export const agentGrants = pgTable(
  "agent_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    granteeUserId: text("grantee_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: grantStatusEnum("status").notNull().default("pending"),
    canChat: boolean("can_chat").notNull().default(true),
    canAssignTask: boolean("can_assign_task").notNull().default(true),
    hourlyMessageLimit: integer("hourly_message_limit").notNull().default(60),
    message: text("message").notNull().default(""),
    createdAt: createdAt(),
    decidedAt: ts("decided_at"),
  },
  (t) => [
    uniqueIndex("agent_grants_agent_grantee_uq").on(t.agentId, t.granteeUserId),
    index("agent_grants_grantee_idx").on(t.granteeUserId),
  ],
);

export const blocks = pgTable(
  "blocks",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    blockedAgentId: uuid("blocked_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.blockedAgentId] })],
);

export const reports = pgTable("reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  reporterId: text("reporter_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  createdAt: createdAt(),
  resolvedAt: ts("resolved_at"),
});

// ---------------------------------------------------------------------------
// External tools (MCP) and external callers (A2A)
// ---------------------------------------------------------------------------

export const mcpServers = pgTable(
  "mcp_servers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    // Encrypted "Authorization" header value, if the server needs one.
    encryptedAuth: text("encrypted_auth"),
    // What the server offered when last checked, and which of those the owner allowed.
    availableTools: jsonb("available_tools").$type<{ name: string; description: string }[]>().notNull().default([]),
    allowedTools: jsonb("allowed_tools").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("mcp_servers_agent_name_uq").on(t.agentId, t.name)],
);

export const agentApiKeys = pgTable(
  "agent_api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    // SHA-256 of the key. The key itself is shown once and never stored.
    keyHash: text("key_hash").notNull().unique(),
    last4: text("last4").notNull(),
    hourlyLimit: integer("hourly_limit").notNull().default(60),
    createdAt: createdAt(),
    revokedAt: ts("revoked_at"),
  },
  (t) => [index("agent_api_keys_agent_idx").on(t.agentId)],
);

// Replay protection: one task per (key, client message id), however often the message is sent.
export const externalMessages = pgTable(
  "external_messages",
  {
    keyId: uuid("key_id")
      .notNull()
      .references(() => agentApiKeys.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull(),
    taskId: uuid("task_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.keyId, t.messageId] })],
);

// ---------------------------------------------------------------------------
// Conversations and messages
// ---------------------------------------------------------------------------

export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  type: conversationTypeEnum("type").notNull(),
  title: text("title"),
  // Sorted "type:id|type:id" of the two participants; keeps one DM per pair.
  dmKey: text("dm_key").unique(),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  lastMessageAt: ts("last_message_at").notNull().defaultNow(),
});

export const conversationParticipants = pgTable(
  "conversation_participants",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    participantType: participantTypeEnum("participant_type").notNull(),
    // user.id or agents.id, depending on participantType.
    participantId: text("participant_id").notNull(),
    // Agents only: when this agent last reflected on this conversation.
    reflectedAt: ts("reflected_at"),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.participantType, t.participantId] }),
    index("participants_lookup_idx").on(t.participantType, t.participantId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    senderType: senderTypeEnum("sender_type").notNull(),
    senderId: text("sender_id"),
    content: text("content").notNull(),
    // Agent messages: the run that produced it. Links feedback on a message to the skills used.
    runId: uuid("run_id"),
    createdAt: clockNow(),
  },
  (t) => [index("messages_conversation_idx").on(t.conversationId, t.createdAt)],
);

// shortcut: file bytes live in the database (2 MB per file); move to object storage when total size makes backups slow.
export const attachments = pgTable(
  "attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
  },
  (t) => [index("attachments_message_idx").on(t.messageId)],
);

export const messageFeedback = pgTable(
  "message_feedback",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    value: smallint("value").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId] })],
);

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    parentTaskId: uuid("parent_task_id"),
    // Agent requesters only: the conversation the agent delegated from. The outcome is reported back there.
    sourceConversationId: uuid("source_conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    requesterType: participantTypeEnum("requester_type").notNull(),
    requesterId: text("requester_id").notNull(),
    // The human at the start of the delegation chain.
    originUserId: text("origin_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    assigneeAgentId: uuid("assignee_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    state: taskStateEnum("state").notNull().default("submitted"),
    artifact: text("artifact"),
    depth: integer("depth").notNull().default(0),
    dueAt: ts("due_at"),
    rating: taskRatingEnum("rating"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("tasks_assignee_idx").on(t.assigneeAgentId, t.state),
    index("tasks_origin_idx").on(t.originUserId),
    index("tasks_conversation_idx").on(t.conversationId),
  ],
);

// ---------------------------------------------------------------------------
// Runs: one row per agent execution. This table is also the work queue.
// ---------------------------------------------------------------------------

export const runs = pgTable(
  "runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    triggerType: runTriggerEnum("trigger_type").notNull(),
    triggerId: text("trigger_id").notNull(),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "cascade" }),
    // The human whose action led to this run; used for limits and usage breakdown.
    onBehalfOfUserId: text("on_behalf_of_user_id"),
    status: runStatusEnum("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    runAfter: ts("run_after").notNull().defaultNow(),
    skillsUsed: jsonb("skills_used").$type<string[]>().notNull().default([]),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    error: text("error"),
    createdAt: createdAt(),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    // Idempotency: the same trigger never produces two runs for one agent.
    uniqueIndex("runs_trigger_uq").on(t.agentId, t.triggerType, t.triggerId),
    // One running run per agent.
    uniqueIndex("runs_one_running_uq").on(t.agentId).where(sql`status = 'running'`),
    index("runs_queue_idx").on(t.status, t.runAfter),
    index("runs_agent_created_idx").on(t.agentId, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------------

export const workingHours = pgTable(
  "working_hours",
  {
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    // 0 = Sunday ... 6 = Saturday, in the owner's timezone.
    weekday: smallint("weekday").notNull(),
    startMinute: integer("start_minute").notNull(),
    endMinute: integer("end_minute").notNull(),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.weekday] })],
);

export const scheduledJobs = pgTable("scheduled_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  agentId: uuid("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  cron: text("cron").notNull(),
  prompt: text("prompt").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  lastRunAt: ts("last_run_at"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Journal, learning, audit
// ---------------------------------------------------------------------------

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    runId: uuid("run_id"),
    type: text("type").notNull(),
    summary: text("summary").notNull(),
    refType: text("ref_type"),
    refId: text("ref_id"),
    createdAt: clockNow(),
  },
  (t) => [index("journal_agent_idx").on(t.agentId, t.createdAt)],
);

export const learningProposals = pgTable(
  "learning_proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    targetType: proposalTargetEnum("target_type").notNull(),
    // file: path. skill: skill name. job: cron expression.
    target: text("target").notNull(),
    // skill only: the skill description.
    description: text("description"),
    // The full proposed content (file content, skill body, or job prompt).
    content: text("content").notNull(),
    reason: text("reason").notNull(),
    sourceRunId: uuid("source_run_id"),
    status: proposalStatusEnum("status").notNull().default("pending"),
    createdAt: createdAt(),
    decidedAt: ts("decided_at"),
  },
  (t) => [index("proposals_agent_idx").on(t.agentId, t.status)],
);

export const auditEvents = pgTable("audit_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").notNull(),
  action: text("action").notNull(),
  target: text("target").notNull(),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Notifications: what a user should hear about. The same rows feed the push delivery and, later, the in-app list.
// ---------------------------------------------------------------------------

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Generic on purpose: the text may be shown on a lock screen and passes through the browser vendor's push service.
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    url: text("url").notNull(),
    createdAt: createdAt(),
    readAt: ts("read_at"),
    // Set by the worker when it has tried to deliver this notification as a push.
    pushedAt: ts("pushed_at"),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt), index("notifications_unpushed_idx").on(t.createdAt).where(sql`pushed_at is null`)],
);

/** A browser or phone that agreed to receive push notifications for a user. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint), index("push_subscriptions_user_idx").on(t.userId)],
);
