/// <reference types="node" />
/**
 * sharedPrimitiveOwnership.test.ts: composed flows are built from shared primitives, and each primitive's markup
 * lives in exactly one file.
 *
 * 1. OWNERS: a markup signature (an aria-label template, a data attribute, a class) appears only in the file that
 *    owns that primitive. A second file carrying it has copied the primitive instead of composing it.
 * 2. COMPOSED_FLOWS: files matching a flow pattern (onboarding, wizard, welcome...) render actions through the
 *    shared components only: they must use the required components, may not use the forbidden raw tags or
 *    variants, and every shared Button in one file uses one size so paired actions share one radius.
 *
 * Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { getAllSourceFiles, parseSnippet, walkAst, getLineNumber, formatViolation } from './astHelper';

// ---------------------------------------------------------------- CONFIG (edit per app)
interface Owner {
  signature: RegExp;
  owner: string;
  primitive: string;
}
/** Markup signatures and the one file allowed to hold each. */
const OWNERS: Owner[] = [
  { signature: /Go back to step/, owner: 'src/components/common/StepDots.tsx', primitive: 'StepDots' },
  { signature: /data-accordion-body|UI\.accordion\b/, owner: 'src/components/navigation/Collapsible.tsx', primitive: 'Collapsible' },
];
interface ComposedFlow {
  /** Path pattern of the files in this flow. */
  files: RegExp;
  /** Components each matching file must render (at least one of each, when it renders any action). */
  require: string[];
  /** Raw JSX tags that must not appear (use the shared component instead). */
  forbidTags: string[];
  /** `variant` values the shared Button may not take in this flow, with the reason. */
  forbidVariants: Record<string, string>;
  /** Shared button component whose `size` must be uniform within a file. */
  button: string;
}
const COMPOSED_FLOWS: ComposedFlow[] = [
  {
    files: /\/(onboarding|welcome|wizard|walkthrough|tour)\b|(Onboarding|Welcome|Wizard|Walkthrough|Tour)[A-Z]?\w*\.tsx$/,
    require: ['Button', 'StepDots'],
    forbidTags: ['button'],
    forbidVariants: { ghost: 'its transparent border drops the shared squircle outline' },
    button: 'Button',
  },
];
// ----------------------------------------------------------------

export function findForeignOwners(files: { relativePath: string; content: string }[], owners: Owner[] = OWNERS): string[] {
  return owners.flatMap((o) =>
    files.filter((f) => f.relativePath !== o.owner && o.signature.test(f.content)).map((f) => `${f.relativePath} copies ${o.primitive} markup (${o.signature}); compose <${o.primitive}> from ${o.owner}`),
  );
}

function attr(node: ts.JsxOpeningLikeElement, name: string, sf: ts.SourceFile): string | undefined {
  for (const a of node.attributes.properties) {
    if (!ts.isJsxAttribute(a) || a.name.getText(sf) !== name || !a.initializer) continue;
    if (ts.isStringLiteral(a.initializer)) return a.initializer.text;
    return a.initializer.getText(sf);
  }
  return undefined;
}

export function findFlowViolations(sf: ts.SourceFile, file: string, flow: ComposedFlow): string[] {
  const out: string[] = [];
  const used = new Set<string>();
  const sizes = new Set<string>();
  walkAst(sf, (node) => {
    if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return;
    const tag = node.tagName.getText(sf);
    used.add(tag);
    if (flow.forbidTags.includes(tag)) out.push(formatViolation(file, getLineNumber(sf, node), `raw <${tag}> in a composed flow; use the shared component`));
    if (tag !== flow.button) return;
    const variant = attr(node, 'variant', sf);
    if (variant && variant in flow.forbidVariants) out.push(formatViolation(file, getLineNumber(sf, node), `variant="${variant}": ${flow.forbidVariants[variant]}`));
    sizes.add(attr(node, 'size', sf) ?? '(default)');
  });
  const rendersActions = used.has(flow.button) || flow.forbidTags.some((t) => used.has(t));
  if (rendersActions) for (const req of flow.require) if (!used.has(req)) out.push(`${file}: composed flow does not render the shared <${req}>`);
  if (sizes.size > 1) out.push(`${file}: <${flow.button}> sizes differ (${[...sizes].join(', ')}); paired actions use one size`);
  return out;
}

describe('Shared primitive ownership: production source', () => {
  const files = getAllSourceFiles();

  it.each(OWNERS.map((o) => [o.primitive, o] as const))('%s markup lives only in its owner file', (_name, owner) => {
    expect(files.some((f) => f.relativePath === owner.owner && owner.signature.test(f.content)), `${owner.owner} no longer holds ${owner.signature}; update OWNERS`).toBe(true);
    expect(findForeignOwners(files, [owner])).toEqual([]);
  });

  it.each(COMPOSED_FLOWS.map((f, i) => [i, f] as const))('composed flow #%s is built from shared primitives', (_i, flow) => {
    const violations = files.filter((f) => flow.files.test(f.relativePath)).flatMap((f) => findFlowViolations(f.sourceFile, f.relativePath, flow));
    expect(violations).toEqual([]);
  });
});

describe('Shared primitive ownership: detectors fail on bad input (test-the-tests)', () => {
  const flow = COMPOSED_FLOWS[0]!;

  it('flags a second file that copies an owned signature', () => {
    const files = [
      { relativePath: 'src/components/common/StepDots.tsx', content: 'aria-label={`Go back to step ${s}`}' },
      { relativePath: 'src/components/onboarding/Dots.tsx', content: 'aria-label={`Go back to step ${i}`}' },
    ];
    expect(findForeignOwners(files)).toEqual([expect.stringContaining('src/components/onboarding/Dots.tsx copies StepDots')]);
    expect(findForeignOwners(files.slice(0, 1))).toEqual([]);
  });

  it('flags raw buttons, forbidden variants, mixed sizes and a missing StepDots in a flow file', () => {
    const sf = parseSnippet(`export const W = () => <div>
      <button onClick={next}>Next</button>
      <Button variant="ghost" size="sm">Skip</Button>
      <Button size="lg">Continue</Button>
    </div>;`, 'OnboardingModal.tsx');
    const v = findFlowViolations(sf, 'src/components/onboarding/OnboardingModal.tsx', flow);
    expect(v.some((x) => x.includes('raw <button>'))).toBe(true);
    expect(v.some((x) => x.includes('variant="ghost"'))).toBe(true);
    expect(v.some((x) => x.includes('sizes differ'))).toBe(true);
    expect(v.some((x) => x.includes('<StepDots>'))).toBe(true);
  });

  it('passes a flow composed from Button and StepDots at one size', () => {
    const sf = parseSnippet(`export const W = () => <div>
      <StepDots steps={[1, 2]} current={1} />
      <Button size="lg" variant="secondary">Back</Button>
      <Button size="lg">Continue</Button>
    </div>;`, 'OnboardingModal.tsx');
    expect(findFlowViolations(sf, 'src/components/onboarding/OnboardingModal.tsx', flow)).toEqual([]);
  });

  it('matches flow files by path and leaves other files alone', () => {
    expect(flow.files.test('src/components/onboarding/Step.tsx')).toBe(true);
    expect(flow.files.test('src/components/WelcomeModal.tsx')).toBe(true);
    expect(flow.files.test('src/components/common/Button.tsx')).toBe(false);
  });
});
