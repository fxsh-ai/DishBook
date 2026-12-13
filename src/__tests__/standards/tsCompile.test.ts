import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { findRepoRoot } from './sourceIndex';

describe('TypeScript compilation & configuration', () => {
  const frontendDir = path.resolve(import.meta.dirname, '../../..');
  const rootDir = findRepoRoot(import.meta.dirname);

  const tscBin = path.resolve(frontendDir, 'node_modules/typescript/bin/tsc');
  // Incremental re-checks only what changed since the last run and still reports every diagnostic (cached ones too).
  const cacheDir = path.resolve(frontendDir, 'node_modules/.cache/standards-tsc');
  const tsc = (name: string) => `node "${tscBin}" --noEmit --incremental --tsBuildInfoFile "${path.join(cacheDir, `${name}.tsbuildinfo`)}"`;

  test('frontend tsconfig compiles without errors', () => {
    expect(() =>
      execSync(tsc('frontend'), { cwd: frontendDir, stdio: 'pipe' })
    ).not.toThrow();
  });

  test('root tsconfig compiles without errors', () => {
    // Guard: the kit checkout has no root tsconfig.json, and flattened apps share rootDir with frontendDir.
    // Fixed by the repo layout, so it is a documented not-applicable case rather than an environment-dependent skip.
    if (rootDir === frontendDir || !fs.existsSync(path.join(rootDir, 'tsconfig.json'))) return;
    expect(() =>
      execSync(tsc('root'), { cwd: rootDir, stdio: 'pipe' })
    ).not.toThrow();
  });

  test('all tsconfig files enforce valid moduleResolution when resolveJsonModule is enabled', () => {
    const tsconfigPaths = [...new Set([
      path.join(rootDir, 'tsconfig.json'),
      path.join(frontendDir, 'tsconfig.json'),
    ])];

    for (const tsconfigPath of tsconfigPaths) {
      if (fs.existsSync(tsconfigPath)) {
        const raw = fs.readFileSync(tsconfigPath, 'utf8');
        // Parse JSON (strip comments if any)
        const stripped = raw.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
        const config = JSON.parse(stripped);
        const options = config.compilerOptions || {};

        if (options.resolveJsonModule) {
          const modRes = String(options.moduleResolution || '').toLowerCase();
          expect(['bundler', 'node', 'node16', 'nodenext']).toContain(modRes);
        }
      }
    }
  });
});

