import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { AnimatePresence } from 'motion/react';
import { Drawer as BaseDrawer } from '@base-ui/react/drawer';
import { Button } from '../components/common/Button';
import { CloseButton } from '../components/common/CloseButton';
import { Container } from '../components/common/Container';
import { ListGroup, ListRow } from '../components/common/ListGroup';
import { Presence } from '../components/common/Presence';
import { SearchInput } from '../components/common/SearchInput';
import { TextField } from '../components/common/TextField';
import { Banner } from '../components/display/Banner';
import { Skeleton } from '../components/display/Skeleton';
import { Drawer } from '../components/overlays/Drawer';
import { useToast } from '../components/overlays/Toast';
import { ApiError, createDish, fetchNearby } from '../domain/api';
import { compressDishPhoto } from '../domain/photoTools';
import { averageEaterRatings, formatEaters, type EaterRatings } from '../domain/family';
import { pickObviousPlace, rankPlaceSuggestions, type SelectedRestaurantTarget } from '../domain/placeSuggestions';
import {
  formatDistanceMeters,
  type ExternalNearbyPlace,
  type NearbyResponse,
  type RestaurantWithDishes,
} from '../domain/types';
import { Camera, ForkKnife, Images, MapPin, Plus, Trash } from '../icons';
import { RatingPicker } from './RatingPicker';
import { formatSavedDishDescription, type BackgroundCreateDishJob } from './useBackgroundSaves';
import { useSheetSwipeDismiss } from './useSheetSwipeDismiss';
import { WhoAtePicker } from './WhoAtePicker';

export interface QuickLogDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restaurants: RestaurantWithDishes[];
  lockedRestaurant?: RestaurantWithDishes | null;
  onDishSaved: () => void;
  /** Opens a place's page; the save toast's View action uses it. */
  onViewPlace: (restaurantId: string) => void;
  /** Enqueues a background save so the drawer closes or advances immediately without waiting on the network. */
  onEnqueueSave?: (job: BackgroundCreateDishJob) => void;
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
  };
}

