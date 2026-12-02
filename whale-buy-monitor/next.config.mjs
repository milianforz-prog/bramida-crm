/** @type {import('next').NextConfig} */
const nextConfig = {
  // Plain JS modules at repo root (okx_api, watch_engine, etc.)
  experimental: {
    // keep default
  },
  async rewrites() {
    // Serve the existing vanilla UI at /
    return [{ source: "/", destination: "/home.html" }];
  },
};

export default nextConfig;
