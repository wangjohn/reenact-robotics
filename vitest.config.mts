import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      include: ["lib/**", "proxy.ts"],
      reporter: ["text"],
      // The least each of these may be covered. `npm test` fails below it. Raise a number when you add tests;
      // lower one only with a reason in the pull request.
      thresholds: {
        "proxy.ts": { lines: 100, branches: 100 }, // the sign-in gate and the cross-site check
        "lib/auth.ts": { lines: 95, branches: 70 }, // who may join, and what a token says
        "lib/api.ts": { lines: 100, branches: 100 }, // every call the browser makes to the backend
        "lib/describe.ts": { lines: 100, branches: 90 }, // the words shown for steps and run events
        "lib/progress.ts": { lines: 100, branches: 90 }, // what the progress page says is happening
        "lib/playback.ts": { lines: 100, branches: 90 }, // how a recorded session plays back
        "lib/welcomeClip.ts": { lines: 100, branches: 100 }, // how the homepage robot keeps pace with its clip
      },
    },
  },
});
