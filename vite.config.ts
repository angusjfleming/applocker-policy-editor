import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { defineConfig } from 'vitest/config';

/**
 * Stops the finished page from sending anything anywhere, so policies stay on the PC.
 * Left out of `npm run dev`, which needs a connection to reload the page.
 */
function contentSecurityPolicy(singleFile: boolean): Plugin {
  const code = singleFile ? "'unsafe-inline'" : "'self'";
  const policy = [
    "default-src 'none'",
    `script-src ${code}`,
    `style-src ${code}`,
    'img-src data:',
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig(({ mode }) => {
  const singleFile = mode === 'single-file';
  return {
    base: './',
    plugins: [react(), contentSecurityPolicy(singleFile), ...(singleFile ? [viteSingleFile()] : [])],
    build: { outDir: singleFile ? 'dist-single-file' : 'dist', modulePreload: { polyfill: false } },
    test: { environment: 'jsdom', include: ['tests/unit/**/*.test.ts'] },
  };
});
