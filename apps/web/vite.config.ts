import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // In development run the API with PUBLIC_BASE_URL=http://localhost:5173.
  server: {
    port: 5173,
    proxy: Object.fromEntries(['/api', '/mcp', '/health'].map((path) => [path, { target: 'http://127.0.0.1:3000' }])),
  },
});
