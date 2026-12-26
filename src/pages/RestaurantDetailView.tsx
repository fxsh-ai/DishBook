import { useMemo, useState } from 'react';
import { BackButton } from '../components/common/BackButton';
import { Button } from '../components/common/Button';
import { IconButton } from '../components/common/IconButton';
import { PressableCard } from '../components/common/PressableCard';
import { SectionHeader } from '../components/common/SectionHeader';
import { Badge } from '../components/display/Badge';
import { EmptyState } from '../components/display/EmptyState';
import { Collapsible, CollapsibleRoot } from '../components/navigation/Collapsible';
import type { EnrichedRestaurantPatch } from '../domain/api';
import type { SelectedRestaurantTarget } from '../domain/placeSuggestions';
import {
  formatShortDate,
  getRatingDefinition,
  isUnplacedRestaurant,
  type Dish,
  type RestaurantWithDishes,
} from '../domain/types';
import {
  buildEaterDisplayBadges,
  formatDisplayRating,
  getDishDisplayRating,
} from '../domain/family';
import { ForkKnife, MapPin, PencilSimple } from '../icons';
import { EditDishDrawer } from './EditDishDrawer';
import { EditRestaurantDrawer } from './EditRestaurantDrawer';
import { ExternalRatingsRow } from './ExternalRatingsRow';
import { PlacePickerSection } from './PlacePickerSection';
import type { BackgroundUpdateDishJob, BackgroundUpdateRestaurantJob } from './useBackgroundSaves';

const LAST_ASSIGNED_PLACE_KEY = 'dishbook.lastAssignedPlace';

function loadLastAssignedPlace(): SelectedRestaurantTarget | null {
  try {
    const raw = window.sessionStorage.getItem(LAST_ASSIGNED_PLACE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || typeof (parsed as SelectedRestaurantTarget).name !== 'string') {
      return null;
    }
    return parsed as SelectedRestaurantTarget;
  } catch {
    return null;
  }
}

function saveLastAssignedPlace(target: SelectedRestaurantTarget) {
  try {
    window.sessionStorage.setItem(LAST_ASSIGNED_PLACE_KEY, JSON.stringify(target));
  } catch {
    // Ignore storage errors in private browsing.
  }
}

export interface RestaurantDetailViewProps {
  restaurant: RestaurantWithDishes;
  restaurants?: RestaurantWithDishes[];
  userCoords?: { lat: number; lng: number } | null;
  onBack: () => void;
  onDataChanged: () => void;
  onRestaurantDeleted: () => void;
  onEnqueueDishUpdate?: (job: BackgroundUpdateDishJob) => { tempTargetRestaurantId: string | null } | void;
  onEnqueueDishDelete?: (restaurantId: string, dishId: string) => void;
  onEnqueueRestaurantUpdate?: (job: BackgroundUpdateRestaurantJob) => void;
  onEnqueueRestaurantDelete?: (restaurantId: string) => void;
  onPlaceEnriched?: (patch: EnrichedRestaurantPatch) => void;
  isOnline?: boolean;
}

