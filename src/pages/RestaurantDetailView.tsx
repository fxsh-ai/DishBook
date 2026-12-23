import { useState } from 'react';
import { BackButton } from '../components/common/BackButton';
import { IconButton } from '../components/common/IconButton';
import { PressableCard } from '../components/common/PressableCard';
import { SectionHeader } from '../components/common/SectionHeader';
import { Badge } from '../components/display/Badge';
import { EmptyState } from '../components/display/EmptyState';
import type { EnrichedRestaurantPatch } from '../domain/api';
import { formatShortDate, getRatingDefinition, type Dish, type RestaurantWithDishes } from '../domain/types';
import { parseEaterEntries } from '../domain/family';
import { ForkKnife, MapPin, PencilSimple } from '../icons';
import { EditDishDrawer } from './EditDishDrawer';
import { EditRestaurantDrawer } from './EditRestaurantDrawer';
import { ExternalRatingsRow } from './ExternalRatingsRow';
import type { BackgroundUpdateDishJob, BackgroundUpdateRestaurantJob } from './useBackgroundSaves';

export interface RestaurantDetailViewProps {
  restaurant: RestaurantWithDishes;
  onBack: () => void;
  onDataChanged: () => void;
  onRestaurantDeleted: () => void;
  onEnqueueDishUpdate?: (job: BackgroundUpdateDishJob) => void;
  onEnqueueDishDelete?: (restaurantId: string, dishId: string) => void;
  onEnqueueRestaurantUpdate?: (job: BackgroundUpdateRestaurantJob) => void;
  onEnqueueRestaurantDelete?: (restaurantId: string) => void;
  onPlaceEnriched?: (patch: EnrichedRestaurantPatch) => void;
  isOnline?: boolean;
}

export function RestaurantDetailView({
  restaurant,
  onBack,
  onDataChanged,
  onRestaurantDeleted,
  onEnqueueDishUpdate,
  onEnqueueDishDelete,
  onEnqueueRestaurantUpdate,
  onEnqueueRestaurantDelete,
  onPlaceEnriched,
  isOnline = true,
}: RestaurantDetailViewProps) {
  const [editingDish, setEditingDish] = useState<Dish | null>(null);
  const [editPlaceOpen, setEditPlaceOpen] = useState(false);

  const winners = restaurant.dishes.filter((d) => d.rating !== null && d.rating >= 4);
  const others = restaurant.dishes.filter((d) => d.rating !== null && d.rating <= 3);
  const unrated = restaurant.dishes.filter((d) => d.rating === null);

  function renderDishRow(dish: Dish) {
    const def = dish.rating !== null ? getRatingDefinition(dish.rating) : null;
    const eaters = parseEaterEntries(dish.loggedBy);
    return (
      <PressableCard key={dish.id} className="dl-detail-dish-card" onClick={() => setEditingDish(dish)}>
        <div className="dl-detail-dish-photo">
          {dish.photoUrl ? (
            <img src={dish.photoUrl} alt={dish.name || 'Dish photo'} loading="lazy" decoding="async" />
          ) : (
            <ForkKnife size={24} aria-hidden="true" />
          )}
        </div>
        <div className="dl-detail-dish-info">
          <div className="dl-detail-dish-head">
            <span className="dl-dish-name">{dish.name || 'Photo'}</span>
            {def && (
              <Badge tone={def.tone} variant="soft">
                {dish.rating}/5
              </Badge>
            )}
          </div>
          {dish.notes && <p className="dl-detail-dish-notes">{dish.notes}</p>}
          <div className="dl-detail-dish-meta">
            <span className="dl-dish-sub">{formatShortDate(dish.eatenAt)}</span>
            {eaters.map((entry) => {
              const entryTone = entry.rating !== null ? getRatingDefinition(entry.rating).tone : 'neutral';
              return (
                <Badge key={entry.name} tone={entryTone} variant="soft" className="dl-eater-pill">
                  {entry.rating !== null ? `${entry.name} ${entry.rating}` : entry.name}
                </Badge>
              );
            })}
          </div>
        </div>
      </PressableCard>
    );
  }

  return (
    <div className="dl-page dl-detail-page">
      <div className="dl-topbar">
        <div className="dl-row-inline">
          <BackButton onClick={onBack} ariaLabel="Back to restaurants" />
          <div className="dl-restaurant-info">
            <h1 className="dl-brand-title">{restaurant.name}</h1>
            <div className="dl-restaurant-meta">
              <Badge tone="neutral" icon={<MapPin size={12} />}>
                {restaurant.area}
              </Badge>
              {restaurant.avgRating !== null && <span>Avg {restaurant.avgRating}</span>}
            </div>
          </div>
        </div>

        <IconButton
          icon={<PencilSimple size={20} />}
          label="Edit restaurant"
          variant="tinted"
          onClick={() => setEditPlaceOpen(true)}
        />
      </div>

      {restaurant.address && <span className="dl-dish-sub">{restaurant.address}</span>}

      <ExternalRatingsRow
        restaurant={restaurant}
        mode="detail"
        isOnline={isOnline}
        onEnriched={onPlaceEnriched}
      />

      {restaurant.dishes.length === 0 ? (
        <EmptyState
          icon={<ForkKnife size={28} />}
          title="No dishes logged yet"
          body="Snap a photo and tap 1 to 5 the next time you eat here."
        />
      ) : (
        <>
          {winners.length > 0 && (
            <>
              <SectionHeader>Order again ({winners.length})</SectionHeader>
              <div className="dl-detail-dish-list">{winners.map(renderDishRow)}</div>
            </>
          )}

          {others.length > 0 && (
            <>
              <SectionHeader>Okay or skip ({others.length})</SectionHeader>
              <div className="dl-detail-dish-list">{others.map(renderDishRow)}</div>
            </>
          )}

          {unrated.length > 0 && (
            <>
              <SectionHeader>Photos &amp; notes ({unrated.length})</SectionHeader>
              <div className="dl-detail-dish-list">{unrated.map(renderDishRow)}</div>
            </>
          )}
        </>
      )}

      <EditDishDrawer
        dish={editingDish}
        restaurantName={restaurant.name}
        open={editingDish !== null}
        onOpenChange={(next) => {
          if (!next) setEditingDish(null);
        }}
        onUpdated={onDataChanged}
        onEnqueueUpdate={onEnqueueDishUpdate}
        onEnqueueDelete={onEnqueueDishDelete}
      />

      <EditRestaurantDrawer
        restaurant={restaurant}
        dishCount={restaurant.dishes.length}
        open={editPlaceOpen}
        onOpenChange={setEditPlaceOpen}
        onUpdated={onDataChanged}
        onDeleted={onRestaurantDeleted}
        onEnqueueUpdate={onEnqueueRestaurantUpdate}
        onEnqueueDelete={onEnqueueRestaurantDelete}
      />
    </div>
  );
}
