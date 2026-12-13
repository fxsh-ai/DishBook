import { describe, it, expect } from 'vitest';
import { ESLint } from 'eslint';
import fs from 'fs';
import path from 'path';

describe('ESLint Static Analysis & Test Linters', () => {
  const frontendDir = path.resolve(__dirname, '../../..');

  it('enforces zero ESLint errors across unit and E2E test files', async () => {
    const eslint = new ESLint({
      cwd: frontendDir,
      overrideConfigFile: path.resolve(frontendDir, 'eslint.config.mjs'),
      cache: true,
    });

    const patterns = ['src/__tests__/**/*.{ts,tsx}'];
    if (fs.existsSync(path.join(frontendDir, 'e2e'))) patterns.push('e2e/**/*.{ts,tsx}');
    const results = await eslint.lintFiles(patterns);

    const errorCount = results.reduce((sum, r) => sum + r.errorCount, 0);

    if (errorCount > 0) {
      const formatter = await eslint.loadFormatter('stylish');
      const resultText = await formatter.format(results);
      expect(errorCount, `ESLint test linter errors detected:\n${resultText}`).toBe(0);
    } else {
      expect(errorCount).toBe(0);
    }
  });
});
