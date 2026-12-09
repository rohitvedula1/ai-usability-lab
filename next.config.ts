import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Playwright must run as a normal Node dependency, not be bundled.
  serverExternalPackages: ["playwright", "playwright-core"],
};

export default nextConfig;
