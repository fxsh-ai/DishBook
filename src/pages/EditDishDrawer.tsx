import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Button } from '../components/common/Button';
import { CloseButton } from '../components/common/CloseButton';
import { ListGroup, ListRow } from '../components/common/ListGroup';
import { TextField } from '../components/common/TextField';
import { Banner } from '../components/display/Banner';
import { Field } from '../components/forms/Field';
import { HoldToConfirm } from '../components/gestures/HoldToConfirm';
import { Drawer } from '../components/overlays/Drawer';
import { useToast } from '../components/overlays/Toast';
import { ApiError, updateDish, type UpdateDishPayload } from '../domain/api';
import {
  averageEaterRatings,
  formatEaters,
  lookupEaterRating,
  parseEaterRatings,
  parseEaters,
  type EaterRatings,
} from '../domain/family';
import { loadDishGeoHint } from '../domain/offlineStore';
import { compressDishPhoto } from '../domain/photoTools';
import type { SelectedRestaurantTarget } from '../domain/placeSuggestions';
import { isUnplacedRestaurant, type Dish, type RestaurantWithDishes } from '../domain/types';
import { ArrowRight, Camera, MapPin, Trash } from '../icons';
import { DishNameAutocomplete } from './DishNameAutocomplete';
import { PlacePickerSection } from './PlacePickerSection';
import { useDeleteDish } from './useDeleteDish';
import { RatingPicker } from './RatingPicker';
import type { BackgroundUpdateDishJob } from './useBackgroundSaves';
import { useSheetSwipeDismiss } from './useSheetSwipeDismiss';
import { WhoAtePicker } from './WhoAtePicker';

export interface EditDishDrawerProps {
  dish: Dish | null;
  restaurantName: string;
  restaurant?: RestaurantWithDishes | null;
  restaurants?: RestaurantWithDishes[];
  userCoords?: { lat: number; lng: number } | null;
  recentPlace?: SelectedRestaurantTarget | null;
  queueProgress?: { current: number; total: number } | null;
  hasNextDish?: boolean;
  onAdvanceNext?: () => void;
  onPlaceAssigned?: (target: SelectedRestaurantTarget) => void;
  isOnline?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => void;
  onEnqueueUpdate?: (job: BackgroundUpdateDishJob) => { tempTargetRestaurantId: string | null } | void;
  onEnqueueDelete?: (restaurantId: string, dishId: string) => void;
}

