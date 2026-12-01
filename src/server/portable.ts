import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { eq } from "drizzle-orm";
import { createAgent } from "./agents";
import { requireOwnedAgent } from "./authorize";
import { db, s, type Tx } from "./db";
import { HubError } from "./errors";
import { CORE_FILES, writeFile } from "./files";
import { saveSkill } from "./learning";

/**
 * Workspace export and import. The archive uses the OpenClaw workspace layout (SOUL.md, MEMORY.md,
 * memory/YYYY-MM-DD.md, skills/<name>/SKILL.md), so workspaces can move between compatible products.
 */

const MAX_ARCHIVE_BYTES = 5_000_000;
const MAX_FILE_BYTES = 2_000_000;
const MAX_FILES = 500;
const DAILY_MEMORY = /^memory\/\d{4}-\d{2}-\d{2}\.md$/;
const SKILL_FILE = /^skills\/([a-z0-9-]{1,64})\/SKILL\.md$/;

function skillFile(skill: { name: string; description: string; body: string }) {
  // JSON strings are valid YAML double-quoted scalars, so any description round-trips.
  return `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body}\n`;
}

/** Reads a SKILL.md: YAML frontmatter with a one-line `description`, then the body. */
export function parseSkillFile(text: string): { description: string; body: string } | null {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const line = match?.[1].split(/\r?\n/).find((l) => l.startsWith("description:"));
  if (!match || !line) return null;
  let description = line.slice("description:".length).trim();
  try {
    if (description.startsWith('"')) description = JSON.parse(description);
    else description = description.replace(/^'(.*)'$/, "$1");
  } catch {
    return null;
  }
  return { description, body: match[2].trim() };
}

export async function exportAgent(ownerId: string, agentId: string) {
  const agent = await requireOwnedAgent(ownerId, agentId);
  const files = await db.select().from(s.agentFiles).where(eq(s.agentFiles.agentId, agentId));
  const skills = await db.select().from(s.skills).where(eq(s.skills.agentId, agentId));

  const entries: Record<string, Uint8Array> = {
    "agent.json": strToU8(JSON.stringify({ name: agent.name, emoji: agent.emoji, description: agent.description }, null, 2)),
  };
  // Memory scoped to a conversation with someone else stays behind: it means nothing outside that conversation.
  for (const file of files) {
    if (!file.path.startsWith("memory/shared/")) entries[file.path] = strToU8(file.content);
  }
  for (const skill of skills) {
    if (skill.status !== "archived") entries[`skills/${skill.name}/SKILL.md`] = strToU8(skillFile(skill));
  }
  return { filename: `${agent.name}.zip`, data: zipSync(entries) };
}

/**
 * Creates a new agent from an archive. The archive is untrusted: only known paths are read,
 * sizes are bounded before anything is decompressed, and skills are validated like hand-written ones.
 */
export async function importAgent(
  tx: Tx,
  ownerId: string,
  input: { name: string; provider: string; model: string },
  archive: Uint8Array,
) {
  if (archive.byteLength > MAX_ARCHIVE_BYTES) throw new HubError("匯入檔不可超過 5 MB");
  let count = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(archive, {
      filter: (file) => {
        const wanted =
          file.name === "agent.json" ||
          (CORE_FILES as readonly string[]).includes(file.name) ||
          DAILY_MEMORY.test(file.name) ||
          SKILL_FILE.test(file.name);
        if (!wanted) return false;
        if (file.originalSize > MAX_FILE_BYTES || ++count > MAX_FILES) throw new HubError("匯入檔內有過大或過多的檔案");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof HubError) throw error;
    throw new HubError("這不是有效的 zip 檔");
  }
  if (!Object.keys(entries).some((path) => path.endsWith(".md"))) {
    throw new HubError("匯入檔內找不到工作區檔案（例如 SOUL.md）");
  }

  let meta: { emoji?: unknown; description?: unknown } = {};
  try {
    if (entries["agent.json"]) meta = JSON.parse(strFromU8(entries["agent.json"]));
  } catch {
    // A broken agent.json only loses the avatar and description.
  }
  const agent = await createAgent(tx, ownerId, {
    ...input,
    emoji: typeof meta.emoji === "string" && meta.emoji.length <= 8 ? meta.emoji : "🤖",
    description: typeof meta.description === "string" ? meta.description.slice(0, 300) : "",
    template: "assistant",
  });

  const author = { type: "user" as const, id: ownerId };
  for (const [path, bytes] of Object.entries(entries)) {
    const text = strFromU8(bytes);
    const skillName = path.match(SKILL_FILE)?.[1];
    if (skillName) {
      const parsed = parseSkillFile(text);
      if (!parsed) throw new HubError(`技能 ${skillName} 的 SKILL.md 格式不正確`);
      await saveSkill(tx, agent.id, { name: skillName, ...parsed, source: "imported" });
    } else if (path !== "agent.json") {
      await writeFile(tx, agent.id, path, text, author);
    }
  }
  return agent;
}
