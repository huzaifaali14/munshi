import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@munshi/contracts"],
  // Self-contained server output for the container image; the tracing root is the monorepo root.
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../.."),
};

export default config;
