import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

/**
 * The smoke test: `make smoke` clicks through the real app in a browser (tests/smoke).
 * It starts both servers itself, the backend with sign-in off and an empty data folder, so it never touches yours.
 * The account tables are made empty, because the sidebar asks who is signed in.
 * The frontend is the production build, which is what is deployed. Ports 3100 and 8100 keep it clear of `make dev`.
 */
const data = mkdtempSync(join(tmpdir(), "reenact-smoke-"));

export default defineConfig({
  testDir: "tests/smoke",
  timeout: 60_000,
  use: {
    baseURL: "http://localhost:3100",
    // proxy.ts only looks for a sign-in cookie; the backend, which does the real check, has it turned off here.
    storageState: { cookies: [{ name: "better-auth.session_token", value: "smoke.test", domain: "localhost", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" }], origins: [] },
  },
  webServer: [
    { command: "cd backend && uv run uvicorn reenact.api:app --port 8100", url: "http://localhost:8100/api/health", env: { AUTH_DISABLED: "1", REENACT_DATA_DIR: data }, timeout: 120_000 },
    { command: "npx next build && npm run --silent auth:migrate && npx next start --port 3100", url: "http://localhost:3100/sign-in", env: { BACKEND_URL: "http://127.0.0.1:8100", BETTER_AUTH_SECRET: "smoke-test-only-0123456789abcdef0123456789abcdef", REENACT_DATA_DIR: data }, timeout: 300_000 },
  ],
});
