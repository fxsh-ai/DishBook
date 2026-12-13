/**
 * uiReuse.test.ts: the same UI is not built twice.
 *
 * (a) two components with near-identical JSX structure, (b) two components rendering the same form fields (a
 * panel and a modal for one form), (c) hand-rolled versions of kit primitives (`<div role="button">`, raw
 * button/input/textarea/div with an inline radius or blur). Fix by extracting one component both use.
 */
import { describe, it, expect } from 'vitest';
import { getComponentAndPageFiles, parseSnippet, formatViolation } from './astHelper';
import { loadBaseline, ratchetProblems } from './baselines';
import {
  componentShapes, countKeys, discoverFieldComponents, findHandRolledPrimitives, findSharedFieldSets, findSimilarComponents,
  type ComponentShape,
} from './uiDetectors';

const shapesOf = (code: string, file: string) => componentShapes(parseSnippet(code, file), file);

const PANEL = `
export function ReviewPanel({ onSave }) {
  return (
    <form className="panel" onSubmit={onSave}>
      <header><h2>How did it go?</h2><p>Tell us</p></header>
      <section><label>Grade</label><input type="range" name="grade" /></section>
      <section><label>Aced</label><TextField aria-label="Aced topics" /></section>
      <section><label>Review</label><TextField aria-label="To review" /></section>
      <section><label>Notes</label><TextField aria-label="Teacher notes" /></section>
      <footer><button type="submit">Save</button></footer>
    </form>
  );
}`;
const MODAL = PANEL.replace('ReviewPanel', 'ReviewModal').replace('How did it go?', 'Past test review').replace('Tell us', 'Quick note');
const OTHER = `
export function Unrelated() {
  return (<div><h1>Title</h1><ul><li>a</li><li>b</li></ul><img src="x" /></div>);
}`;

describe('reuse detectors (self-test on seeded bad fixtures)', () => {
  it('flags two components with the same structure, even with different copy', () => {
    const shapes = [...shapesOf(PANEL, 'a/Panel.tsx'), ...shapesOf(MODAL, 'b/Modal.tsx'), ...shapesOf(OTHER, 'c/Other.tsx')];
    const found = findSimilarComponents(shapes);
    expect(found.map((p) => `${p.a.name}~${p.b.name}`)).toEqual(['ReviewPanel~ReviewModal']);
  });

  it('flags two components rendering the same form field set', () => {
    const shapes = [...shapesOf(PANEL, 'a/Panel.tsx'), ...shapesOf(MODAL.replace('<footer>', '<aside>x</aside><footer>'), 'b/Modal.tsx')];
    const found = findSharedFieldSets(shapes);
    expect(found).toHaveLength(1);
    expect(found[0].detail).toContain('aced topics');
  });

  it('does not flag a parent that renders the other, or unrelated forms', () => {
    const parent = 'export function Host() { return <div><ReviewPanel /></div>; }';
    const shapes = [...shapesOf(PANEL, 'a/Panel.tsx'), ...shapesOf(parent, 'b/Host.tsx')];
    expect(findSimilarComponents(shapes)).toEqual([]);
    const login = 'export function Login() { return <form><input name="email" /><input name="password" /><input name="code" /></form>; }';
    expect(findSharedFieldSets([...shapes, ...shapesOf(login, 'c/Login.tsx')])).toEqual([]);
  });

  const hand = (code: string) => findHandRolledPrimitives(parseSnippet(code));
  it('flags hand-rolled kit primitives', () => {
    expect(hand('const A = () => <div role="button" onClick={f} />;').map((f) => f.kind)).toEqual(['div-role-button']);
    expect(hand('const A = () => <button style={{ borderRadius: 12 }}>x</button>;').map((f) => f.kind)).toEqual(['raw-button']);
    expect(hand('const A = () => <input style={{ border: "1px solid red" }} />;')).toHaveLength(1);
    expect(hand('const A = () => <div style={{ backdropFilter: "blur(8px)" }} />;').map((f) => f.kind)).toEqual(['raw-div']);
  });

  it('accepts plain elements and kit components', () => {
    expect(hand('const A = () => <><button onClick={f}>x</button><div style={{ color: "red" }} /><Button style={{ borderRadius: 4 }} /></>;')).toEqual([]);
  });
});

describe('duplicated UI in the app', () => {
  const files = getComponentAndPageFiles();
  const fields = discoverFieldComponents(files);
  const shapes: ComponentShape[] = files.flatMap((f) => componentShapes(f.sourceFile, f.relativePath, fields));
  const pair = (p: { a: ComponentShape; b: ComponentShape; detail: string }) => `${p.a.file}:${p.a.line} ${p.a.name} and ${p.b.file}:${p.b.line} ${p.b.name}: ${p.detail}`;

  it('no new pair of components shares one JSX structure (old pairs in baselines/uiReuse.similar.json)', () => {
    const found = findSimilarComponents(shapes);
    const key = (p: { a: ComponentShape; b: ComponentShape }) => `${p.a.name}~${p.b.name}`;
    const { grew, shrank } = ratchetProblems(countKeys(found.map(key)), loadBaseline('uiReuse.similar'));
    expect(found.filter((p) => grew.includes(key(p))).map(pair), 'Extract one component both use. Do not raise the baseline.').toEqual([]);
    expect(shrank, 'These pairs are gone: delete them from baselines/uiReuse.similar.json.').toEqual([]);
  });

  it('no two components render the same form fields', () => {
    expect(findSharedFieldSets(shapes).map(pair)).toEqual([]);
  });

  it('no new kit primitive is rebuilt by hand outside components/common (old debt per file in baselines/uiReuse.handRolled.json)', () => {
    const lines: string[] = [];
    const keys: string[] = [];
    for (const file of files) {
      if (file.relativePath.includes('/components/common/')) continue;
      for (const f of findHandRolledPrimitives(file.sourceFile)) {
        keys.push(file.relativePath);
        lines.push(formatViolation(file, f.line, f.detail));
      }
    }
    const { grew, shrank } = ratchetProblems(countKeys(keys), loadBaseline('uiReuse.handRolled'));
    expect(lines.filter((l) => grew.some((g) => l.startsWith(g))), 'Use the kit component. Do not raise the baseline.').toEqual([]);
    expect(shrank, 'Fewer hand-rolled primitives than baselined: lower these counts in baselines/uiReuse.handRolled.json.').toEqual([]);
  });
});
