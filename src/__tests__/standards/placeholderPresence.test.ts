/**
 * placeholderPresence.test.ts: every text input, textarea and field-component usage shows an example placeholder.
 *
 * A bare field gives a first-time user nothing to imitate. Scans src for native text inputs/textareas, <TextField>,
 * <SearchInput> and every wrapper that forwards its props into one (discovered, not listed). The rendered twin is
 * e2e/inputFieldShape.spec.ts. Self-tests run the detector over seeded bad snippets first.
 */
import { describe, it, expect } from 'vitest';
import { getAllSourceFiles, parseSnippet, formatViolation } from './astHelper';
import { loadBaseline, ratchetProblems } from './baselines';
import { countKeys, discoverDerivedPlaceholders, discoverFieldComponents, findMissingPlaceholders } from './uiDetectors';

const find = (code: string, fields?: Set<string>, derived?: Map<string, string>) => findMissingPlaceholders(parseSnippet(code), fields, derived);

describe('placeholder detector (self-test on seeded bad fixtures)', () => {
  it('flags a native input, textarea and TextField without a placeholder', () => {
    expect(find('const A = () => <input type="text" />;').map((f) => f.kind)).toEqual(['placeholder-missing']);
    expect(find('const A = () => <textarea rows={3} />;')).toHaveLength(1);
    expect(find('const A = () => <TextField aria-label="Name" />;')).toHaveLength(1);
  });

  it('flags empty placeholders however they are written', () => {
    expect(find('const A = () => <input placeholder="" />;').map((f) => f.kind)).toEqual(['placeholder-empty']);
    expect(find('const A = () => <input placeholder="   " />;')).toHaveLength(1);
    expect(find("const A = () => <input placeholder={''} />;")).toHaveLength(1);
    expect(find('const A = () => <TextField placeholder={undefined} />;')).toHaveLength(1);
  });

  it('accepts a real placeholder, an expression, a spread, and non-text inputs', () => {
    expect(find('const A = () => <input placeholder="e.g. Chapter 4" />;')).toEqual([]);
    expect(find('const A = () => <TextField placeholder={hint} />;')).toEqual([]);
    expect(find('const A = () => <input {...rest} />;')).toEqual([]);
    expect(find('const A = () => <><input type="checkbox" /><input type="range" /><input type="file" /><input type="hidden" /></>;')).toEqual([]);
  });

  it('accepts a field component that fills its placeholder from another prop, and non-text field types', () => {
    expect(find('const A = () => <SearchInput value={q} label="Search notes..." />;')).toEqual([]);
    expect(find('const A = () => <SearchInput value={q} />;')).toEqual([]);
    expect(find('const A = () => <SearchInput value={q} label="" />;')).toHaveLength(1);
    expect(find('const A = () => <TextField type="date" aria-label="Date" />;')).toEqual([]);
    expect(find('const A = () => <TextField type="text" aria-label="Date" />;')).toHaveLength(1);
  });

  it('discovers wrappers whose placeholder comes from a prop and requires that prop', () => {
    const wrapper = parseSnippet("export const ModalInput = (props) => <input placeholder={props['aria-label']} {...props} />;");
    const derived = discoverDerivedPlaceholders([{ sourceFile: wrapper }]);
    expect(derived.get('ModalInput')).toBe('aria-label');
    expect(find('const A = () => <ModalInput value={v} />;', undefined, derived)).toHaveLength(1);
    expect(find('const A = () => <ModalInput value={v} aria-label="Topic name" />;', undefined, derived)).toEqual([]);
    expect(find('const A = () => <ModalInput type="date" />;', undefined, derived)).toEqual([]);
  });

  it('discovers wrapper components and flags their bare usages', () => {
    const wrapper = parseSnippet('export function ModalInput(props) { return <input className="x" {...props} />; }');
    const fields = discoverFieldComponents([{ sourceFile: wrapper }]);
    expect(fields.has('ModalInput')).toBe(true);
    expect(find('const A = () => <ModalInput aria-label="Notes" />;', fields)).toHaveLength(1);
    expect(find('const A = () => <ModalInput placeholder="e.g. Notes" />;', fields)).toEqual([]);
    // A wrapper that sets its own placeholder is not a forwarding wrapper.
    const own = parseSnippet('function Fixed(props) { return <input placeholder="e.g. x" {...props} />; }');
    expect(discoverFieldComponents([{ sourceFile: own }]).has('Fixed')).toBe(false);
  });
});

describe('placeholders in the app', () => {
  it('no new text field lacks a placeholder (old debt per file in baselines/placeholderPresence.json, only shrinks)', () => {
    const files = getAllSourceFiles();
    const fields = discoverFieldComponents(files);
    const derived = discoverDerivedPlaceholders(files);
    const lines: string[] = [];
    const keys: string[] = [];
    for (const file of files) {
      for (const f of findMissingPlaceholders(file.sourceFile, fields, derived)) {
        keys.push(file.relativePath);
        lines.push(formatViolation(file, f.line, f.detail));
      }
    }
    const { grew, shrank } = ratchetProblems(countKeys(keys), loadBaseline('placeholderPresence'));
    expect(lines.filter((l) => grew.some((g) => l.startsWith(g))), 'Add a short example placeholder. Do not raise the baseline.').toEqual([]);
    expect(shrank, 'Fixed: lower these counts in baselines/placeholderPresence.json.').toEqual([]);
  });
});
