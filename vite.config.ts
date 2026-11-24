import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

declare const process: { env: Record<string, string | undefined> };

const previewHost = process.env.PREVIEW_HOST ?? '';

export default defineConfig({
  plugins: [react()],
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
