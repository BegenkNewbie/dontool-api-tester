import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

function readReleaseMeta() {
  const candidates = [
    path.resolve(process.cwd(), 'public/version.json'),
    path.resolve(process.cwd(), 'apps/web/public/version.json'),
  ];
  for (const versionFile of candidates) {
    try {
      if (!fs.existsSync(versionFile)) continue;
      const raw = fs.readFileSync(versionFile, 'utf8');
      const parsed = JSON.parse(raw) as { version?: string; buildId?: string };
      return {
        version: parsed.version || '1.0.0',
        buildId: parsed.buildId || 'dev',
      };
    } catch {
      // try next candidate
    }
  }
  return { version: '1.0.0', buildId: 'dev' };
}

const releaseMeta = readReleaseMeta();
const isDesktopTarget = process.env.VITE_APP_MODE === 'desktop';

const desktopPwaStubPlugin = {
  name: 'desktop-pwa-stub',
  resolveId(id: string) {
    if (id === 'virtual:pwa-register/react') return '\0virtual:pwa-register/react';
    return null;
  },
  load(id: string) {
    if (id === '\0virtual:pwa-register/react') {
      return 'export function useRegisterSW() { return { needRefresh: [false, () => {}], offlineReady: [false, () => {}], updateServiceWorker: async () => {} }; }';
    }
    return null;
  },
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    ...(isDesktopTarget
      ? [desktopPwaStubPlugin]
      : [
          VitePWA({
            registerType: 'prompt',
            devOptions: {
              enabled: true,
            },
            includeAssets: [
              'favicon.svg',
              'logo.svg',
              'apple-touch-icon.jpg',
              'pwa-192x192.png',
              'pwa-512x512.png',
              'pwa-maskable-512x512.png',
            ],
            manifest: {
              name: 'Dontool - API — Collaborative REST Client',
              short_name: 'Dontool - API',
              description: 'Local-first collaborative REST API client for developer teams.',
              theme_color: '#0f172a',
              background_color: '#0b1120',
              display: 'standalone',
              start_url: '/',
              scope: '/',
              icons: [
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
                {
                  src: '/pwa-maskable-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
            },
            workbox: {
              globPatterns: ['**/*.{js,css,html,svg,png,jpg,ico,woff2}'],
              globIgnores: ['**/version.json', '**/_headers'],
              navigateFallbackDenylist: [/^\/api\//],
              runtimeCaching: [
                {
                  urlPattern: ({ url }) => url.pathname === '/version.json' || url.pathname.startsWith('/api/'),
                  handler: 'NetworkOnly',
                },
              ],
            },
          }),
        ]),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(releaseMeta.version),
    __APP_BUILD_ID__: JSON.stringify(releaseMeta.buildId),
  },
  server: {
    port: 5182,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:47832',
        changeOrigin: true,
      },
    },
  },
});
