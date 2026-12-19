import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const apiTarget = env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8787';
  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: true,
      proxy: {
        '/api': { target: apiTarget, ws: true, changeOrigin: true, secure: true },
        '/mcp': { target: apiTarget, changeOrigin: true, secure: true },
        '/ws': { target: apiTarget, ws: true, changeOrigin: true, secure: true },
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom', '@tanstack/react-router', '@tanstack/react-query'],
            'vendor-icons': ['lucide-react'],
          },
        },
      },
    },
  };
});
