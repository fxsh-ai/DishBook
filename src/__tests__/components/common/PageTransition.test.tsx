/**
 * PageTransition.test.tsx: durationScale reaches the page switch, holding layers stay hidden during exit,
 * and late async mutations do not re-tag already-entering surfaces (which would restart their fade).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PageTransition } from '../../../components/common/PageTransition';

function exitDurationAfterSwitch(durationScale?: number) {
  const page = (key: string) => (
    <PageTransition activePage={key} animateInitial={false} durationScale={durationScale}>
      <div>{key}</div>
    </PageTransition>
  );
  const { rerender, unmount } = render(page('home'));
  rerender(page('settings'));
  const value = screen.getByTestId('page-layer-home').style.getPropertyValue('--page-exit-duration');
  unmount();
  return value;
}

describe('PageTransition', () => {
  it('scales the exit duration by durationScale', () => {
    const base = parseFloat(exitDurationAfterSwitch());
    expect(base).toBeGreaterThan(0);
    expect(exitDurationAfterSwitch(2)).toBe(`${Math.round(base * 2)}ms`);
  });

  it('keeps the incoming layer hidden while the outgoing page exits (no overlap flicker)', () => {
    const { rerender, unmount } = render(
      <PageTransition activePage="overview" animateInitial={false}>
        <div key="overview">Overview</div>
        <div key="runs">Runs</div>
      </PageTransition>,
    );
    rerender(
      <PageTransition activePage="runs" animateInitial={false}>
        <div key="overview">Overview</div>
        <div key="runs">Runs</div>
      </PageTransition>,
    );
    const holding = screen.getByTestId('page-layer-runs');
    expect(holding).toHaveAttribute('data-page-switch-holding', 'true');
    expect(holding).toHaveStyle({ visibility: 'hidden' });

    const cssPath = path.resolve(__dirname, '../../../styles/modules/animations/pageTransitions.css');
    const css = fs.readFileSync(cssPath, 'utf8');
    expect(css).toMatch(/\.universal-page-holding[\s\S]*?visibility:\s*hidden/);
    unmount();
  });

  it('does not re-tag existing entering surfaces when async child content mounts mid-entrance', async () => {
    const { rerender, unmount } = render(
      <PageTransition activePage="overview" animateInitial>
        <div key="overview" data-testid="view-root" className="view">
          <h1 data-testid="heading">Overview</h1>
          <div data-testid="slot">loading</div>
        </div>
      </PageTransition>,
    );
    const view = screen.getByTestId('view-root');
    expect(view).toHaveAttribute('data-page-fade');
    expect(screen.getByTestId('heading')).not.toHaveAttribute('data-page-fade');

    rerender(
      <PageTransition activePage="overview" animateInitial>
        <div key="overview" data-testid="view-root" className="view">
          <h1 data-testid="heading">Overview</h1>
          <div data-testid="slot" className="glass-card">loaded</div>
        </div>
      </PageTransition>,
    );
    await Promise.resolve();
    // Existing wrapper keeps its fade instead of moving data-page-fade onto the sibling heading (which would blink it).
    expect(view).toHaveAttribute('data-page-fade');
    expect(screen.getByTestId('heading')).not.toHaveAttribute('data-page-fade');
    unmount();
  });
});
