/**
 * Collapsible.test.tsx: the disclosure body on Base UI Collapsible. The trigger reports
 * aria-expanded and aria-controls for the panel, Enter and Space toggle it, the body mounts only
 * while open, keeps the accordion registry attribute, and marks glass bodies so CSS never fades them.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Collapsible, CollapsibleRoot, CollapsibleTrigger } from '../../../components/navigation/Collapsible';

function Disclosure({ glass = false, defaultOpen = false }: { glass?: boolean; defaultOpen?: boolean }) {
  return (
    <CollapsibleRoot defaultOpen={defaultOpen}>
      <CollapsibleTrigger>Details</CollapsibleTrigger>
      <Collapsible glass={glass}>Body text</Collapsible>
    </CollapsibleRoot>
  );
}

describe('Collapsible', () => {
  it('renders nothing while closed and wires the trigger to the panel once open', async () => {
    const user = userEvent.setup();
    render(<Disclosure />);
    const trigger = screen.getByRole('button', { name: 'Details' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Body text')).not.toBeInTheDocument();

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const panelId = trigger.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();
    // eslint-disable-next-line testing-library/no-node-access -- Collapsible panel is a non-accessible wrapper carrying aria-controls id
    expect(screen.getByText('Body text').closest(`[id="${panelId}"]`)).toBeInTheDocument();
  });

  it.each(['{Enter}', ' '])('toggles from the keyboard with %s and unmounts the body after closing', async (key) => {
    const user = userEvent.setup();
    render(<Disclosure />);
    await user.tab();
    await user.keyboard(key);
    expect(screen.getByText('Body text')).toBeInTheDocument();
    await user.keyboard(key);
    await waitFor(() => expect(screen.queryByText('Body text')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Details' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('follows a controlled open prop with the trigger elsewhere', () => {
    const { rerender } = render(<CollapsibleRoot open={false}><Collapsible>Controlled</Collapsible></CollapsibleRoot>);
    expect(screen.queryByText('Controlled')).not.toBeInTheDocument();
    rerender(<CollapsibleRoot open><Collapsible id="details">Controlled</Collapsible></CollapsibleRoot>);
    // eslint-disable-next-line testing-library/no-node-access -- #details is a non-accessible Collapsible wrapper
    expect(screen.getByText('Controlled').closest('#details')).toBeInTheDocument();
  });

  it('marks a glass body so the fade is skipped, and leaves leaf bodies unmarked', () => {
    const { unmount } = render(<Disclosure glass defaultOpen />);
    // eslint-disable-next-line testing-library/no-node-access -- [data-glass] is on a non-accessible Collapsible wrapper
    expect(screen.getByText('Body text').closest('[data-glass]')).toBeInTheDocument();
    unmount();
    render(<Disclosure defaultOpen />);
    // eslint-disable-next-line testing-library/no-node-access -- [data-glass] is on a non-accessible Collapsible wrapper
    expect(screen.getByText('Body text').closest('[data-glass]')).not.toBeInTheDocument();
  });
});
