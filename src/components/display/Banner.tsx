/**
 * Banner: an inline callout that stays until the reader acts, unlike a toast. Danger banners are
 * announced as alerts; the rest are read in place. `action` takes a trailing control: a CloseButton
 * to dismiss (the caller owns removal; wrap the banner in Presence for the exit) or a small Button.
 */
import type { ReactNode } from 'react';
import { CheckCircle, Info, Warning, WarningCircle, iconSizes } from '../../icons';

export type BannerTone = 'accent' | 'success' | 'warning' | 'danger';

export interface BannerProps {
  children: ReactNode;
  tone?: BannerTone;
  title?: string;
  /** Replaces the tone's default icon. */
  icon?: ReactNode;
  /** Trailing control, such as <CloseButton ariaLabel="Dismiss" onClick={...} />. */
  action?: ReactNode;
  className?: string;
}

const TONE_ICON: Record<BannerTone, ReactNode> = {
  accent: <Info size={iconSizes.md} weight="fill" />,
  success: <CheckCircle size={iconSizes.md} weight="fill" />,
  warning: <Warning size={iconSizes.md} weight="fill" />,
  danger: <WarningCircle size={iconSizes.md} weight="fill" />,
};

export function Banner({ children, tone = 'accent', title, icon, action, className = '' }: BannerProps) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : undefined}
      className={`kit-banner shape-squircle--tile ${className}`.trim()}
      data-tone={tone}
    >
      <span className="kit-banner__icon" aria-hidden="true">{icon ?? TONE_ICON[tone]}</span>
      <div className="kit-banner__text">
        {title ? <p className="kit-banner__title">{title}</p> : null}
        <div className="kit-banner__body">{children}</div>
      </div>
      {action}
    </div>
  );
}
