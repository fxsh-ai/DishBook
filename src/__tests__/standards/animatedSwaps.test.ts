/**
 * animatedSwaps.test.ts: content that mounts, unmounts or swaps is wrapped in a motion primitive.
 *
 * Flags `cond && <X/>`, `cond ? <X/> : null`, `cond ? <A/> : <B/>` (step and tab swaps) and `key={state}` children
 * in components and pages when no Presence / SwapTransition / ViewSwap / AnimatePresence / WaterfallEntrance /
 * motion.* is around them in the file. The rendered twin is e2e/presenceAnimation.spec.ts, which samples frames.
 */
import { describe, it, expect } from 'vitest';
import { getComponentAndPageFiles, parseSnippet, formatViolation } from './astHelper';
import { loadBaseline, ratchetProblems } from './baselines';
import { countKeys, findUnanimatedSwaps } from './uiDetectors';

const find = (code: string) => findUnanimatedSwaps(parseSnippet(code));

describe('animated swap detector (self-test on seeded bad fixtures)', () => {
  it('flags a step flow that swaps with a ternary', () => {
    const f = find('const A = () => <div>{step === 0 ? <PickStep /> : <ConfirmStep />}</div>;');
    expect(f.map((x) => x.kind)).toEqual(['swap']);
  });

  it('flags && and ternary-null toggles of real elements', () => {
    expect(find('const A = () => <div>{open && <Panel />}</div>;').map((x) => x.kind)).toEqual(['toggle']);
    expect(find('const A = () => <div>{open ? <Panel /> : null}</div>;')).toHaveLength(1);
    expect(find('const A = () => <div>{step === 2 && <div className="s">x</div>}</div>;')).toHaveLength(1);
  });

  it('flags a key-changed child outside a map', () => {
    expect(find('const A = () => <div key={step}>x</div>;').map((x) => x.kind)).toEqual(['keyed']);
    expect(find('const A = () => <ul>{items.map((i) => <li key={i.id}>x</li>)}</ul>;')).toEqual([]);
  });

  it('accepts anything inside a motion primitive', () => {
    for (const wrap of ['Presence', 'SwapTransition', 'ViewSwap', 'AnimatePresence', 'WaterfallEntrance', 'motion.div']) {
      expect(find(`const A = () => <${wrap}>{step === 0 ? <PickStep /> : <ConfirmStep />}</${wrap}>;`)).toEqual([]);
      expect(find(`const A = () => <${wrap}>{open && <Panel />}</${wrap}>;`)).toEqual([]);
    }
  });

  it('flags a SwapTransition step flow that hard-cuts the outgoing step', () => {
    const bad = 'const A = () => <SwapTransition swapKey={step}>{step === 0 && <One />}{step === 1 && <Two />}</SwapTransition>;';
    expect(find(bad).map((x) => x.kind)).toEqual(['hardcut']);
    expect(find('const A = () => <SwapTransition swapKey={step}>{step === 0 ? <One /> : <Two />}</SwapTransition>;').map((x) => x.kind)).toEqual(['hardcut']);
    expect(find('const A = () => <SwapTransition swapKey={id}><Body /></SwapTransition>;')).toEqual([]);
    expect(find('const A = () => <BlurCrossfade swapKey={step}>{step === 0 ? <One /> : <Two />}</BlurCrossfade>;')).toEqual([]);
  });

  it('accepts a render helper that is called inside a motion primitive', () => {
    const code = 'function A() { const body = () => step === 0 ? <PickStep /> : <ConfirmStep />; return <SwapTransition>{body()}</SwapTransition>; }';
    expect(find(code)).toEqual([]);
    expect(find('function A() { const body = () => step === 0 ? <PickStep /> : <ConfirmStep />; return <div>{body()}</div>; }')).toHaveLength(1);
  });

  it('ignores a prop-chosen field control variant', () => {
    expect(find('const A = () => multiline ? <textarea rows={3} /> : <input type="text" />;')).toEqual([]);
  });

  it('ignores text, icons and text-level elements', () => {
    expect(find('const A = () => <div>{ok ? "a" : "b"}{err && <span>{err}</span>}{open ? <CaretUpIcon /> : <CaretDownIcon />}</div>;')).toEqual([]);
  });
});

describe('content swaps in the app', () => {
  it('no new conditional swap lacks a motion primitive (old debt per file in baselines/animatedSwaps.json, only shrinks)', () => {
    const lines: string[] = [];
    const keys: string[] = [];
    for (const file of getComponentAndPageFiles()) {
      for (const f of findUnanimatedSwaps(file.sourceFile)) {
        keys.push(file.relativePath);
        lines.push(formatViolation(file, f.line, `${f.kind}: ${f.detail}`));
      }
    }
    const { grew, shrank } = ratchetProblems(countKeys(keys), loadBaseline('animatedSwaps'));
    expect(lines.filter((l) => grew.some((g) => l.startsWith(g))), 'Wrap the swap in Presence / SwapTransition / ViewSwap. Do not raise the baseline.').toEqual([]);
    expect(shrank, 'Fewer swaps than baselined: lower these counts in baselines/animatedSwaps.json.').toEqual([]);
  });
});
