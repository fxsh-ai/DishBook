import { Button } from '../components/common/Button';
import { RATING_DEFINITIONS } from '../domain/types';

export interface RatingPickerProps {
  value: number | null;
  onChange: (rating: 1 | 2 | 3 | 4 | 5 | null) => void;
  disabled?: boolean;
}

export function RatingPicker({ value, onChange, disabled = false }: RatingPickerProps) {
  return (
    <div className="dl-rating-row" role="group" aria-label="Dish rating from 1 to 5">
      {RATING_DEFINITIONS.map((def) => {
        const isSelected = value === def.value;
        return (
          <Button
            key={def.value}
            type="button"
            variant={isSelected ? 'primary' : 'secondary'}
            size="sm"
            disabled={disabled}
            selected={isSelected}
            aria-pressed={isSelected}
            aria-label={`Rate ${def.value} out of 5`}
            className="dl-rating-btn"
            onClick={() => onChange(isSelected ? null : def.value)}
          >
            <span className="dl-rating-num">{def.value}</span>
          </Button>
        );
      })}
    </div>
  );
}
