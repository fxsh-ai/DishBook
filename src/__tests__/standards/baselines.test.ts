import { describe, it, expect } from 'vitest';
import { loadBaseline, ratchetProblems } from './baselines';

describe('loadBaseline', () => {
  it('parses an object of non-negative integers', () => {
    expect(loadBaseline('x', () => '{"a.ts": 2, "b.ts": 0}')).toEqual({ 'a.ts': 2, 'b.ts': 0 });
  });

  it('reads standards/baselines/<name>.json and treats a missing file as empty', () => {
    const seen: string[] = [];
    expect(loadBaseline('someName', (f) => (seen.push(f), null))).toEqual({});
    expect(seen[0]).toMatch(/standards[\\/]baselines[\\/]someName\.json$/);
    expect(loadBaseline('definitelyNotABaseline')).toEqual({});
  });

  it('rejects malformed content with the file name in the message', () => {
    const bad = ['not json', '[1]', 'null', '3', '{"a": -1}', '{"a": 1.5}', '{"a": "1"}', '{"a": null}'];
    for (const text of bad) expect(() => loadBaseline('broken', () => text)).toThrow(/broken\.json/);
  });

  it('rejects names that could leave the baselines folder', () => {
    expect(() => loadBaseline('../x')).toThrow(/Invalid baseline name/);
    expect(() => loadBaseline('a/b')).toThrow(/Invalid baseline name/);
  });
});

describe('ratchetProblems', () => {
  it('is clean when found equals the baseline', () => {
    expect(ratchetProblems({ a: 1, b: 2 }, { a: 1, b: 2 })).toEqual({ grew: [], shrank: [] });
    expect(ratchetProblems({}, {})).toEqual({ grew: [], shrank: [] });
  });

  it('reports a key above its baseline, or missing from it, as grew', () => {
    expect(ratchetProblems({ a: 3, c: 1 }, { a: 2 })).toEqual({ grew: ['a', 'c'], shrank: [] });
  });

  it('reports a baseline above the found count, or no longer found, as shrank', () => {
    expect(ratchetProblems({ a: 1 }, { a: 2, b: 1 })).toEqual({ grew: [], shrank: ['a', 'b'] });
  });

  it('ignores zero baselines for keys that are not found', () => {
    expect(ratchetProblems({}, { a: 0 })).toEqual({ grew: [], shrank: [] });
  });
});
