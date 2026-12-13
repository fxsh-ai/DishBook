import { useId } from 'react';

/** The glint fades out over this many px down the sides, and never over more than this share of the height. */
const GLINT_FADE_PX = 24;
const GLINT_MAX_SHARE = 0.5;

/**
 * The glass's top glint, drawn on the same squircle path as the border and fading down the sides, so it rounds the
 * corners with the shape instead of stopping where a straight inset line would be clipped. Lives inside the
 * border's svg.
 */
export function SuperellipseGlint({ path, height, strokeWidth }: { path: string; height: number; strokeWidth: number }) {
  const id = `glint-${useId().replace(/:/g, '')}`;
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.16" />
          <stop data-testid="superellipse-glint-fade-end" offset={String(Math.min(GLINT_MAX_SHARE, GLINT_FADE_PX / height))} stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path data-testid="superellipse-glint-path" className="superellipse-glint" d={path} fill="none" stroke={`url(#${id})`} strokeWidth={strokeWidth} />
    </>
  );
}
