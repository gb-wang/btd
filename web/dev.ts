/**
 * The btd browser client's dev server.
 *
 * It builds the page with Bun's bundler (the same one `bun run build`
 * uses), serves the result, and forwards `/api/*` to the btd server so the
 * browser talks to one origin and CORS never comes up.
 *
 * The page is rebuilt when a source file changes.
 */
import { serve } from 'bun';
import { watch } from 'node:fs';
import { join } from 'node:path';
import tailwind from 'bun-plugin-tailwind';

const root = import.meta.dir;
const port = Number(process.env.PORT ?? 5173);
const target = process.env.BTD_SERVER ?? 'http://localhost:3000';

type Built = { files: Map<string, Blob>; entry: string };

let built: Built = { files: new Map(), entry: 'index.html' };

async function build(): Promise<Built> {
  const result = await Bun.build({
    entrypoints: [join(root, 'index.html')],
    target: 'browser',
    plugins: [tailwind],
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    minify: false,
    sourcemap: 'inline',
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error('The build failed.');
  }
  const files = new Map<string, Blob>();
  for (const artifact of result.outputs) {
    const path = artifact.path.endsWith('.html') ? 'index.html' : artifact.path.split('/').pop()!;
    files.set(path, new Blob([artifact]));
  }
  const entry = [...files.keys()].find((name) => name.endsWith('.html')) ?? 'index.html';
  return { files, entry };
}

built = await build();

const server = serve({
  port,
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname === '/' ? '/index.html' : url.pathname;

    // The API routes go to the btd server, not to this one.
    if (path.startsWith('/api/')) {
      const upstream = new URL(path + url.search, target);
      const headers = new Headers(request.headers);
      headers.delete('host');
      const forwarded = new Request(upstream, request);
      return fetch(new Request(forwarded, { headers, redirect: 'manual' }));
    }

    // Mermaid and KaTeX load lazily from /vendor (scripts/build-web.ts copies them into dist).
    const vendor: Record<string, string> = { '/vendor/mermaid.min.js': 'mermaid/dist/mermaid.min.js', '/vendor/katex/katex.min.css': 'katex/dist/katex.min.css' };
    const vendorPath = vendor[path] ?? (path.startsWith('/vendor/katex/fonts/') && !path.includes('..') ? `katex/dist/fonts/${path.slice('/vendor/katex/fonts/'.length)}` : null);
    if (vendorPath) { const file = Bun.file(join(root, 'node_modules', vendorPath)); if (await file.exists()) return new Response(file); }
    // The manifest and icons are served as they are; the service worker only runs in builds.
    const asset = Bun.file(join(root, 'public', path.slice(1)));
    if (!path.includes('..') && path !== '/sw.js' && await asset.exists()) return new Response(asset);
    const file = built.files.get(path.slice(1)) ?? built.files.get(built.entry);
    if (!file) return new Response('Not found', { status: 404 });
    return new Response(file);
  },
});

watch(join(root, 'src'), { recursive: true }, async (_event, filename) => {
  if (!filename || !/\.(tsx?|css)$/.test(filename)) return;
  try {
    built = await build();
    console.log(`Rebuilt after ${filename}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  }
});

console.log(`btd web on http://localhost:${server.port}`);
console.log(`Server: ${target}`);
