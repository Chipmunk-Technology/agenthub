import { existsSync } from "node:fs";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { Client } from "pg";

/**
 * Starts a real PostgreSQL server from the embedded-postgres binaries.
 * For local development and tests only; production uses DATABASE_URL to a managed or Docker Postgres.
 */
export async function startLocalPg(opts: { dir: string; port: number; database: string }) {
  const pg = new EmbeddedPostgres({
    databaseDir: opts.dir,
    user: "postgres",
    password: "postgres",
    port: opts.port,
    persistent: true,
    onLog: () => {},
  });
  if (!existsSync(join(opts.dir, "PG_VERSION"))) await pg.initialise();
  await pg.start();

  const admin = new Client({ connectionString: `postgres://postgres:postgres@localhost:${opts.port}/postgres` });
  await admin.connect();
  const exists = await admin.query("select 1 from pg_database where datname = $1", [opts.database]);
  if (exists.rowCount === 0) await admin.query(`create database "${opts.database}"`);
  await admin.end();

  return {
    url: `postgres://postgres:postgres@localhost:${opts.port}/${opts.database}`,
    stop: () => pg.stop(),
  };
}
