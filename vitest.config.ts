import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    globalSetup: "./tests/global-setup.ts",
    // Integration tests share one database.
    fileParallelism: false,
    testTimeout: 30_000,
    env: {
      DATABASE_URL: "postgres://postgres:postgres@localhost:54330/agenthub_test",
      ENCRYPTION_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      ENABLE_MOCK_PROVIDER: "1",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0123456789",
    },
  },
});
