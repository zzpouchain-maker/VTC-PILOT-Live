import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import {scanExpenseReceiptWithGemini} from './server/expenseReceiptOcr.ts';
import {
  scanFuelReceiptWithGemini,
  verifySupabaseBearerToken,
} from './server/fuelReceiptOcr.ts';
import { scanRideOfferWithGemini } from './server/rideOfferOcr.ts';

function fuelReceiptApiDevPlugin() {
  return {
    name: 'fuel-receipt-api-dev-middleware',
    configureServer(server: {
      config: {server: {middlewareMode?: boolean}};
      middlewares: {
        use: (
          route: string,
          handler: (
            req: import('http').IncomingMessage,
            res: import('http').ServerResponse,
            next: () => void
          ) => void
        ) => void;
      };
    }) {
      if (server.config.server.middlewareMode) return;
      dotenv.config();
      const mountJsonPost = (
        route: string,
        handler: (body: Record<string, unknown>) => Promise<{status: number; body: Record<string, unknown>}>
      ) => {
        server.middlewares.use(route, (req, res, next) => {
          if (req.method !== 'POST') {
            next();
            return;
          }
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          const maxBytes = 12 * 1024 * 1024;
          req.on('data', (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes <= maxBytes) chunks.push(chunk);
          });
          req.on('end', () => {
            const sendJson = (status: number, body: Record<string, unknown>) => {
              res.statusCode = status;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify(body));
            };
            if (totalBytes > maxBytes) {
              sendJson(413, {error: 'Image trop volumineuse (max 6 Mo).'});
              return;
            }
            void (async () => {
              const authHeader =
                typeof req.headers.authorization === 'string'
                  ? req.headers.authorization
                  : undefined;
              const auth = await verifySupabaseBearerToken(authHeader);
              if (!auth.ok) {
                sendJson(auth.status, {error: auth.error});
                return;
              }
              let parsedBody: Record<string, unknown> = {};
              try {
                parsedBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              } catch {
                sendJson(400, {error: 'Requête JSON invalide.'});
                return;
              }
              const result = await handler(parsedBody);
              sendJson(result.status, result.body);
            })();
          });
        });
      };
      mountJsonPost('/api/analyse-course', (body) =>
        scanRideOfferWithGemini({imageBase64: body.imageBase64, mimeType: body.mimeType})
      );
      mountJsonPost('/api/scan-fuel-receipt', (body) =>
        scanFuelReceiptWithGemini({imageBase64: body.imageBase64, mimeType: body.mimeType})
      );
      mountJsonPost('/api/scan-expense-receipt', (body) =>
        scanExpenseReceiptWithGemini({
          imageBase64: body.imageBase64,
          mimeType: body.mimeType,
          hint: body.hint,
        })
      );
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      fuelReceiptApiDevPlugin(),
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.ico',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'assets/aistudio/Logo_futuriste_automobile_VTC-PROFIT_dcd57f81.png',
        ],
        manifest: {
          id: '/',
          name: 'VTC-Profit Live',
          short_name: 'VTC-Profit',
          description: 'Analysez. Optimisez. Gagnez plus. Assistant de rentabilité VTC en temps réel.',
          theme_color: '#0B1324',
          background_color: '#0B1324',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
          lang: 'fr',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          share_target: {
            action: '/share-target',
            method: 'POST',
            enctype: 'multipart/form-data',
            params: {
              files: [
                {
                  name: 'image',
                  accept: ['image/*'],
                },
              ],
            },
          },
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          importScripts: ['/share-target-sw.js'],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." still resolve in production builds.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', '@supabase/supabase-js'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
