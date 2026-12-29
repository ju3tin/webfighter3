/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // src/ara is 3d-gen's code, copied in by `npm run setup:3d-gen`. It is checked by 3d-gen's own build.
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
};
export default nextConfig;
