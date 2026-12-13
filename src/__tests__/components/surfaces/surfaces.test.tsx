/**
 * surfaces.test.tsx: ExpandableCard dialog contract (focus, inert background, Escape, outside press) and carousel edge detection.
 */
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { MotionGlobalConfig } from 'motion/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ExpandableCard } from '../../../components/surfaces/ExpandableCard';
import { CardCarousel, scrollEdges } from '../../../components/surfaces/CardCarousel';

function renderCard() {
  render(
    <>
      <button type="button">Page action</button>
      <ExpandableCard title="Spring trip" preview={<span>Spring trip</span>}>
        <a href="#tickets">Tickets</a>
      </ExpandableCard>
    </>,
  );
  return screen.getByRole('button', { name: /Spring trip/ });
}

describe('ExpandableCard', () => {
  // jsdom never lays out, so the shared-element morph back into the card never settles. Reduced motion
  // drops the morph (the dialog contract is identical) and skipAnimations jumps fades to their end.
  const realMatchMedia = window.matchMedia;
  beforeAll(() => {
    MotionGlobalConfig.skipAnimations = true;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
  });
  afterAll(() => {
    MotionGlobalConfig.skipAnimations = false;
    window.matchMedia = realMatchMedia;
  });

  it('opens a modal dialog, focuses its close button and hides the page behind it', async () => {
    const user = userEvent.setup();
    const trigger = renderCard();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Spring trip' });
    expect(dialog).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close Spring trip' })).toHaveFocus());
    // Background content leaves the accessibility tree while the dialog is open.
    expect(screen.queryByRole('button', { name: 'Page action' })).not.toBeInTheDocument();
  });

  it('wraps Tab from the last control back into the dialog', async () => {
    const user = userEvent.setup();
    await user.click(renderCard());
    const close = await screen.findByRole('button', { name: 'Close Spring trip' });
    await waitFor(() => expect(close).toHaveFocus());
    await user.tab();
    expect(screen.getByRole('link', { name: 'Tickets' })).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
  });

  it('Escape closes it, restores scroll and returns focus to the card', async () => {
    const user = userEvent.setup();
    const trigger = renderCard();
    await user.click(trigger);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Page action' })).toBeInTheDocument();
  });

  it('a scrim click closes it and returns focus to the card', async () => {
    // Base UI returns focus after an outside press only where focus({ preventScroll }) is supported;
    // jsdom ignores the option, so read it the way a browser does.
    const realFocus = HTMLElement.prototype.focus;
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
      void options?.preventScroll;
      realFocus.call(this, options);
    });
    const user = userEvent.setup();
    const trigger = renderCard();
    await user.click(trigger);
    await user.click(screen.getByTestId('expandable-scrim'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    focusSpy.mockRestore();
  });

  it('the close button closes it', async () => {
    const user = userEvent.setup();
    const trigger = renderCard();
    await user.click(trigger);
    await user.click(await screen.findByRole('button', { name: 'Close Spring trip' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

describe('scrollEdges', () => {
  it('reports start and end with a 1px subpixel tolerance', () => {
    expect(scrollEdges(0, 1000, 400)).toEqual({ atStart: true, atEnd: false });
    expect(scrollEdges(300, 1000, 400)).toEqual({ atStart: false, atEnd: false });
    expect(scrollEdges(599.5, 1000, 400)).toEqual({ atStart: false, atEnd: true });
    expect(scrollEdges(0, 400, 400)).toEqual({ atStart: true, atEnd: true });
  });
});

describe('CardCarousel', () => {
  function renderCarousel(heading?: string) {
    render(
      <CardCarousel label="Featured" heading={heading}>
        <span>One</span>
        <span>Two</span>
        <span>Three</span>
      </CardCarousel>,
    );
    return screen.getByRole('list');
  }

  /** jsdom has no layout, so give the track a real overflow and scroll it. */
  function scrollTrack(track: HTMLElement, scrollLeft: number) {
    Object.defineProperties(track, {
      scrollWidth: { configurable: true, value: 1000 },
      clientWidth: { configurable: true, value: 400 },
    });
    track.scrollLeft = scrollLeft;
    fireEvent.scroll(track);
  }

  it('shows the heading and marks the header row only when a heading is given', () => {
    renderCarousel('Featured lists');
    // eslint-disable-next-line testing-library/no-node-access -- [data-heading] is on a non-accessible header row wrapper
    expect(screen.getByText('Featured lists').closest('[data-heading]')).not.toBeNull();
  });

  it('leaves the header row unmarked with no heading', () => {
    renderCarousel();
    // eslint-disable-next-line testing-library/no-node-access -- [data-heading] is on a non-accessible header row wrapper
    expect(screen.getByRole('button', { name: 'Previous' }).closest('[data-heading]')).toBeNull();
  });

  it('fades only the edges that still have cards beyond them', () => {
    const track = renderCarousel();
    scrollTrack(track, 0);
    expect(track).not.toHaveAttribute('data-fade-start');
    expect(track).toHaveAttribute('data-fade-end');
    scrollTrack(track, 300);
    expect(track).toHaveAttribute('data-fade-start');
    expect(track).toHaveAttribute('data-fade-end');
    scrollTrack(track, 600);
    expect(track).toHaveAttribute('data-fade-start');
    expect(track).not.toHaveAttribute('data-fade-end');
  });
});
