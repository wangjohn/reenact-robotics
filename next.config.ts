import type { NextConfig } from "next";

/** The Python backend. Everything under /api except /api/auth is proxied to it. */
const BACKEND_URL = process.env.BACKEND_URL || "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // Names this build, so pictures a browser keeps from an older look are drawn again (components/ScenePicture.tsx).
  env: { NEXT_PUBLIC_BUILD: process.env.NEXT_PUBLIC_BUILD ?? String(Date.now()) },
  // Stop `next dev` from writing its own blocks into AGENTS.md.
  agentRules: false,
  // Next.js cuts request bodies over 10 MB on calls it passes to the backend unless told otherwise. Videos are bigger.
  // It also gives up on a backend call after 30 seconds. A stress test of a long skill takes longer.
  experimental: { agentUpgrade: false, proxyClientMaxBodySize: "200mb", proxyTimeout: 300_000 },
  cacheComponents: true,
  poweredByHeader: false, // no need to tell visitors what serves the pages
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
  async headers() {
    // The studio's light and wood: kept for a day, then used while a fresh copy is fetched. Each file stands alone, so a mix of old and new is fine.
    // Not /welcome: its baked files must change together.
    return [{ source: "/look/:file*", headers: [{ key: "cache-control", value: "public, max-age=86400, stale-while-revalidate=604800" }] }];
  },
  async rewrites() {
    // Sign-in (/api/auth) is served by this app; see lib/auth.ts.
    return [{ source: "/api/:path((?!auth/).*)", destination: `${BACKEND_URL}/api/:path` }];
  },
};

export default nextConfig;
