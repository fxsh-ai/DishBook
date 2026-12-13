/**
 * Every card-like surface (own translucent background + own border + rounded corners)
 * must be built from GlassCard / UNIVERSAL_GLASS_STYLE, so shape, gradient, border and
 * backdrop blur stay identical everywhere and are present during any animation.
 * Surfaces that need a different look override single properties on top of GlassCard.
 */

import { describe, it, expect } from 'vitest';
import path from 'path';
import { readDir, readText } from './sourceIndex';

const SRC = path.resolve(__dirname, '../..');
const MIN_CARD_RADIUS_PX = 12;

function listTsx(dir: string): string[] {
  return readDir(dir).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : listTsx(full);
    return entry.name.endsWith('.tsx') ? [full] : [];
  });
}

/** Returns the text and tag of every `style={{ ... }}` object literal (brace-balanced). */
function extractInlineStyles(source: string): { text: string; line: number; tag: string }[] {
  const results: { text: string; line: number; tag: string }[] = [];
  const marker = 'style={{';
  let from = 0;
  for (;;) {
    const start = source.indexOf(marker, from);
    if (start === -1) break;
    const before = source.slice(Math.max(0, start - 500), start);
    const lastOpen = before.lastIndexOf('<');
    const tagMatch = lastOpen !== -1 ? before.slice(lastOpen + 1).match(/^[A-Za-z0-9_.-]+/) : null;
    const tag = tagMatch ? tagMatch[0] : '';

    let depth = 0;
    let i = start + marker.length - 2;
    for (; i < source.length; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}') {
        depth--;
        if (depth === 0) break;
      }
    }
    results.push({
      text: source.slice(start, i + 1),
      line: source.slice(0, start).split('\n').length,
      tag,
    });
    from = start + marker.length;
  }
  return results;
}

function radiusPx(styleText: string): number {
  if (styleText.includes('var(--squircle-radius-lg') || styleText.includes('var(--universal-glass-radius')) return 20;
  if (styleText.includes('var(--squircle-radius-md')) return 14;
  if (styleText.includes('var(--squircle-radius-sm')) return 10;
  const remM = styleText.match(/borderRadius:\s*['"]?(\d+(\.\d+)?)rem/);
  if (remM) return parseFloat(remM[1]) * 16;
  const m = styleText.match(/borderRadius:\s*['"]?(\d+)px/) ?? styleText.match(/borderRadius:\s*(\d+)\b/);
  return m ? Number(m[1]) : 0;
}

function isHandRolledGlassSurface(styleText: string): boolean {
  const hasOwnTranslucentBackground = /\bbackground(Color)?:\s*[^,\n]*rgba\(/.test(styleText) ||
    /\bbackground:\s*[^,\n]*linear-gradient\(/.test(styleText);
  const hasOwnBorder = /\bborder:\s*[^,\n]*(rgba\(|var\(|#|hsla\()/.test(styleText);
  return hasOwnTranslucentBackground && hasOwnBorder && radiusPx(styleText) >= MIN_CARD_RADIUS_PX;
}

describe('Glass surface reuse', () => {
  it('has no hand-rolled card surfaces outside GlassCard', () => {
    const offenders: string[] = [];
    for (const file of listTsx(SRC)) {
      const base = path.basename(file);
      if (
        base === 'GlassCard.tsx' ||
        base === 'Container.tsx' ||
        base === 'Squircle.tsx' ||
        base === 'Superellipse.tsx' ||
        base === 'SuperellipseContainer.tsx'
      ) {
        continue;
      }
      const source = readText(file);
      for (const { text, line, tag } of extractInlineStyles(source)) {
        if (
          tag === 'GlassCard' ||
          tag === 'Container' ||
          tag === 'Squircle' ||
          tag === 'Superellipse' ||
          tag === 'SuperellipseContainer' ||
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select'
        ) {
          continue;
        }
        if (isHandRolledGlassSurface(text)) {
          offenders.push(`${path.relative(SRC, file)}:${line}`);
        }
      }
    }
    expect(offenders, `Use <GlassCard style={{...overrides}}> instead of restyling:\n${offenders.join('\n')}`).toEqual([]);
  });
});
