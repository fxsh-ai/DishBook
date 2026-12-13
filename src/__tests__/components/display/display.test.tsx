/**
 * display.test.tsx: Badge, Avatar, EmptyState, Skeleton, Banner, Progress and Separator.
 * Covers the contracts callers rely on: tone and variant markers, initials fallback, alert role for
 * danger banners, keyboard dismiss, progressbar values, separator orientation, and the reduced-motion
 * rules that stop the skeleton and progress sweeps (CSS, checked as source).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Badge } from '../../../components/display/Badge';
import { Avatar, initialsOf } from '../../../components/display/Avatar';
import { EmptyState } from '../../../components/display/EmptyState';
import { Skeleton } from '../../../components/display/Skeleton';
import { Banner } from '../../../components/display/Banner';
import { Progress } from '../../../components/display/Progress';
import { Separator } from '../../../components/display/Separator';
import { CloseButton } from '../../../components/common/CloseButton';

describe('Badge', () => {
  it('marks tone and variant, defaulting to a soft neutral badge', () => {
    render(<><Badge>Draft</Badge><Badge tone="danger" variant="solid">Overdue</Badge></>);
    expect(screen.getByText('Draft')).toHaveAttribute('data-tone', 'neutral');
    expect(screen.getByText('Draft')).toHaveAttribute('data-variant', 'soft');
    expect(screen.getByText('Overdue')).toHaveAttribute('data-tone', 'danger');
    expect(screen.getByText('Overdue')).toHaveAttribute('data-variant', 'solid');
  });
});

describe('Avatar', () => {
  it.each([
    ['Alex Rivera', 'AR'],
    ['alex', 'A'],
    ['  Mary Ann  de la Cruz ', 'MC'],
    ['élodie durand', 'ÉD'],
    ['', ''],
    ['42 99', ''],
  ])('initials of %j are %j', (name, expected) => {
    expect(initialsOf(name)).toBe(expected);
  });

  it('is an image named after the person and shows initials until a picture loads', () => {
    render(<Avatar name="Alex Rivera" src="/pic.png" />);
    const avatar = screen.getByRole('img', { name: 'Alex Rivera' });
    expect(avatar).toHaveTextContent('AR');
  });

  it('falls back to a glyph when the name has no letters', () => {
    render(<Avatar name="42" />);
    expect(screen.getByRole('img', { name: '42' })).not.toHaveTextContent(/\S/);
    expect(within(screen.getByRole('img')).getByTestId('avatar-glyph')).toBeInTheDocument();
  });

  it.each(['', '   '])('is decorative, not an unnamed image, when the name is %j', (name) => {
    render(<Avatar name={name} />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByTestId('avatar-glyph')).toBeInTheDocument();
  });
});

describe('EmptyState', () => {
  it('renders the title, body and a working action', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    render(<EmptyState title="Nothing here" body="Add one to start." action={<button onClick={onAdd}>Add</button>} />);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.getByText('Add one to start.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });
});

describe('Skeleton', () => {
  it('draws the requested number of text lines and hides them from assistive tech', () => {
    render(<Skeleton lines={3} />);
    const skeleton = screen.getByTestId('skeleton');
    expect(skeleton).toHaveAttribute('aria-hidden', 'true');
    expect(within(skeleton).getAllByTestId('skeleton-line')).toHaveLength(3);
  });
});

describe('Banner', () => {
  it('announces danger as an alert and leaves other tones unannounced', () => {
    render(<><Banner tone="danger">Failed</Banner><Banner tone="success">Saved</Banner></>);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('renders only the body when no title or action is given', () => {
    const { container } = render(<Banner>Info</Banner>);
    // Markup check: the empty title paragraph has no role or text to query by.
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('Info')).toBeInTheDocument();
    expect(container.innerHTML).not.toContain('kit-banner__title');
  });

  it.each(['{Enter}', ' '])('dismisses from the keyboard with %s', async (key) => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(<Banner title="Tip" action={<CloseButton ariaLabel="Dismiss tip" onClick={onDismiss} />}>Body</Banner>);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Dismiss tip' })).toHaveFocus();
    await user.keyboard(key);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('Progress', () => {
  it('reports a labelled determinate value', () => {
    render(<Progress label="Uploading" value={40} />);
    const bar = screen.getByRole('progressbar', { name: 'Uploading' });
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(bar).not.toHaveAttribute('data-indeterminate');
    expect(screen.getByText('40%')).toBeInTheDocument();
  });

  it('drops the value and marks the bar indeterminate when value is null', () => {
    render(<Progress label="Preparing" value={null} />);
    const bar = screen.getByRole('progressbar', { name: 'Preparing' });
    expect(bar).not.toHaveAttribute('aria-valuenow');
    expect(bar).toHaveAttribute('data-indeterminate');
    expect(bar).not.toHaveTextContent('%');
  });
});

describe('Separator', () => {
  it('exposes its orientation', () => {
    render(<><Separator /><Separator orientation="vertical" /></>);
    const [horizontal, vertical] = screen.getAllByRole('separator');
    expect(horizontal).toHaveAttribute('data-orientation', 'horizontal');
    expect(vertical).toHaveAttribute('aria-orientation', 'vertical');
  });
});

describe('display motion under prefers-reduced-motion', () => {
  it('stops the skeleton shimmer and the progress sweep', () => {
    const css = readFileSync(path.resolve(__dirname, '../../../styles/modules/components/display.css'), 'utf8');
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.kit-skeleton\s*\{[^}]*animation:\s*none/);
    expect(reduced).toMatch(/\.kit-progress\[data-indeterminate\] \.kit-progress__indicator\s*\{[^}]*animation:\s*none/);
  });
});
