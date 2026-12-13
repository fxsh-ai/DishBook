/**
 * CloseButton.tsx: the one dismiss control for sheets and banners.
 * A 44px hit area around a small filled disc with the X, no border, so it never outweighs the actions beside it.
 */

import { X } from '../../icons';
import { IconButton } from './IconButton';

export interface CloseButtonProps {
  ariaLabel?: string;
  className?: string;
  onClick: () => void;
}

export function CloseButton({ ariaLabel = 'Close', className = '', onClick }: CloseButtonProps) {
  return (
    <IconButton
      variant="plain"
      tone="neutral"
      size="md"
      label={ariaLabel}
      className={`close-button ${className}`.trim()}
      onClick={onClick}
      icon={
        <span className="close-button-disc" aria-hidden="true">
          <X size={14} weight="bold" />
        </span>
      }
    />
  );
}
