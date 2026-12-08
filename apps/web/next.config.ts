import createMDX from '@next/mdx'
import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'
import path from 'node:path'

// The flags live outside `_next/static`, where Next.js would serve them with max-age=0, so every view would wait on the
// web function for them, through a cold start after a quiet spell. They change only with the country-flag-icons package.
const FLAG_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')
// The legal pages import their text from .mdx files.
const withMDX = createMDX()

const nextConfig: NextConfig = {
    // Lambda runs this self-contained server (packaged by build-lambda.mjs); tracing starts at the monorepo root so the
    // workspace packages outside this app are included.
    output: 'standalone',
    outputFileTracingRoot: path.resolve(import.meta.dirname, '../..'),
    // Workspace packages ship TypeScript source.
    transpilePackages: ['@fa/shared', '@fa/messages', '@fa/api-client', '@fa/chart-core', '@fa/hooks'],
    poweredByHeader: false,
    // The stylesheet (about 15 KB compressed) goes into each page's HTML instead of a request that blocks the first
    // paint; every page then carries it rather than the browser caching it once, which costs less on a phone's first visit.
    experimental: { inlineCss: true },
    headers: async () => [
        {
            source: '/flags/:file*',
            headers: [{ key: 'Cache-Control', value: `public, max-age=${FLAG_MAX_AGE_SECONDS}` }],
        },
    ],
}

export default withNextIntl(withMDX(nextConfig))