export function RestaurantDetailView({
  restaurant,
  restaurants = [],
  userCoords = null,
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
  const [assignAllOpen, setAssignAllOpen] = useState(false);
  const [assignAllQuery, setAssignAllQuery] = useState('');
  const [lastAssignedPlace, setLastAssignedPlace] = useState<SelectedRestaurantTarget | null>(loadLastAssignedPlace);

  const unplaced = isUnplacedRestaurant(restaurant);
  const dishRatings = useMemo(
    () => new Map(restaurant.dishes.map((d) => [d.id, getDishDisplayRating(d)])),
    [restaurant.dishes],
  );
  const winners = restaurant.dishes.filter((d) => {
    const score = dishRatings.get(d.id) ?? null;
    return score !== null && score >= 4;
  });
  const others = restaurant.dishes.filter((d) => {
    const score = dishRatings.get(d.id) ?? null;
    return score !== null && score < 4;
  });
  const unrated = restaurant.dishes.filter((d) => (dishRatings.get(d.id) ?? null) === null);
  const displayAvgRating = useMemo(() => {
    let sum = 0;
    let count = 0;
    for (const score of dishRatings.values()) {
      if (score !== null) {
        sum += score;
        count += 1;
      }
    }
    if (count === 0) return null;
    return Math.round((sum / count) * 10) / 10;
  }, [dishRatings]);

  // If the remembered place was just created under a temp ID and has since synced, upgrade it to its real restaurant record.
  const resolvedRecentPlace = useMemo<SelectedRestaurantTarget | null>(() => {
    if (!lastAssignedPlace) return null;
    const byId = lastAssignedPlace.id ? restaurants.find((r) => r.id === lastAssignedPlace.id) : null;
    if (byId) {
      return {
        id: byId.id,
        name: byId.name,
        area: byId.area,
        address: byId.address,
        lat: byId.lat,
        lng: byId.lng,
        externalPlaceId: byId.externalPlaceId,
      };
    }
    const targetName = lastAssignedPlace.name.trim().toLowerCase();
    const targetArea = lastAssignedPlace.area.trim().toLowerCase();
    const byName = restaurants.find(
      (r) => r.name.trim().toLowerCase() === targetName && r.area.trim().toLowerCase() === targetArea,
    );
    if (byName) {
      return {
        id: byName.id,
        name: byName.name,
        area: byName.area,
        address: byName.address,
        lat: byName.lat,
        lng: byName.lng,
        externalPlaceId: byName.externalPlaceId,
      };
    }
    return lastAssignedPlace;
  }, [lastAssignedPlace, restaurants]);

  function handlePlaceAssigned(target: SelectedRestaurantTarget) {
    setLastAssignedPlace(target);
    saveLastAssignedPlace(target);
  }

  const editingIdx = editingDish ? restaurant.dishes.findIndex((d) => d.id === editingDish.id) : -1;
  const nextUnplacedDish = useMemo<Dish | null>(() => {
    if (!unplaced || !editingDish || restaurant.dishes.length <= 1) return null;
    if (editingIdx === -1) return restaurant.dishes[0] ?? null;
    return restaurant.dishes[(editingIdx + 1) % restaurant.dishes.length] ?? null;
  }, [editingDish, editingIdx, restaurant.dishes, unplaced]);

  function handleAssignAll(target: SelectedRestaurantTarget) {
    if (!onEnqueueDishUpdate) return;
    let sharedRestaurantId = target.id;
    for (const dish of restaurant.dishes) {
      const queued = onEnqueueDishUpdate({
        dishId: dish.id,
        restaurantId: dish.restaurantId,
        payload: sharedRestaurantId
          ? { restaurantId: sharedRestaurantId }
          : {
              restaurantName: target.name,
              restaurantArea: target.area,
              restaurantAddress: target.address,
              lat: target.lat,
              lng: target.lng,
              externalPlaceId: target.externalPlaceId,
            },
        photoPromise: null,
      });
      if (!sharedRestaurantId && queued?.tempTargetRestaurantId) {
        sharedRestaurantId = queued.tempTargetRestaurantId;
      }
    }
    handlePlaceAssigned(sharedRestaurantId && !target.id ? { ...target, id: sharedRestaurantId } : target);
    setAssignAllOpen(false);
    setAssignAllQuery('');
    onBack();
  }

  function renderDishRow(dish: Dish) {
    const displayRating = dishRatings.get(dish.id) ?? null;
    const def = displayRating !== null ? getRatingDefinition(displayRating) : null;
    const eaterBadges = buildEaterDisplayBadges(dish.loggedBy);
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
            {def && displayRating !== null ? (
              <Badge tone={def.tone} variant="soft">
                {formatDisplayRating(displayRating)}/5
              </Badge>
            ) : unplaced ? (
              <Badge tone="accent" variant="soft">
                Set place
              </Badge>
            ) : null}
          </div>
          {dish.notes && <p className="dl-detail-dish-notes">{dish.notes}</p>}
          <div className="dl-detail-dish-meta">
            <span className="dl-dish-sub">{formatShortDate(dish.eatenAt)}</span>
            {eaterBadges.map((badge) => {
              const entryTone = badge.rating !== null ? getRatingDefinition(badge.rating).tone : 'neutral';
              return (
                <Badge key={badge.key} tone={entryTone} variant="soft" className="dl-eater-pill">
                  {badge.label}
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
              <Badge tone={unplaced ? 'accent' : 'neutral'} icon={<MapPin size={12} />}>
                {unplaced ? `${restaurant.dishes.length} waiting` : restaurant.area}
              </Badge>
              {!unplaced && displayAvgRating !== null && <span>Avg {formatDisplayRating(displayAvgRating)}</span>}
            </div>
          </div>
        </div>

        {!unplaced && (
          <IconButton
            icon={<PencilSimple size={20} />}
            label="Edit restaurant"
            variant="tinted"
            onClick={() => setEditPlaceOpen(true)}
          />
        )}
      </div>

      {unplaced && (
        <div className="dl-unplaced-controls">
          <p className="dl-dish-sub">Tap a photo to add it to a restaurant.</p>
          {restaurant.dishes.length > 1 && onEnqueueDishUpdate && (
            <>
              <Button
                variant="secondary"
                size="sm"
                icon={<MapPin size={16} />}
                onClick={() => setAssignAllOpen((v) => !v)}
              >
                {assignAllOpen ? 'Cancel' : `Move all ${restaurant.dishes.length} to one place`}
              </Button>
              <CollapsibleRoot open={assignAllOpen}>
                <Collapsible>
                  <div className="dl-unplaced-bulk-picker">
                    <PlacePickerSection
                      active={assignAllOpen}
                      query={assignAllQuery}
                      onQueryChange={setAssignAllQuery}
                      restaurants={restaurants}
                      initialCoords={userCoords}
                      recentPlace={resolvedRecentPlace}
                      autoPick={false}
                      isOnline={isOnline}
                      searchLabel="Move all to restaurant"
                      onSelect={handleAssignAll}
                    />
                  </div>
                </Collapsible>
              </CollapsibleRoot>
            </>
          )}
        </div>
      )}

      {!unplaced && restaurant.address && <span className="dl-dish-sub">{restaurant.address}</span>}

      {!unplaced && (
        <ExternalRatingsRow
          restaurant={restaurant}
          mode="detail"
          isOnline={isOnline}
          onEnriched={onPlaceEnriched}
        />
      )}

      {restaurant.dishes.length === 0 ? (
        <EmptyState
          icon={<ForkKnife size={28} />}
          title={unplaced ? 'All photos placed' : 'No dishes logged yet'}
          body={
            unplaced
              ? 'Every photo now has a restaurant.'
              : 'Snap a photo and tap 1 to 5 the next time you eat here.'
          }
        />
      ) : unplaced ? (
        <div className="dl-detail-dish-list">{restaurant.dishes.map(renderDishRow)}</div>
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
        restaurant={restaurant}
        restaurants={restaurants}
        userCoords={userCoords}
        recentPlace={unplaced ? resolvedRecentPlace : null}
        queueProgress={
          unplaced && restaurant.dishes.length > 1 && editingIdx >= 0
            ? { current: editingIdx + 1, total: restaurant.dishes.length }
            : null
        }
        hasNextDish={unplaced && nextUnplacedDish !== null}
        onAdvanceNext={
          unplaced && nextUnplacedDish
            ? () => setEditingDish(nextUnplacedDish)
            : undefined
        }
        onPlaceAssigned={unplaced ? handlePlaceAssigned : undefined}
        isOnline={isOnline}
        open={editingDish !== null}
        onOpenChange={(next) => {
          if (!next) setEditingDish(null);
        }}
        onUpdated={onDataChanged}
        onEnqueueUpdate={onEnqueueDishUpdate}
        onEnqueueDelete={onEnqueueDishDelete}
      />

      {!unplaced && (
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
      )}
    </div>
  );
}

