import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encrypts stored secrets (users' model API keys, MCP credentials) with AES-256-GCM.
 *
 * Key rotation: ENCRYPTION_KEY is the key used to encrypt. Keys it replaced go in ENCRYPTION_KEY_PREVIOUS
 * (comma-separated), so old data stays readable. Every ciphertext starts with the id of its key, so a
 * reader picks the right one. `npm run rotate-key` re-encrypts old data under the current key; after it
 * reports nothing left, the previous keys can be removed. Payloads written before key ids existed have no
 * id prefix and are tried against every key.
 */

function parseKey(raw: string): Buffer {
  const buf = Buffer.from(raw.trim(), "base64");
  if (buf.length !== 32) throw new Error("ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  return buf;
}

const keyId = (key: Buffer) => createHash("sha256").update(key).digest("hex").slice(0, 8);

function keys() {
  const current = parseKey(process.env.ENCRYPTION_KEY ?? "");
  const previous = (process.env.ENCRYPTION_KEY_PREVIOUS ?? "").split(",").filter((k) => k.trim()).map(parseKey);
  return { current, ring: [current, ...previous] };
}

const ID_PREFIX = /^([0-9a-f]{8})\./;

/** AES-256-GCM. Output: <key id>.base64(iv | tag | ciphertext). */
export function encrypt(plain: string): string {
  const { current } = keys();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", current, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `${keyId(current)}.${Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64")}`;
}

function open(key: Buffer, body: string): string {
  const buf = Buffer.from(body, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
}

export function decrypt(payload: string): string {
  const { ring } = keys();
  const id = payload.match(ID_PREFIX)?.[1];
  if (id) {
    const key = ring.find((k) => keyId(k) === id);
    if (!key) throw new Error(`no encryption key with id ${id}: is it missing from ENCRYPTION_KEY_PREVIOUS?`);
    return open(key, payload.slice(9));
  }
  // Written before key ids: whichever key opens it (GCM rejects the wrong one).
  for (const key of ring) {
    try {
      return open(key, payload);
    } catch {
      // try the next key
    }
  }
  throw new Error("cannot decrypt: no configured key opens this value");
}

/** True when the value is not encrypted under the current key. */
export function needsRotation(payload: string): boolean {
  return payload.match(ID_PREFIX)?.[1] !== keyId(keys().current);
}
