import react from '@vitejs/plugin-react';
import { contentSecurityPolicy } from 'util-styleguide/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  const singleFile = mode === 'single-file';
  return {
    base: './',
    plugins: [react(), contentSecurityPolicy({ singleFile }), ...(singleFile ? [viteSingleFile()] : [])],
    build: { outDir: singleFile ? 'dist-single-file' : 'dist', modulePreload: { polyfill: false } },
    test: { environment: 'jsdom', include: ['tests/unit/**/*.test.ts'] },
  };
});
