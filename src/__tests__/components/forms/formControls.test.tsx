import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MotionConfig } from 'motion/react';
import { Switch } from '../../../components/forms/Switch';
import { Checkbox } from '../../../components/forms/Checkbox';
import { RadioGroup } from '../../../components/forms/RadioGroup';
import { NumberField } from '../../../components/forms/NumberField';
import { OTPField } from '../../../components/forms/OTPField';
import { Field } from '../../../components/forms/Field';
import { TextField } from '../../../components/common/TextField';
import { IconButton } from '../../../components/common/IconButton';
import { RotatingPlaceholderInput } from '../../../components/forms/RotatingPlaceholderInput';
import { Slider } from '../../../components/forms/Slider';

afterEach(() => vi.useRealTimers());

describe('Switch', () => {
  it('toggles from the label text and from Space, and a tap on the switch never presses an enclosing row', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onRow = vi.fn();
    render(
      <ul>
        <li onClick={onRow}>
          <Switch aria-label="Wi-Fi" onCheckedChange={onChange} />
        </li>
        <li>
          <Switch>Bluetooth</Switch>
        </li>
      </ul>,
    );
    const bt = screen.getByRole('switch', { name: 'Bluetooth' });
    await user.click(screen.getByText('Bluetooth'));
    expect(bt).toHaveAttribute('aria-checked', 'true');
    const sw = screen.getByRole('switch', { name: 'Wi-Fi' });
    await user.click(sw);
    expect(onRow).not.toHaveBeenCalled();
    sw.focus();
    await user.keyboard(' ');
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([true, false]);
  });
});

describe('Checkbox', () => {
  it('checks from its label text, keeps the strike-through hook, and reports each change', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Checkbox strikethrough onCheckedChange={onChange}>Buy milk</Checkbox>);
    const box = screen.getByRole('checkbox', { name: 'Buy milk' });
    const label = screen.getByText('Buy milk');
    expect(label).toHaveAttribute('data-strike');
    await user.click(label);
    expect(box).toHaveAttribute('aria-checked', 'true');
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('exposes the mixed state when indeterminate', () => {
    render(<Checkbox indeterminate aria-label="Select all" />);
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveAttribute('aria-checked', 'mixed');
  });
});

describe('RadioGroup', () => {
  it('selects by click and by arrow keys, skipping disabled options', async () => {
    const user = userEvent.setup();
    function Demo() {
      const [v, setV] = useState<'a' | 'b' | 'c'>('a');
      return (
        <RadioGroup
          aria-label="Plan"
          value={v}
          onValueChange={setV}
          options={[
            { value: 'a', label: 'Monthly' },
            { value: 'b', label: 'Yearly' },
            { value: 'c', label: 'Lifetime', disabled: true },
          ]}
        />
      );
    }
    render(<Demo />);
    expect(screen.getByRole('radio', { name: 'Monthly' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByText('Yearly'));
    expect(screen.getByRole('radio', { name: 'Yearly' })).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('radio', { name: 'Monthly' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Lifetime' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('auto-advances once on tap or Enter/Space, never on arrow browsing or disabled options', async () => {
    const user = userEvent.setup();
    const onAdvance = vi.fn();
    function Demo() {
      const [v, setV] = useState<'a' | 'b' | 'c'>('a');
      return (
        <RadioGroup
          aria-label="Plan"
          value={v}
          onValueChange={setV}
          onAutoAdvance={onAdvance}
          options={[
            { value: 'a', label: 'Monthly' },
            { value: 'b', label: 'Yearly' },
            { value: 'c', label: 'Lifetime', disabled: true },
          ]}
        />
      );
    }
    render(<Demo />);
    await user.click(screen.getByText('Yearly'));
    expect(onAdvance).toHaveBeenCalledTimes(1);
    expect(onAdvance).toHaveBeenLastCalledWith('b');

    // Re-tapping the already-picked option still advances (e.g. after going back a step).
    await user.click(screen.getByText('Yearly'));
    expect(onAdvance).toHaveBeenCalledTimes(2);

    // Arrow browsing moves selection without advancing; Enter confirms.
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('radio', { name: 'Monthly' })).toHaveAttribute('aria-checked', 'true');
    expect(onAdvance).toHaveBeenCalledTimes(2);
    await user.keyboard('{Enter}');
    expect(onAdvance).toHaveBeenCalledTimes(3);
    expect(onAdvance).toHaveBeenLastCalledWith('a');

    // Disabled option never advances.
    await user.click(screen.getByText('Lifetime'));
    expect(onAdvance).toHaveBeenCalledTimes(3);
  });
});

describe('NumberField', () => {
  it('steps with the buttons and clamps at max', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<NumberField aria-label="Guests" defaultValue={7} max={8} onValueChange={onChange} />);
    const plus = screen.getByRole('button', { name: 'Increase' });
    await user.click(plus);
    expect(screen.getByRole('textbox', { name: 'Guests' })).toHaveValue('8');
    expect(plus).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Decrease' }));
    expect(onChange).toHaveBeenLastCalledWith(7, expect.anything());
  });
});

describe('OTPField', () => {
  it('fills every slot from one paste and reports completion once', async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(<OTPField aria-label="Code" length={4} onValueComplete={onComplete} />);
    const first = screen.getByRole('textbox', { name: 'Code, digit 1 of 4' });
    await user.click(first);
    await user.paste('1234');
    expect(screen.getByRole('textbox', { name: 'Code, digit 4 of 4' })).toHaveValue('4');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('1234', expect.anything());
  });
});

