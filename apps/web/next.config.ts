import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@munshi/contracts"],
};

export default config;
