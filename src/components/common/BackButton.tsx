import { CaretLeft } from '../../icons';
import { UI, uiAttr } from './uiRegistry';

export interface BackButtonProps {
  onClick: () => void;
  /** Accessible name; says where the button goes ("Back to all items"). */
  ariaLabel?: string;
  className?: string;
  id?: string;
  'data-testid'?: string;
}

/** The one back control: a plain 44x44 chevron with no fill. Press feedback comes from core/press.css. */
export function BackButton({ onClick, ariaLabel = 'Back', className = '', id, 'data-testid': testId }: BackButtonProps) {
  return (
    <button
      type="button"
      id={id}
      {...uiAttr(UI.backButton)}
      className={`back-button ${className}`.trim()}
      aria-label={ariaLabel}
      data-testid={testId}
      onClick={onClick}
    >
      <CaretLeft size={22} weight="bold" aria-hidden="true" />
    </button>
  );
}
