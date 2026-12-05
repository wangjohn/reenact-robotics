import type { NextConfig } from "next";

/** The Python backend. Everything under /api except /api/auth is proxied to it. */
const BACKEND_URL = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // Stop `next dev` from writing its own blocks into AGENTS.md.
  agentRules: false,
  // proxy.ts reads each backend call, and Next.js cuts bodies over 10 MB there unless told otherwise. Videos are bigger.
  experimental: { agentUpgrade: false, proxyClientMaxBodySize: "200mb" },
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
