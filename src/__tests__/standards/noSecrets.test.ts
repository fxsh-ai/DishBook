/**
 * noSecrets.test.ts — no API keys, tokens or private keys in source.
 * Client-side code is public: a committed key is a leaked key.
 */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { findRepoRoot, readDir, readText } from './sourceIndex';

const REPO_ROOT = findRepoRoot(import.meta.dirname);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', 'test-results', '.git', '.vite-temp', '__pycache__', '.pytest_cache']);
const SKIP_FILES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']);
const SKIP_EXT = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|lock)$/i;

const PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'Google API key', regex: /AIza[0-9A-Za-z_-]{35}/ },
  { name: 'OpenAI/Anthropic-style key', regex: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { name: 'GitHub token', regex: /\bgh[pousr]_[A-Za-z0-9]{36,}/ },
  { name: 'Slack token', regex: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'Private key block', regex: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
];

/** Returns "pattern name" for each secret pattern found in text. */
function findSecrets(text: string): string[] {
  return PATTERNS.filter((p) => p.regex.test(text)).map((p) => p.name);
}

function repoFiles(dir: string): string[] {
  return readDir(dir).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : repoFiles(full);
    return SKIP_FILES.has(entry.name) || SKIP_EXT.test(entry.name) ? [] : [full];
  });
}

describe('secret scan', () => {
  it('finds no secrets in the repo', () => {
    const hits = repoFiles(REPO_ROOT).flatMap((file) =>
      findSecrets(readText(file)).map((name) => `${path.relative(REPO_ROOT, file)}: ${name}`),
    );
    expect(hits).toEqual([]);
  });

  describe('detector self-tests', () => {
    // Built from fragments so this file does not contain a literal match.
    const fakeGoogle = 'AI' + 'za' + 'A'.repeat(35);
    const fakeOpenAi = 's' + 'k-' + 'a1B2'.repeat(8);
    const fakeGithub = 'gh' + 'p_' + 'a'.repeat(36);
    const fakeSlack = 'xo' + 'xb-' + '1234567890-abcdef';
    const fakePem = '-----BEGIN ' + 'PRIVATE KEY-----';

    it.each([
      ['Google API key', fakeGoogle],
      ['OpenAI/Anthropic-style key', fakeOpenAi],
      ['GitHub token', fakeGithub],
      ['Slack token', fakeSlack],
      ['Private key block', fakePem],
    ])('flags a fake %s', (name, value) => {
      expect(findSecrets(`const k = "${value}";`)).toContain(name);
    });

    it('ignores placeholders and env lookups', () => {
      const clean = [
        'const k = process.env.GEMINI_API_KEY;',
        'const k = import.meta.env.VITE_KEY;',
        'API_KEY=your-key-here',
        'const task = "sk-"; // prefix only',
        'const s = "ask-me-anything-about-skills";',
      ].join('\n');
      expect(findSecrets(clean)).toEqual([]);
    });
  });
});
