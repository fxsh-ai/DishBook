import { useState } from 'react';
import { BackButton } from '../components/common/BackButton';
import { Button } from '../components/common/Button';
import { IconButton } from '../components/common/IconButton';
import { PressableCard } from '../components/common/PressableCard';
import { SectionHeader } from '../components/common/SectionHeader';
import { Badge } from '../components/display/Badge';
import { EmptyState } from '../components/display/EmptyState';
import {
  formatShortDate,
  getRatingDefinition,
  type Dish,
  type Restaurant,
  type RestaurantWithDishes,
} from '../domain/types';
import { ForkKnife, MapPin, PencilSimple, Plus } from '../icons';
import { EditDishDrawer } from './EditDishDrawer';
import { EditRestaurantDialog } from './EditRestaurantDialog';

export interface RestaurantDetailViewProps {
  restaurant: RestaurantWithDishes;
  onBack: () => void;
  onAddDishHere: (restaurant: RestaurantWithDishes) => void;
  onDataChanged: () => void;
  onRestaurantDeleted: () => void;
}

export function RestaurantDetailView({
  restaurant,
  onBack,
  onAddDishHere,
  onDataChanged,
  onRestaurantDeleted,
}: RestaurantDetailViewProps) {
  const [editingDish, setEditingDish] = useState<Dish | null>(null);
  const [editPlaceOpen, setEditPlaceOpen] = useState(false);

  const winners = restaurant.dishes.filter((d) => d.rating >= 4);
  const others = restaurant.dishes.filter((d) => d.rating <= 3);

  function renderDishRow(dish: Dish) {
    const def = getRatingDefinition(dish.rating);
    return (
      <PressableCard
        key={dish.id}
        className="dl-detail-dish-card"
        onClick={() => setEditingDish(dish)}
      >
        <div className="dl-detail-dish-photo">
          {dish.photoUrl ? (
            <img src={dish.photoUrl} alt={dish.name || 'Dish photo'} loading="lazy" />
          ) : (
            <ForkKnife size={24} aria-hidden="true" />
          )}
        </div>
        <div className="dl-detail-dish-info">
          <div className="dl-detail-dish-head">
            <span className="dl-dish-name">{dish.name || 'Unnamed dish'}</span>
            <Badge tone={def.tone} variant="solid">
              {dish.rating} · {def.shortLabel}
            </Badge>
          </div>
          {dish.notes && <p className="dl-detail-dish-notes">{dish.notes}</p>}
          <span className="dl-dish-sub">{formatShortDate(dish.eatenAt)}</span>
        </div>
      </PressableCard>
    );
  }

  return (
    <div className="dl-page">
      <div className="dl-topbar">
        <div className="dl-row-inline">
          <BackButton onClick={onBack} ariaLabel="Back to restaurants" />
          <div className="dl-restaurant-info">
            <h1 className="dl-brand-title">{restaurant.name}</h1>
            <div className="dl-restaurant-meta">
              <Badge tone="accent" icon={<MapPin size={12} weight="fill" />}>
                {restaurant.area}
              </Badge>
              <span>
                {restaurant.dishCount} {restaurant.dishCount === 1 ? 'dish' : 'dishes'}
              </span>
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

      <Button
        variant="primary"
        size="lg"
        icon={<Plus size={20} weight="bold" />}
        className="dl-full-width"
        onClick={() => onAddDishHere(restaurant)}
      >
        Log dish at {restaurant.name}
      </Button>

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
      />

      <EditRestaurantDialog
        restaurant={restaurant}
        open={editPlaceOpen}
        onOpenChange={setEditPlaceOpen}
        onUpdated={(_updated: Restaurant) => onDataChanged()}
        onDeleted={() => onRestaurantDeleted()}
      />
    </div>
  );
}
