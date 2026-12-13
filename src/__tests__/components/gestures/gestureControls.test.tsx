/**
 * gestureControls.test.tsx: keyboard and assistive-tech routes for the gesture components, plus listener cleanup.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HoldToConfirm } from '../../../components/gestures/HoldToConfirm';
import { PullToRefresh } from '../../../components/gestures/PullToRefresh';
import { SlideToConfirm } from '../../../components/gestures/SlideToConfirm';
import { SwipeRow, type SwipeAction } from '../../../components/gestures/SwipeRow';

function renderRow(defaultOpenSide?: 'leading' | 'trailing') {
  const archive = vi.fn();
  const flag = vi.fn();
  const trailing: SwipeAction[] = [{ id: 'archive', label: 'Archive', tone: 'accent', onAction: archive }];
  const leading: SwipeAction[] = [{ id: 'flag', label: 'Flag', tone: 'warning', onAction: flag }];
  render(
    <SwipeRow label="Message from Rina" leadingActions={leading} trailingActions={trailing} defaultOpenSide={defaultOpenSide}>
      Rina
    </SwipeRow>,
  );
  return { archive, flag };
}

describe('SwipeRow keyboard route', () => {
  // jsdom ignores `inert` for focus, so "hidden from Tab" is asserted on the attribute browsers honor.
  // eslint-disable-next-line testing-library/no-node-access -- .swipe-row-actions is a non-accessible wrapper carrying the inert attribute
  const trayOf = (name: string) => screen.getByRole('button', { name }).closest('.swipe-row-actions');

  it('keeps both action trays inert until a side is revealed', () => {
    renderRow();
    expect(trayOf('Archive')).toHaveAttribute('inert');
    expect(trayOf('Flag')).toHaveAttribute('inert');
  });

  it('Arrow Left reveals trailing actions, focuses the first, and Enter runs it', async () => {
    const user = userEvent.setup();
    const { archive, flag } = renderRow();
    screen.getByRole('group', { name: 'Message from Rina' }).focus();
    await user.keyboard('{ArrowLeft}');
    const button = screen.getByRole('button', { name: 'Archive' });
    expect(trayOf('Archive')).not.toHaveAttribute('inert');
    expect(trayOf('Flag')).toHaveAttribute('inert');
    await waitFor(() => expect(button).toHaveFocus());
    await user.keyboard('{Enter}');
    expect(archive).toHaveBeenCalledTimes(1);
    expect(flag).not.toHaveBeenCalled();
  });

  it('Escape closes a revealed side and returns focus to the row', async () => {
    const user = userEvent.setup();
    renderRow();
    const rowEl = screen.getByRole('group', { name: 'Message from Rina' });
    rowEl.focus();
    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Flag' })).toHaveFocus());
    await user.keyboard('{Escape}');
    expect(trayOf('Flag')).toHaveAttribute('inert');
    expect(rowEl).toHaveFocus();
  });

  it('defaultOpenSide starts with that tray revealed, and Escape closes it like any open row', async () => {
    const user = userEvent.setup();
    renderRow('trailing');
    expect(trayOf('Archive')).not.toHaveAttribute('inert');
    expect(trayOf('Flag')).toHaveAttribute('inert');
    screen.getByRole('group', { name: 'Message from Rina' }).focus();
    await user.keyboard('{Escape}');
    expect(trayOf('Archive')).toHaveAttribute('inert');
  });
});

describe('HoldToConfirm', () => {
  it('disabled: the button is inert, so a press or a click never confirms', async () => {
    const onConfirm = vi.fn();
    render(<HoldToConfirm label="Hold to delete" onConfirm={onConfirm} holdMs={20} disabled />);
    const button = screen.getByRole('button', { name: /Hold to delete/ });
    expect(button).toBeDisabled();
    HTMLElement.prototype.setPointerCapture = vi.fn();
    vi.useFakeTimers();
    try {
      // React still delivers pointer events to a disabled button, so a held press must hit the guard.
      fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
      expect(button).not.toHaveAttribute('data-holding');
      act(() => { vi.advanceTimersByTime(60); });
      expect(onConfirm).not.toHaveBeenCalled();
      expect(button).not.toHaveAttribute('data-holding');
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture');
    }
    await userEvent.setup().click(button);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('disabling mid-hold cancels the hold, so it never confirms', () => {
    const onConfirm = vi.fn();
    HTMLElement.prototype.setPointerCapture = vi.fn();
    vi.useFakeTimers();
    try {
      const { rerender } = render(<HoldToConfirm label="Hold to delete" onConfirm={onConfirm} holdMs={80} />);
      const button = screen.getByRole('button', { name: /Hold to delete/ });
      fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
      expect(button).toHaveAttribute('data-holding');
      rerender(<HoldToConfirm label="Hold to delete" onConfirm={onConfirm} holdMs={80} disabled />);
      expect(button).not.toHaveAttribute('data-holding');
      // Re-enabled before the next frame: the old loop must not resume.
      rerender(<HoldToConfirm label="Hold to delete" onConfirm={onConfirm} holdMs={80} />);
      act(() => { vi.advanceTimersByTime(160); });
      expect(onConfirm).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture');
    }
  });

  it('a quick key tap does not confirm (the hold is the safety)', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<HoldToConfirm label="Hold to delete" onConfirm={onConfirm} />);
    await user.tab();
    await user.keyboard(' ');
    await user.keyboard('{Enter}');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('a quick pointer click does not confirm', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    // jsdom has no pointer capture; the component only needs the call to exist.
    HTMLElement.prototype.setPointerCapture = vi.fn();
    render(<HoldToConfirm label="Hold to delete" onConfirm={onConfirm} />);
    await user.click(screen.getByRole('button', { name: /Hold to delete/ }));
    expect(onConfirm).not.toHaveBeenCalled();
    Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture');
  });

  it('confirms after holding Space for the full duration', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<HoldToConfirm label="Hold to delete" confirmedLabel="Deleted" onConfirm={onConfirm} holdMs={50} />);
    await user.tab();
    await user.keyboard('[Space>]');
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await user.keyboard('[/Space]');
    expect(screen.getByRole('button', { name: /Deleted/ })).toBeDisabled();
  });

  it('a bare activation with no hold (screen reader) confirms', async () => {
    const onConfirm = vi.fn();
    render(<HoldToConfirm label="Hold to delete" onConfirm={onConfirm} />);
    // eslint-disable-next-line testing-library/no-node-access -- a bare click() is the screen-reader activation: no pointer events, so no hold starts
    screen.getByRole('button', { name: /Hold to delete/ }).click();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('cancels its frame loop on unmount', async () => {
    const user = userEvent.setup();
    const cancel = vi.spyOn(window, 'cancelAnimationFrame');
    const { unmount } = render(<HoldToConfirm label="Hold to delete" onConfirm={() => {}} holdMs={10_000} />);
    await user.tab();
    await user.keyboard('[Space>]');
    unmount();
    expect(cancel).toHaveBeenCalled();
    cancel.mockRestore();
  });
});

describe('SlideToConfirm', () => {
  it('the thumb confirms from the keyboard', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<SlideToConfirm label="Slide to send" confirmedLabel="Sent" onConfirm={onConfirm} />);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('does nothing while disabled', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<SlideToConfirm label="Slide to send" onConfirm={onConfirm} disabled />);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('PullToRefresh', () => {
  it('offers a keyboard Refresh that runs onRefresh and announces completion', async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn(() => Promise.resolve());
    render(
      <PullToRefresh label="Feed" onRefresh={onRefresh}>
        <p>Item</p>
      </PullToRefresh>,
    );
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Updated')).toBeInTheDocument();
  });

  it('removes every native listener it added to the scroller on unmount', () => {
    const live = new Map<string, number>();
    const tally = (el: EventTarget, type: string, delta: number) => {
      if ((el as HTMLElement).getAttribute?.('role') !== 'region') return;
      live.set(type, (live.get(type) ?? 0) + delta);
    };
    const realAdd = HTMLElement.prototype.addEventListener;
    const realRemove = HTMLElement.prototype.removeEventListener;
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener').mockImplementation(function (this: HTMLElement, type, fn, opts) {
      tally(this, type, 1);
      realAdd.call(this, type, fn, opts);
    });
    const remove = vi.spyOn(HTMLElement.prototype, 'removeEventListener').mockImplementation(function (this: HTMLElement, type, fn, opts) {
      tally(this, type, -1);
      realRemove.call(this, type, fn, opts);
    });
    const { unmount } = render(
      <PullToRefresh label="Feed" onRefresh={() => Promise.resolve()}>
        <p>Item</p>
      </PullToRefresh>,
    );
    expect(live.get('touchmove')).toBe(1);
    unmount();
    expect([...live.values()].every((n) => n === 0)).toBe(true);
    add.mockRestore();
    remove.mockRestore();
  });
});

describe('pointer regressions', () => {
  // jsdom has no pointer capture; the components only need the calls to exist.
  beforeEach(() => {
    HTMLElement.prototype.setPointerCapture = vi.fn();
    HTMLElement.prototype.releasePointerCapture = vi.fn();
    HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  });
  afterEach(() => {
    for (const key of ['setPointerCapture', 'releasePointerCapture', 'hasPointerCapture']) Reflect.deleteProperty(HTMLElement.prototype, key);
    vi.unstubAllGlobals();
  });

  it('SwipeRow swallows the click that ends a drag, then lets the next tap through', () => {
    const open = vi.fn();
    render(
      <SwipeRow label="Message from Rina" trailingActions={[{ id: 'archive', label: 'Archive', tone: 'accent', onAction: () => {} }]}>
        <button type="button" onClick={open}>Open message</button>
      </SwipeRow>,
    );
    const inner = screen.getByRole('button', { name: 'Open message' });
    fireEvent.pointerDown(inner, { pointerId: 1, button: 0, clientX: 200, clientY: 10 });
    fireEvent.pointerMove(inner, { pointerId: 1, clientX: 140, clientY: 10 });
    fireEvent.pointerUp(inner, { pointerId: 1, clientX: 140, clientY: 10 });
    // A real post-drag click carries a click count; detail 0 would read as a keyboard activation.
    const mouseClick = () => inner.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    mouseClick();
    expect(open).not.toHaveBeenCalled();
    mouseClick();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('HoldToConfirm forgets a cancelled pointer so a later bare activation confirms', () => {
    const onConfirm = vi.fn();
    render(<HoldToConfirm label="Hold to delete" onConfirm={onConfirm} />);
    const button = screen.getByRole('button', { name: /Hold to delete/ });
    fireEvent.pointerDown(button, { pointerId: 1, button: 0 });
    fireEvent.pointerCancel(button, { pointerId: 1 });
    button.click();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('PullToRefresh announces a failed refresh and reports the error', async () => {
    const user = userEvent.setup();
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const failure = new Error('offline');
    render(
      <PullToRefresh label="Feed" onRefresh={() => Promise.reject(failure)}>
        <p>Item</p>
      </PullToRefresh>,
    );
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('Could not refresh')).toBeInTheDocument();
    expect(report).toHaveBeenCalledWith(failure);
  });
});
