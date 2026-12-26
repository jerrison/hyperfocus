import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import { resolve } from 'node:path';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {
    plugins: [react(), tailwindcss()],
    build: {
      minify: true,
      chunkSizeWarningLimit: 3000,
      rollupOptions: {
        input: {
          main: resolve(__dirname, 'src/renderer/index.html'),
          mini: resolve(__dirname, 'src/renderer/mini/index.html'),
          reminder: resolve(__dirname, 'src/renderer/reminder/index.html'),
          shield: resolve(__dirname, 'src/renderer/shield/index.html'),
          spotlight: resolve(__dirname, 'src/renderer/spotlight/index.html'),
        },
        onwarn(warning, warn) {
          if (warning.code === 'MODULE_LEVEL_DIRECTIVE') return;
          warn(warning);
        },
      },
    },
  },
});
