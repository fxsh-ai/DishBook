/**
 * Tabs.test.tsx: the tab contract callers rely on. Roving keyboard focus, one selected tab, panels
 * wired to their tabs, and the bar variant keeping the same semantics as the inline list.
 */
import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BottomTabBar, TabPanel, Tabs } from '../../../components/navigation/Tabs';

type Section = 'one' | 'two' | 'three';
const ITEMS = [
  { value: 'one' as const, label: 'One' },
  { value: 'two' as const, label: 'Two' },
  { value: 'three' as const, label: 'Three' },
];

function Harness({ bar = false }: { bar?: boolean }) {
  const [value, setValue] = useState<Section>('one');
  const Frame = bar ? BottomTabBar : Tabs;
  return (
    <Frame items={ITEMS} value={value} onValueChange={setValue} label="Sections">
      <TabPanel value="one">First panel</TabPanel>
      <TabPanel value="two">Second panel</TabPanel>
      <TabPanel value="three">Third panel</TabPanel>
    </Frame>
  );
}

describe('Tabs', () => {
  it('names the tab list and marks exactly one tab selected', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist', { name: 'Sections' })).toBeInTheDocument();
    const selected = screen.getAllByRole('tab').filter((tab) => tab.getAttribute('aria-selected') === 'true');
    expect(selected).toHaveLength(1);
    expect(selected[0]).toHaveAccessibleName('One');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('First panel');
  });

  it('selects a tab on click and shows its panel, labelled by that tab', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('tab', { name: 'Two' }));
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveAttribute('aria-selected', 'true');
    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveTextContent('Second panel');
    expect(panel).toHaveAccessibleName('Two');
  });

  it('moves focus with arrow keys, wraps with Home/End, and activates with Enter', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.tab();
    expect(screen.getByRole('tab', { name: 'One' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Three' })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: 'One' })).toHaveFocus();
    await user.keyboard('{ArrowRight}{Enter}');
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Second panel');
  });

  it('keeps the same tab semantics in the bottom bar variant', async () => {
    const user = userEvent.setup();
    render(<Harness bar />);
    await user.click(screen.getByRole('tab', { name: 'Three' }));
    expect(screen.getByRole('tab', { name: 'Three' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Third panel');
  });
});