export function QuickLogDrawer({
  open,
  onOpenChange,
  restaurants,
  lockedRestaurant = null,
  onDishSaved,
  onViewPlace,
  onEnqueueSave,
}: QuickLogDrawerProps) {
  const toast = useToast();
  const formRef = useRef<HTMLDivElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const libraryInputRef = useRef<HTMLInputElement | null>(null);
  // Auto-pick runs once per opening, so tapping Change never snaps back to the guessed place.
  const autoPickArmed = useRef(false);
  // Tracks in-flight compression so tapping Save right after snapping a photo never drops it.
  const photoCompressionRef = useRef<Promise<Blob | null> | null>(null);
  // Prevents double-saving when Save & close explicitly closes the drawer.
  const skipAutoSaveRef = useRef(false);
  const closeRequestRef = useRef<() => void>(() => onOpenChange(false));
  useSheetSwipeDismiss(formRef, open, () => closeRequestRef.current());

  const [selected, setSelected] = useState<SelectedRestaurantTarget | null>(null);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [userCoords, setUserCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [nearby, setNearby] = useState<NearbyResponse | null>(null);
  const [textMatches, setTextMatches] = useState<ExternalNearbyPlace[]>([]);
  const [locating, setLocating] = useState(false);

  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dishName, setDishName] = useState('');
  const [rating, setRating] = useState<Rating | null>(null);
  const [notes, setNotes] = useState('');
  // Who ate carries over to the next dish: the same people are at the table.
  const [eaters, setEaters] = useState<string[]>([]);
  const [eaterRatings, setEaterRatings] = useState<EaterRatings>({});
  const [error, setError] = useState<string | null>(null);
  // Set when Save was tapped with something missing, so the hint turns into a warning.
  const [nudged, setNudged] = useState(false);
  const [loggedHere, setLoggedHere] = useState(0);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function requestLocation() {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => locate({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 },
    );
  }

  function locate(coords: { lat: number; lng: number }) {
    setUserCoords(coords);
    setLocating(true);
    void fetchNearby(coords)
      .then(setNearby)
      .catch(() => {})
      .finally(() => setLocating(false));
  }

  // On open: a locked place (from a detail page) wins; otherwise find where the phone is and
  // offer the places around it, logged or not.
  useEffect(() => {
    if (!open) return;
    skipAutoSaveRef.current = false;
    // Each opening starts clean: no half-typed dish, and no places found at the last stop.
    resetDishFields();
    setEaters([]);
    setLoggedHere(0);
    setQuery('');
    setUserCoords(null);
    setNearby(null);
    setTextMatches([]);

    if (lockedRestaurant) {
      setSelected(targetOf(lockedRestaurant));
      setPicking(false);
      return;
    }
    setSelected(null);
    setPicking(true);
    autoPickArmed.current = true;
    requestLocation();
    // Only a new opening (or a new locked place) restarts this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lockedRestaurant]);

  // Type-ahead place search, biased to where the phone is.
  useEffect(() => {
    if (!open || !picking) return;
    const q = query.trim();
    if (q.length < 2) {
      setTextMatches([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetchNearby({ q, lat: userCoords?.lat, lng: userCoords?.lng })
        .then((res) => {
          if (!cancelled) setTextMatches(res.externalNearby);
        })
        .catch(() => {});
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, picking, query, userCoords]);

  const suggestions = useMemo(
    () =>
      rankPlaceSuggestions({
        query,
        user: userCoords,
        nearby,
        textMatches,
        restaurants,
      }),
    [query, userCoords, nearby, textMatches, restaurants],
  );

  // Standing in a place: select it without asking. Change is one tap away if the guess is wrong.
  useEffect(() => {
    // Wait for the places around the user; the recent-places fallback is not a location guess.
    if (!autoPickArmed.current || !picking || query.trim() || nearby === null) return;
    const obvious = pickObviousPlace(suggestions);
    if (!obvious) return;
    autoPickArmed.current = false;
    selectTarget(obvious.target);
  }, [suggestions, picking, query, nearby]);

  const typedName = query.trim();
  const newPlaceArea = nearby?.currentArea ?? restaurants[0]?.area ?? 'Unknown';
  const showNewPlaceRow =
    typedName.length > 0 && !suggestions.some((s) => s.target.name.trim().toLowerCase() === typedName.toLowerCase());

  function selectTarget(target: SelectedRestaurantTarget) {
    setSelected(target);
    setPicking(false);
    setQuery('');
    setError(null);
    setLoggedHere(0);
  }

  function startPicking() {
    autoPickArmed.current = false;
    // Drop the old place, so saving from the picker never lands on it.
    setSelected(null);
    setPicking(true);
    if (!userCoords && !locating) requestLocation();
  }

  function editQuery(value: string) {
    autoPickArmed.current = false;
    setQuery(value);
  }

  function resetDishFields() {
    photoCompressionRef.current = null;
    setPhotoBlob(null);
    setPreviewUrl(null);
    setDishName('');
    setRating(null);
    setEaterRatings({});
    setNotes('');
    setError(null);
    setNudged(false);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (libraryInputRef.current) libraryInputRef.current.value = '';
  }

  function handleEatersChange(nextEaters: string[]) {
    const prevAvg = averageEaterRatings(eaters, eaterRatings);
    const nextKeys = new Set(nextEaters.map((n) => n.trim().toLowerCase()));
    const pruned: EaterRatings = {};
    for (const [k, v] of Object.entries(eaterRatings)) {
      if (nextKeys.has(k.trim().toLowerCase())) {
        pruned[k] = v;
      }
    }
    const nextAvg = averageEaterRatings(nextEaters, pruned);
    setEaters(nextEaters);
    setEaterRatings(pruned);
    if (prevAvg !== null && rating === prevAvg) {
      setRating(nextAvg);
    }
  }

  function handleEaterRatingsChange(nextRatings: EaterRatings) {
    const prevAvg = averageEaterRatings(eaters, eaterRatings);
    const nextAvg = averageEaterRatings(eaters, nextRatings);
    setEaterRatings(nextRatings);
    if (rating === null || (prevAvg !== null && rating === prevAvg)) {
      setRating(nextAvg);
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
      if (gps && !selected) locate(gps);
      return blob;
    });
    photoCompressionRef.current = compression;
  }

  function clearPhoto() {
    photoCompressionRef.current = null;
    setPhotoBlob(null);
    setPreviewUrl(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (libraryInputRef.current) libraryInputRef.current.value = '';
  }

  function handleSave(mode: SaveMode, autoSaved = false) {
    const target = selected ?? (typedName ? { name: typedName, area: newPlaceArea } : null);
    if (!target) {
      setNudged(true);
      setPicking(true);
      return;
    }

    const createsPlace = !target.id;
    const trimmedName = dishName.trim();
    const hasPhoto = Boolean(photoBlob || previewUrl || photoCompressionRef.current);
    const photoPromise = photoBlob ? Promise.resolve(photoBlob) : photoCompressionRef.current;
    const effectiveRating = rating ?? averageEaterRatings(eaters, eaterRatings);

    const job: BackgroundCreateDishJob = {
      payload: {
        restaurantId: target.id,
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
      placeName: target.name,
      previewUrl,
      autoSaved,
    };

    if (onEnqueueSave) {
      onEnqueueSave(job);
    } else {
      void (async () => {
        try {
          const photo = job.photoPromise ? await job.photoPromise : null;
          const result = await createDish({ ...job.payload, photo });
          onDishSaved();
          toast.add({
            type: 'success',
            title: autoSaved ? 'Auto-saved' : 'Saved',
            description: formatSavedDishDescription(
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

    setSelected(target);
    setPicking(false);
    setQuery('');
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
    const target = selected ?? (typedName ? { name: typedName, area: newPlaceArea } : null);
    const hasDraftContent = Boolean(
      photoBlob ||
        previewUrl ||
        photoCompressionRef.current ||
        dishName.trim() ||
        rating !== null ||
        Object.keys(eaterRatings).length > 0 ||
        notes.trim(),
    );
    if (target && hasDraftContent) {
      handleSave(SaveMode.close, true);
      return;
    }
    onOpenChange(false);
  }

  closeRequestRef.current = handleDismiss;

  const missing = !selected && !typedName ? 'Pick a restaurant to save' : null;
  const hint = missing ?? `Saving to ${selected?.name ?? typedName}`;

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
                        lockedRestaurant ? undefined : (
                          <Button variant="ghost" size="sm" onClick={startPicking}>
                            Change
                          </Button>
                        )
                      }
                    />
                  </ListGroup>
                </div>
              ) : (
                <div className="dl-picker">
                  <SearchInput value={query} onChange={editQuery} label="Restaurant name" />
                  {locating && suggestions.length === 0 ? (
                    <Skeleton shape="text" lines={3} />
                  ) : (
                    (suggestions.length > 0 || showNewPlaceRow) && (
                      <ListGroup className="dl-suggestions">
                        {suggestions.map((s) => (
                          <ListRow
                            key={s.key}
                            title={s.target.name}
                            meta={s.target.area}
                            value={s.distanceMeters === null ? undefined : formatDistanceMeters(s.distanceMeters)}
                            icon={s.logged ? <ForkKnife size={18} /> : <MapPin size={18} />}
                            iconTone={s.logged ? 'accent' : 'neutral'}
                            onClick={() => selectTarget(s.target)}
                          />
                        ))}
                        {showNewPlaceRow && (
                          <ListRow
                            title={`Add "${typedName}"`}
                            meta={`New place in ${newPlaceArea}`}
                            icon={<Plus size={18} weight="bold" />}
                            onClick={() =>
                              selectTarget({
                                name: typedName,
                                area: newPlaceArea,
                              })
                            }
                          />
                        )}
                      </ListGroup>
                    )
                  )}
                </div>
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

                <RatingPicker value={rating} onChange={setRating} />

                <TextField
                  placeholder="Dish name (optional)"
                  aria-label="Dish name"
                  value={dishName}
                  onChange={(e) => setDishName(e.target.value)}
                />

                <WhoAtePicker
                  value={eaters}
                  onChange={handleEatersChange}
                  ratings={eaterRatings}
                  onRatingsChange={handleEaterRatingsChange}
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
