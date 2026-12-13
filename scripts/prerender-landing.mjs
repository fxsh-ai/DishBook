#!/usr/bin/env node
/**
 * Prerenders the landing page into dist/index.html after `vite build`, so crawlers and AI assistants
 * that don't run JavaScript still read the full page text. The client entry then hydrates it.
 *
 * Usage: node scripts/prerender-landing.mjs [serverEntry] [htmlFile]
 *   serverEntry  module exporting `render(): string` (default src/landing/entry-server.tsx)
 *   htmlFile     built page whose empty `<div id="root"></div>` receives the markup (default dist/index.html)
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';

const [serverEntry = 'src/landing/entry-server.tsx', htmlFile = 'dist/index.html'] = process.argv.slice(2);
const outDir = 'dist-ssr';
const ROOT_TAG = '<div id="root"></div>';

try {
  await build({
    logLevel: 'warn',
    build: { ssr: serverEntry, outDir, emptyOutDir: true, rollupOptions: { input: serverEntry } },
  });

  const builtName = `${path.basename(serverEntry).replace(/\.[^.]+$/, '')}.js`;
  const { render } = await import(pathToFileURL(path.resolve(outDir, builtName)).href);
  if (typeof render !== 'function') throw new Error(`${serverEntry} must export render()`);

  const html = fs.readFileSync(htmlFile, 'utf8');
  if (!html.includes(ROOT_TAG)) throw new Error(`${htmlFile} has no empty ${ROOT_TAG} to fill`);
  fs.writeFileSync(htmlFile, html.replace(ROOT_TAG, () => `<div id="root">${render()}</div>`));
  console.log(`prerendered ${serverEntry} into ${htmlFile}`);
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
