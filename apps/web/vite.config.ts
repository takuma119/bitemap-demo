import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import process from 'node:process';

const webPort = Number(process.env.WEB_PORT ?? 5180);
const apiPort = Number(process.env.PORT ?? 5181);

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: webPort,
    strictPort: true,
    proxy: {
      '/api': `http://127.0.0.1:${apiPort}`,
    },
  },
});
