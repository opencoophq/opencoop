const createNextIntlPlugin = require('next-intl/plugin');
const { withSentryConfig } = require('@sentry/nextjs');

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  transpilePackages: ['@opencoop/shared'],
  // Next 15: the instrumentation hook (src/instrumentation.ts) is stable and enabled
  // by default — no experimental flag needed. Sentry server/edge init runs from there.
  // Legal texts live in src/content/legal/*.md and are imported as raw strings.
  webpack(config) {
    config.module.rules.push({ test: /\.md$/, type: 'asset/source' });
    return config;
  },
  // Old marketing URLs. 301 (not Next's default 308) as asked in the site brief.
  async redirects() {
    return [
      // Bare paths too, so they are one 301 instead of the locale 307 followed by a 301.
      { source: '/features', destination: '/nl', statusCode: 301 },
      { source: '/signup', destination: '/nl/onboarding', statusCode: 301 },
      { source: '/:locale(nl|en|fr|de)/features', destination: '/:locale', statusCode: 301 },
      {
        source: '/:locale(nl|en|fr|de)/signup',
        destination: '/:locale/onboarding',
        statusCode: 301,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        // OAuth relay confirmation (CD-7): no other window keeps a handle on this page.
        source: '/:locale(nl|en|fr|de)/oauth-confirm',
        headers: [{ key: 'Cross-Origin-Opener-Policy', value: 'same-origin' }],
      },
    ];
  },
};

// Build options: disable source-map upload so no SENTRY_AUTH_TOKEN is needed and
// the build never fails on missing credentials. Keep it quiet and telemetry-free.
const sentryBuildOptions = {
  silent: true,
  telemetry: false,
  sourcemaps: {
    disable: true,
  },
};

module.exports = withSentryConfig(withNextIntl(nextConfig), sentryBuildOptions);