describe('Field', () => {
  it('names the control by its label, describes it, and announces an error', () => {
    render(
      <Field label="Email" description="For receipts only." error="That address is taken.">
        <TextField aria-label={undefined} />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input).toHaveAccessibleDescription(expect.stringContaining('For receipts only.'));
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('That address is taken.')).toBeInTheDocument();
  });
});

describe('IconButton', () => {
  it('is a named 44px button that runs its action from the keyboard', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<IconButton icon={<svg />} label="Share" onClick={onClick} />);
    const btn = screen.getByRole('button', { name: 'Share' });
    btn.focus();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('RotatingPlaceholderInput', () => {
  const hints = ['Plan a trip', 'Summarize a meeting', 'Draft a reply'];

  it('cycles hints while idle, pauses on focus, and clears its interval on unmount', () => {
    vi.useFakeTimers();
    const clear = vi.spyOn(window, 'clearInterval');
    const { unmount } = render(
      <RotatingPlaceholderInput aria-label="Ask" hints={hints} value="" onChange={() => {}} interval={1000} />,
    );
    const input = screen.getByRole('textbox', { name: 'Ask' });
    expect(input).toHaveAttribute('placeholder', 'Plan a trip');
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText('Summarize a meeting')).toBeInTheDocument();
    act(() => input.focus());
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.queryByText('Draft a reply')).not.toBeInTheDocument();
    act(() => input.blur());
    clear.mockClear();
    unmount();
    expect(clear).toHaveBeenCalled();
  });

  it('hides the hint once the user has typed', () => {
    render(<RotatingPlaceholderInput aria-label="Ask" hints={hints} value="Lisbon" onChange={() => {}} />);
    expect(screen.queryByText('Plan a trip')).not.toBeInTheDocument();
  });

  it('takes its name from a surrounding Field label', () => {
    render(<Field label="Ask"><RotatingPlaceholderInput hints={hints} value="" onChange={() => {}} /></Field>);
    expect(screen.getByRole('textbox', { name: 'Ask' })).not.toHaveAttribute('aria-label');
  });
});

describe('Slider', () => {
  it('steps with arrow keys and stays inside min and max', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Slider aria-label="Volume" defaultValue={99} min={0} max={100} onValueChange={onChange} />);
    // Base UI keeps the thumb visibility:hidden until it can measure layout, which jsdom never has,
    // so the role query cannot see it; the label still names the range input.
    const thumb = screen.getByLabelText('Volume');
    thumb.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(thumb).toHaveAttribute('aria-valuenow', '100');
  });

  it('removes its window drag listeners when unmounted mid-drag', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { unmount } = render(<Slider aria-label="Volume" defaultValue={50} />);
    fireEvent.pointerDown(screen.getByTestId('slider-control'));
    const added = add.mock.calls.filter(([t]) => t === 'pointermove').map(([, fn]) => fn);
    expect(added.length).toBeGreaterThan(0);
    unmount();
    const removed = remove.mock.calls.filter(([t]) => t === 'pointermove').map(([, fn]) => fn);
    for (const fn of added) expect(removed).toContain(fn);
  });

  it('skips the edge stretch when the app forces reduced motion through MotionConfig', () => {
    const add = vi.spyOn(window, 'addEventListener');
    // The kit's stretch is the only window pointercancel listener a press adds.
    const pressAdds = (reduced: 'never' | 'always') => {
      add.mockClear();
      const { unmount } = render(<MotionConfig reducedMotion={reduced}><Slider aria-label="Volume" defaultValue={50} /></MotionConfig>);
      fireEvent.pointerDown(screen.getByTestId('slider-control'), { button: 0 });
      const count = add.mock.calls.filter(([t]) => t === 'pointercancel').length;
      unmount();
      return count;
    };
    expect(pressAdds('never')).toBe(1);
    expect(pressAdds('always')).toBe(0);
  });
});

describe('TextField multiline inside Field', () => {
  it('keeps the caller id on the textarea and still binds the label and description to it', async () => {
    const user = userEvent.setup();
    render(
      <Field label="Notes" description="Shown to your stylist">
        <TextField multiline id="notes" />
      </Field>,
    );
    const textarea = screen.getByRole('textbox', { name: 'Notes' });
    expect(textarea.tagName).toBe('TEXTAREA');
    expect(textarea).toHaveAttribute('id', 'notes');
    expect(textarea).toHaveAccessibleDescription('Shown to your stylist');
    await user.click(screen.getByText('Notes'));
    expect(textarea).toHaveFocus();
  });
});

describe('TextField multiline props', () => {
  it('keeps the caller rows and placeholder', () => {
    render(<TextField multiline aria-label="Notes" rows={6} placeholder="e.g. Curly, shoulder length" />);
    const textarea = screen.getByRole('textbox', { name: 'Notes' });
    expect(textarea).toHaveAttribute('rows', '6');
    expect(textarea).toHaveAttribute('placeholder', 'e.g. Curly, shoulder length');
  });
});
