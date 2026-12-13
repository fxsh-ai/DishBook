/**
 * search.test.ts — edit distance, typo-tolerant matching, deep string extraction and tiered match.
 */

import { describe, it, test, expect } from 'vitest';
import {
  levenshteinDistance,
  matchesTypoTolerant,
  extractDeepStrings,
  matchItemTiered,
} from '../../utils/search';

describe('levenshteinDistance', () => {
  it('counts substitutions, deletions and empty boundaries', () => {
    expect(levenshteinDistance('kitten', 'sitting')).toBe(3);
    expect(levenshteinDistance('biology', 'biolgy')).toBe(1);
    expect(levenshteinDistance('', 'test')).toBe(4);
    expect(levenshteinDistance('same', 'same')).toBe(0);
  });
});

describe('matchesTypoTolerant', () => {
  test.each([
    { scenario: 'prefix substring ("bio" in "Biology 101")', query: 'bio', target: 'Biology 101', expected: true },
    { scenario: 'prefix substring ("chem" in "Chemistry Final")', query: 'chem', target: 'Chemistry Final', expected: true },
    { scenario: 'single-character omission ("biolgy")', query: 'biolgy', target: 'Biology 101', expected: true },
    { scenario: 'stemming typo ("physic" vs "Physics Midterm")', query: 'physic', target: 'Physics Midterm', expected: true },
    { scenario: 'unrelated query ("history" vs "Math 101")', query: 'history', target: 'Math 101', expected: false },
    { scenario: 'empty query matches everything', query: '', target: 'anything', expected: true },
    { scenario: 'empty target matches nothing', query: 'a', target: '', expected: false },
  ])('evaluates $scenario', ({ query, target, expected }) => {
    expect(matchesTypoTolerant(query, target)).toBe(expected);
  });
});

describe('extractDeepStrings', () => {
  it('collects trimmed strings from nested objects and arrays, skipping id/icon/color/page keys', () => {
    const value = { id: 'skip-me', title: ' Cells ', color: 'red', items: [{ text: 'Mitosis' }, '', '  '] };
    expect(extractDeepStrings(value)).toEqual(['Cells', 'Mitosis']);
  });

  it('stops descending past maxDepth', () => {
    const deep = { a: { b: { c: { d: 'too deep' } } } };
    expect(extractDeepStrings(deep, 3)).toEqual([]);
    expect(extractDeepStrings(deep, 4)).toEqual(['too deep']);
  });
});

describe('matchItemTiered', () => {
  const meta = ['Cellular Biology Notes', 'BIOL 240'];
  const deep = ['Overview of prophase and telophase during mitosis.'];

  it('matches everything for a blank query', () => {
    expect(matchItemTiered('   ', meta)).toBe(true);
  });

  it('matches metadata substrings case-insensitively', () => {
    expect(matchItemTiered('biol 240', meta)).toBe(true);
  });

  it('tolerates typos in metadata', () => {
    expect(matchItemTiered('celular', meta)).toBe(true);
  });

  it('falls through to deep content only when provided', () => {
    expect(matchItemTiered('mitosis', meta)).toBe(false);
    expect(matchItemTiered('mitosis', meta, deep)).toBe(true);
    expect(matchItemTiered('telophase mitosis', meta, deep)).toBe(true);
  });

  it('rejects when a deep-content token is missing', () => {
    expect(matchItemTiered('mitosis quantum', meta, deep)).toBe(false);
  });
});
