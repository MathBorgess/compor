// Project agent instructions are owner-managed; Next.js must not rewrite them.
const nextConfig = {
  agentRules: false,
  // Preserve the exact origin for internal rewrites, including 127.0.0.1 in local runs.
  skipProxyUrlNormalize: true,
  // Reduce production chunk overhead; see the measured cache trade-off in docs/quality.
  experimental: {
    turbopackCjsTreeShaking: true,
    turbopackCjsScopeHoisting: true,
    turbopackChunking: { minChunkSize: 1000000, maxMergeChunkSize: 3000000 },
    // The studio has one page. Project and post history use the browser History API.
    optimisticRouting: false,
    prefetchInlining: false,
    // There are no App Router pages for the Pages Router to match.
    clientRouterFilter: false,
  },
  // Browser tests run two files at once; test/next-dist-dir.mjs gives each its own dist dir.
  distDir: process.env.COMPOR_TEST_NEXT_DIST_DIR || '.next',
  outputFileTracingIncludes: {
    '/api/studio/carousel/render': [
      './node_modules/playwright-core/**/*',
      './node_modules/@sparticuz/chromium/bin/*.br',
      './node_modules/@img/sharp-linux-x64/**/*',
      './node_modules/@img/sharp-libvips-linux-x64/**/*',
      './public/studio/dm-sans-regular.ttf',
      './public/studio/dm-sans-bold.ttf',
    ],
  },
  turbopack: {
    rules: {
      '*.{ts,tsx}': {
        condition: { all: ['browser', 'production', { path: /^(?:apps\/web\/)?studio\/[^/]+\.tsx?$/ }] },
        loaders: ['./build/studio-bindings-loader.cjs'],
      },
      // Tree-shake the public studio validators together before Turbopack splits modules.
      'schema.ts': {
        condition: { all: ['browser', 'production', { path: /^(?:apps\/web\/)?lib\/schema\.ts$/ }] },
        loaders: ['./build/studio-schema-loader.cjs'],
        as: '*.js',
      },
      'schema.js': {
        condition: { all: ['browser', 'production', { path: /^(?:(?:apps\/web\/)?node_modules\/@compor|packages)\/agile-deliberation\/src\/schema\.js$/ }] },
        loaders: [{ loader: './build/studio-schema-loader.cjs', options: { reuseStudioFacade: true } }],
        as: '*.js',
      },
      'index.js': {
        condition: { all: ['browser', 'production', { path: /(?:^|\/)node_modules\/next\/dist\/compiled\/path-to-regexp\/index\.js$/ }] },
        loaders: ['./build/next-browser-patterns-loader.cjs'],
        as: '*.js',
      },
      '*.js': {
        condition: { all: ['browser', 'production', { path: /(?:^|\/)node_modules\/next\/dist\/(?:lib|shared\/lib|client|pages)\// }] },
        loaders: ['./build/next-browser-esm-loader.cjs'],
        as: '*.js',
      },
      // proxy.ts inlines the entry stylesheets into the script-free entry (ADR 0034).
      '*.css': { condition: { query: '?text' }, type: 'text' },
    },
  },
};

export default nextConfig;
