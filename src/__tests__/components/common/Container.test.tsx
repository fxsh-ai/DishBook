/// <reference types="node" />
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Container } from '../../../components/common/Container';
import { getSvgPath, getContinuousSquirclePath, hasStraightParallelEdges } from '../../../utils/superellipse';

describe('Global Reusable Container Component', () => {
  describe('Container Variants & Subsections', () => {
    it('renders header variant with semantic header element and squircle curvature', () => {
      render(
        <Container variant="header">
          <h1>Page Header</h1>
        </Container>
      );

      const header = screen.getByTestId('container-header');
      expect(header.tagName.toLowerCase()).toBe('header');
      expect(header).toHaveClass('superellipse-container', 'container-header');
      expect(header.style.clipPath).toMatch(/^path\("M/);
      expect(header).toHaveStyle({
        borderRadius: '0px',
      });
      expect(Reflect.get(header.style, 'cornerShape')).toBe('squircle');
    });

    it('renders glass variant with universal glass tokens and backdrop blur', () => {
      render(
        <Container variant="glass">
          <p>Glass content</p>
        </Container>
      );

      const glass = screen.getByTestId('container-glass');
      expect(glass).toHaveClass('container-glass');
      expect(glass.style.clipPath).toMatch(/^path\("M/);
      expect(glass).toHaveStyle({
        borderRadius: '0px',
        backdropFilter: 'var(--universal-glass-blur)',
      });
    });

    it('renders card variant as an opaque raised surface', () => {
      render(
        <Container variant="card">
          <p>Card body</p>
        </Container>
      );

      const card = screen.getByTestId('container-card');
      expect(card).toHaveClass('container-card');
      // Opaque: rounded by border-radius + corner-shape, never a path clip, which would cut off the shadow ring.
      // eslint-disable-next-line jest-dom/prefer-to-have-style -- toHaveStyle ignores an empty value and would always pass
      expect(card.style.clipPath).toBe('');
      expect(card.style.getPropertyValue('corner-shape')).toBe('squircle');
      expect(card).toHaveStyle({
        borderRadius: 'var(--r-card, 28px)',
        background: 'var(--color-surface-raised)',
        boxShadow: 'var(--shadow-sm)',
      });
      // Nothing shows through an opaque fill, so it skips the backdrop blur.
      expect(card).toHaveStyle({ backdropFilter: 'none' });
    });

    it('renders panel variant container', () => {
      render(
        <Container variant="panel">
          <p>Panel container</p>
        </Container>
      );

      const panel = screen.getByTestId('container-panel');
      expect(panel).toHaveClass('container-panel');
      expect(panel.style.clipPath).toMatch(/^path\("M/);
      expect(panel).toHaveStyle({ borderRadius: '0px' });
    });

    it('renders preview variant container', () => {
      render(
        <Container variant="preview">
          <p>Preview container</p>
        </Container>
      );

      const preview = screen.getByTestId('container-preview');
      expect(preview).toHaveClass('container-preview');
      expect(preview.style.clipPath).toMatch(/^path\("M/);
      expect(preview).toHaveStyle({ borderRadius: '0px' });
    });

    it('renders pill variant as compact inline container with small squircle radius', () => {
      render(
        <Container variant="pill">
          <span>Active Tag</span>
        </Container>
      );

      const pill = screen.getByTestId('container-pill');
      expect(pill).toHaveClass('container-pill');
      expect(pill.style.clipPath).toMatch(/^path\("M/);
      expect(pill).toHaveStyle({
        borderRadius: '0px',
        display: 'inline-flex',
      });
    });

    it('renders badge variant with small squircle token and accent color', () => {
      render(
        <Container variant="badge">
          PRO
        </Container>
      );

      const badge = screen.getByTestId('container-badge');
      expect(badge).toHaveClass('container-badge');
      expect(badge.style.clipPath).toMatch(/^path\("M/);
      expect(badge).toHaveStyle({
        borderRadius: '0px',
        color: 'var(--color-accent-text)',
      });
    });

    it('renders iconBox variant with fixed dimensions for icon backgrounds', () => {
      render(
        <Container variant="iconBox">
          <span aria-hidden="true">★</span>
        </Container>
      );

      const iconBox = screen.getByTestId('container-iconBox');
      expect(iconBox).toHaveClass('container-iconBox');
      expect(iconBox.style.clipPath).toMatch(/^path\("M/);
      expect(iconBox).toHaveStyle({
        width: '36px',
        height: '36px',
        borderRadius: '0px',
        display: 'inline-flex',
      });
    });

    it('renders circleFab variant as circular container with vibrant accent border', () => {
      render(
        <Container variant="circleFab">
          <span aria-hidden="true">+</span>
        </Container>
      );

      const fab = screen.getByTestId('container-circleFab');
      expect(fab).toHaveClass('container-circleFab');
      expect(fab).toHaveStyle({
        width: '56px',
        height: '56px',
        borderRadius: '50%',
      });
    });

    it('immediately renders SuperellipseBorder SVG with genuine squircle path', () => {
      render(<Container variant="glass">Bordered Container</Container>);
      const borderSvg = screen.getByTestId('superellipse-border-svg');
      expect(borderSvg).toBeInTheDocument();
      const pathEl = screen.getByTestId('superellipse-border-path');
      expect(pathEl.getAttribute('d')).toMatch(/^M/);
      expect(hasStraightParallelEdges(pathEl.getAttribute('d') ?? '')).toBe(true);
    });
  });

  describe('Continuous Squircle / @squircle-js/react Geometry & Corner Smoothing', () => {
    it('guarantees container squircle paths have straight parallel edges on top/bottom/sides with G2 60% corner smoothing', () => {
      const containerPath = getContinuousSquirclePath(360, 240, 20, 0, 0, 0.6);
      expect(hasStraightParallelEdges(containerPath)).toBe(true);
      expect(containerPath.startsWith('M')).toBe(true);
      expect(containerPath.endsWith('Z')).toBe(true);
      expect(containerPath).toContain('L ');

      // Aspect-ratio awareness across container variants
      const headerPath = getContinuousSquirclePath(400, 60, 14, 0, 0, 0.6);
      const pillPath = getContinuousSquirclePath(80, 28, 10, 0, 0, 0.6);
      expect(hasStraightParallelEdges(headerPath)).toBe(true);
      expect(hasStraightParallelEdges(pillPath)).toBe(true);
    });

    it('builds figma-squircle paths via getSvgPath', () => {
      expect(typeof getSvgPath).toBe('function');

      const path = getSvgPath({ width: 300, height: 180, cornerRadius: 20, cornerSmoothing: 0.6, preserveSmoothing: true });
      expect(path.startsWith('M')).toBe(true);
      expect(path.endsWith('Z')).toBe(true);
      expect(hasStraightParallelEdges(path)).toBe(true);
    });

    it('applies native cornerSmoothing and cornerShape on all containers', () => {
      render(<Container variant="glass">Surface</Container>);
      const el = screen.getByTestId('container-glass');
      expect(Reflect.get(el.style, 'cornerSmoothing')).toBe('var(--universal-corner-smoothing,60%)');
      expect(Reflect.get(el.style, 'cornerShape')).toBe('squircle');
    });

    it('sets data-squircle attribute on container element', () => {
      render(<Container variant="card" cornerRadius={20}>Card Body</Container>);
      const el = screen.getByTestId('container-card');
      expect(el).toHaveAttribute('data-squircle', '20');
    });

    it('opts an unclipped card out of the squircle runtime so its outer shadow is not clipped back off', () => {
      render(<Container variant="card">Card Body</Container>);
      expect(screen.getByTestId('container-card')).toHaveAttribute('data-squircle-skip');
      render(<Container variant="glass">Glass</Container>);
      expect(screen.getByTestId('container-glass')).not.toHaveAttribute('data-squircle-skip');
    });

    it('preserves backdrop blur across glass surfaces', () => {
      render(<Container variant="glass" blur="blur(24px)">Custom Blur</Container>);
      const el = screen.getByTestId('container-glass');
      expect(el).toHaveStyle({ backdropFilter: 'blur(24px)' });
    });

    it('allows hiding the inner border with showBorder=false', () => {
      render(<Container variant="glass" showBorder={false}>Borderless</Container>);
      expect(screen.queryByTestId('superellipse-border-svg')).not.toBeInTheDocument();
    });
  });

  describe('Reusability & Tag Customization', () => {
    it('supports custom semantic HTML elements via as prop', () => {
      const { rerender } = render(<Container as="section">Section</Container>);
      expect(screen.getByTestId('container-glass').tagName.toLowerCase()).toBe('section');

      rerender(<Container as="article">Article</Container>);
      expect(screen.getByTestId('container-glass').tagName.toLowerCase()).toBe('article');

      rerender(<Container as="aside">Aside</Container>);
      expect(screen.getByTestId('container-glass').tagName.toLowerCase()).toBe('aside');
    });

    it('forwards refs to the target DOM element', () => {
      const ref = React.createRef<HTMLElement>();
      render(<Container ref={ref}>Ref Container</Container>);
      expect(ref.current).toBeInstanceOf(HTMLElement);
    });
  });
});
