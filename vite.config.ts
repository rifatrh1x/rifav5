import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Rifav is a PWA: installable on mobile, tablet and desktop from one codebase.
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // registered manually in src/main.tsx with update-reload
      manifest: false, // we ship a hand-written public/manifest.webmanifest
      workbox: {
        // Adds Web Push handlers (push + notificationclick) to the generated worker.
        importScripts: ['/push-handler.js'],
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // SPA fallback: in-app routes load the app shell. This used to point at
        // '/offline.html', so EVERY direct navigation (even online, even to real
        // files like the Google verification page) was answered with the
        // "You're offline" page. Offline users now get the precached app shell
        // instead, and the app itself shows its offline states.
        navigateFallback: '/index.html',
        // Never let the navigation fallback swallow real files or API calls:
        // any path whose last segment has an extension (.html verification
        // files, .xml, .txt, images, the manifest…) and everything under
        // /api/ must pass through to the network/server untouched.
        navigateFallbackDenylist: [/^\/api\//, /\/[^/?]+\.[^/]+$/],
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        // logo.png is only the og:/share image now (in-app uses the 192
        // icon); the 512/maskable/apple icons are fetched by the browser
        // at install time. Precaching them cost ~200KB on first load.
        globIgnores: ['logo.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'google*.html'],
        runtimeCaching: [
          {
            // Music previews / voice notes: repeat plays come from cache
            // instead of re-downloading on mobile data.
            urlPattern: ({ request }) => request.destination === 'audio',
            handler: 'CacheFirst',
            options: {
              cacheName: 'rifav-audio',
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 30 },
              rangeRequests: true,
            },
          },
          {
            urlPattern: ({ request }) => request.destination === 'image',
            handler: 'CacheFirst',
            options: {
              cacheName: 'rifav-images',
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 7 },
            },
          },
        ],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          supabase: ['@supabase/supabase-js'],
        },
      },
    },
  },
})
