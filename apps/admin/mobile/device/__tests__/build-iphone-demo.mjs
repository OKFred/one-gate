/** Build an offline copy of the React viewer without the host, auth, API client or a dev server. */
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const entry = fileURLToPath(new URL('./iphone-demo.tsx', import.meta.url));
const result = await build({
  configFile: false,
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  publicDir: false,
  plugins: [react()],
  build: {
    lib: { entry, formats: ['iife'], name: 'IphoneDemo' },
    write: false,
    target: 'esnext',
  },
});

const { output } = Array.isArray(result) ? result[0] : result;
if (output.length !== 1 || output[0].type !== 'chunk')
  throw new Error('Expected one offline script');
const directory = new URL('../../../../../dist/iphone-demo/', import.meta.url);
await mkdir(directory, { recursive: true });
const file = new URL('index.html', directory);
await writeFile(
  file,
  `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<title>One Gate · iPhone 操作预览 · 本地模拟</title>
<style>body{margin:0;background:#edf2f6;display:grid;align-items:center;min-height:100dvh}main{min-width:0}@media(min-width:641px){main{padding-block:20px}}</style>
<main></main>
<script>${output[0].code.replaceAll('</script', '<\\/script')}</script>
</html>
`,
);
console.log(fileURLToPath(file));
