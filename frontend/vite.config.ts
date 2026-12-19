import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { devPorts } from '../backend/config/dev-ports.ts';

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'esnext',
  },
  server: {
    host: '127.0.0.1',
    port: devPorts.frontend,
    strictPort: true,
    // Keep the browser-facing Host so the API can validate LAN request origins.
    proxy: { '/api': { target: `http://127.0.0.1:${devPorts.backend}`, changeOrigin: false, ws: true } },
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/backend/**'],
    },
    watch: {
      ignored: [
        '**/public/data/**',
        '**/*.sqlite',
        '**/*.sqlite-*',
      ],
    },
  },
});
