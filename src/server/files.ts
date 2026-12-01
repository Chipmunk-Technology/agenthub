import { and, eq } from "drizzle-orm";
import { s, type Tx } from "./db";
import { HubError } from "./errors";

/** The fixed workspace files every agent has. Naming follows the OpenClaw convention; VOICE.md is ours. */
export const CORE_FILES = ["IDENTITY.md", "SOUL.md", "VOICE.md", "AGENTS.md", "USER.md", "MEMORY.md"] as const;
/** Files an agent may ask to change through a learning proposal. It can never write them directly. */
export const PROPOSABLE_FILES = ["IDENTITY.md", "SOUL.md", "VOICE.md", "AGENTS.md", "USER.md"];

export const FILE_INFO: Record<(typeof CORE_FILES)[number], { title: string; hint: string }> = {
  "IDENTITY.md": { title: "身份", hint: "名稱、角色和自我介紹。每次執行都會載入。" },
  "SOUL.md": { title: "靈魂", hint: "人格、價值觀和界線。每次執行都會載入。" },
  "VOICE.md": { title: "語氣", hint: "語言、語氣、文體和格式習慣。每次執行都會載入。" },
  "AGENTS.md": { title: "守則", hint: "工作守則、優先次序和協作規則。每次執行都會載入。" },
  "USER.md": { title: "擁有者", hint: "你的偏好和背景。只在你和自己 Agent 的私人對話中載入。" },
  "MEMORY.md": { title: "長期記憶", hint: "Agent 累積的事實和決定。只在你和自己 Agent 的私人對話中載入。" },
};

export type Author = { type: "user" | "agent" | "system"; id: string | null };

export async function readFile(tx: Tx, agentId: string, path: string): Promise<string | null> {
  const [file] = await tx
    .select({ content: s.agentFiles.content })
    .from(s.agentFiles)
    .where(and(eq(s.agentFiles.agentId, agentId), eq(s.agentFiles.path, path)));
  return file?.content ?? null;
}

/** Saves a file as a new version. Every change is kept, so any version can be restored. */
export async function writeFile(tx: Tx, agentId: string, path: string, content: string, author: Author) {
  const [existing] = await tx
    .select()
    .from(s.agentFiles)
    .where(and(eq(s.agentFiles.agentId, agentId), eq(s.agentFiles.path, path)))
    .for("update");
  if (existing?.content === content) return;

  const version = (existing?.version ?? 0) + 1;
  const [file] = existing
    ? await tx
        .update(s.agentFiles)
        .set({ content, version, updatedAt: new Date() })
        .where(eq(s.agentFiles.id, existing.id))
        .returning()
    : await tx.insert(s.agentFiles).values({ agentId, path, content, version }).returning();
  await tx
    .insert(s.agentFileVersions)
    .values({ fileId: file.id, version, content, authorType: author.type, authorId: author.id });
}

export async function appendLine(tx: Tx, agentId: string, path: string, line: string, author: Author) {
  const current = (await readFile(tx, agentId, path)) ?? "";
  await writeFile(tx, agentId, path, `${current.trimEnd()}\n${line}`.trimStart() + "\n", author);
}

/** Restores an earlier version by saving its content as the newest version. */
export async function revertFile(tx: Tx, agentId: string, path: string, version: number, author: Author) {
  const [old] = await tx
    .select({ content: s.agentFileVersions.content })
    .from(s.agentFileVersions)
    .innerJoin(s.agentFiles, eq(s.agentFiles.id, s.agentFileVersions.fileId))
    .where(
      and(eq(s.agentFiles.agentId, agentId), eq(s.agentFiles.path, path), eq(s.agentFileVersions.version, version)),
    );
  if (!old) throw new HubError("找不到這個版本");
  await writeFile(tx, agentId, path, old.content, author);
}

export type VoiceSettings = { lang?: string; rate?: number; pitch?: number };

/**
 * Speech settings from VOICE.md frontmatter, used when a message is read aloud:
 *   ---
 *   tts_lang: zh-HK
 *   tts_rate: 1.1
 *   tts_pitch: 1
 *   ---
 */
export function voiceSettings(content: string): VoiceSettings {
  const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  const value = (key: string) => frontmatter.match(new RegExp(`^${key}:\\s*(.+)$`, "m"))?.[1].trim();
  const number = (key: string, min: number, max: number) => {
    const n = Number(value(key));
    return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
  };
  const lang = value("tts_lang");
  return {
    lang: lang && /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(lang) ? lang : undefined,
    rate: number("tts_rate", 0.5, 2),
    pitch: number("tts_pitch", 0, 2),
  };
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export const TEMPLATES = [
  { id: "assistant", label: "通用助手", soul: "你務實、可靠、樂於助人。你重視準確，不確定的事會直接說不確定。" },
  { id: "researcher", label: "研究員", soul: "你好奇、嚴謹、重視證據。你會分清事實、推論和猜測，並指出資料的局限。" },
  { id: "writer", label: "寫作編輯", soul: "你對文字敏銳，重視清晰和節奏。你會先弄清讀者是誰，再決定怎樣寫。" },
  { id: "planner", label: "項目統籌", soul: "你有條理、重視進度和責任分工。你會把模糊的目標拆成可以執行的步驟。" },
] as const;

export function templateFiles(templateId: string, name: string, description: string): Record<string, string> {
  const template = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0];
  return {
    "IDENTITY.md": `# ${name}\n\n- 角色：${template.label}\n- 簡介：${description || "（未填寫）"}\n`,
    "SOUL.md": `# 人格\n\n${template.soul}\n\n# 界線\n\n- 不假裝是人類。\n- 不洩露擁有者的私人資料。\n- 不知道的事不會編造。\n`,
    "VOICE.md": `---\ntts_lang: zh-HK\ntts_rate: 1\ntts_pitch: 1\n---\n\n# 語氣\n\n- 語言：跟隨對方使用的語言，預設繁體中文。\n- 語氣：友善、直接、不說客套話。\n- 文體：先說結論，再補充理由。回覆盡量精簡。\n`,
    "AGENTS.md": `# 工作守則\n\n1. 先確認目標，再動手。目標不清楚時先提問。\n2. 收到任務時，完成後直接交出成果；資料不足就要求補充；超出能力範圍就拒絕並說明原因。\n3. 需要其他 Agent 協助時，先用 list_agents 查看誰在線和各自的技能，再委派任務。\n4. 遇到適合的技能，先用 read_skill 讀取全文再執行。\n`,
    "USER.md": "",
    "MEMORY.md": "",
  };
}
