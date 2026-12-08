import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["postgres", "bcryptjs", "exceljs", "sharp"],
  experimental: {
    serverActions: {
      // Les photos passent par /api/photos, pas par les actions serveur. Les exports de caisse
      // sont compressés par le navigateur ; 4 Mo laisse passer un mois en CSV non compressé.
      bodySizeLimit: "4mb",
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