export function EditDishDrawer({
  dish,
  restaurantName,
  restaurant = null,
  restaurants = [],
  userCoords = null,
  recentPlace = null,
  queueProgress = null,
  hasNextDish = false,
  onAdvanceNext,
  onPlaceAssigned,
  isOnline = true,
  open,
  onOpenChange,
  onUpdated,
  onEnqueueUpdate,
  onEnqueueDelete,
}: EditDishDrawerProps) {
  const toast = useToast();
  const skipAutoSaveRef = useRef(false);
  const ratingDerivedFromSubsRef = useRef(false);
  const { remove: removeDish, deletingId } = useDeleteDish(() => {
    skipAutoSaveRef.current = true;
    onOpenChange(false);
    onUpdated();
  });
  const fileRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLDivElement | null>(null);
  const photoCompressionRef = useRef<Promise<Blob | null> | null>(null);
  const closeRequestRef = useRef<() => void>(() => onOpenChange(false));
  useSheetSwipeDismiss(formRef, open, () => closeRequestRef.current());

  const [cachedDish, setCachedDish] = useState<Dish | null>(dish);
  const activeDish = dish ?? cachedDish;
  const restaurantRef = useRef(restaurant);
  restaurantRef.current = restaurant;
  const restaurantsRef = useRef(restaurants);
  restaurantsRef.current = restaurants;
  const activeDishRestaurant = useMemo(() => {
    if (!activeDish) return null;
    if (restaurant && restaurant.id === activeDish.restaurantId) return restaurant;
    return restaurants.find((r) => r.id === activeDish.restaurantId) ?? null;
  }, [activeDish, restaurant, restaurants]);
  const isUnplacedDish = Boolean(
    activeDish &&
      ((activeDishRestaurant && isUnplacedRestaurant(activeDishRestaurant)) ||
        isUnplacedRestaurant({ id: activeDish.restaurantId, externalPlaceId: null })),
  );

  const [name, setName] = useState('');
  const [rating, setRating] = useState<1 | 2 | 3 | 4 | 5 | null>(null);
  const [notes, setNotes] = useState('');
  const [eaters, setEaters] = useState<string[]>([]);
  const [eaterRatings, setEaterRatings] = useState<EaterRatings>({});
  const [newPhotoBlob, setNewPhotoBlob] = useState<Blob | null>(null);
  const [newPreviewUrl, setNewPreviewUrl] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pickedPlace, setPickedPlace] = useState<SelectedRestaurantTarget | null>(null);
  const [pickingPlace, setPickingPlace] = useState(false);
  const [placeQuery, setPlaceQuery] = useState('');
  const [detectedArea, setDetectedArea] = useState<string | null>(null);
  const [savedGeoHint, setSavedGeoHint] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    return () => {
      if (newPreviewUrl) URL.revokeObjectURL(newPreviewUrl);
    };
  }, [newPreviewUrl]);

  useEffect(() => {
    if (!dish || !open) return;
    skipAutoSaveRef.current = false;
    setCachedDish(dish);
    setName(dish.name);
    const parsedEaters = parseEaters(dish.loggedBy);
    const parsedSubRatings = parseEaterRatings(dish.loggedBy);
    const initialRating =
      dish.rating === null ? null : ((Math.min(5, Math.max(1, dish.rating)) as 1 | 2 | 3 | 4 | 5) || 4);
    ratingDerivedFromSubsRef.current =
      parsedEaters.length > 0 &&
      parsedEaters.every((person) => lookupEaterRating(person, parsedSubRatings) !== null) &&
      initialRating === averageEaterRatings(parsedEaters, parsedSubRatings);
    setRating(initialRating);
    setNotes(dish.notes ?? '');
    setEaters(parsedEaters);
    setEaterRatings(parsedSubRatings);
    photoCompressionRef.current = null;
    setNewPhotoBlob(null);
    setNewPreviewUrl(null);
    setRemovePhoto(false);
    setError(null);
    setPickedPlace(null);
    setPlaceQuery('');
    setDetectedArea(null);
    setSavedGeoHint(null);
    const currentRestaurant = restaurantRef.current;
    const dishRestaurant =
      (currentRestaurant && currentRestaurant.id === dish.restaurantId ? currentRestaurant : null) ??
      restaurantsRef.current.find((r) => r.id === dish.restaurantId) ??
      null;
    setPickingPlace(
      Boolean(
        (dishRestaurant && isUnplacedRestaurant(dishRestaurant)) ||
          isUnplacedRestaurant({ id: dish.restaurantId, externalPlaceId: null }),
      ),
    );

    let cancelled = false;
    void loadDishGeoHint(dish.id).then((hint) => {
      if (!cancelled && hint) setSavedGeoHint(hint);
    });
    return () => {
      cancelled = true;
    };
  }, [dish, open]);

  const realRestaurants = useMemo(
    () => restaurants.filter((r) => !isUnplacedRestaurant(r)),
    [restaurants],
  );
  const displayedPhoto = removePhoto ? null : (newPreviewUrl ?? activeDish?.photoUrl ?? null);
  const typedPlaceName = placeQuery.trim();
  const resolvedMoveTarget = useMemo<SelectedRestaurantTarget | null>(
    () =>
      pickedPlace ??
      (pickingPlace && typedPlaceName
        ? {
            name: typedPlaceName,
            area: detectedArea ?? realRestaurants[0]?.area ?? 'Unknown',
            lat: savedGeoHint?.lat ?? userCoords?.lat ?? null,
            lng: savedGeoHint?.lng ?? userCoords?.lng ?? null,
          }
        : null),
    [detectedArea, pickedPlace, pickingPlace, realRestaurants, savedGeoHint, typedPlaceName, userCoords],
  );

  function handleOverallRatingChange(next: 1 | 2 | 3 | 4 | 5 | null) {
    ratingDerivedFromSubsRef.current = false;
    setRating(next);
  }

  function handleEatersChange(nextEaters: string[]) {
    const nextKeys = new Set(nextEaters.map((n) => n.trim().toLowerCase()));
    const pruned: EaterRatings = {};
    for (const [k, v] of Object.entries(eaterRatings)) {
      if (nextKeys.has(k.trim().toLowerCase())) {
        pruned[k] = v;
      }
    }
    const nextAvg = averageEaterRatings(nextEaters, pruned);
    const allNextRated =
      nextEaters.length > 0 && nextEaters.every((person) => lookupEaterRating(person, pruned) !== null);
    setEaters(nextEaters);
    setEaterRatings(pruned);
    if (allNextRated) {
      ratingDerivedFromSubsRef.current = true;
      setRating(nextAvg);
    } else if (ratingDerivedFromSubsRef.current) {
      setRating(nextAvg);
      if (nextAvg === null) ratingDerivedFromSubsRef.current = false;
    }
  }

  function handleEaterRatingsChange(nextRatings: EaterRatings) {
    const nextAvg = averageEaterRatings(eaters, nextRatings);
    const allPickedRated =
      eaters.length > 0 && eaters.every((person) => lookupEaterRating(person, nextRatings) !== null);
    setEaterRatings(nextRatings);
    if (allPickedRated) {
      ratingDerivedFromSubsRef.current = true;
      setRating(nextAvg);
    } else if (rating === null && nextAvg !== null) {
      ratingDerivedFromSubsRef.current = true;
      setRating(nextAvg);
    } else if (ratingDerivedFromSubsRef.current) {
      setRating(nextAvg);
      if (nextAvg === null) ratingDerivedFromSubsRef.current = false;
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setRemovePhoto(false);
    setNewPhotoBlob(null);
    setNewPreviewUrl(URL.createObjectURL(file));
    const compression = compressDishPhoto(file).then(({ blob, gps }) => {
      if (photoCompressionRef.current === compression) {
        setNewPhotoBlob(blob);
      }
      if (gps && !savedGeoHint) setSavedGeoHint(gps);
      return blob;
    });
    photoCompressionRef.current = compression;
  }

  function buildPayload(hasNewPhoto: boolean): Omit<UpdateDishPayload, 'photo'> {
    const effectiveRating = rating ?? averageEaterRatings(eaters, eaterRatings);
    const base: Omit<UpdateDishPayload, 'photo'> = {
      name: name.trim(),
      rating: effectiveRating,
      notes: notes.trim() || null,
      loggedBy: formatEaters(eaters, eaterRatings),
      removePhoto: removePhoto && !hasNewPhoto,
    };

    if (resolvedMoveTarget && activeDish && resolvedMoveTarget.id !== activeDish.restaurantId) {
      if (resolvedMoveTarget.id) {
        base.restaurantId = resolvedMoveTarget.id;
      } else {
        base.restaurantName = resolvedMoveTarget.name;
        base.restaurantArea = resolvedMoveTarget.area;
        base.restaurantAddress = resolvedMoveTarget.address;
        base.lat = resolvedMoveTarget.lat;
        base.lng = resolvedMoveTarget.lng;
        base.externalPlaceId = resolvedMoveTarget.externalPlaceId;
      }
    }
    return base;
  }

  const isDirty = useMemo(() => {
    if (!activeDish) return false;
    const effectiveRating = rating ?? averageEaterRatings(eaters, eaterRatings);
    const normalizedOriginalLoggedBy = formatEaters(
      parseEaters(activeDish.loggedBy),
      parseEaterRatings(activeDish.loggedBy),
    );
    const moved = Boolean(resolvedMoveTarget && resolvedMoveTarget.id !== activeDish.restaurantId);
    return (
      moved ||
      name.trim() !== activeDish.name ||
      effectiveRating !== activeDish.rating ||
      (notes.trim() || null) !== (activeDish.notes ?? null) ||
      formatEaters(eaters, eaterRatings) !== normalizedOriginalLoggedBy ||
      Boolean(newPhotoBlob || photoCompressionRef.current) ||
      (removePhoto && Boolean(activeDish.photoUrl))
    );
  }, [activeDish, eaters, eaterRatings, name, newPhotoBlob, notes, rating, removePhoto, resolvedMoveTarget]);

  async function handleSave(autoSaved = false, advanceNext = false) {
    if (!activeDish || saving) return;
    const hasNewPhoto = Boolean(newPhotoBlob || photoCompressionRef.current);
    const photoPromise = newPhotoBlob ? Promise.resolve(newPhotoBlob) : photoCompressionRef.current;
    const payload = buildPayload(hasNewPhoto);

    if (onEnqueueUpdate) {
      const queued = onEnqueueUpdate({
        dishId: activeDish.id,
        restaurantId: activeDish.restaurantId,
        payload,
        photoPromise,
        previewUrl: newPreviewUrl,
        autoSaved,
      });
      if (resolvedMoveTarget && isUnplacedDish) {
        const rememberedTarget =
          queued?.tempTargetRestaurantId && !resolvedMoveTarget.id
            ? { ...resolvedMoveTarget, id: queued.tempTargetRestaurantId }
            : resolvedMoveTarget;
        onPlaceAssigned?.(rememberedTarget);
      }
      if (advanceNext && onAdvanceNext) {
        onAdvanceNext();
        return;
      }
      skipAutoSaveRef.current = true;
      onOpenChange(false);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const photo = photoPromise ? await photoPromise : null;
      const updatedRes = await updateDish(activeDish.id, { ...payload, photo });
      if (resolvedMoveTarget && isUnplacedDish) {
        const rememberedTarget = updatedRes.restaurant
          ? {
              ...resolvedMoveTarget,
              id: updatedRes.restaurant.id,
              name: updatedRes.restaurant.name,
              area: updatedRes.restaurant.area,
            }
          : resolvedMoveTarget;
        onPlaceAssigned?.(rememberedTarget);
      }
      toast.add({ type: 'success', title: autoSaved ? 'Auto-saved' : 'Dish updated' });
      onUpdated();
      if (advanceNext && onAdvanceNext) {
        onAdvanceNext();
        return;
      }
      skipAutoSaveRef.current = true;
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update dish');
    } finally {
      setSaving(false);
    }
  }

  function handleNext() {
    if (!onAdvanceNext || saving) return;
    if (isDirty) {
      void handleSave(false, true);
      return;
    }
    onAdvanceNext();
  }

  function handleDismiss() {
    if (skipAutoSaveRef.current || !activeDish) {
      onOpenChange(false);
      return;
    }
    if (isDirty) {
      void handleSave(true, false);
      return;
    }
    onOpenChange(false);
  }

  closeRequestRef.current = handleDismiss;

  const menuTarget =
    pickedPlace ??
    (restaurant && !isUnplacedRestaurant(restaurant)
      ? {
          id: restaurant.id,
          name: restaurant.name,
          area: restaurant.area,
          lat: restaurant.lat,
          lng: restaurant.lng,
          externalPlaceId: restaurant.externalPlaceId,
        }
      : null);

  const menuRestaurant = useMemo(() => {
    if (pickedPlace?.id) return realRestaurants.find((r) => r.id === pickedPlace.id) ?? null;
    if (restaurant && !isUnplacedRestaurant(restaurant)) return restaurant;
    return null;
  }, [pickedPlace?.id, realRestaurants, restaurant]);

  const showPlaceRow = restaurants.length > 0 || isUnplacedDish;
  const showQueueNext = isUnplacedDish && hasNextDish && Boolean(onAdvanceNext);
  const titleText = pickedPlace
    ? pickedPlace.name
    : queueProgress
      ? `${restaurantName} (${queueProgress.current} of ${queueProgress.total})`
      : restaurantName;

  return (
    <>
      <Drawer.Root
        open={open}
        onOpenChange={(next) => {
          if (next) onOpenChange(true);
          else handleDismiss();
        }}
      >
        <Drawer.Content>
          <Drawer.Header action={<CloseButton onClick={handleDismiss} ariaLabel="Close edit dish" />}>
            <Drawer.Title>{titleText}</Drawer.Title>
          </Drawer.Header>

          <Drawer.Body>
            <div className="dl-log-form" ref={formRef}>
              {error && <Banner tone="danger">{error}</Banner>}

              {showPlaceRow && (
                pickingPlace ? (
                  <PlacePickerSection
                    active={open && pickingPlace}
                    query={placeQuery}
                    onQueryChange={setPlaceQuery}
                    restaurants={realRestaurants}
                    initialCoords={userCoords}
                    photoGps={savedGeoHint}
                    recentPlace={isUnplacedDish ? recentPlace : null}
                    autoPick={false}
                    isOnline={isOnline}
                    searchLabel={isUnplacedDish ? 'Assign a restaurant' : 'Move to restaurant'}
                    onSelect={(target) => {
                      setPickedPlace(target);
                      setPickingPlace(false);
                      setPlaceQuery('');
                    }}
                    onAreaResolved={setDetectedArea}
                  />
                ) : (
                  <ListGroup>
                    <ListRow
                      title={pickedPlace ? pickedPlace.name : restaurantName}
                      meta={pickedPlace ? pickedPlace.area : restaurant?.area}
                      icon={<MapPin size={18} weight="fill" />}
                      end={
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={saving}
                          onClick={() => setPickingPlace(true)}
                        >
                          {isUnplacedDish ? 'Set place' : 'Move'}
                        </Button>
                      }
                    />
                  </ListGroup>
                )
              )}

              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                aria-label="Replace dish photo"
                className="dl-hidden-input"
                onChange={(e) => {
                  void handleFileChange(e);
                }}
              />

              {displayedPhoto ? (
                <div className="dl-photo-preview-wrap">
                  <img src={displayedPhoto} alt={name || 'Dish photo'} className="dl-dish-lightbox" />
                  <div className="dl-photo-preview-bar">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Camera size={16} />}
                      onClick={() => fileRef.current?.click()}
                    >
                      Replace
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      icon={<Trash size={16} />}
                      onClick={() => {
                        photoCompressionRef.current = null;
                        setNewPhotoBlob(null);
                        setNewPreviewUrl(null);
                        setRemovePhoto(true);
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="tinted" size="md" icon={<Camera size={18} />} onClick={() => fileRef.current?.click()}>
                  Add photo
                </Button>
              )}

              <RatingPicker value={rating} onChange={handleOverallRatingChange} disabled={saving} />

              <Field label="Dish name">
                <DishNameAutocomplete
                  placeholder="Name this dish"
                  ariaLabel="Dish name"
                  value={name}
                  onChange={setName}
                  target={menuTarget}
                  restaurant={menuRestaurant}
                  disabled={saving}
                  isOnline={isOnline}
                />
              </Field>

              <WhoAtePicker
                key={`${activeDish?.id ?? 'none'}-${open ? 'open' : 'closed'}`}
                value={eaters}
                onChange={handleEatersChange}
                ratings={eaterRatings}
                onRatingsChange={handleEaterRatingsChange}
                overallRating={rating}
                disabled={saving}
              />

              <Field label="Notes">
                <TextField
                  multiline
                  rows={2}
                  placeholder="Optional family notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  disabled={saving}
                />
              </Field>

              {showQueueNext ? (
                <div className="dl-unplaced-actions">
                  <div className="dl-action-pair">
                    <Button variant="secondary" size="lg" loading={saving} onClick={() => void handleSave(false, false)}>
                      {resolvedMoveTarget ? `Save to ${resolvedMoveTarget.name}` : 'Save & close'}
                    </Button>
                    <Button
                      variant="primary"
                      size="lg"
                      icon={<ArrowRight size={18} />}
                      loading={saving}
                      onClick={handleNext}
                    >
                      {isDirty ? 'Save & next' : 'Next'}
                    </Button>
                  </div>
                  <HoldToConfirm
                    label="Hold to delete"
                    confirmedLabel="Deleted"
                    icon={<Trash size={18} />}
                    disabled={saving || deletingId !== null || !activeDish}
                    onConfirm={() => {
                      if (!activeDish) return;
                      if (onEnqueueDelete) {
                        onEnqueueDelete(activeDish.restaurantId, activeDish.id);
                        if (onAdvanceNext) onAdvanceNext();
                        else {
                          skipAutoSaveRef.current = true;
                          onOpenChange(false);
                        }
                      } else {
                        void removeDish(activeDish);
                      }
                    }}
                  />
                </div>
              ) : (
                <div className="dl-action-pair">
                  <HoldToConfirm
                    label="Hold to delete"
                    confirmedLabel="Deleted"
                    icon={<Trash size={18} />}
                    disabled={saving || deletingId !== null || !activeDish}
                    onConfirm={() => {
                      if (!activeDish) return;
                      skipAutoSaveRef.current = true;
                      if (onEnqueueDelete) {
                        onEnqueueDelete(activeDish.restaurantId, activeDish.id);
                        onOpenChange(false);
                      } else {
                        void removeDish(activeDish);
                      }
                    }}
                  />
                  <Button variant="primary" size="lg" loading={saving} onClick={() => void handleSave(false, false)}>
                    {resolvedMoveTarget && isUnplacedDish ? `Save to ${resolvedMoveTarget.name}` : 'Save changes'}
                  </Button>
                </div>
              )}
            </div>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Root>
    </>
  );
}

