import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SuperellipseGlint } from '../../../components/common/SuperellipseGlint';
import { SuperellipseBorder } from '../../../components/common/Superellipse';

function renderGlint(height: number, count = 1) {
  render(
    <svg>
      {Array.from({ length: count }, (_, i) => (
        <SuperellipseGlint key={i} path="M0 0 L10 0" height={height} strokeWidth={1} />
      ))}
    </svg>,
  );
  return screen.getAllByTestId('superellipse-glint-path');
}

describe('SuperellipseGlint', () => {
  it('strokes the given path with its own gradient, not a fill', () => {
    const [path] = renderGlint(200);
    expect(path.getAttribute('stroke')).toMatch(/^url\(#glint-\w+\)$/);
    expect(path.getAttribute('fill')).toBe('none');
    expect(path.getAttribute('d')).toBe('M0 0 L10 0');
  });

  it('fades out within 24px on a tall surface', () => {
    renderGlint(240);
    expect(Number(screen.getByTestId('superellipse-glint-fade-end').getAttribute('offset'))).toBeCloseTo(24 / 240);
  });

  it('never fades over more than half the height of a short surface', () => {
    renderGlint(30);
    expect(screen.getByTestId('superellipse-glint-fade-end').getAttribute('offset')).toBe('0.5');
  });

  it('gives each instance a distinct gradient id', () => {
    const strokes = renderGlint(100, 2).map((p) => p.getAttribute('stroke'));
    expect(new Set(strokes).size).toBe(2);
  });

  it('is drawn by SuperellipseBorder unless showGlint is false', () => {
    const { unmount } = render(<SuperellipseBorder box={{ w: 100, h: 40 }} borderColor="currentColor" />);
    expect(screen.getByTestId('superellipse-glint-path')).toBeInTheDocument();
    unmount();
    render(<SuperellipseBorder box={{ w: 100, h: 40 }} borderColor="currentColor" showGlint={false} />);
    expect(screen.queryByTestId('superellipse-glint-path')).not.toBeInTheDocument();
  });
});
