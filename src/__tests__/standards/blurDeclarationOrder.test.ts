import { describe, it, expect } from 'vitest';
import path from 'path';
import { readDir, readText } from './sourceIndex';

const STYLES_DIR = path.resolve(__dirname, '../../styles');

function cssFiles(dir: string): string[] {
  return readDir(dir).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(full);
    return entry.name.endsWith('.css') ? [full] : [];
  });
}

/**
 * The build's CSS minifier treats `backdrop-filter` and `-webkit-backdrop-filter` as one property when the
 * unprefixed one comes first, and keeps only the last: the blur then survives only for Safari, and Chrome draws
 * the glass with no blur at all. With the prefixed one first both survive. So in every rule the prefixed
 * declaration comes first.
 */
describe('backdrop blur survives the production build', () => {
  it('never declares -webkit-backdrop-filter after backdrop-filter in the same rule', () => {
    const violations: string[] = [];
    for (const file of cssFiles(STYLES_DIR)) {
      const source = readText(file).replace(/\/\*[\s\S]*?\*\//g, '');
      const blocks = source.split('}');
      for (const block of blocks) {
        const body = block.slice(block.lastIndexOf('{') + 1);
        const plain = body.search(/(^|[^-])backdrop-filter\s*:/);
        const prefixed = body.search(/-webkit-backdrop-filter\s*:/);
        if (plain !== -1 && prefixed !== -1 && plain < prefixed) {
          const selector = block.slice(0, block.lastIndexOf('{')).split(/[;}]/).pop()?.trim() ?? '';
          violations.push(`${path.relative(STYLES_DIR, file)}: ${selector.slice(0, 80)}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
