/**
 * inputSquircle.test.ts: a bordered text input is drawn by the squircle path, never a CSS border-radius rectangle.
 *
 * A native <input>/<textarea> (or a wrapper that forwards to one) outside <Superellipse>/<TextField> whose own
 * style, class or close wrapper paints a rounded CSS border renders as a plain rounded rectangle, which on Safari
 * is visibly not the app's squircle. The rendered twin is e2e/inputFieldShape.spec.ts.
 */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { getAllSourceFiles, parseSnippet, formatViolation } from './astHelper';
import { discoverFieldComponents, findCssBorderedInputs, readCssUnder, roundedBorderClasses, roundedBorderClassesIn } from './uiDetectors';

const CSS = `
.bad-field { border: 1px solid rgba(255,255,255,.2); border-radius: 12px; }
.flat-field { border: none; border-radius: 12px; }
.square-field { border: 1px solid red; border-radius: 0; }
.longhand { border-width: 1px; border-style: solid; border-radius: 8px; }
`;

describe('input squircle detector (self-test on seeded bad fixtures)', () => {
  it('reads which CSS classes draw a rounded border', () => {
    expect([...roundedBorderClasses(CSS)].sort()).toEqual(['bad-field', 'longhand']);
  });

  const classes = roundedBorderClasses(CSS);
  const find = (code: string) => findCssBorderedInputs(parseSnippet(code), classes);

  it('flags an input styled by a rounded-border class, an inline border, and a bordered wrapper', () => {
    expect(find('const A = () => <input className="bad-field" placeholder="e.g. x" />;').map((f) => f.kind)).toEqual(['css-border']);
    expect(find('const A = () => <textarea style={{ border: "1px solid #fff", borderRadius: 12 }} />;').map((f) => f.kind)).toEqual(['inline-border']);
    expect(find('const A = () => <div className="bad-field"><input /></div>;').map((f) => f.kind)).toEqual(['css-border']);
  });

  it('accepts inputs inside the squircle shell and unbordered inputs', () => {
    expect(find('const A = () => <Superellipse className="bad-field"><input /></Superellipse>;')).toEqual([]);
    expect(find('const A = () => <TextField className="bad-field" />;')).toEqual([]);
    expect(find('const A = () => <input className="flat-field" />;')).toEqual([]);
    expect(find('const A = () => <input type="checkbox" className="bad-field" />;')).toEqual([]);
  });
});

describe('input borders in the app', () => {
  it('no text input is framed by a CSS border-radius rectangle', () => {
    const files = getAllSourceFiles();
    const fields = discoverFieldComponents(files);
    const rounded = roundedBorderClassesIn(readCssUnder(path.resolve(__dirname, '../../')));
    const violations: string[] = [];
    for (const file of files) {
      for (const f of findCssBorderedInputs(file.sourceFile, rounded, fields)) violations.push(formatViolation(file, f.line, f.detail));
    }
    expect(violations).toEqual([]);
  });
});
