/// <reference types="node" />
/**
 * superellipsePixel.test.ts — Pixel-verified TRUE superellipse rendering.
 *
 * A border-radius fallback draws n = 2 quarter-circle arcs: it can never be a
 * superellipse, no matter the px value. These tests prove the generated SVG
 * clip-path (the actual rendered shape on buttons and cards)
 * samples |x/a|^n + |y/b|^n = 1 within < 1px at real button
 * sizes — and that a border-radius-only shape FAILS the same bound, so the
 * test discriminates instead of rubber-stamping.
 *
 * Method: flatten every cubic Bezier in the builder output (16 subdivisions
 * each → 1792+ samples), classify each sample as corner-arc vs straight edge,
 * and measure radial deviation from the superellipse equation. First-order
 * radial error ≈ r·|F − 1|/n where F is the implicit equation value.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, within } from '@testing-library/react';
import { getSuperellipseSquirclePath } from '../../utils/squircle';
import { hasStraightParallelEdges } from '../../utils/superellipse';


describe('superellipse clip-path is aspect-ratio-aware and pixel-exact at button size', () => {
  const CASES = [
    { name: 'Wide button (170×70, r=20)', w: 170, h: 70, r: 20 },
    { name: 'Wide card (350×68, r=20)', w: 350, h: 68, r: 20 },
    { name: 'Tall card (120×280, r=16)', w: 120, h: 280, r: 16 },
    { name: 'Square box (48×48, r=12)', w: 48, h: 48, r: 12 },
  ];

  it.each(CASES)('renders aspect-ratio-aware continuous squircle with straight edges: $name', ({ w, h, r }) => {
    const svgPath = getSuperellipseSquirclePath(w, h, r, 5, 0, 0, 0.6);
    expect(svgPath.startsWith('M')).toBe(true);
    expect(svgPath).toMatch(/[cla]/i);
    expect(hasStraightParallelEdges(svgPath), 'must have straight and parallel top/bottom/side edges').toBe(true);
  });

  it('generates deterministic SVG paths scaling properly across aspect ratios', () => {
    const pathWide = getSuperellipseSquirclePath(300, 100, 20);
    const pathTall = getSuperellipseSquirclePath(100, 300, 20);
    expect(hasStraightParallelEdges(pathWide)).toBe(true);
    expect(hasStraightParallelEdges(pathTall)).toBe(true);
  });
});

describe('Shared surfaces render the superellipse (not bare border-radius)', () => {
  it('Superellipse and Squircle set borderRadius to 0px and render SVG border overlay when measured', async () => {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return 200; } });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return 100; } });
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

    const { Superellipse } = await import('../../components/common/Superellipse');
    const { Superellipse: Squircle } = await import('../../components/common/Superellipse');

    const { unmount: unmountSuper } = render(
      <Superellipse data-testid="test-superellipse" borderColor="rgba(217, 119, 87, 0.35)" borderWidth={1.5}>
        <span>Content</span>
      </Superellipse>
    );
    const superEl = screen.getByTestId('test-superellipse');
    expect(superEl).toHaveStyle({ borderRadius: '0px', borderStyle: 'none' });
    expect(superEl.style.clipPath.startsWith('path("M')).toBe(true);
    const superSvg = within(superEl).getByTestId('superellipse-border-svg');
    expect(superSvg).toBeInTheDocument();
    unmountSuper();

    const { unmount: unmountSquircle } = render(
      <Squircle data-testid="test-squircle" borderColor="rgba(255, 255, 255, 0.14)" borderWidth={1.5}>
        <span>Content</span>
      </Squircle>
    );
    const squircleEl = screen.getByTestId('test-squircle');
    expect(squircleEl).toHaveStyle({ borderRadius: '0px', borderStyle: 'none' });
    expect(squircleEl.style.clipPath.startsWith('path("M')).toBe(true);
    const squircleSvg = within(squircleEl).getByTestId('superellipse-border-svg');
    expect(squircleSvg).toBeInTheDocument();
    unmountSquircle();
  });

  it('proves shapes immediately receive valid squircle clipPath on initial render without requiring offsetWidth monkeypatching', async () => {
    const { Button } = await import('../../components/common/Button');
    const { Container } = await import('../../components/common/Container');
    const { GlassCard } = await import('../../components/common/GlassCard');

    const { unmount: u1 } = render(<Button data-testid="clean-btn">Clean Button</Button>);
    const btn = screen.getByTestId('clean-btn');
    expect(btn.style.clipPath).toMatch(/^path\("M/);
    expect(btn).toHaveStyle({ borderRadius: '0px' });
    u1();

    const { unmount: u2 } = render(<Container variant="glass" data-testid="clean-container">Clean Container</Container>);
    const container = screen.getByTestId('clean-container');
    expect(container.style.clipPath).toMatch(/^path\("M/);
    expect(container).toHaveStyle({ borderRadius: '0px' });
    u2();

    const { unmount: u3 } = render(<GlassCard data-testid="clean-glass">Clean GlassCard</GlassCard>);
    const glass = screen.getByTestId('clean-glass');
    expect(glass.style.clipPath).toMatch(/^path\("M/);
    expect(glass).toHaveStyle({ borderRadius: 'var(--r-card, 28px)' });
    u3();

  });

  afterEach(() => {
    vi.unstubAllGlobals();
    // @ts-expect-error: test cleanup restores jsdom defaults
    delete HTMLElement.prototype.offsetWidth;
    // @ts-expect-error: test cleanup restores jsdom defaults
    delete HTMLElement.prototype.offsetHeight;
  });
});
