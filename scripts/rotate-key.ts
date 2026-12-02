import { pathToFileURL } from "node:url";
import { eq, isNotNull } from "drizzle-orm";
import { db, pool, s } from "../src/server/db";
import { decrypt, encrypt, needsRotation } from "../src/server/crypto";

/**
 * Re-encrypts every stored secret under the current ENCRYPTION_KEY (see src/server/crypto.ts).
 *   1. Generate a new key: openssl rand -base64 32
 *   2. Set ENCRYPTION_KEY to it and ENCRYPTION_KEY_PREVIOUS to the old key; restart the app and worker.
 *   3. npm run rotate-key
 *   4. When it reports 0 remaining, remove ENCRYPTION_KEY_PREVIOUS.
 * Safe to run twice and to stop halfway: each row is rewritten on its own.
 */
export async function rotateKeys() {
  let rotated = 0;
  let remaining = 0;

  const keys = await db.select({ id: s.providerKeys.id, value: s.providerKeys.encryptedKey }).from(s.providerKeys);
  for (const row of keys) {
    if (!needsRotation(row.value)) continue;
    try {
      await db
        .update(s.providerKeys)
        .set({ encryptedKey: encrypt(decrypt(row.value)) })
        .where(eq(s.providerKeys.id, row.id));
      rotated++;
    } catch (error) {
      remaining++;
      console.error(`could not rotate a provider key: ${(error as Error).message}`);
    }
  }

  const servers = await db.select({ id: s.mcpServers.id, value: s.mcpServers.encryptedAuth }).from(s.mcpServers).where(isNotNull(s.mcpServers.encryptedAuth));
  for (const row of servers) {
    if (!row.value || !needsRotation(row.value)) continue;
    try {
      await db.update(s.mcpServers).set({ encryptedAuth: encrypt(decrypt(row.value)) }).where(eq(s.mcpServers.id, row.id));
      rotated++;
    } catch (error) {
      remaining++;
      console.error(`could not rotate an MCP credential: ${(error as Error).message}`);
    }
  }
  return { rotated, remaining };
}

// `npm run rotate-key`
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { rotated, remaining } = await rotateKeys();
  console.log(`re-encrypted ${rotated}; ${remaining} remaining`);
  await pool.end();
  process.exit(remaining === 0 ? 0 : 1);
}
