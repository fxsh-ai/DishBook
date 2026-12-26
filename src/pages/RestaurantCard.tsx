import { memo, useRef } from 'react';
import { GlassCard } from '../components/common/GlassCard';
import { PressableCard } from '../components/common/PressableCard';
import { Badge } from '../components/display/Badge';
import { formatDisplayRating, getDishDisplayRating } from '../domain/family';
import { formatDriveEstimate, formatShortDate, getRatingDefinition, type RestaurantWithDishes } from '../domain/types';
import { ExternalRatingsRow } from './ExternalRatingsRow';

const DISH_PILLS_MAX = 3;
const STRIP_DRAG_PX = 6;
const STRIP_SCROLL_COOLDOWN_MS = 350;

export interface RestaurantCardProps {
  place: RestaurantWithDishes;
  distanceMeters: number | null;
  eager?: boolean;
  onOpen: (id: string) => void;
}

export const RestaurantCard = memo(function RestaurantCard({
  place,
  distanceMeters,
  eager = false,
  onOpen,
}: RestaurantCardProps) {
  const dishScores = place.dishes.map((d) => ({ dish: d, score: getDishDisplayRating(d) }));
  const computedTop = dishScores.reduce<number | null>(
    (best, item) => (item.score !== null && (best === null || item.score > best) ? item.score : best),
    null,
  );
  const topRating = computedTop ?? place.topRating;
  const topDef = topRating !== null ? getRatingDefinition(topRating) : null;
  const photoDishes = dishScores.flatMap(({ dish, score }) =>
    dish.photoUrl ? [{ ...dish, photoUrl: dish.photoUrl, displayRating: score }] : [],
  );
  const when =
    distanceMeters !== null ? formatDriveEstimate(distanceMeters) : place.lastEatenAt ? formatShortDate(place.lastEatenAt) : null;
  const stripStart = useRef<{ x: number; y: number } | null>(null);
  const stripDragged = useRef(false);
  const lastStripScrollAt = useRef(0);

  return (
    <GlassCard as="article" solid className="pressable-card dl-restaurant-card">
      <PressableCard
        flat
        className="dl-restaurant-card-trigger"
        style={{ position: 'absolute', inset: 0 }}
        aria-label={place.name}
        onClick={() => onOpen(place.id)}
      />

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
          <ExternalRatingsRow restaurant={place} mode="compact" />
        </div>
        {topDef && topRating !== null && (
          <Badge tone={topDef.tone} variant="soft">
            {formatDisplayRating(topRating)}/5
          </Badge>
        )}
      </div>

      {photoDishes.length > 0 && (
        <div
          className="dl-photo-strip"
          onPointerDown={(e) => {
            stripDragged.current = false;
            stripStart.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            const s = stripStart.current;
            if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > STRIP_DRAG_PX) {
              stripDragged.current = true;
            }
          }}
          onPointerCancel={() => {
            stripStart.current = null;
            stripDragged.current = true;
          }}
          onScroll={() => {
            stripDragged.current = true;
            lastStripScrollAt.current = performance.now();
          }}
          onPointerUp={(e) => {
            const s = stripStart.current;
            stripStart.current = null;
            if (!s || e.button > 0) return;
            const moved = Math.hypot(e.clientX - s.x, e.clientY - s.y) > STRIP_DRAG_PX;
            if (moved || stripDragged.current || performance.now() - lastStripScrollAt.current < STRIP_SCROLL_COOLDOWN_MS) {
              return;
            }
            onOpen(place.id);
          }}
        >
          {photoDishes.map((dish) => (
            <div key={dish.id} className="dl-photo-thumb">
              <img
                src={dish.photoUrl}
                alt={dish.name || 'Dish photo'}
                loading={eager ? 'eager' : 'lazy'}
                decoding="async"
                draggable={false}
              />
              {dish.displayRating !== null && (
                <span className="dl-thumb-rating">
                  <Badge tone={getRatingDefinition(dish.displayRating).tone} variant="soft">
                    {formatDisplayRating(dish.displayRating)}
                  </Badge>
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {dishScores.some(({ dish, score }) => score !== null || dish.name.trim().length > 0) && (
        <div className="dl-dish-pills">
          {dishScores
            .filter(({ dish, score }) => score !== null || dish.name.trim().length > 0)
            .slice(0, DISH_PILLS_MAX)
            .map(({ dish, score }) => (
              <Badge
                key={dish.id}
                tone={score !== null ? getRatingDefinition(score).tone : 'neutral'}
                variant="soft"
              >
                {score !== null ? `${formatDisplayRating(score)} · ` : ''}
                {dish.name || 'Unnamed dish'}
              </Badge>
            ))}
        </div>
      )}
    </GlassCard>
  );
});
