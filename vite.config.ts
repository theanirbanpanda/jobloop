import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_BASE is "/" locally and "/<repo-name>/" for the GitHub Pages showcase build.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
  },
});
