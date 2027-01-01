import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { normalizeBasePath } from './src/pwa/base-path.ts'

function readAppVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: unknown }
    return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.1.0'
  } catch {
    return '0.1.0'
  }
}

function readCommitSha(): string {
  const envSha = (process.env.GITHUB_SHA ?? '').trim().slice(0, 7)
  if (envSha) return envSha
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim().slice(0, 7)
  } catch {
    return ''
  }
}

export default defineConfig(({ command }) => {
  const defaultBase = '/'
  const base = process.env.VITE_BASE ? normalizeBasePath(process.env.VITE_BASE) : defaultBase
  const assetPrefix = base === './' ? '' : base
  const rootScope = base === './' ? './' : base
  const appVersion = readAppVersion()
  const commitSha = readCommitSha()
  const builtAt = command === 'build' ? new Date().toISOString() : ''
  const buildId = command === 'build'
    ? (commitSha ? `${commitSha}-${Date.now().toString(36)}` : `build-${Date.now().toString(36)}`)
    : 'dev'

  return {
    base,
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_BUILD_ID__: JSON.stringify(buildId),
      __APP_BUILD_TIME__: JSON.stringify(builtAt),
      __APP_COMMIT_SHA__: JSON.stringify(commitSha),
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
    },
    preview: {
      host: '0.0.0.0',
      port: 4173,
      allowedHosts: true,
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'],
        manifest: {
          id: rootScope,
          name: 'PlanUI',
          short_name: 'PlanUI',
          description: 'Особистий offline-first PWA-планувальник',
          lang: 'uk',
          start_url: rootScope,
          scope: rootScope,
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#0E1416',
          theme_color: '#0E1416',
          icons: [
            { src: `${assetPrefix}icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: `${assetPrefix}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: `${assetPrefix}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          cacheId: 'planui-v3',
          globPatterns: ['**/*.{js,css,html,svg,png,webp,ico,woff,woff2}'],
          globIgnores: ['assets/aistudio/**', 'version.json'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          navigateFallback: `${assetPrefix}index.html`,
          // A user-requested network update must bypass the old offline shell once.
          navigateFallbackDenylist: [/\/version\.json(?:\?.*)?$/, /[?&]planui-update=/],
          cleanupOutdatedCaches: true,
        },
        devOptions: { enabled: false },
      }),
      {
        name: 'planui-version-manifest',
        apply: 'build',
        transformIndexHtml() {
          return [{ tag: 'meta', attrs: { name: 'planui-build', content: buildId } }]
        },
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'version.json',
            source: `${JSON.stringify({ version: appVersion, buildId, commit: commitSha || null, builtAt }, null, 2)}\n`,
          })
        },
      },
    ],
    build: {
      target: 'safari16.4',
      rolldownOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/@firebase/firestore')) return 'vendor-firestore'
            if (id.includes('/@firebase/auth')) return 'vendor-auth'
            if (id.includes('@js-temporal/polyfill')) return 'vendor-temporal'
            if (id.includes('/node_modules/gsap') || id.includes('/node_modules/@gsap/')) return 'vendor-gsap'
            if (id.includes('/node_modules/react/') || id.includes('/node_modules/react-dom/')) return 'vendor-react'
            if (id.includes('/node_modules/dexie')) return 'vendor-dexie'
            if (id.includes('/node_modules/zod/')) return 'vendor-zod'
            if (id.includes('/src/i18n/')) return 'app-i18n'
            if (id.includes('/src/data/commands.ts') || id.includes('/src/assistant/plan-executor.ts')) return 'planner-data'
            if (id.includes('/src/ds/components.tsx') || id.includes('/src/ready/TaskDetails.tsx')) return 'planner-ui'
          },
        },
      },
    },
  }
})
