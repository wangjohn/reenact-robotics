import type { NextConfig } from "next";

/** The Python backend. Everything under /api except /api/auth is proxied to it. */
const BACKEND_URL = process.env.BACKEND_URL || "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // Stop `next dev` from writing its own blocks into AGENTS.md.
  agentRules: false,
  // Next.js cuts request bodies over 10 MB on calls it passes to the backend unless told otherwise. Videos are bigger.
  // It also gives up on a backend call after 30 seconds. A stress test of a long skill takes longer.
  experimental: { agentUpgrade: false, proxyClientMaxBodySize: "200mb", proxyTimeout: 300_000 },
  cacheComponents: true,
  devIndicators: false, // the development badge sat on top of the Review screen's bottom bar
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    // Sign-in (/api/auth) is served by this app; see lib/auth.ts.
    return [{ source: "/api/:path((?!auth/).*)", destination: `${BACKEND_URL}/api/:path` }];
  },
};

export default nextConfig;
