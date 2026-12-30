import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // PWA: манифест + service worker генерируются при сборке
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      // Значки лежат в public/ и попадают в precache по globPatterns ниже
      includeAssets: [],
      manifest: {
        name: 'OkiOk — доска объявлений',
        short_name: 'OkiOk',
        description:
          'Доска объявлений OkiOk: товары, недвижимость, авто, услуги и магазины. Покупайте и продавайте рядом.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#f9f9ff',
        theme_color: '#415f91',
        lang: 'ru',
        categories: ['shopping', 'business'],
        icons: [
          // Обычные иконки
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          // Маскируемые иконки (для адаптивной обрезки)
          {
            src: '/pwa-192x192-maskable.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/pwa-512x512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
        ],
      },
      // Единый SW: registerSW.js из index.html регистрирует /sw.js.
      // Push-обработчик подключается importScripts, отдельный push-sw.js удалён.
      filename: 'sw.js',
      workbox: {
        importScripts: ['/push-handler.js', '/pwa-fetch.js'],
        // Приложение использует hash-роутер (#/path), поэтому навигационные
        // запросы НЕ уходят на сервер. КРИТИЧНО: index.html НЕ должен попадать
        // в precache Service Worker. Иначе SW всегда отдаёт закэшированный
        // (старый) index.html со ссылками на удалённые content-hash чанки,
        // которые отвечают text/html вместо JS — и приложение перестаёт
        // грузиться даже после очистки кэша браузера.
        // Поэтому globPatterns НЕ включает html.
        // Шрифты (woff2) НЕ прекеашатся: в public/fonts/ лежит ~1.2 МБ во всех
        // начертаниях и подмножествах, а пользователю реально нужны 2-4 файла.
        // Их кэширует runtimeCaching (CacheFirst) ниже — попадают в кэш только
        // те, что реально запросил браузер.
        // offline.html — единственный HTML в precache: показывается только как
        // запасной экран при недоступности сети (см. public/pwa-fetch.js).
        globPatterns: ['**/*.{js,css,ico,png,svg,webmanifest}', 'offline.html'],
        // Не перехватывать серверные/API-запросы (обязательно для стабильной работы)
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/uploads\//,
          /^\/server\//,
          // Ассеты runtime-модулей раздаются Express, не SPA.
          /^\/modules\//,
        ],
        // Отключаем navigateFallback полностью: без него Workbox не создаёт
        // createHandlerBoundToURL('index.html'), а именно его вызов в старом SW
        // порождал «non-precached-url :: [{"url":"index.html"}]». Навигацию и так
        // обрабатывает сам hash-роутер на клиенте (index.html не в precache).
        navigateFallback: undefined,
        // Навигацию (index.html и корень) обрабатывает pwa-fetch.js: всегда
        // сеть, а при ошибке — precached offline.html. Здесь только шрифты.
        runtimeCaching: [
          // Локальные шрифты из public/fonts/. Имена стабильные (без
          // content-hash), поэтому кэшируем на год, но с ограничением по
          // числу записей — при смене начертаний старые вытесняются.
          {
            urlPattern: /\.woff2$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'fonts',
              expiration: {
                maxEntries: 40,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
        // Новый service worker сразу активируется и перехватывает контроль
        // над старыми вкладками — исключает выдачу устаревшего кеша
        skipWaiting: true,
        clientsClaim: true,
      },
      // Не ломаем dev-режим
      devOptions: {
        enabled: false,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    // Ручное разделение тяжёлых вендоров на отдельные chunk'и:
    // они кешируются отдельно и грузятся параллельно, ускоряя загрузку на мобильных.
    rollupOptions: {
      output: {
        // Автоматическая инвалидация кэша: имена файлов содержат content-hash,
        // который меняется при изменении содержимого. Браузер загружает только
        // изменившиеся файлы, а index.html ссылается на новые имена.
        entryFileNames: 'assets/[name].[hash].js',
        chunkFileNames: 'assets/[name].[hash].js',
        assetFileNames: 'assets/[name].[hash][extname]',
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('framer-motion') || id.includes('motion')) return 'vendor-motion';
            if (id.includes('react') || id.includes('react-dom') || id.includes('scheduler')) return 'vendor-react';
            if (id.includes('react-router')) return 'vendor-router';
            if (id.includes('lucide-react')) return 'vendor-icons';
            return 'vendor';
          }
        },
      },
    },
    // Уведомляем о чанках больше этого размера (без остановки сборки).
    chunkSizeWarningLimit: 900,
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
