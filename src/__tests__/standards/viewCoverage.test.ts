import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { readDir, readText } from './sourceIndex';

/**
 * Every page, modal and sheet must be walked by the rendered audits (e2e/app.config.ts), so the blur, shape
 * and reuse checks cannot miss a new screen. A screen is covered when a view lists its basename in
 * `covers` (see AppView in e2e/support/appConfig.ts). Screens that exist but are not walked yet are tracked in
 * KNOWN_GAPS: the list may only shrink. Adding a screen with no view, or a gap that is already covered or gone, fails.
 *
 * The views may live in app.config.ts or in a local config it imports (the kit's demo app keeps its own in
 * e2e/fixtures); imports from e2e/support are not followed.
 */

const ROOT = path.resolve(__dirname, '../../..');
const SCREEN = /(Page|Modal|Sheet)\.tsx$/;

/** Screens that exist but no view walks yet. Only ever shrinks. */
const KNOWN_GAPS = new Set<string>([]);

/** Basenames of the screen files in `files` (any path list), without directories or extension. */
export function screenNames(files: string[]): string[] {
  return files.filter((f) => SCREEN.test(f) && !/__tests__/.test(f)).map((f) => path.basename(f, '.tsx'));
}

/** Names listed in every `covers: [...]` of a config source. */
export function coveredNames(configSource: string): Set<string> {
  const names = [...configSource.matchAll(/covers\s*:\s*\[([^\]]*)\]/g)].flatMap((m) =>
    [...(m[1] ?? '').matchAll(/['"`]([^'"`]+)['"`]/g)].map((x) => x[1] ?? ''),
  );
  return new Set(names);
}

/** Screens that are neither covered nor a known gap. */
export function uncoveredScreens(screens: string[], covered: Set<string>, gaps: Set<string>): string[] {
  return screens.filter((s) => !covered.has(s) && !gaps.has(s));
}

/** Known gaps that are covered now or no longer exist. */
export function staleGaps(screens: string[], covered: Set<string>, gaps: Set<string>): string[] {
  return [...gaps].filter((g) => covered.has(g) || !screens.includes(g));
}

function walk(dir: string): string[] {
  return readDir(dir).flatMap((e) =>
    e.isDirectory() ? (e.name === '__tests__' ? [] : walk(path.join(dir, e.name))) : [path.join(dir, e.name)],
  );
}

/** app.config.ts plus the local config files it imports (not e2e/support). */
function configSources(): string {
  const entry = path.join(ROOT, 'e2e/app.config.ts');
  const text = readText(entry);
  const imports = [...text.matchAll(/from\s+['"](\.[^'"]+)['"]/g)]
    .map((m) => m[1] ?? '')
    .filter((spec) => !/(^|\/)support(\/|$)/.test(spec));
  return [text, ...imports.map((spec) => readText(path.join(path.dirname(entry), `${spec}.ts`)))].join('\n');
}

describe('rendered-audit view coverage', () => {
  it('detects screens, covers lists, uncovered screens and stale gaps', () => {
    const screens = screenNames(['/s/pages/HomePage.tsx', '/s/ui/EditSheet.tsx', '/s/ui/ConfirmModal.tsx', '/s/ui/Button.tsx', '/s/__tests__/FakePage.tsx']);
    expect(screens).toEqual(['HomePage', 'EditSheet', 'ConfirmModal']);
    const covered = coveredNames("views: [{ name: 'home', covers: ['HomePage'] }, { covers: [\"EditSheet\", `Other`] }]");
    expect([...covered]).toEqual(['HomePage', 'EditSheet', 'Other']);
    expect(uncoveredScreens(screens, covered, new Set())).toEqual(['ConfirmModal']);
    expect(uncoveredScreens(screens, covered, new Set(['ConfirmModal']))).toEqual([]);
    expect(staleGaps(screens, covered, new Set(['ConfirmModal', 'HomePage', 'Gone']))).toEqual(['HomePage', 'Gone']);
    expect(uncoveredScreens(screens, coveredNames('views: [{ name: "x" }]'), new Set())).toEqual(screens);
  });

  it('every page/modal/sheet is covered by a view or tracked as a known gap', () => {
    const covered = coveredNames(configSources());
    const screens = screenNames(walk(path.join(ROOT, 'src')));
    expect(uncoveredScreens(screens, covered, KNOWN_GAPS), 'add a view with covers: [...] in e2e/app.config.ts').toEqual([]);
  });

  it('known gaps shrink: nothing listed is already covered or gone', () => {
    const covered = coveredNames(configSources());
    const screens = screenNames(walk(path.join(ROOT, 'src')));
    expect(staleGaps(screens, covered, KNOWN_GAPS), 'remove from KNOWN_GAPS').toEqual([]);
  });
});
