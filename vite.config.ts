import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

declare const process: { env: Record<string, string | undefined> };

const previewHost = process.env.PREVIEW_HOST ?? '';

export default defineConfig({
  plugins: [react()],
  build: {
    // EMUI 9 runs Chromium 66, which cannot even parse `?.` or `??`; without
    // this the bundle is a syntax error and the phone shows a blank page.
    // Modern Android runs the same (slightly larger) file, only faster.
    target: ['chrome66', 'safari11'],
    cssTarget: ['chrome66'],
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: previewHost ? [previewHost, 'localhost', '127.0.0.1'] : true,
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: previewHost ? [previewHost, 'localhost', '127.0.0.1'] : true,
  },
});
