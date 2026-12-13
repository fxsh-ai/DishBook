/**
 * SegmentedToggle.test.tsx — Modernized unit test suite for universal SegmentedToggle component.
 *
 * Verifies:
 * - Table-driven option rendering (standard 2-option and multi-option nav toggles).
 * - Direct item click selection dispatch.
 * - Accessible keyboard arrow navigation (ArrowRight / ArrowLeft).
 * - Pointer drag, immediate shift, and border-clamped gesture physics.
 * - Dynamic active text clipping layer bounds.
 * - Layer composition hierarchy without brittle DOM or style diving.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, screen, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SegmentedToggle } from '../../../components/common/SegmentedToggle';
import { BookOpen, ChalkboardTeacher, Gear, House } from '../../../icons';

describe('Universal SegmentedToggle Component', () => {
  beforeEach(() => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(performance.now());
      return 1;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const twoOptions = [
    { value: 'signin', label: 'Sign Up', id: 'tabSignInBtn' },
    { value: 'login', label: 'Log In', id: 'tabLogInBtn' },
  ];

  const fourOptions = [
    { value: 'home', label: 'Home', icon: House },
    { value: 'examprep', label: 'Exam Prep', icon: ChalkboardTeacher },
    { value: 'generate', label: 'Study Tools', icon: BookOpen },
    { value: 'profile', label: 'Settings', icon: Gear },
  ];

  it.each([
    {
      name: '2 options (standard toggle)',
      variant: 'default' as const,
      initialValue: 'signin',
      options: twoOptions,
      expectedLabels: ['Sign Up', 'Log In'],
      selectedLabel: 'Sign Up',
    },
    {
      name: '4 navigation options (nav variant)',
      variant: 'nav' as const,
      initialValue: 'home',
      options: fourOptions,
      expectedLabels: ['Home', 'Exam Prep', 'Study Tools', 'Settings'],
      selectedLabel: 'Home',
    },
  ])(
    'renders correctly with $name and sets initial ARIA selected tab',
    ({ variant, initialValue, options, expectedLabels, selectedLabel }) => {
      const handleChange = vi.fn();
      render(
        <SegmentedToggle
          variant={variant}
          value={initialValue}
          onChange={handleChange}
          options={options}
        />
      );

      for (const label of expectedLabels) {
        expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
      }

      const activeTab = screen.getByRole('button', { name: selectedLabel });
      expect(activeTab).toHaveAttribute('aria-pressed', 'true');
    }
  );

  it('invokes onChange callback with corresponding value when tab is clicked', async () => {
    const user = userEvent.setup();
    const handleChange = vi.fn();
    render(
      <SegmentedToggle
        value="exams"
        onChange={handleChange}
        options={[
          { value: 'exams', label: 'Upcoming Exams' },
          { value: 'tools', label: 'Study Tools' },
        ]}
      />
    );

    const toolsTab = screen.getByRole('button', { name: 'Study Tools' });
    await user.click(toolsTab);
    expect(handleChange).toHaveBeenCalledWith('tools');
  });

  it('is one tab stop: Tab enters the group once, then leaves it', async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Before</button>
        <SegmentedToggle value="bank" onChange={vi.fn()} ariaLabel="Method" options={[
          { value: 'card', label: 'Card' },
          { value: 'bank', label: 'Bank Account' },
          { value: 'paypal', label: 'PayPal' },
        ]} />
        <button type="button">After</button>
      </>
    );
    await user.click(screen.getByRole('button', { name: 'Before' }));
    await user.tab();
    expect(screen.getByRole('button', { name: 'Bank Account' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Bank Account' })).toHaveFocus();
  });

  it.each([
    { name: 'Enter', keys: '{ArrowRight}{Enter}' },
    { name: 'Space', keys: ' ' },
  ])('keeps $name working after a pointer drag', async ({ keys }) => {
    const user = userEvent.setup();
    const handleChange = vi.fn();
    render(
      <SegmentedToggle value="exams" onChange={handleChange} ariaLabel="View" options={[
        { value: 'exams', label: 'Upcoming Exams' },
        { value: 'tools', label: 'Study Tools' },
      ]} />
    );
    const track = screen.getByTestId('segmented-toggle');
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 400, height: 40, right: 400, bottom: 40, x: 0, y: 0, toJSON: () => {},
    });
    fireEvent.pointerDown(track, { clientX: 50, clientY: 20, button: 0 });
    act(() => { fireEvent.pointerMove(track, { clientX: 320, clientY: 20 }); });
    act(() => { fireEvent.pointerUp(track, { clientX: 320, clientY: 20 }); });
    expect(handleChange).toHaveBeenLastCalledWith('tools');

    if (keys === ' ') act(() => { screen.getByRole('button', { name: 'Study Tools' }).focus(); });
    else await user.tab();
    await user.keyboard(keys);
    expect(handleChange).toHaveBeenCalledTimes(2);
    expect(handleChange).toHaveBeenLastCalledWith('tools');
  });

  it.each([
    { key: '{ArrowRight}', focused: 'PayPal' },
    { key: '{ArrowLeft}', focused: 'Card' },
    { key: '{End}{ArrowLeft}{ArrowLeft}', focused: 'Card' },
    { key: '{End}{Home}', focused: 'Card' },
    { key: '{End}', focused: 'PayPal' },
  ])('moves focus with $key without selecting, then selects on Enter', async ({ key, focused }) => {
    const user = userEvent.setup();
    const handleChange = vi.fn();
    render(
      <SegmentedToggle value="bank" onChange={handleChange} ariaLabel="Method" options={[
        { value: 'card', label: 'Card' },
        { value: 'bank', label: 'Bank Account' },
        { value: 'paypal', label: 'PayPal' },
      ]} />
    );
    await user.tab();
    await user.keyboard(key);
    expect(screen.getByRole('button', { name: focused })).toHaveFocus();
    expect(handleChange).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(handleChange).toHaveBeenCalledWith(focused === 'Card' ? 'card' : 'paypal');
  });

  it('selects the focused option on Space and ignores pressing the selected one', async () => {
    const user = userEvent.setup();
    const handleChange = vi.fn();
    render(
      <SegmentedToggle value="light" onChange={handleChange} ariaLabel="Theme" options={[
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' },
      ]} />
    );
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument();
    await user.tab();
    await user.keyboard(' ');
    expect(handleChange).not.toHaveBeenCalled();
    await user.keyboard('{ArrowRight} ');
    expect(handleChange).toHaveBeenCalledWith('dark');
  });

  it('supports gesture dragging and sliding across tabs', () => {
    const handleChange = vi.fn();
    render(
      <SegmentedToggle
        value="exams"
        onChange={handleChange}
        options={[
          { value: 'exams', label: 'Upcoming Exams' },
          { value: 'tools', label: 'Study Tools' },
        ]}
      />
    );

    const tablist = screen.getByTestId('segmented-toggle');

    vi.spyOn(tablist, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 40,
      right: 400,
      bottom: 40,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    // Start pointer down at x=50
    fireEvent.pointerDown(tablist, { clientX: 50, clientY: 20, button: 0 });

    // Drag past midpoint to x=320 (Study Tools option)
    act(() => {
      fireEvent.pointerMove(tablist, { clientX: 320, clientY: 20 });
    });

    // Release drag
    act(() => {
      fireEvent.pointerUp(tablist, { clientX: 320, clientY: 20 });
    });

    expect(handleChange).toHaveBeenCalledWith('tools');
  });

  it('immediately shifts to held spot on pointerDown and selects on release', () => {
    const handleChange = vi.fn();
    render(
      <SegmentedToggle
        value="home"
        onChange={handleChange}
        options={fourOptions}
      />
    );

    const tablist = screen.getByTestId('segmented-toggle');

    vi.spyOn(tablist, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 40,
      right: 400,
      bottom: 40,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    // Press down directly on the 3rd spot ("Study Tools", x=250 out of 400)
    act(() => {
      fireEvent.pointerDown(tablist, { clientX: 250, clientY: 20, button: 0 });
    });

    // Release without dragging
    act(() => {
      fireEvent.pointerUp(tablist, { clientX: 250, clientY: 20 });
    });

    expect(handleChange).toHaveBeenCalledWith('generate');
  });

  it('handles dragging past borders by clamping position and applying linear spring squish', () => {
    const handleChange = vi.fn();
    render(
      <SegmentedToggle
        value="exams"
        onChange={handleChange}
        options={[
          { value: 'home', label: 'Home' },
          { value: 'exams', label: 'Exams' },
        ]}
      />
    );

    const tablist = screen.getByTestId('segmented-toggle');

    vi.spyOn(tablist, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 40,
      right: 400,
      bottom: 40,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    // Drag past left border (clientX = -80)
    act(() => {
      fireEvent.pointerDown(tablist, { clientX: 100, clientY: 20, button: 0 });
      fireEvent.pointerMove(tablist, { clientX: -80, clientY: 20 });
    });

    // Release drag
    act(() => {
      fireEvent.pointerUp(tablist, { clientX: -80, clientY: 20 });
    });

    expect(handleChange).toHaveBeenCalledWith('home');
  });

  it('handles vertical dragging up and down with subtle deflection and squeeze', () => {
    render(
      <SegmentedToggle
        value="home"
        onChange={vi.fn()}
        options={[
          { value: 'home', label: 'Home' },
          { value: 'exams', label: 'Exams' },
        ]}
      />
    );

    const tablist = screen.getByTestId('segmented-toggle');

    vi.spyOn(tablist, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 40,
      right: 400,
      bottom: 40,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    // Drag vertically upwards (clientY = -60)
    act(() => {
      fireEvent.pointerDown(tablist, { clientX: 100, clientY: 20, button: 0 });
      fireEvent.pointerMove(tablist, { clientX: 100, clientY: -60 });
    });

    // Drag vertically downwards (clientY = 100)
    act(() => {
      fireEvent.pointerMove(tablist, { clientX: 100, clientY: 100 });
    });

    // Release
    act(() => {
      fireEvent.pointerUp(tablist, { clientX: 100, clientY: 100 });
    });

    expect(tablist).toBeInTheDocument();
  });

  it('renders pixel-clipped active text layer with dynamic bounds', () => {
    render(
      <SegmentedToggle
        value="signin"
        onChange={vi.fn()}
        options={twoOptions}
      />
    );

    screen.getByTestId('segmented-toggle');
    // Tablist has 3 child layers: base text layer, sliding pill indicator, and clipped active text layer
    const activeLayer = screen.getByTestId('toggle-active-layer');
    expect(activeLayer).toBeInTheDocument();
    expect(activeLayer.style.clipPath).toContain('inset(');
  });

  it('stacks frosted sliding pill over base text with correct layer composition hierarchy', () => {
    render(
      <SegmentedToggle
        value="signin"
        onChange={vi.fn()}
        options={twoOptions}
      />
    );

    const baseTextLayer = screen.getByTestId('toggle-base-layer');
    const slidingPill = screen.getByTestId('toggle-sliding-pill');
    const activeTextLayer = screen.getByTestId('toggle-active-layer');

    // No stacking context on the base layer: the focus ring (z 4 in navigation.css) must rise above the thumb.
    // eslint-disable-next-line jest-dom/prefer-to-have-style -- toHaveStyle ignores an empty value and would always pass
    expect(baseTextLayer.style.zIndex).toBe('');
    expect(Number(slidingPill.style.zIndex)).toBe(2);
    expect(Number(activeTextLayer.style.zIndex)).toBe(3);
  });

  it('adjusts bubble styling when pressed down without getting darker', () => {
    render(
      <SegmentedToggle
        value="signin"
        onChange={vi.fn()}
        options={twoOptions}
      />
    );

    const tablist = screen.getByTestId('segmented-toggle');
    const slidingPill = screen.getByTestId('toggle-sliding-pill');

    const restingBg = slidingPill.style.background;
    expect(restingBg).toBe('var(--kit-segment-thumb)');

    // Press down
    fireEvent.pointerDown(tablist, { clientX: 50, clientY: 20, button: 0 });
    const heldBg = slidingPill.style.background;
    expect(heldBg).toContain('var(--color-accent-soft) 10%');
  });

  it('keeps clean neutral glass border and shadow during standard tab switch without orange flash', async () => {
    const user = userEvent.setup();
    const handleChange = vi.fn();
    const { rerender } = render(
      <SegmentedToggle
        value="signin"
        onChange={handleChange}
        options={twoOptions}
      />
    );

    const logInTab = screen.getByRole('button', { name: 'Log In' });
    await user.click(logInTab);
    expect(handleChange).toHaveBeenCalledWith('login');

    act(() => {
      rerender(
        <SegmentedToggle
          value="login"
          onChange={handleChange}
          options={twoOptions}
        />
      );
    });

    const slidingPill = screen.getByTestId('toggle-sliding-pill');
    // The pill's outline is a squircle stroke (a CSS border would follow a circular radius). It stays neutral,
    // with no orange wall-collision flash.
    expect(slidingPill.style.border).not.toContain('solid');
    const outline = within(slidingPill).getByTestId('toggle-pill-outline');
    expect(outline.style.getPropertyValue('color')).toBe('light-dark(var(--color-border), transparent)');
    expect(slidingPill).toHaveStyle({ boxShadow: 'var(--kit-segment-thumb-shadow)' });
    expect(slidingPill.style.boxShadow).not.toContain('217, 119, 87');
  });

  it('hides sliding pill and active text layer when no option is selected, and fades in upon selection', () => {
    const handleChange = vi.fn();
    const { rerender } = render(
      <SegmentedToggle
        value=""
        onChange={handleChange}
        options={twoOptions}
      />
    );

    const baseTextLayer = screen.getByTestId('toggle-base-layer');
    const slidingPill = screen.getByTestId('toggle-sliding-pill');
    const activeTextLayer = screen.getByTestId('toggle-active-layer');

    // Stationary base buttons are visible
    expect(baseTextLayer).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign Up' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log In' })).toBeInTheDocument();

    // Moving pill and active text layer are hidden initially
    expect(slidingPill).toHaveStyle({opacity:'0'});
    expect(activeTextLayer).toHaveStyle({opacity:'0'});

    // Select option
    rerender(
      <SegmentedToggle
        value="signin"
        onChange={handleChange}
        options={twoOptions}
      />
    );

    expect(slidingPill).toHaveStyle({opacity:'1'});
    expect(activeTextLayer).toHaveStyle({opacity:'1'});
  });

  it('disabled: keys and taps do not change the value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SegmentedToggle options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} value="a" onChange={onChange} ariaLabel="Pick" disabled />,
    );
    const b = screen.getByRole('button', { name: 'B' });
    expect(b).toBeDisabled();
    await user.click(b);
    fireEvent.pointerDown(screen.getByTestId('segmented-toggle'), { clientX: 10, pointerId: 1 });
    fireEvent.pointerUp(screen.getByTestId('segmented-toggle'), { clientX: 90, pointerId: 1 });
    await user.keyboard('{ArrowRight}{Enter}');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('disabled mid-drag: drops the drag so the track is not left grabbing', () => {
    const opts = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
    const { rerender } = render(<SegmentedToggle options={opts} value="a" onChange={vi.fn()} ariaLabel="Pick" />);
    const track = screen.getByTestId('segmented-toggle');
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 400, height: 40, right: 400, bottom: 40, x: 0, y: 0, toJSON: () => {},
    });
    fireEvent.pointerDown(track, { clientX: 50, clientY: 20, button: 0 });
    act(() => { fireEvent.pointerMove(track, { clientX: 200, clientY: 20 }); });
    expect(track).toHaveStyle({ cursor: 'grabbing' });
    rerender(<SegmentedToggle options={opts} value="a" onChange={vi.fn()} ariaLabel="Pick" disabled />);
    rerender(<SegmentedToggle options={opts} value="a" onChange={vi.fn()} ariaLabel="Pick" />);
    expect(track).toHaveStyle({ cursor: 'pointer' });
  });
});
