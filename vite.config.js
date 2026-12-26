import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'
import prerender from './scripts/prerender.js'

// Ultima versione dello script Exporter, letta dall'@version dello userscript nel repo:
// l'app la confronta con quella che l'exporter installato comunica, per proporre
// "Aggiorna script". Una sola fonte, niente da aggiornare a mano.
const EXPORTER_LATEST = (readFileSync(new URL('./util/OValue_Exporter_v3.user.js', import.meta.url), 'utf8')
  .match(/^\/\/\s*@version\s+(\S+)/m) || [])[1] || null

export default defineConfig({
  define: {
    __EXPORTER_LATEST__: JSON.stringify(EXPORTER_LATEST),
    // Tutti i componenti sono <script setup>: il supporto alla Options API resta fuori
    __VUE_OPTIONS_API__: false
  },
  // Traduzioni come JSON.parse: file più piccoli e più veloci da leggere
  json: { namedExports: false, stringify: true },
  plugins: [
    vue(),
    prerender(),
    VitePWA({
      registerType: 'autoUpdate',
      includeManifestIcons: false,
      manifest: {
        name: 'OValue - OGame Tools Suite',
        short_name: 'OValue',
        description: 'Calcolatori avanzati per OGame: produzione miniere, pack exchange e shopping list.',
        theme_color: '#050505',
        background_color: '#050505',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        lang: 'it',
        icons: [
          {
            src: '/pwa-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable'
          },
          {
            src: '/pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        // Tutto il codice funziona offline dalla prima visita. Le immagini degli oggetti
        // si salvano man mano che si vedono: non rallentano il primo accesso.
        globPatterns: ['assets/*.{js,css}', 'shell.html', 'logo.webp', 'favicon.png'],
        // Il confronto con OGame serve solo a chi sincronizza: si salva alla prima apertura
        globIgnores: ['**/ProductionCheck-*'],
        // Chi ha già il service worker ha anche un profilo: le pagine le disegna l'app a
        // partire da shell.html, senza tenere in cache l'HTML pronto di ogni rotta.
        navigateFallback: '/shell.html',
        navigateFallbackDenylist: [/\.\w+$/],
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/assets/ProductionCheck-'),
            handler: 'CacheFirst',
            options: { cacheName: 'ovalue-check', expiration: { maxEntries: 4 } }
          },
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/Immagini'),
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'immagini', expiration: { maxEntries: 120 } }
          }
        ]
      }
    })
  ],
  build: {
    rollupOptions: {
      output: {
        // Vue e il router cambiano di rado: in un file a parte restano in cache
        // tra una versione e l'altra dell'app.
        manualChunks(id) {
          if (/node_modules\/(@vue|vue|vue-router)\//.test(id)) return 'vendor'
        }
      }
    }
  }
})
