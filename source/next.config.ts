import type { NextConfig } from "next";

const config: NextConfig = {
  // Lets a new version be built while the current one is still running.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  serverExternalPackages: ["sharp"],
  outputFileTracingRoot: import.meta.dirname,
};

export default config;
