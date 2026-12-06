import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: [
      { find: "@shared", replacement: path.resolve(import.meta.dirname, "src/lib") },
      { find: "@", replacement: path.resolve(import.meta.dirname, "src") },
      // The phone app's files (apps/mobile) have their own copy of React; tests use the website's one copy.
      // The phone app's native packages, replaced by small stand-ins for unit tests.
      { find: /^react-native$/, replacement: path.resolve(import.meta.dirname, "tests/stubs/react-native.ts") },
      { find: /^expo-secure-store$/, replacement: path.resolve(import.meta.dirname, "tests/stubs/expo-secure-store.ts") },
      { find: /^react$/, replacement: path.resolve(import.meta.dirname, "node_modules/react") },
      { find: /^react\/(.*)$/, replacement: path.resolve(import.meta.dirname, "node_modules/react") + "/$1" },
    ],
  },
  test: {
    include: ["tests/**/*.test.ts"],
    // Stops the run with one clear message when the local test database is not running.
    globalSetup: ["tests/global-setup.ts"],
    // Database tests share the local Supabase and must not run in parallel.
    fileParallelism: false,
    // Email fingerprints are keyed with a key derived from ENCRYPTION_KEY (24/11/2026), so every test that sends or
    // checks an email needs one. Any 32 bytes will do; a test about a missing key stubs it empty itself.
    // The scheduled jobs' weekly pause (06/12/2026, src/lib/ops/rest-window.ts) is off in tests, so the job routes' tests
    // pass on any day of the week; the tests of the pause itself pass their own setting.
    env: { ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"), JOBS_REST_WINDOW: "off" },
  },
});
