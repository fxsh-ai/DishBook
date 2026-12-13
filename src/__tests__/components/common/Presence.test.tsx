/**
 * Presence.test.tsx — the motion recipe for things that appear and disappear inside a screen.
 *
 * Blur rule under test: glass (or anything holding glass) never animates opacity.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, waitForElementToBeRemoved } from '@testing-library/react';
import { AnimatePresence } from 'motion/react';
import { Presence, fadeTargets, presenceMotion, subtreeBlurs } from '../../../components/common/Presence';
import { TRANSITION_TIMINGS } from '../../../animations/pageTransitionTokens';

describe('presenceMotion', () => {
  it('fades leaf content in and out while panning', () => {
    const m = presenceMotion('leaf');
    expect(m.initial).toMatchObject({ y: 10, opacity: 0 });
    expect(m.animate).toMatchObject({ y: 0, opacity: 1 });
    expect(m.exit).toMatchObject({ y: -12, opacity: 0 });
  });

  it('never fades glass in: it only pans', () => {
    const m = presenceMotion('glass');
    expect(m.initial).not.toHaveProperty('opacity');
    expect(m.animate).not.toHaveProperty('opacity');
    expect(m.exit).not.toHaveProperty('opacity');
    expect(m.initial).toHaveProperty('y');
  });

  it('keeps the opacity change over 180ms with zero pan and zero stagger under reduced motion (UI-ENTER-3)', () => {
    const leaf = presenceMotion('leaf', { reduced: true, index: 2 });
    expect(leaf.initial).toMatchObject({ y: 0, opacity: 0 });
    expect(leaf.animate.transition).toMatchObject({ duration: 0.18, delay: 0 });
    expect(leaf.exit).toMatchObject({ y: 0, opacity: 0 });
    const glass = presenceMotion('glass', { reduced: true, index: 2 });
    expect(glass.initial).toMatchObject({ y: 0, opacity: 0 });
    expect(glass.animate.transition).toMatchObject({ duration: 0.18, delay: 0 });
    expect(glass.exit).not.toHaveProperty('opacity');
  });

  it('staggers entrance by index 90ms apart and caps at 4 groups (UI-ENTER-3)', () => {
    const delayOf = (index: number) => (presenceMotion('leaf', { index }).animate.transition as { delay: number }).delay;
    expect(delayOf(0)).toBe(0);
    expect(delayOf(1)).toBeCloseTo(TRANSITION_TIMINGS.STAGGER_MS / 1000);
    expect(delayOf(2)).toBeCloseTo((2 * TRANSITION_TIMINGS.STAGGER_MS) / 1000);
    expect(delayOf(3)).toBeCloseTo((3 * TRANSITION_TIMINGS.STAGGER_MS) / 1000);
    expect(delayOf(500)).toBe(delayOf(1000));
    expect(delayOf(500)).toBeCloseTo(delayOf(3));
    expect(delayOf(3)).toBeGreaterThan(delayOf(2));
    expect(delayOf(-3)).toBe(0);
  });

  it('collapses the gap on exit only when asked', () => {
    expect(presenceMotion('leaf').exit).not.toHaveProperty('height');
    expect(presenceMotion('leaf', { collapse: true }).exit).toMatchObject({ height: 0, marginTop: 0, overflow: 'hidden' });
  });

  it('grows from zero height only when expanding', () => {
    expect(presenceMotion('leaf').initial).not.toHaveProperty('height');
    expect(presenceMotion('leaf', { expand: true }).initial).toMatchObject({ height: 0 });
    expect(presenceMotion('leaf', { expand: true }).animate).toMatchObject({ height: 'auto' });
  });
});

describe('Presence', () => {
  it('starts leaf content transparent and glass content opaque', () => {
    render(
      <>
        <Presence data-testid="leaf">leaf</Presence>
        <Presence kind="glass" data-testid="glass">glass</Presence>
      </>,
    );
    // motion 15 starts the fade at 0.001, not 0; the contract is "starts invisible".
    expect(Number(screen.getByTestId('leaf').style.opacity)).toBeLessThan(0.01);
    // eslint-disable-next-line jest-dom/prefer-to-have-style -- asserting unset inline style (toHaveStyle checks computed style)
    expect(screen.getByTestId('glass').style.opacity).toBe('');
  });

  it('forwards children and props to the wrapper', () => {
    render(<Presence data-testid="p" className="banner">hello</Presence>);
    expect(screen.getByTestId('p')).toHaveClass('banner');
    expect(screen.getByText('hello')).toBe(screen.getByTestId('p'));
  });

  it('stays mounted while exiting inside AnimatePresence, then leaves', async () => {
    const { rerender } = render(<AnimatePresence><Presence key="x">bye</Presence></AnimatePresence>);
    rerender(<AnimatePresence>{null}</AnimatePresence>);
    expect(screen.getByText('bye')).toBeInTheDocument();
    await waitForElementToBeRemoved(() => screen.queryByText('bye'));
    expect(screen.queryByText('bye')).not.toBeInTheDocument();
  });

  it('knows when its subtree holds a blur, so glass-free wrappers can fade out', () => {
    const plain = document.createElement('div');
    plain.innerHTML = '<p>text</p>';
    expect(subtreeBlurs(plain)).toBe(false);
    const glass = document.createElement('div');
    const card = document.createElement('div');
    card.style.setProperty('backdrop-filter', 'blur(12px)');
    glass.appendChild(card);
    document.body.appendChild(glass);
    expect(subtreeBlurs(glass)).toBe(true);
    glass.remove();
  });

  it('fades glass pieces and glass-free branches, never an element holding glass', () => {
    const el = (tag: string, id: string, ...kids: HTMLElement[]) => {
      const node = document.createElement(tag);
      node.id = id;
      node.append(...kids);
      return node;
    };
    const card = el('div', 'card', el('span', 'inner'));
    card.style.setProperty('backdrop-filter', 'blur(12px)');
    const root = el('div', 'root', el('div', 'wrap', card, el('p', 'text')), el('p', 'side'));
    document.body.appendChild(root);
    expect(fadeTargets(root).map((el) => el.id)).toEqual(['card', 'text', 'side']);
    root.remove();
  });
});
