import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { Button as BaseButton } from '@base-ui/react/button';
import { UI, uiAttr } from './uiRegistry';

export type IconButtonTone = 'neutral' | 'accent' | 'danger';
export type IconButtonVariant = 'plain' | 'tinted' | 'filled' | 'glass';
export type IconButtonSize = 'sm' | 'md' | 'lg' | number;

/** Touch-compliant preset sizes in px. `sm` draws 32px and reaches 44px via `.icon-btn::after`. */
export const ICON_BUTTON_SIZES = {
  md: 44,
  lg: 56,
} as const;

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
  /** The icon, e.g. <Plus />. Sized by the kit IconProvider unless given a size. */
  icon: ReactNode;
  /** Spoken name; an icon alone has none. */
  label: string;
  variant?: IconButtonVariant;
  /** sm draws 32px with a 44px hit area; md is 44px; lg is 56px; or pass a custom pixel size. */
  size?: IconButtonSize;
  /** Color role. Filled defaults to accent, the others to neutral. */
  tone?: IconButtonTone;
  /** Optional glyph rotation in degrees (e.g. 45 to morph a plus into a close mark). */
  iconRotation?: number;
}

/**
 * The kit's circular icon button (controls.css `.icon-btn`).
 * Covers plain, tinted, filled, and frosted-glass roles across sizes and tones, with a 44px minimum hit area.
 */
export function IconButton({
  icon,
  label,
  variant = 'plain',
  size = 'md',
  tone,
  iconRotation,
  className = '',
  style,
  type = 'button',
  ...props
}: IconButtonProps) {
  const customSizeStyle: CSSProperties | undefined =
    typeof size === 'number'
      ? ({ '--ib-size': `${size}px`, ...style } as CSSProperties)
      : style;

  return (
    <BaseButton
      {...props}
      type={type}
      {...uiAttr(UI.iconButton, variant)}
      aria-label={label}
      data-variant={variant}
      data-fill={variant}
      data-size={typeof size === 'string' ? size : undefined}
      data-tone={tone ?? (variant === 'filled' ? 'accent' : 'neutral')}
      className={`icon-btn ${className}`.trim()}
      style={customSizeStyle}
    >
      {iconRotation !== undefined ? (
        <span
          className="icon-btn-glyph"
          style={{ transform: `rotate(${iconRotation}deg)` }}
        >
          {icon}
        </span>
      ) : (
        icon
      )}
    </BaseButton>
  );
}
