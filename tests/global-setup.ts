import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { startLocalPg } from "../scripts/local-pg";
import { migrateDb } from "../scripts/migrate";

/**
 * A test run that died (or was interrupted) can leave its database server running, and the next run then fails to start.
 * If a server is recorded for the test data directory, stop it first. Best effort: a clean machine has nothing to stop.
 */
function stopStaleServer(dir: string) {
  if (!existsSync(join(dir, "postmaster.pid"))) return;
  const root = "node_modules/@embedded-postgres";
  for (const platform of existsSync(root) ? readdirSync(root) : []) {
    const pgCtl = join(root, platform, "native", "bin", process.platform === "win32" ? "pg_ctl.exe" : "pg_ctl");
    if (!existsSync(pgCtl)) continue;
    try {
      execFileSync(pgCtl, ["stop", "-D", dir, "-m", "immediate"], { stdio: "ignore" });
    } catch {
      // already gone
    }
  }
}

/** Starts a throwaway PostgreSQL for the test run and gives it a fresh, migrated schema. */
export default async function setup() {
  stopStaleServer(".data/pg-test");
  const { url, stop } = await startLocalPg({ dir: ".data/pg-test", port: 54330, database: "agenthub_test" });
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await client.end();
  await migrateDb(url);
  return stop;
}
