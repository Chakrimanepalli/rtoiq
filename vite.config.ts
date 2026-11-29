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
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    optimizeDeps: {
      entries: ['index.html'],
      exclude: ['vitest'],
    },
    build: {
      sourcemap: false,
      // Split large vendor libraries into their own cached chunks so the
      // main bundle stays small and browsers can reuse them between deploys.
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'vendor-firebase', test: /node_modules[\/](@firebase|firebase)[\/]/, priority: 30 },
              { name: 'vendor-pdf', test: /node_modules[\/](jspdf|jspdf-autotable)[\/]/, priority: 25 },
              { name: 'vendor-charts', test: /node_modules[\/](d3|d3-[^\/]+|internmap|delaunator|robust-predicates)[\/]/, priority: 20 },
              { name: 'vendor-react', test: /node_modules[\/](react|react-dom|scheduler|motion|framer-motion|motion-dom|motion-utils|lucide-react)[\/]/, priority: 15 },
            ],
          },
        },
      },
      // The analytics web worker bundles its own copy of the risk engine and
      // is loaded off the main thread, so its size does not block page load.
      chunkSizeWarningLimit: 900,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
