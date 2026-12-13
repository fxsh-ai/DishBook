import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readText } from './sourceIndex';

const STYLES = join(__dirname, '../../styles');
// The native CSS squircle curve is not the superellipse the app draws, so no rule may use it.
// Only the shared primitive's own stylesheet may name it.
const ALLOWED_FILES = new Set(['modules/base/squircle.css', 'modules/base/shape.css']);

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return cssFiles(full);
    return name.endsWith('.css') ? [full] : [];
  });
}

describe('surface shape is the shared superellipse', () => {
  it('no stylesheet outside the shared primitive sets a native corner-shape or corner-smoothing', () => {
    const violations: string[] = [];
    for (const file of cssFiles(STYLES)) {
      const rel = relative(STYLES, file);
      if (ALLOWED_FILES.has(rel)) continue;
      readText(file).split('\n').forEach((line, i) => {
        if (/^\s*(-webkit-)?corner-(shape|smoothing)\s*:/.test(line)) {
          violations.push(`${rel}:${i + 1} ${line.trim()}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });
});

describe('surface radius comes from the shared tokens', () => {
  const SURFACE_SELECTOR = /btn|button|card|tile|chip|toggle|input|field|modal|sheet|pill/i;
  const ALLOWED_RADIUS = /^(var\(--r-(control|tile|block|card|sheet|capsule)\)|50%|0|inherit|var\(--squircle-radius-pill\))(\s*!important)?$/;

  it('a surface selector never sets a literal border-radius outside the shared tokens', () => {
    const violations: string[] = [];
    for (const file of cssFiles(STYLES)) {
      const rel = relative(STYLES, file);
      const css = readText(file).replace(/\/\*[\s\S]*?\*\//g, '');
      for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = rule[1].trim();
        if (!SURFACE_SELECTOR.test(selector)) continue;
        const radius = rule[2].match(/(?:^|;|\s)border-radius\s*:\s*([^;]+)/);
        if (radius && !ALLOWED_RADIUS.test(radius[1].trim())) {
          violations.push(`${rel} "${selector.slice(0, 60)}" border-radius: ${radius[1].trim()}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
