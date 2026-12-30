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
  ],
  build: { outDir: 'dist/ui', emptyOutDir: true },
});
