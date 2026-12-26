import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { AnimatePresence } from 'motion/react';
import { Drawer as BaseDrawer } from '@base-ui/react/drawer';
import { Button } from '../components/common/Button';
import { CloseButton } from '../components/common/CloseButton';
import { Container } from '../components/common/Container';
import { ListGroup, ListRow } from '../components/common/ListGroup';
import { Presence } from '../components/common/Presence';
import { TextField } from '../components/common/TextField';
import { Banner } from '../components/display/Banner';
import { Drawer } from '../components/overlays/Drawer';
import { useToast } from '../components/overlays/Toast';
import { ApiError, createDish } from '../domain/api';
import { compressDishPhoto } from '../domain/photoTools';
import { averageEaterRatings, formatEaters, lookupEaterRating, type EaterRatings } from '../domain/family';
import type { SelectedRestaurantTarget } from '../domain/placeSuggestions';
import {
  isUnplacedRestaurant,
  UNPLACED_RESTAURANT_ID,
  UNPLACED_RESTAURANT_NAME,
  type RestaurantWithDishes,
} from '../domain/types';
import { Camera, Images, MapPin, Trash } from '../icons';
import { DishNameAutocomplete } from './DishNameAutocomplete';
import { PlacePickerSection } from './PlacePickerSection';
import { RatingPicker } from './RatingPicker';
import { formatSavedDishDescription, type BackgroundCreateDishJob } from './useBackgroundSaves';
import { useSheetSwipeDismiss } from './useSheetSwipeDismiss';
import { WhoAtePicker } from './WhoAtePicker';

export interface QuickLogDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restaurants: RestaurantWithDishes[];
  lockedRestaurant?: RestaurantWithDishes | null;
  userCoords?: { lat: number; lng: number } | null;
  isOnline?: boolean;
  onDishSaved: () => void;
  /** Opens a place's page; the save toast's View action uses it. */
  onViewPlace: (restaurantId: string) => void;
  /** Enqueues a background save so the drawer closes or advances immediately without waiting on the network. */
  onEnqueueSave?: (job: BackgroundCreateDishJob) => { tempDishId: string; tempRestaurantId: string | null } | void;
}

type Rating = 1 | 2 | 3 | 4 | 5;

/** Next dish saves and stays for another dish at the same place; Save & close ends the meal. */
const SaveMode = { close: 'close', next: 'next' } as const;
type SaveMode = (typeof SaveMode)[keyof typeof SaveMode];

function targetOf(r: RestaurantWithDishes): SelectedRestaurantTarget {
  return {
    id: r.id,
    name: r.name,
    area: r.area,
    address: r.address,
    lat: r.lat,
    lng: r.lng,
    externalPlaceId: r.externalPlaceId,
  };
}

