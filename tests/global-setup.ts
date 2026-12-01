import { Client } from "pg";
import { startLocalPg } from "../scripts/local-pg";
import { migrateDb } from "../scripts/migrate";

/** Starts a throwaway PostgreSQL for the test run and gives it a fresh, migrated schema. */
export default async function setup() {
  const { url, stop } = await startLocalPg({ dir: ".data/pg-test", port: 54330, database: "agenthub_test" });
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await client.end();
  await migrateDb(url);
  return stop;
}
