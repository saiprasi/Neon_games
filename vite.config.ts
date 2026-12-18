import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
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
          const rootAssets = path.resolve(__dirname, 'assets');
          const distRootAssets = path.resolve(distDir, 'assets');
          if (fs.existsSync(distDir) && fs.existsSync(rootAssets)) {
            fs.cpSync(rootAssets, distRootAssets, {recursive: true, force: true});
          }
          const rootAudio = path.resolve(__dirname, 'audio');
          const distAudio = path.resolve(distDir, 'audio');
          if (fs.existsSync(distDir) && fs.existsSync(rootAudio)) {
            fs.cpSync(rootAudio, distAudio, {recursive: true, force: true});
          }
        },
      },
      {
        name: 'serve-usdz-binary',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const urlPath = (req.url || '').split('?')[0];
            if (!/\.usdz?$/i.test(urlPath)) {
              next();
              return;
            }
            const rel = urlPath.replace(/^\/+/, '');
            const candidates = [
              path.resolve(__dirname, 'public', rel),
              path.resolve(__dirname, rel),
            ];
            for (const candidate of candidates) {
              if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'model/vnd.usdz+zip');
                res.setHeader('Access-Control-Allow-Origin', '*');
                fs.createReadStream(candidate).pipe(res);
                return;
              }
            }
            res.statusCode = 404;
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.end(`USDZ asset not found: ${urlPath}`);
          });
        },
        configurePreviewServer(server) {
          server.middlewares.use((req, res, next) => {
            const urlPath = (req.url || '').split('?')[0];
            if (!/\.usdz?$/i.test(urlPath)) {
              next();
              return;
            }
            res.setHeader('Content-Type', 'model/vnd.usdz+zip');
            res.setHeader('Access-Control-Allow-Origin', '*');
            next();
          });
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'peerjs', 'qrcode'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
