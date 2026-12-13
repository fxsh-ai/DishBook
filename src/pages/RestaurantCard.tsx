import { PressableCard } from '../components/common/PressableCard';
import { Badge } from '../components/display/Badge';
import { formatDriveEstimate, formatShortDate, getRatingDefinition, type RestaurantWithDishes } from '../domain/types';

const PHOTO_STRIP_MAX = 5;
const DISH_PILLS_MAX = 3;

export interface RestaurantCardProps {
  place: RestaurantWithDishes;
  distanceMeters: number | null;
  onOpen: (id: string) => void;
}

export function RestaurantCard({ place, distanceMeters, onOpen }: RestaurantCardProps) {
  const topDef = place.topRating ? getRatingDefinition(place.topRating) : null;
  const photoDishes = place.dishes.flatMap((d) => (d.photoUrl ? [{ ...d, photoUrl: d.photoUrl }] : [])).slice(0, PHOTO_STRIP_MAX);
  const when =
    distanceMeters !== null ? formatDriveEstimate(distanceMeters) : place.lastEatenAt ? formatShortDate(place.lastEatenAt) : null;

  return (
    <PressableCard className="dl-restaurant-card" onClick={() => onOpen(place.id)}>
      <div className="dl-restaurant-head">
        <div className="dl-restaurant-info">
          <h2 className="dl-restaurant-name">{place.name}</h2>
          <div className="dl-restaurant-meta">
            <span>{place.area}</span>
            {when && (
              <>
                <span aria-hidden="true">·</span>
                <span>{when}</span>
              </>
            )}
          </div>
        </div>
        {topDef && (
          <Badge tone={topDef.tone} variant="soft">
            {place.topRating}/5
          </Badge>
        )}
      </div>

      {photoDishes.length > 0 && (
        <div className="dl-photo-strip">
          {photoDishes.map((dish) => (
            <div key={dish.id} className="dl-photo-thumb">
              <img src={dish.photoUrl} alt={dish.name || 'Dish photo'} loading="lazy" />
              <span className="dl-thumb-rating">
                <Badge tone={getRatingDefinition(dish.rating).tone} variant="soft">
                  {dish.rating}
                </Badge>
              </span>
            </div>
          ))}
        </div>
      )}

      {place.dishes.length > 0 && (
        <div className="dl-dish-pills">
          {place.dishes.slice(0, DISH_PILLS_MAX).map((dish) => (
            <Badge key={dish.id} tone={getRatingDefinition(dish.rating).tone} variant="soft">
              {dish.rating} · {dish.name || 'Unnamed dish'}
            </Badge>
          ))}
        </div>
      )}
    </PressableCard>
  );
}
