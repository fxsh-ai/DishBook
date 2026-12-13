/**
 * declaredDependencies.test.ts — every package the app imports is declared.
 *
 * A bare import of a package that is not in package.json only works while a
 * stale node_modules happens to still contain it; on a clean install the
 * module fails to resolve and the whole app stops building. This guard fails
 * at the import instead.
 */
import { describe, it, expect } from 'vitest';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { readDir, readText } from './sourceIndex';

const FRONTEND_ROOT = path.resolve(__dirname, '../../..');
const SRC_ROOT = path.join(FRONTEND_ROOT, 'src');
const BARE_IMPORT = /(?:from|import)\s*\(?\s*['"]([^'"./][^'"]*)['"]/g;

function sourceFiles(dir: string): string[] {
  return readDir(dir).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

/** "@scope/pkg/sub" -> "@scope/pkg", "pkg/sub" -> "pkg". */
function packageName(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function declaredPackages(): Set<string> {
  const manifest = JSON.parse(readText(path.join(FRONTEND_ROOT, 'package.json'))) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  return new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})]);
}

/** Imports of undeclared packages as "relative/file.ts: package". */
function undeclaredImports(files: Record<string, string>, declared: Set<string>): string[] {
  const builtins = new Set(builtinModules);
  return Object.entries(files).flatMap(([file, text]) =>
    [...text.matchAll(BARE_IMPORT)]
      .map((match) => match[1])
      .filter((specifier) => !specifier.startsWith('node:') && !builtins.has(specifier.split('/')[0]))
      .map(packageName)
      .filter((name) => !declared.has(name))
      .map((name) => `${file}: ${name}`)
  );
}

describe('declared dependencies', () => {
  it('every package imported by app source is declared in package.json', () => {
    const app = sourceFiles(SRC_ROOT).filter((file) => !file.includes(`${path.sep}__tests__${path.sep}`));
    const files = Object.fromEntries(app.map((file) => [path.relative(SRC_ROOT, file), readText(file)]));
    expect(Object.keys(files).length).toBeGreaterThan(10);
    expect(undeclaredImports(files, declaredPackages())).toEqual([]);
  });

  it('flags an import of a package that is not declared (the guard can fail)', () => {
    const files = {
      'utils/example.ts': "import { Squircle } from '@squircle-js/react';\nimport { z } from 'zod';\nimport fs from 'node:fs';",
    };
    expect(undeclaredImports(files, new Set(['zod']))).toEqual(['utils/example.ts: @squircle-js/react']);
  });

  it('understands scoped packages, sub-paths and relative imports', () => {
    const files = {
      'a.ts': "import x from '@phosphor-icons/react/dist/ssr';\nimport y from './local';\nimport z from 'framer-motion/dom';",
    };
    expect(undeclaredImports(files, new Set(['@phosphor-icons/react', 'framer-motion']))).toEqual([]);
  });
});
