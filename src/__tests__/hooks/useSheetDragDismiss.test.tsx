import { describe, it, expect, vi } from 'vitest';
import { useRef } from 'react';
import { render, fireEvent, screen } from '@testing-library/react';
import { useSheetDragDismiss } from '../../hooks/useSheetDragDismiss';

function Sheet({ onDismiss }: { onDismiss: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const handlers = useSheetDragDismiss({ enabled: true, panelRef, onDismiss });
  return (
    <div ref={panelRef} data-testid="panel" {...handlers}>
      <div data-testid="rail" />
      <div data-testid="body" />
    </div>
  );
}

function setup() {
  const onDismiss = vi.fn();
  render(<Sheet onDismiss={onDismiss} />);
  const panel = screen.getByTestId('panel');
  panel.setPointerCapture = vi.fn();
  panel.hasPointerCapture = vi.fn(() => false);
  return { panel, onDismiss };
}

describe('useSheetDragDismiss', () => {
  it('drags the sheet 1:1 from plain content', () => {
    const { panel } = setup();
    const body = screen.getByTestId('body');
    fireEvent.pointerDown(body, { pointerId: 1, clientX: 100, clientY: 100, isPrimary: true });
    fireEvent.pointerMove(body, { pointerId: 1, clientX: 102, clientY: 140, isPrimary: true });
    expect(panel).toHaveStyle({ transform: 'translate3d(0, 40px, 0)' });
  });

  it('never steals a pointer that a child control captured (a slider rail drifting downward)', () => {
    const { panel } = setup();
    const rail = screen.getByTestId('rail');
    rail.hasPointerCapture = vi.fn(() => true);
    fireEvent.pointerDown(rail, { pointerId: 1, clientX: 100, clientY: 100, isPrimary: true });
    fireEvent.pointerMove(rail, { pointerId: 1, clientX: 103, clientY: 120, isPrimary: true });
    expect(panel).not.toHaveAttribute('style', expect.stringContaining('transform'));
    expect(panel.setPointerCapture).not.toHaveBeenCalled();
  });
});

function touch(el: Node, type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', x: number, y: number) {
  const point = { identifier: 7, clientX: x, clientY: y, target: el };
  const touches = type === 'touchEnd' || type === 'touchCancel' ? [] : [point];
  return fireEvent[type](el, { touches, changedTouches: [point], cancelable: true });
}

function TouchSheet({ onDismiss, enabled = true }: { onDismiss: () => void; enabled?: boolean }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const handlers = useSheetDragDismiss({ enabled, panelRef, onDismiss });
  return (
    <div ref={panelRef} data-testid="panel" {...handlers}>
      <div data-testid="grabber" data-sheet-grab-zone />
      <div data-testid="scroller">
        <p data-testid="text">Body</p>
        <input aria-label="Name" />
      </div>
    </div>
  );
}

describe('useSheetDragDismiss with touch', () => {
  function setupTouch() {
    const onDismiss = vi.fn();
    const view = render(<TouchSheet onDismiss={onDismiss} />);
    const panel = screen.getByTestId('panel');
    panel.getBoundingClientRect = () => ({ height: 400, width: 390, top: 400, left: 0, right: 390, bottom: 800, x: 0, y: 400, toJSON: () => ({}) });
    return { panel, onDismiss, view };
  }

  it('claims a downward drag before the browser pans, follows the finger and dismisses past the threshold', () => {
    const { panel, onDismiss } = setupTouch();
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 100);
    expect(touch(text, 'touchMove', 100, 103)).toBe(false);
    touch(text, 'touchMove', 101, 160);
    expect(panel).toHaveStyle({ transform: 'translate3d(0, 60px, 0)' });
    touch(text, 'touchMove', 101, 240);
    touch(text, 'touchEnd', 101, 240);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(panel.style.getPropertyValue('--sheet-drag-y')).toBe('140px');
  });

  it('leaves an upward or sideways start to the content and its controls', () => {
    const { panel } = setupTouch();
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 100);
    touch(text, 'touchMove', 100, 90);
    expect(touch(text, 'touchMove', 100, 60)).toBe(true);
    touch(text, 'touchEnd', 100, 60);

    touch(text, 'touchStart', 100, 100);
    expect(touch(text, 'touchMove', 120, 102)).toBe(true);
    touch(text, 'touchMove', 140, 160);
    expect(panel.style.getPropertyValue('transform')).toBe('');
  });

  it('never starts on an input, and from scrolled content only via the grab zone', () => {
    const { panel } = setupTouch();
    const input = screen.getByRole('textbox', { name: 'Name' });
    touch(input, 'touchStart', 100, 100);
    expect(touch(input, 'touchMove', 100, 160)).toBe(true);
    expect(panel.style.getPropertyValue('transform')).toBe('');

    const scroller = screen.getByTestId('scroller');
    scroller.scrollTop = 80;
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 100);
    expect(touch(text, 'touchMove', 100, 160)).toBe(true);
    expect(panel.style.getPropertyValue('transform')).toBe('');

    const grabber = screen.getByTestId('grabber');
    touch(grabber, 'touchStart', 100, 100);
    touch(grabber, 'touchMove', 100, 150);
    expect(panel).toHaveStyle({ transform: 'translate3d(0, 50px, 0)' });
  });

  it('springs back from a short slow drag or a cancelled touch', () => {
    vi.useFakeTimers();
    try {
      const { panel, onDismiss } = setupTouch();
      const text = screen.getByTestId('text');
      touch(text, 'touchStart', 100, 100);
      touch(text, 'touchMove', 100, 140);
      vi.advanceTimersByTime(200);
      touch(text, 'touchEnd', 100, 140);
      expect(onDismiss).not.toHaveBeenCalled();
      expect(panel).toHaveStyle({ transform: 'translate3d(0, 0, 0)' });
      vi.advanceTimersByTime(1000);
      expect(panel.style.getPropertyValue('transform')).toBe('');

      touch(text, 'touchStart', 100, 100);
      touch(text, 'touchMove', 100, 300);
      touch(text, 'touchCancel', 100, 300);
      expect(onDismiss).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the release point while the dismissed sheet exits, and resets it when the sheet opens again', () => {
    const { panel, onDismiss, view } = setupTouch();
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 100);
    touch(text, 'touchMove', 100, 110);
    touch(text, 'touchMove', 100, 250);
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 500);
    touch(text, 'touchEnd', 100, 250);
    vi.restoreAllMocks();
    expect(onDismiss).toHaveBeenCalledTimes(1);
    view.rerender(<TouchSheet onDismiss={onDismiss} enabled={false} />);
    expect(panel.style.getPropertyValue('--sheet-drag-y')).toBe('150px');
    view.rerender(<TouchSheet onDismiss={onDismiss} enabled />);
    expect(panel.style.getPropertyValue('--sheet-drag-y')).toBe('');
  });

  it('a tap during the spring-back still lets it clean up', () => {
    vi.useFakeTimers();
    try {
      const { panel } = setupTouch();
      const text = screen.getByTestId('text');
      touch(text, 'touchStart', 100, 100);
      touch(text, 'touchMove', 100, 140);
      vi.advanceTimersByTime(200);
      touch(text, 'touchEnd', 100, 140);
      touch(text, 'touchStart', 100, 100);
      touch(text, 'touchEnd', 100, 100);
      vi.advanceTimersByTime(1000);
      expect(panel.getAttribute('style') ?? '').not.toMatch(/transform|transition|animation/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('dismisses on a short fast flick', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const { onDismiss } = setupTouch();
      const text = screen.getByTestId('text');
      touch(text, 'touchStart', 100, 100);
      now += 10;
      touch(text, 'touchMove', 100, 110);
      now += 10;
      touch(text, 'touchMove', 100, 150);
      now += 10;
      touch(text, 'touchEnd', 100, 150);
      expect(onDismiss).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('under reduced motion a short drag returns at once, with no spring', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    vi.useFakeTimers();
    try {
      const { panel, onDismiss } = setupTouch();
      const text = screen.getByTestId('text');
      touch(text, 'touchStart', 100, 100);
      touch(text, 'touchMove', 100, 140);
      vi.advanceTimersByTime(200);
      touch(text, 'touchEnd', 100, 140);
      expect(onDismiss).not.toHaveBeenCalled();
      expect(panel.getAttribute('style') ?? '').not.toMatch(/transform|transition/);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('starts a touch drag when the touch target is a #text node (iOS Safari)', () => {
    const { panel, onDismiss } = setupTouch();
    const textNode = document.createTextNode('Drag text');
    screen.getByTestId('text').appendChild(textNode);
    touch(textNode, 'touchStart', 100, 100);
    touch(textNode, 'touchMove', 100, 170);
    expect(panel).toHaveStyle({ transform: 'translate3d(0, 70px, 0)' });
    touch(textNode, 'touchMove', 100, 250);
    touch(textNode, 'touchEnd', 100, 250);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

function ExpandableTouchSheet({
  onDismiss,
  onDetentChange,
  defaultDetent,
  enabled = true,
}: {
  onDismiss: () => void;
  onDetentChange?: (detent: 'default' | 'full') => void;
  defaultDetent?: 'default' | 'full';
  enabled?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const handlers = useSheetDragDismiss({ enabled, panelRef, onDismiss, expandable: true, defaultDetent, onDetentChange });
  return (
    <div ref={panelRef} data-testid="panel" {...handlers}>
      <div data-testid="grabber" data-sheet-grab-zone />
      <div data-testid="scroller" style={{ overflowY: 'auto' }}>
        <p data-testid="text">Body</p>
      </div>
    </div>
  );
}

describe('useSheetDragDismiss expandable detents', () => {
  function setupExpandable(defaultDetent?: 'default' | 'full', panelHeight = 400) {
    vi.stubGlobal('innerHeight', 800);
    const onDismiss = vi.fn();
    const onDetentChange = vi.fn();
    const view = render(<ExpandableTouchSheet onDismiss={onDismiss} onDetentChange={onDetentChange} defaultDetent={defaultDetent} />);
    const panel = screen.getByTestId('panel');
    panel.getBoundingClientRect = () => ({ height: panelHeight, width: 390, top: 800 - panelHeight, left: 0, right: 390, bottom: 800, x: 0, y: 800 - panelHeight, toJSON: () => ({}) });
    return { panel, onDismiss, onDetentChange, view };
  }

  it('drags up to full screen, drags down to collapse to default, then drags down again to dismiss', () => {
    vi.useFakeTimers();
    try {
      const { panel, onDismiss, onDetentChange } = setupExpandable();
      const grabber = screen.getByTestId('grabber');
      expect(panel).toHaveAttribute('data-sheet-detent', 'default');

      // Drag up past midpoint -> expands to full and settles at 100dvh (not a frozen px height).
      touch(grabber, 'touchStart', 100, 420);
      touch(grabber, 'touchMove', 100, 120);
      vi.advanceTimersByTime(200);
      touch(grabber, 'touchEnd', 100, 120);
      expect(panel).toHaveAttribute('data-sheet-detent', 'full');
      expect(onDetentChange).toHaveBeenLastCalledWith('full');
      expect(onDismiss).not.toHaveBeenCalled();
      vi.advanceTimersByTime(600);
      expect(panel).toHaveStyle({ height: '100dvh', maxHeight: '100dvh' });

      // Drag down from full -> collapses back to default without dismissing.
      touch(grabber, 'touchStart', 100, 60);
      touch(grabber, 'touchMove', 100, 420);
      vi.advanceTimersByTime(200);
      touch(grabber, 'touchEnd', 100, 420);
      expect(panel).toHaveAttribute('data-sheet-detent', 'default');
      expect(onDetentChange).toHaveBeenLastCalledWith('default');
      expect(onDismiss).not.toHaveBeenCalled();

      // Drag down from default -> dismisses.
      touch(grabber, 'touchStart', 100, 420);
      touch(grabber, 'touchMove', 100, 660);
      vi.advanceTimersByTime(200);
      touch(grabber, 'touchEnd', 100, 660);
      expect(onDismiss).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('respects reduced motion when snapping between detents and cleans up on disable', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    vi.useFakeTimers();
    try {
      const { panel, onDetentChange, onDismiss, view } = setupExpandable();
      const grabber = screen.getByTestId('grabber');
      touch(grabber, 'touchStart', 100, 420);
      touch(grabber, 'touchMove', 100, 120);
      vi.advanceTimersByTime(200);
      touch(grabber, 'touchEnd', 100, 120);
      expect(panel).toHaveAttribute('data-sheet-detent', 'full');
      expect(onDetentChange).toHaveBeenCalledWith('full');
      expect(panel.style.getPropertyValue('transition')).toBe('');

      view.rerender(<ExpandableTouchSheet onDismiss={onDismiss} onDetentChange={onDetentChange} enabled={false} />);
      expect(panel).not.toHaveAttribute('data-sheet-detent');
      expect(panel.style.getPropertyValue('height')).toBe('');
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('collapses from defaultDetent full to default on drag down without dismissing', () => {
    vi.useFakeTimers();
    try {
      const { panel, onDismiss, onDetentChange } = setupExpandable('full', 800);
      const grabber = screen.getByTestId('grabber');
      expect(panel).toHaveAttribute('data-sheet-detent', 'full');
      expect(panel).toHaveStyle({ height: '100dvh' });

      touch(grabber, 'touchStart', 100, 60);
      touch(grabber, 'touchMove', 100, 420);
      vi.advanceTimersByTime(200);
      touch(grabber, 'touchEnd', 100, 420);
      expect(panel).toHaveAttribute('data-sheet-detent', 'default');
      expect(onDetentChange).toHaveBeenLastCalledWith('default');
      expect(onDismiss).not.toHaveBeenCalled();

      vi.advanceTimersByTime(600);
      expect(panel.style.getPropertyValue('height')).toBe('');
      expect(panel.style.getPropertyValue('max-height')).toBe('');
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('does not steal an upward scroll from a scrollable body while allowing drag-up from the grab zone', () => {
    try {
      const { panel } = setupExpandable();
      const scroller = screen.getByTestId('scroller');
      Object.defineProperty(scroller, 'scrollHeight', { value: 900, configurable: true });
      Object.defineProperty(scroller, 'clientHeight', { value: 300, configurable: true });
      const text = screen.getByTestId('text');

      touch(text, 'touchStart', 100, 500);
      expect(touch(text, 'touchMove', 100, 460)).toBe(true);
      touch(text, 'touchEnd', 100, 460);
      expect(panel).toHaveAttribute('data-sheet-detent', 'default');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
