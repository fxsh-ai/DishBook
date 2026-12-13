/**
 * ListGroup.test.tsx — grouped rows on one glass card: tappable rows are buttons, static rows are not.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ListGroup, ListRow } from '../../../components/common/ListGroup';

describe('ListGroup', () => {
  it('holds its rows on one group surface', () => {
    render(
      <ListGroup testId="settings" className="extra">
        <ListRow title="Account" testId="row-account" />
        <ListRow title="Privacy" testId="row-privacy" />
      </ListGroup>,
    );
    const group = screen.getByTestId('settings');
    expect(group).toHaveClass('list-group', 'extra');
    expect(within(group).getByTestId('row-account')).toBeInTheDocument();
    expect(within(group).getByTestId('row-privacy')).toBeInTheDocument();
  });
});

describe('ListRow', () => {
  it('shows the title and optional meta', () => {
    render(<ListRow title="Reminders" meta="Every day at 9:00" />);
    expect(screen.getByText('Reminders')).toBeInTheDocument();
    expect(screen.getByText('Every day at 9:00')).toBeInTheDocument();
  });

  it('is not a button without onClick', () => {
    render(<ListRow title="Static" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('is a button that fires onClick when tappable', async () => {
    const onClick = vi.fn();
    render(<ListRow title="Open settings" onClick={onClick} />);
    await userEvent.click(screen.getByRole('button', { name: /Open settings/ }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not fire onClick when disabled', async () => {
    const onClick = vi.fn();
    render(<ListRow title="Locked" onClick={onClick} disabled />);
    expect(screen.getByRole('button', { name: /Locked/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /Locked/ }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('becomes a checkbox named by its title when checked is given', async () => {
    const onClick = vi.fn();
    render(<ListRow title="Biology" onClick={onClick} checked />);
    const box = screen.getByRole('checkbox', { name: 'Biology' });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('reports an unchecked checkbox row', () => {
    render(<ListRow title="Chemistry" onClick={() => {}} checked={false} />);
    expect(screen.getByRole('checkbox', { name: 'Chemistry' })).not.toBeChecked();
  });

  it('renders as an aria-pressed button when toggleSemantics="pressed"', async () => {
    const onClick = vi.fn();
    const { rerender } = render(<ListRow title="Metric" onClick={onClick} checked toggleSemantics="pressed" />);
    const btn = screen.getByRole('button', { name: 'Metric' });
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<ListRow title="Metric" onClick={onClick} checked={false} toggleSemantics="pressed" />);
    expect(screen.getByRole('button', { name: 'Metric' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('renders custom trailing content in place of the default chevron', () => {
    render(<ListRow title="Plan" onClick={() => {}} end={<span>Pro</span>} />);
    expect(screen.getByText('Pro')).toBeInTheDocument();
  });

  it('renders trailing content on a static row and extra children under the title', () => {
    render(<ListRow title="Volume" end={<span>80%</span>}><input type="range" aria-label="Volume level" /></ListRow>);
    expect(screen.getByText('80%')).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Volume level' })).toBeInTheDocument();
  });

  it('applies tone, wrap and extra classes to the row', () => {
    render(<ListRow title="Delete" tone="danger" wrap className="muted" testId="row" />);
    expect(screen.getByTestId('row')).toHaveClass('list-row', 'list-row--danger', 'list-row--wrap', 'muted');
  });

  it('draws a destructive row as a bare action: no icon tile and no trailing chevron', () => {
    render(<ListRow title="Sign out" tone="danger" lead={<span>L</span>} value="Now" onClick={() => {}} />);
    expect(screen.getByRole('button')).toHaveTextContent(/^Sign out$/);
    expect(screen.queryByText('L')).not.toBeInTheDocument();
    expect(screen.queryByText('Now')).not.toBeInTheDocument();
  });

  it('leads with a custom chip when given', () => {
    render(<ListRow title="Exam" lead={<span>12</span>} />);
    expect(screen.getByText('12')).toBeInTheDocument();
  });
});