export function QuickLogDrawer({
  open,
  onOpenChange,
  restaurants,
  lockedRestaurant = null,
  userCoords: initialUserCoords = null,
  isOnline = true,
  onDishSaved,
  onViewPlace,
  onEnqueueSave,
}: QuickLogDrawerProps) {
  const toast = useToast();
  const formRef = useRef<HTMLDivElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const libraryInputRef = useRef<HTMLInputElement | null>(null);
  // Tracks in-flight compression so tapping Save right after snapping a photo never drops it.
  const photoCompressionRef = useRef<Promise<Blob | null> | null>(null);
  // Prevents double-saving when Save & close explicitly closes the drawer.
  const skipAutoSaveRef = useRef(false);
  const ratingDerivedFromSubsRef = useRef(false);
  const closeRequestRef = useRef<() => void>(() => onOpenChange(false));
  useSheetSwipeDismiss(formRef, open, () => closeRequestRef.current());

  const [selected, setSelected] = useState<SelectedRestaurantTarget | null>(null);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [resolvedCoords, setResolvedCoords] = useState<{ lat: number; lng: number } | null>(initialUserCoords);
  const [photoGps, setPhotoGps] = useState<{ lat: number; lng: number } | null>(null);
  const [detectedArea, setDetectedArea] = useState<string | null>(null);

  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dishName, setDishName] = useState('');
  const [rating, setRating] = useState<Rating | null>(null);
  const [notes, setNotes] = useState('');
  // Who ate carries over to the next dish: the same people are at the table.
  const [eaters, setEaters] = useState<string[]>([]);
  const [eaterRatings, setEaterRatings] = useState<EaterRatings>({});
  const [error, setError] = useState<string | null>(null);
  // Set when Save was tapped with nothing entered, so the hint turns into a warning.
  const [nudged, setNudged] = useState(false);
  const [loggedHere, setLoggedHere] = useState(0);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // On open: a locked place (from a detail page) wins; otherwise open the place picker.
  useEffect(() => {
    if (!open) return;
    skipAutoSaveRef.current = false;
    resetDishFields();
    setEaters([]);
    setLoggedHere(0);
    setQuery('');
    setPhotoGps(null);
    setDetectedArea(null);
    setResolvedCoords(initialUserCoords);

    if (lockedRestaurant && !isUnplacedRestaurant(lockedRestaurant)) {
      setSelected(targetOf(lockedRestaurant));
      setPicking(false);
      return;
    }
    setSelected(null);
    setPicking(true);
    // Only a new opening (or a new locked place) restarts this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lockedRestaurant]);

  const realRestaurants = useMemo(
    () => restaurants.filter((r) => !isUnplacedRestaurant(r)),
    [restaurants],
  );
  const typedName = query.trim();
  const newPlaceArea = detectedArea ?? realRestaurants[0]?.area ?? 'Unknown';

  const selectTarget = useCallback((target: SelectedRestaurantTarget) => {
    setSelected(target);
    setPicking(false);
    setQuery('');
    setError(null);
    setLoggedHere(0);
  }, []);

  function startPicking() {
    setSelected(null);
    setPicking(true);
  }

  function resetDishFields() {
    photoCompressionRef.current = null;
    ratingDerivedFromSubsRef.current = false;
    setPhotoBlob(null);
    setPreviewUrl(null);
    setPhotoGps(null);
    setDishName('');
    setRating(null);
    setEaterRatings({});
    setNotes('');
    setError(null);
    setNudged(false);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (libraryInputRef.current) libraryInputRef.current.value = '';
  }

  function handleOverallRatingChange(next: Rating | null) {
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

  function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setPhotoBlob(null);
    setPreviewUrl(URL.createObjectURL(file));
    const compression = compressDishPhoto(file).then(({ blob, gps }) => {
      if (photoCompressionRef.current === compression) {
        setPhotoBlob(blob);
      }
      // A photo taken at the table knows where the table is; use it when no place is chosen yet.
      if (gps) {
        setPhotoGps(gps);
        setResolvedCoords(gps);
      }
      return blob;
    });
    photoCompressionRef.current = compression;
  }

  function clearPhoto() {
    photoCompressionRef.current = null;
    setPhotoBlob(null);
    setPreviewUrl(null);
    setPhotoGps(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (libraryInputRef.current) libraryInputRef.current.value = '';
  }

  const hasPhoto = Boolean(photoBlob || previewUrl || photoCompressionRef.current);
  const hasDishContent = Boolean(
    hasPhoto || dishName.trim() || rating !== null || Object.keys(eaterRatings).length > 0 || notes.trim(),
  );

  function handleSave(mode: SaveMode, autoSaved = false) {
    const target =
      selected ??
      (typedName
        ? {
            name: typedName,
            area: newPlaceArea,
            lat: resolvedCoords?.lat ?? null,
            lng: resolvedCoords?.lng ?? null,
          }
        : null);

    if (!target && !hasDishContent) {
      setNudged(true);
      setPicking(true);
      return;
    }

    const isUnplaced = target === null;
    const createsPlace = !isUnplaced && !target.id;
    const trimmedName = dishName.trim();
    const photoPromise = photoBlob ? Promise.resolve(photoBlob) : photoCompressionRef.current;
    const effectiveRating = rating ?? averageEaterRatings(eaters, eaterRatings);
    const geoHint = photoGps ?? resolvedCoords ?? initialUserCoords ?? null;

    const job: BackgroundCreateDishJob = {
      payload: {
        restaurantId: isUnplaced ? UNPLACED_RESTAURANT_ID : target.id,
        restaurantName: createsPlace ? target.name : undefined,
        restaurantArea: createsPlace ? target.area : undefined,
        restaurantAddress: createsPlace ? target.address : undefined,
        lat: createsPlace ? target.lat : undefined,
        lng: createsPlace ? target.lng : undefined,
        externalPlaceId: createsPlace ? target.externalPlaceId : undefined,
        name: trimmedName,
        rating: effectiveRating,
        notes: notes.trim() || null,
        loggedBy: formatEaters(eaters, eaterRatings),
      },
      photoPromise,
      hasPhoto,
      placeName: isUnplaced ? UNPLACED_RESTAURANT_NAME : target.name,
      previewUrl,
      autoSaved,
      geoHint: isUnplaced ? geoHint : null,
    };

    let assignedTempRestaurantId: string | null = null;
    if (onEnqueueSave) {
      const createdIds = onEnqueueSave(job);
      assignedTempRestaurantId = createdIds?.tempRestaurantId ?? null;
    } else {
      void (async () => {
        try {
          const photo = job.photoPromise ? await job.photoPromise : null;
          const result = await createDish({ ...job.payload, photo });
          onDishSaved();
          toast.add({
            type: 'success',
            title: autoSaved ? 'Auto-saved' : isUnplaced ? 'Saved to Needs a place' : 'Saved',
            description: isUnplaced
              ? 'Assign a location whenever you are ready.'
              : formatSavedDishDescription(
                  job.payload.name,
                  job.payload.rating,
                  job.hasPhoto || photo !== null,
                  result.restaurant.name,
                ),
            actionProps: {
              children: 'View',
              onClick: () => {
                skipAutoSaveRef.current = true;
                onOpenChange(false);
                onViewPlace(result.restaurant.id);
              },
            },
          });
        } catch (err) {
          toast.add({
            type: 'error',
            title: `Could not save to ${job.placeName}`,
            description: err instanceof ApiError ? err.message : 'Failed to save dish.',
          });
        }
      })();
    }

    if (target) {
      setSelected(assignedTempRestaurantId && !target.id ? { ...target, id: assignedTempRestaurantId } : target);
      setPicking(false);
      setQuery('');
    }
    resetDishFields();
    if (mode === SaveMode.next) {
      setLoggedHere((n) => n + 1);
    } else {
      skipAutoSaveRef.current = true;
      onOpenChange(false);
    }
  }

  function handleDismiss() {
    if (skipAutoSaveRef.current) {
      onOpenChange(false);
      return;
    }
    if (hasDishContent) {
      handleSave(SaveMode.close, true);
      return;
    }
    onOpenChange(false);
  }

  closeRequestRef.current = handleDismiss;

  const matchedRestaurant = useMemo(() => {
    if (!selected?.id) return null;
    return realRestaurants.find((r) => r.id === selected.id) ?? null;
  }, [realRestaurants, selected?.id]);

  const menuTarget = selected ?? (typedName ? { name: typedName, area: newPlaceArea } : null);
  const canSave = Boolean(selected || typedName || hasDishContent);
  const missing = !canSave ? 'Pick a restaurant or add a photo to save' : null;
  const hint =
    missing ??
    (selected || typedName
      ? `Saving to ${selected?.name ?? typedName}`
      : 'Saving to Needs a place (add a location later)');

  const placeMeta = selected
    ? [selected.area, loggedHere > 0 ? `${loggedHere} logged now` : null].filter(Boolean).join(' · ')
    : '';

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else handleDismiss();
      }}
    >
      <BaseDrawer.VirtualKeyboardProvider>
        <Drawer.Content className="dl-log-sheet">
          <Drawer.Header action={<CloseButton onClick={handleDismiss} ariaLabel="Close quick log" />}>
            <Drawer.Title>Log dish</Drawer.Title>
          </Drawer.Header>

          <Drawer.Body>
            <div className="dl-log-form" ref={formRef}>
              <AnimatePresence initial={false}>
                {error && (
                  <Presence key="error" expand collapse>
                    <Banner tone="danger">{error}</Banner>
                  </Presence>
                )}
              </AnimatePresence>

              {selected && !picking ? (
                <div>
                  <ListGroup>
                    <ListRow
                      title={selected.name}
                      meta={placeMeta}
                      icon={<MapPin size={18} weight="fill" />}
                      end={
                        lockedRestaurant && !isUnplacedRestaurant(lockedRestaurant) ? undefined : (
                          <Button variant="ghost" size="sm" onClick={startPicking}>
                            Change
                          </Button>
                        )
                      }
                    />
                  </ListGroup>
                </div>
              ) : (
                <PlacePickerSection
                  active={open && picking}
                  query={query}
                  onQueryChange={setQuery}
                  restaurants={realRestaurants}
                  initialCoords={initialUserCoords}
                  photoGps={photoGps}
                  autoPick={!lockedRestaurant}
                  isOnline={isOnline}
                  onSelect={selectTarget}
                  onCoordsResolved={setResolvedCoords}
                  onAreaResolved={setDetectedArea}
                />
              )}

              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                aria-label="Take dish photo"
                className="dl-hidden-input"
                onChange={(e) => void handlePhotoChange(e)}
              />
              <input
                ref={libraryInputRef}
                type="file"
                accept="image/*"
                aria-label="Choose dish photo from library"
                className="dl-hidden-input"
                onChange={(e) => void handlePhotoChange(e)}
              />

              <div className="dl-log-fields">
                {previewUrl ? (
                  <Container variant="panel" className="dl-photo-compact-bar">
                    <img src={previewUrl} alt="Dish preview" className="dl-photo-compact-thumb" />
                    <div className="dl-photo-compact-actions">
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<Camera size={16} />}
                        onClick={() => cameraInputRef.current?.click()}
                      >
                        Retake
                      </Button>
                      <Button variant="ghost" size="sm" icon={<Trash size={16} />} onClick={clearPhoto}>
                        Remove
                      </Button>
                    </div>
                  </Container>
                ) : (
                  <div className="dl-photo-actions">
                    <Button
                      variant="secondary"
                      size="md"
                      icon={<Camera size={18} />}
                      onClick={() => cameraInputRef.current?.click()}
                    >
                      Take photo
                    </Button>
                    <Button
                      variant="secondary"
                      size="md"
                      icon={<Images size={18} />}
                      onClick={() => libraryInputRef.current?.click()}
                    >
                      Library
                    </Button>
                  </div>
                )}

                <RatingPicker value={rating} onChange={handleOverallRatingChange} />

                <DishNameAutocomplete
                  value={dishName}
                  onChange={setDishName}
                  target={menuTarget}
                  restaurant={matchedRestaurant}
                  isOnline={isOnline}
                />

                <WhoAtePicker
                  key={open ? 'open' : 'closed'}
                  value={eaters}
                  onChange={handleEatersChange}
                  ratings={eaterRatings}
                  onRatingsChange={handleEaterRatingsChange}
                  overallRating={rating}
                />

                <TextField
                  multiline
                  rows={2}
                  aria-label="Note"
                  placeholder="Note (optional)"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>
          </Drawer.Body>
          <div className="dl-log-footer">
            <p className="dl-log-hint" data-tone={nudged && missing ? 'danger' : undefined} aria-live="polite">
              {hint}
            </p>
            <div className="dl-action-pair">
              <Button
                variant="secondary"
                size="lg"
                aria-disabled={missing !== null || undefined}
                onClick={() => handleSave(SaveMode.close)}
              >
                Save & close
              </Button>
              <Button
                variant="primary"
                size="lg"
                aria-disabled={missing !== null || undefined}
                onClick={() => handleSave(SaveMode.next)}
              >
                Next dish
              </Button>
            </div>
          </div>
        </Drawer.Content>
      </BaseDrawer.VirtualKeyboardProvider>
    </Drawer.Root>
  );
}

