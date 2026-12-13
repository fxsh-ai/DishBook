/**
 * ListGroup.tsx — iOS-style grouped rows: ONE glass card holds the rows, with hairline dividers between them.
 *
 * Rows are flat PressableCards (no fill, blur or outline of their own), so the group's single surface shows
 * through and nothing nests blur on blur. Each row can lead with a filled icon tile (accent, or the row's tone);
 * separators start past the tile, as in iOS Settings. A row with a Switch passes it as `end` and no `onClick`.
 */
import type { ReactNode } from 'react';
import { CaretRight, Check } from '../../icons';
import { AnimatePresence, motion } from 'motion/react';
import { MotionContainer, presenceMotion } from './Presence';
import { GlassCard } from './GlassCard';
import { PressableCard } from './PressableCard';

const ROW_PADDING = 'var(--list-row-py, 8px) 16px';

/** A 30px filled tile; fill and glyph color come from the row's tone (controls.css --list-chip-*). */
const CHIP_STYLE = {
  width: '30px',
  height: '30px',
  minWidth: '30px',
  minHeight: '30px',
  background: 'var(--list-chip-bg)',
  color: 'var(--list-chip-fg)',
} as const;
/** iOS Settings tile corner (about a quarter of the tile); the radius tokens stop at control scale. */
const CHIP_RADIUS_PX = 8;

export function ListGroup({ children, className = '', testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <GlassCard solid className={`list-group ${className}`.trim()} data-testid={testId}>
      {children}
    </GlassCard>
  );
}

export type ListRowIconTone = 'accent' | 'success' | 'warning' | 'danger' | 'neutral';

export interface ListRowProps {
  title: string;
  meta?: string;
  /** Icon element for the leading squircle chip. */
  icon?: ReactNode;
  /** Semantic color tone for the leading icon tile (defaults to accent). */
  iconTone?: ListRowIconTone;
  /** Custom content for the leading chip (e.g. a date) in place of an icon. */
  lead?: ReactNode;
  /** Extra class on the row, e.g. a muted placeholder row. */
  className?: string;
  /** Trailing content; a chevron by default for tappable rows. */
  end?: ReactNode;
  /** Current value shown in secondary text before the chevron (e.g. "Automatic"). */
  value?: string;
  tone?: 'danger' | 'accent';
  onClick?: () => void;
  disabled?: boolean;
  testId?: string;
  /** Extra content under the title block, e.g. a control. */
  children?: ReactNode;
  wrap?: boolean;
  /** Makes a tappable row a checkbox (default) or toggle button, named by its title. */
  checked?: boolean;
  /** Accessibility semantics when `checked` is set: 'checkbox' (default) or 'pressed' (aria-pressed button). */
  toggleSemantics?: 'checkbox' | 'pressed';
}

function trailing(onClick: unknown, end: ReactNode, checked: boolean | undefined): ReactNode {
  if (end) return end;
  if (!onClick) return null;
  // A checked row is a choice in a list: a checkmark marks the chosen one; a plain row drills in.
  if (checked !== undefined) {
    return (
      <AnimatePresence initial={false}>
        {checked ? (
          <motion.span key="check" {...presenceMotion('leaf')} className="list-row-check">
            <Check size={18} weight="bold" aria-hidden="true" />
          </motion.span>
        ) : null}
      </AnimatePresence>
    );
  }
  return <CaretRight size={14} weight="bold" aria-hidden="true" />;
}

export function ListRow({ title, meta, icon, iconTone, lead, end, value, tone, onClick, disabled, testId, children, wrap, checked, toggleSemantics = 'checkbox', className: extraClass }: ListRowProps) {
  // A destructive row is an action, not a destination: a centered red label with no tile or chevron, as in iOS.
  const destructive = tone === 'danger';
  const tileClass = iconTone ? ` list-row--tile-${iconTone}` : '';
  const className = `list-row${tone ? ` list-row--${tone}` : ''}${tileClass}${wrap ? ' list-row--wrap' : ''}${extraClass ? ` ${extraClass}` : ''}`;
  const body = (
    <>
      <AnimatePresence initial={false}>
        {(icon || lead) && !destructive ? (
          <MotionContainer
            key="chip"
            {...presenceMotion('glass')}
            variant="iconBox"
            blur="none"
            radiusToken="var(--r-control)"
            radiusPx={CHIP_RADIUS_PX}
            showBorder={false}
            style={CHIP_STYLE}
            className="list-row-chip"
            aria-hidden="true"
          >
            {lead ?? icon}
          </MotionContainer>
        ) : null}
      </AnimatePresence>
      <span className="list-row-main">
        <span className="list-row-title">{title}</span>
        {meta ? <span className="list-row-meta">{meta}</span> : null}
      </span>
      {children}
      {!destructive && (value || onClick || end) ? (
        <span className="list-row-end">
          {value ? <span className="list-row-value">{value}</span> : null}
          {trailing(onClick, end, checked)}
        </span>
      ) : null}
    </>
  );
  if (!onClick) {
    return (
      <GlassCard flat padding={ROW_PADDING} className={className} data-testid={testId}>
        {body}
      </GlassCard>
    );
  }
  return (
    <PressableCard
      flat
      padding={ROW_PADDING}
      className={className}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      {...(checked === undefined
        ? {}
        : toggleSemantics === 'pressed'
          ? { 'aria-pressed': checked, 'aria-label': title }
          : { role: 'checkbox', 'aria-checked': checked, 'aria-label': title })}
    >
      {body}
    </PressableCard>
  );
}
