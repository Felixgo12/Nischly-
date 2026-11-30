import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // exceljs läuft nur auf dem Server und soll nicht gebündelt werden
  serverExternalPackages: ["exceljs"],
};

export default nextConfig;
