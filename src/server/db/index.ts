import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

// Next.js dev reloads modules; keep one pool per process.
// The pool connects on first query, so importing this module never needs a live database.
const globalForDb = globalThis as unknown as { __hubPool?: Pool };
export const pool = (globalForDb.__hubPool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 10 }));

export const db = drizzle(pool, { schema });

export type Db = typeof db;
/** A transaction handle or the root db; domain functions accept either. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0] | Db;

export * as s from "./schema";
