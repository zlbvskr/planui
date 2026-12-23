import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { normalizeBasePath } from './src/pwa/base-path.ts'

export default defineConfig(() => {
  const defaultBase = '/'
  const base = process.env.VITE_BASE ? normalizeBasePath(process.env.VITE_BASE) : defaultBase
  const assetPrefix = base === './' ? '' : base
  const rootScope = base === './' ? './' : base

  return {
    base,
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
          background_color: '#0F1114',
          theme_color: '#0F1114',
          icons: [
            { src: `${assetPrefix}icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: `${assetPrefix}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: `${assetPrefix}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          cacheId: 'planui-v3',
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff,woff2}'],
          globIgnores: ['assets/aistudio/**'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          navigateFallback: `${assetPrefix}index.html`,
          cleanupOutdatedCaches: true,
        },
        devOptions: { enabled: false },
      }),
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
