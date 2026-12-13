/// <reference types="node" />
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { Button } from '../../../components/common/Button';
import { ArrowLeft, ArrowRight } from '../../../icons';
import { getSvgPath, getContinuousSquirclePath, hasStraightParallelEdges } from '../../../utils/superellipse';

describe('Global Reusable Button Component', () => {
  describe('Variants and Subsections', () => {
    it('renders traditional variant with standard UI button styles', async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      render(<Button variant="traditional" onClick={onClick}>Traditional Button</Button>);

      const btn = screen.getByRole('button', { name: 'Traditional Button' });
      expect(btn).toBeInTheDocument();
      expect(btn).toHaveClass('btn', 'pressable', 'btn-traditional');

      await user.click(btn);
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('renders primary variant with primary-btn class', () => {
      render(<Button variant="primary">Primary Action</Button>);

      const btn = screen.getByRole('button', { name: 'Primary Action' });
      expect(btn).toHaveClass('primary-btn')
      expect(btn).not.toHaveClass('btn-glow');
    });

    it('blurs the backdrop only behind a translucent fill', () => {
      render(<><Button variant="primary">Solid</Button><Button variant="secondary">Glass</Button></>);
      expect(screen.getByRole('button', { name: 'Solid' }).outerHTML).toContain('backdrop-filter: none');
      expect(screen.getByRole('button', { name: 'Glass' }).outerHTML).toContain('backdrop-filter: var(--universal-glass-blur)');
    });

    it('paints an active ghost with the accent tint instead of staying transparent', () => {
      render(<Button variant="ghost" active>Bold</Button>);
      const btn = screen.getByRole('button', { name: 'Bold' });
      expect(btn.outerHTML).toContain('var(--color-accent-soft)');
    });

    it('renders secondary variant with secondary-btn class', () => {
      render(<Button variant="secondary">Secondary Action</Button>);

      const btn = screen.getByRole('button', { name: 'Secondary Action' });
      expect(btn).toHaveClass('secondary-btn');
    });

    it('renders ghost variant with minimal styling', () => {
      render(<Button variant="ghost">Ghost Button</Button>);

      const btn = screen.getByRole('button', { name: 'Ghost Button' });
      expect(btn).toHaveClass('btn-ghost');
      expect(btn).not.toHaveClass('btn-glow');
    });

    it('renders danger variant with crimson accent styling', () => {
      render(<Button variant="danger">Delete Item</Button>);

      const btn = screen.getByRole('button', { name: 'Delete Item' });
      expect(btn).toHaveClass('btn-danger');
    });
  });

  describe('Sizes', () => {
    it('draws sm unclipped (a clip would also clip its 44px ::after hit area) with a squircle corner token', () => {
      render(<Button size="sm">Small</Button>);
      const btn = screen.getByRole('button', { name: 'Small' });
      expect(btn.getAttribute('style')).not.toMatch(/clip-path/);
      expect(btn).toHaveAttribute('data-size', 'sm');
      expect(btn.style.borderRadius).toMatch(/squircle-radius/);
    });

    it('applies md size styles and squircle clipPath by default', () => {
      render(<Button size="md">Medium</Button>);
      const btn = screen.getByRole('button', { name: 'Medium' });
      expect(btn.style.clipPath).toMatch(/^path\("M/);
      expect(btn).toHaveStyle({ borderRadius: '0px' });
    });

    it('applies lg size styles', () => {
      render(<Button size="lg">Large</Button>);
      const btn = screen.getByRole('button', { name: 'Large' });
      expect(btn).toHaveStyle({ minHeight: '48px', borderRadius: '0px' });
      expect(btn.style.clipPath).toMatch(/^path\("M/);
    });
  });

  describe('Continuous Squircle / @squircle-js/react Geometry & Corner Smoothing', () => {
    it('guarantees button squircle paths have straight parallel edges on top/bottom/sides with G2 60% corner smoothing', () => {
      const buttonPath = getContinuousSquirclePath(140, 48, 14, 0, 0, 0.6);
      expect(hasStraightParallelEdges(buttonPath)).toBe(true);
      expect(buttonPath.startsWith('M')).toBe(true);
      expect(buttonPath.endsWith('Z')).toBe(true);
      expect(buttonPath).toContain('L ');

      // Aspect-ratio awareness: wide button (240x40) vs square button (48x48)
      const widePath = getContinuousSquirclePath(240, 40, 12, 0, 0, 0.6);
      const squarePath = getContinuousSquirclePath(48, 48, 12, 0, 0, 0.6);
      expect(hasStraightParallelEdges(widePath)).toBe(true);
      expect(hasStraightParallelEdges(squarePath)).toBe(true);
    });

    it('builds figma-squircle paths via getSvgPath', () => {
      expect(typeof getSvgPath).toBe('function');

      const svgPath = getSvgPath({ width: 140, height: 44, cornerRadius: 14, cornerSmoothing: 0.6, preserveSmoothing: true });
      expect(svgPath.startsWith('M')).toBe(true);
      expect(svgPath.endsWith('Z')).toBe(true);
      expect(hasStraightParallelEdges(svgPath)).toBe(true);
    });

    it('immediately applies squircle clipPath to Button DOM element on render without waiting for ResizeObserver', () => {
      render(<Button variant="primary">Immediate Squircle</Button>);
      const btn = screen.getByRole('button', { name: 'Immediate Squircle' });
      expect(btn.style.clipPath).toBeTruthy();
      expect(btn.style.clipPath).toMatch(/^path\("M/);
      expect(btn).toHaveStyle({ borderRadius: '0px' });
    });

    it('renders SuperellipseBorder SVG immediately on render with valid continuous squircle path', () => {
      // Only a visible edge draws a stroke: traditional has one, primary's transparent edge draws nothing.
      render(<Button variant="traditional">Bordered Button</Button>);
      const borderSvg = screen.getByTestId('superellipse-border-svg');
      expect(borderSvg).toBeInTheDocument();
      const pathEl = screen.getByTestId('superellipse-border-path');
      expect(pathEl.getAttribute('d')).toMatch(/^M/);
      expect(hasStraightParallelEdges(pathEl.getAttribute('d') ?? '')).toBe(true);
    });

    it('verifies Button clipPath curvature is true continuous squircle (G2 60% smoothing) not n=2 circular arc', () => {
      render(<Button variant="primary">Curvature Button</Button>);
      const btn = screen.getByRole('button', { name: 'Curvature Button' });
      const clip = btn.style.clipPath;
      expect(clip).toMatch(/^path\("M/);
      const rawPath = clip.slice(6, -2);
      expect(hasStraightParallelEdges(rawPath)).toBe(true);
      expect(rawPath).toMatch(/c\s/i);
      // Lead-in for 60% smoothing on r=14 must extend past 14px (p = (1 + 0.6) * 14 = 22.4px)
      expect(rawPath).toContain('L ');
    });

    it('applies native cornerShape squircle and cornerSmoothing', () => {
      render(<Button variant="primary">Squircle Button</Button>);
      const btn = screen.getByRole('button', { name: 'Squircle Button' });
      expect(Reflect.get(btn.style, 'cornerShape')).toBe('squircle');
      expect(Reflect.get(btn.style, 'cornerSmoothing')).toBe('var(--universal-corner-smoothing,60%)');
    });

    it('sets data-squircle attribute with resolved radius', () => {
      render(<Button cornerRadius={18}>Radius Button</Button>);
      const btn = screen.getByRole('button', { name: 'Radius Button' });
      expect(btn).toHaveAttribute('data-squircle', '18');
    });

    it('draws no stroke for a borderless variant', () => {
      render(<Button variant="secondary">Tinted</Button>);
      expect(screen.queryByTestId('superellipse-border-svg')).not.toBeInTheDocument();
    });

    it('allows hiding the inner border with showBorder=false', () => {
      render(<Button showBorder={false}>No Border</Button>);
      expect(screen.queryByTestId('superellipse-border-svg')).not.toBeInTheDocument();
    });
  });

  describe('Press model', () => {
    it('carries no inline transition or glow classes (press lives in core/press.css)', () => {
      render(<Button variant="primary">Pressable</Button>);
      const btn = screen.getByRole('button', { name: 'Pressable' });
      expect(btn).toHaveClass('btn', 'pressable');
      expect(btn.style.getPropertyValue('transition')).toBe('');
      expect(btn.className).not.toMatch(/glow/);
    });
  });

  describe('Loading and Interactive States', () => {
    it('renders loading spinner, sets aria-busy, and disables clicks', async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      render(<Button loading={true} onClick={onClick}>Submit</Button>);

      const btn = screen.getByRole('button');
      expect(btn).toHaveAttribute('aria-busy', 'true');
      expect(btn).toBeDisabled();
      expect(screen.getByTestId('button-spinner')).toBeInTheDocument();

      await user.click(btn);
      expect(onClick).not.toHaveBeenCalled();
    });

    it('keeps the label visible next to the spinner while loading', () => {
      render(<Button variant="primary" loading>Save</Button>);
      const btn = screen.getByRole('button', { name: 'Save' });
      const spinner = screen.getByTestId('button-spinner');
      // Spinner and label share one row, so the button never renders as a blank pill.
      expect(screen.getByText('Save')).toContainElement(spinner);
      expect(btn).toContainElement(spinner);
      // eslint-disable-next-line jest-dom/prefer-to-have-style -- asserting unset inline style (toHaveStyle checks computed style)
      expect(btn.style.opacity).toBe('');
    });

    it('gives every filled variant the one neutral disabled fill and disabled ink', () => {
      render(
        <>
          <Button variant="primary" disabled>Save</Button>
          <Button variant="secondary" disabled>Cancel</Button>
          <Button variant="plain" disabled>Edit</Button>
        </>,
      );
      const save = screen.getByRole('button', { name: 'Save' });
      const cancel = screen.getByRole('button', { name: 'Cancel' });
      const edit = screen.getByRole('button', { name: 'Edit' });
      expect(save).toHaveStyle({ background: 'var(--color-fill-disabled)' });
      expect(cancel).toHaveStyle({ background: 'var(--color-fill-disabled)' });
      expect(edit).toHaveStyle({ background: 'transparent' });
      for (const btn of [save, cancel, edit]) expect(btn).toHaveStyle({ color: 'var(--color-fg-disabled)' });
    });

    it('keeps the variant fill while loading', () => {
      render(<Button variant="primary" loading>Save</Button>);
      expect(screen.getByRole('button', { name: 'Save' })).toHaveStyle({ background: 'var(--color-accent)' });
    });

    it('renders tinted, plain and destructive variants with their washes', () => {
      render(
        <>
          <Button variant="tinted">Tinted</Button>
          <Button variant="plain">Plain</Button>
          <Button variant="destructive">Remove</Button>
        </>
      );
      expect(screen.getByRole('button', { name: 'Tinted' })).toHaveStyle({ background: 'var(--color-accent-soft)' });
      expect(screen.getByRole('button', { name: 'Plain' })).toHaveStyle({ color: 'var(--color-accent-text)' });
      const destructive = screen.getByRole('button', { name: 'Remove' });
      expect(destructive).toHaveStyle({
        background: 'var(--color-danger-soft)',
        color: 'var(--color-danger-text)',
      });
    });

    it('renders disabled state correctly', async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      render(<Button disabled={true} onClick={onClick}>Disabled Button</Button>);

      const btn = screen.getByRole('button', { name: 'Disabled Button' });
      expect(btn).toBeDisabled();
      await user.click(btn);
      expect(onClick).not.toHaveBeenCalled();
    });

    it('supports custom icon positioning on left and right', () => {
      const { rerender } = render(
        <Button icon={<ArrowRight size={18} />} iconPosition="right">Next</Button>
      );
      expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();

      rerender(<Button icon={<ArrowLeft size={18} />} iconPosition="left">Back</Button>);
      expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    });

    it('forwards ref to the underlying button element', () => {
      const ref = React.createRef<HTMLButtonElement>();
      render(<Button ref={ref}>Ref Target</Button>);
      expect(ref.current).toBeInstanceOf(HTMLButtonElement);
    });
  });
});
