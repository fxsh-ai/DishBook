/**
 * SearchInput.test.tsx — glass search bar: typing reports the new value, the clear button appears with text.
 */
import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitForElementToBeRemoved } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SearchInput } from '../../../components/common/SearchInput';
import { Field } from '../../../components/forms/Field';

function Controlled({ onChange }: { onChange?: (v: string) => void }) {
  const [value, setValue] = useState('');
  return <SearchInput value={value} onChange={(v) => { setValue(v); onChange?.(v); }} label="Search notes" />;
}

describe('SearchInput', () => {
  it('names the field by its label and defaults to "Search..."', () => {
    const { unmount } = render(<SearchInput value="" onChange={() => {}} label="Search notes" />);
    expect(screen.getByRole('textbox', { name: 'Search notes' })).toBeInTheDocument();
    unmount();
    render(<SearchInput value="" onChange={() => {}} />);
    expect(screen.getByRole('textbox', { name: 'Search...' })).toBeInTheDocument();
  });

  it('takes its name from a surrounding Field label', () => {
    render(<Field label="Find"><SearchInput value="" onChange={() => {}} label="Search notes" /></Field>);
    const input = screen.getByRole('textbox', { name: 'Find' });
    expect(input).not.toHaveAttribute('aria-label');
    expect(input).toHaveAttribute('placeholder', 'Search notes');
  });

  it('shows the given value', () => {
    render(<SearchInput value="cells" onChange={() => {}} />);
    expect(screen.getByRole('textbox')).toHaveValue('cells');
  });

  it('reports each typed value through onChange', async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await userEvent.type(screen.getByRole('textbox'), 'abc');
    expect(onChange.mock.calls.map(([v]) => v)).toEqual(['a', 'ab', 'abc']);
    expect(screen.getByRole('textbox')).toHaveValue('abc');
  });

  it('offers no clear button while empty', () => {
    render(<SearchInput value="" onChange={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
  });

  it('clears the text with the clear button, moves focus to the input, and removes the button', async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    const input = screen.getByRole('textbox');
    await userEvent.type(input, 'xy');
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
    await waitForElementToBeRemoved(() => screen.queryByRole('button', { name: 'Clear search' }));
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
    expect(input).toHaveFocus();
  });

  it('forwards the input test id', () => {
    render(<SearchInput value="" onChange={() => {}} inputTestId="notes-search" />);
    expect(screen.getByTestId('notes-search')).toBe(screen.getByRole('textbox'));
  });

  it('disabled: blocks typing and hides the clear button', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<SearchInput value="draft" onChange={onChange} label="Search notes" disabled />);
    const input = screen.getByRole('textbox', { name: 'Search notes' });
    expect(input).toBeDisabled();
    await user.type(input, 'x');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
  });

  it('inside a disabled Field: hides the clear button', () => {
    render(<Field label="Find" disabled><SearchInput value="draft" onChange={() => {}} /></Field>);
    expect(screen.getByRole('textbox', { name: 'Find' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
  });
});
