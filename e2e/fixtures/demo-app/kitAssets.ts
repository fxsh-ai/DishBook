import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Rolldown } from 'vite';

/**
 * Builds the kit page's assets from the kit's own source on first request, once per test worker: kit-page.js
 * bundles kitPage.tsx (real Superellipse, Button and GlassCard from src) and kit.css is src/styles/index.css with
 * its @imports inlined. Nothing is checked in, so the page always renders the components as they are now.
 */

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(DIR, '../../../src');

let script: Promise<string> | undefined;
let stylesheet: string | undefined;

async function bundleKitPage(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    root: DIR,
    publicDir: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      write: false,
      minify: false,
      emptyOutDir: false,
      lib: { entry: path.join(DIR, 'kitPage.tsx'), formats: ['iife'], name: 'kitPage', fileName: () => 'kit-page.js' },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
  const chunk = outputs.flatMap((o) => o.output).find((o): o is Rolldown.OutputChunk => o.type === 'chunk');
  if (!chunk) throw new Error('kit page bundle produced no script');
  return chunk.code;
}

/** The kit page script, built once per worker. */
export function kitPageScript(): Promise<string> {
  script ??= bundleKitPage();
  return script;
}

/** A stylesheet with its local @imports inlined. An app-provided import the kit does not ship is left out. */
function inlineImports(file: string): string {
  return fs.readFileSync(file, 'utf8').replace(/@import\s+['"]([^'"]+)['"];/g, (_, ref: string) => {
    const target = path.resolve(path.dirname(file), ref);
    return fs.existsSync(target) ? inlineImports(target) : '';
  });
}

/** The kit stylesheet (src/styles/index.css, imports inlined). */
export function kitStylesheet(): string {
  stylesheet ??= inlineImports(path.join(SRC, 'styles/index.css'));
  return stylesheet;
}
