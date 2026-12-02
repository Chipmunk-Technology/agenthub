import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { decrypt, encrypt, needsRotation } from "@/server/crypto";
import { db, pool, s } from "@/server/db";
import { makeUser } from "./helpers";
import { rotateKeys } from "../scripts/rotate-key";

afterAll(() => pool.end());

const newKey = () => randomBytes(32).toString("base64");

describe("encryption key rotation", () => {
  it("round-trips and tags the ciphertext with the key id", () => {
    const sealed = encrypt("sk-secret");
    expect(sealed).toMatch(/^[0-9a-f]{8}\./);
    expect(decrypt(sealed)).toBe("sk-secret");
    expect(needsRotation(sealed)).toBe(false);
  });

  it("reads values written under an earlier key while it is listed as previous, and re-encrypts them", async () => {
    const original = process.env.ENCRYPTION_KEY!;
    const userId = await makeUser("Rotator");
    await db.insert(s.providerKeys).values({ userId, provider: "anthropic", encryptedKey: encrypt("sk-ant-1234"), last4: "1234" });

    process.env.ENCRYPTION_KEY = newKey();
    process.env.ENCRYPTION_KEY_PREVIOUS = original;
    try {
      const [row] = await db.select().from(s.providerKeys).where(eq(s.providerKeys.userId, userId));
      expect(needsRotation(row.encryptedKey)).toBe(true);
      expect(decrypt(row.encryptedKey)).toBe("sk-ant-1234");

      expect((await rotateKeys()).remaining).toBe(0);
      const [after] = await db.select().from(s.providerKeys).where(eq(s.providerKeys.userId, userId));
      expect(needsRotation(after.encryptedKey)).toBe(false);

      // Once re-encrypted, the old key is no longer needed.
      delete process.env.ENCRYPTION_KEY_PREVIOUS;
      expect(decrypt(after.encryptedKey)).toBe("sk-ant-1234");
    } finally {
      process.env.ENCRYPTION_KEY = original;
      delete process.env.ENCRYPTION_KEY_PREVIOUS;
    }
  });

  it("fails clearly when the key for a value is gone, and still reads legacy values with no key id", () => {
    const original = process.env.ENCRYPTION_KEY!;
    const sealed = encrypt("sk-x");
    process.env.ENCRYPTION_KEY = newKey();
    try {
      expect(() => decrypt(sealed)).toThrow(/no encryption key with id/);
    } finally {
      process.env.ENCRYPTION_KEY = original;
    }
    // A value in the old format: base64(iv | tag | ciphertext), no prefix.
    const legacy = sealed.slice(9);
    expect(decrypt(legacy)).toBe("sk-x");
  });
});
