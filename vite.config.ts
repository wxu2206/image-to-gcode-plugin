import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  plugins: [
    react(),
    viteSingleFile(),
    {
      name: 'include-upstream-license',
      apply: 'build',
      transformIndexHtml(html) {
        const license = readFileSync(new URL('./LICENSE', import.meta.url), 'utf8');
        const fontNotice = readFileSync(new URL('./vendor/image-to-gcode/public/fonts/LICENSE.txt', import.meta.url), 'utf8');
        return html.replace('</head>', `<!--\n${license}\n${fontNotice}\n-->\n</head>`);
      },
    },
    {
      name: 'standalone-security-headers',
      apply: 'build',
      enforce: 'post',
      generateBundle: {
        order: 'post',
        handler(_options, bundle) {
          // Read the final HTML after viteSingleFile has embedded the script.
          const html = bundle['index.html'];
          const scripts = html?.type === 'asset' && typeof html.source === 'string'
            ? [...html.source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)] : [];
          if (scripts.length !== 1 || !scripts[0][1]) this.error('Expected one inline workspace script for the standalone CSP.');
          const script = scripts[0][1].replace(/\r\n?/g, '\n');
          const hash = createHash('sha256').update(script).digest('base64');
          const policy = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; worker-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
          this.emitFile({
            type: 'asset',
            fileName: '_headers',
            source: `/index.html\n  Content-Security-Policy: ${policy}\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n`,
          });
        },
      },
    },
  ],
  build: { outDir: 'dist/ui', emptyOutDir: true },
});
