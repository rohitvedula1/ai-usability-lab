import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Playwright must run as a normal Node dependency, not be bundled.
  serverExternalPackages: ["playwright", "playwright-core", "axe-core", "@axe-core/playwright"],
  // `next dev` blocks dev assets from hosts other than localhost. 127.0.0.1 is the same machine.
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
