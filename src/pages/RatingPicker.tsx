import { Button } from '../components/common/Button';
import { getRatingDefinition, RATING_DEFINITIONS } from '../domain/types';

export interface RatingPickerProps {
  value: number | null;
  onChange: (rating: 1 | 2 | 3 | 4 | 5) => void;
  disabled?: boolean;
}

export function RatingPicker({ value, onChange, disabled = false }: RatingPickerProps) {
  const selected = value ? getRatingDefinition(value) : null;

  return (
    <div className="dl-rating-block" role="group" aria-label="Dish rating from 1 to 5">
      <div className="dl-rating-row">
        {RATING_DEFINITIONS.map((def) => {
          const isSelected = value === def.value;
          const variant = isSelected
            ? def.value <= 2
              ? 'danger'
              : 'primary'
            : 'secondary';

          return (
            <Button
              key={def.value}
              type="button"
              variant={variant}
              size="sm"
              disabled={disabled}
              selected={isSelected}
              aria-pressed={isSelected}
              aria-label={def.detailLabel}
              className="dl-rating-btn"
              onClick={() => onChange(def.value)}
            >
              <span className="dl-rating-btn-inner">
                <span className="dl-rating-num">{def.value}</span>
                <span className="dl-rating-short">{def.shortLabel}</span>
              </span>
            </Button>
          );
        })}
      </div>
      <div className="dl-rating-hint" aria-live="polite">
        {selected ? selected.detailLabel : 'Tap a rating: 5 get again, 1 inedible'}
      </div>
    </div>
  );
}
