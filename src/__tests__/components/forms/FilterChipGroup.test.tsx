/**
 * FilterChipGroup.test.tsx: chips on Base UI ToggleGroup. Multi-select adds and removes values,
 * single-select replaces the value, Enter and Space toggle the focused chip, arrows move focus
 * without selecting, and the selected state shows a check mark as well as aria-pressed.
 */
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FilterChipGroup } from '../../../components/forms/FilterChipGroup';

const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma', disabled: true },
] as const;
type Value = (typeof OPTIONS)[number]['value'];

function Harness({ multiple = false, initial = [] as Value[], onChange = vi.fn() }) {
  const [value, setValue] = useState<Value[]>(initial);
  return (
    <FilterChipGroup
      label="Filters"
      multiple={multiple}
      options={OPTIONS}
      value={value}
      onValueChange={(next) => { onChange(next); setValue(next); }}
    />
  );
}

describe('FilterChipGroup', () => {
  it('is a named group of toggle buttons', () => {
    render(<Harness initial={['a']} />);
    expect(screen.getByRole('group', { name: 'Filters' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Beta' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('adds and removes values in multiple mode', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness multiple initial={['a']} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Beta' }));
    expect(onChange).toHaveBeenLastCalledWith(['a', 'b']);
    await user.click(screen.getByRole('button', { name: 'Alpha' }));
    expect(onChange).toHaveBeenLastCalledWith(['b']);
  });

  it('replaces the value in single mode', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial={['a']} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Beta' }));
    expect(onChange).toHaveBeenLastCalledWith(['b']);
    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-pressed', 'false');
  });

  it.each(['{Enter}', ' '])('toggles the focused chip with %s after arrows move focus', async (key) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness multiple onChange={onChange} />);
    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'Beta' })).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    await user.keyboard(key);
    expect(onChange).toHaveBeenLastCalledWith(['b']);
  });

  it('ignores a disabled chip', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness multiple onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Gamma' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows a check mark only on selected chips', async () => {
    const user = userEvent.setup();
    render(<Harness multiple />);
    const beta = screen.getByRole('button', { name: 'Beta' });
    expect(within(beta).queryByTestId('chip-check')).not.toBeInTheDocument();
    await user.click(beta);
    expect(within(beta).getByTestId('chip-check')).toBeInTheDocument();
  });

  it('auto-advances immediately in single-select mode (including re-tap), but stays manual in multi-select mode', async () => {
    const user = userEvent.setup();
    const onAdvance = vi.fn();
    function SingleHarness() {
      const [value, setValue] = useState<Value[]>(['a']);
      return (
        <FilterChipGroup
          label="Choice"
          options={OPTIONS}
          value={value}
          onValueChange={setValue}
          onAutoAdvance={onAdvance}
        />
      );
    }
    const view = render(<SingleHarness />);
    await user.click(screen.getByRole('button', { name: 'Beta' }));
    expect(onAdvance).toHaveBeenCalledTimes(1);
    expect(onAdvance).toHaveBeenLastCalledWith('b');
    expect(screen.getByRole('button', { name: 'Beta' })).toHaveAttribute('aria-pressed', 'true');

    // Re-tapping the active chip keeps it selected and still advances.
    await user.click(screen.getByRole('button', { name: 'Beta' }));
    expect(onAdvance).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Beta' })).toHaveAttribute('aria-pressed', 'true');

    // Multi-select ignores onAutoAdvance so users confirm with a separate button.
    view.unmount();
    onAdvance.mockClear();
    function MultiHarness() {
      const [value, setValue] = useState<Value[]>([]);
      return (
        <FilterChipGroup
          label="Multi"
          multiple
          options={OPTIONS}
          value={value}
          onValueChange={setValue}
          onAutoAdvance={onAdvance}
        />
      );
    }
    render(<MultiHarness />);
    await user.click(screen.getByRole('button', { name: 'Alpha' }));
    expect(onAdvance).not.toHaveBeenCalled();
  });
});
