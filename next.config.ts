import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The CV PDF route and the CV page (its "can't print" notice) read the
  // embedded fonts from disk at request time; make sure traced/standalone
  // builds ship them. Keys are globs, so [id] is escaped.
  outputFileTracingIncludes: {
    "/api/cv/\\[id\\]/pdf": ["./src/lib/fonts/**/*"],
    "/tracker/\\[id\\]/cv": ["./src/lib/fonts/**/*"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
