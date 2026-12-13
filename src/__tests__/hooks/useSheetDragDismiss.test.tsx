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
