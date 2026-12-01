import { startLocalPg } from "./local-pg";
import { migrateDb } from "./migrate";

// Local development database: `npm run db:dev`. Data lives in .data/pg.
const { url, stop } = await startLocalPg({ dir: ".data/pg", port: 54329, database: "agenthub" });
await migrateDb(url);
console.log(`PostgreSQL ready: ${url}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await stop();
    process.exit(0);
  });
}
setInterval(() => {}, 1 << 30);
