import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { flushSync } from 'react-dom';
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
import { BlurCrossfade } from '../components/motion/BlurCrossfade';
import { Drawer } from '../components/overlays/Drawer';
import { useToast } from '../components/overlays/Toast';
import { ApiError, createDish, fetchNearby } from '../domain/api';
import { compressDishPhoto } from '../domain/photoTools';
import { pickObviousPlace, rankPlaceSuggestions, type SelectedRestaurantTarget } from '../domain/placeSuggestions';
import { readStickyRestaurant, writeStickyRestaurant } from '../domain/stickySession';
import {
  formatDistanceMeters,
  type ExternalNearbyPlace,
  type NearbyResponse,
  type RestaurantWithDishes,
} from '../domain/types';
import { Camera, Check, ForkKnife, Images, MapPin, Note, Plus, Trash } from '../icons';
import { RatingPicker } from './RatingPicker';

export interface QuickLogDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restaurants: RestaurantWithDishes[];
  lockedRestaurant?: RestaurantWithDishes | null;
  onDishSaved: () => void;
}

type Rating = 1 | 2 | 3 | 4 | 5;

/** Save closes the sheet; Next dish saves and stays for another dish at the same place. */
const SaveMode = { close: 'close', next: 'next' } as const;
type SaveMode = (typeof SaveMode)[keyof typeof SaveMode];

/** How long the Next dish button reads "Saved" after a save. */
const SAVED_CONFIRM_MS = 1400;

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
}: QuickLogDrawerProps) {
  const toast = useToast();
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const libraryInputRef = useRef<HTMLInputElement | null>(null);
  const noteRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  // Auto-pick runs once per opening, so tapping Change never snaps back to the guessed place.
  const autoPickArmed = useRef(false);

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
  const [notesOpen, setNotesOpen] = useState(false);
  const [saving, setSaving] = useState<SaveMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loggedHere, setLoggedHere] = useState(0);
  const [formKey, setFormKey] = useState(0);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!justSaved) return;
    const timer = window.setTimeout(() => setJustSaved(false), SAVED_CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [justSaved]);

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

  // On open: a locked place (from a detail page) or a place logged in the last two hours wins;
  // otherwise find where the phone is and offer what is around it.
  useEffect(() => {
    if (!open) return;
    // Each opening starts clean: no half-typed dish, and no places found at the last stop.
    resetDishFields();
    setJustSaved(false);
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
    const sticky = readStickyRestaurant();
    const stillExists = sticky ? restaurants.find((r) => r.id === sticky.id) : undefined;
    if (stillExists) {
      setSelected(targetOf(stillExists));
      setPicking(false);
      return;
    }

    setSelected(null);
    setPicking(true);
    autoPickArmed.current = true;
    requestLocation();
    // Only a new opening (or a new locked place) restarts this; list refreshes after a save must not.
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
    setPhotoBlob(null);
    setPreviewUrl(null);
    setDishName('');
    setRating(null);
    setNotes('');
    setNotesOpen(false);
    setError(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (libraryInputRef.current) libraryInputRef.current.value = '';
  }

  async function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setPreviewUrl(URL.createObjectURL(file));
    const { blob, gps } = await compressDishPhoto(file);
    setPhotoBlob(blob);
    // A photo taken at the table knows where the table is; use it when no place is chosen yet.
    if (gps && !selected) locate(gps);
  }

  function clearPhoto() {
    setPhotoBlob(null);
    setPreviewUrl(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (libraryInputRef.current) libraryInputRef.current.value = '';
  }

  function openNote() {
    // Mount the field inside the tap so iOS still treats the focus as user-initiated and raises the keyboard.
    flushSync(() => setNotesOpen(true));
    noteRef.current?.focus();
  }

  async function handleSave(mode: SaveMode) {
    if (saving) return;
    const target = selected ?? (typedName ? { name: typedName, area: newPlaceArea } : null);
    if (!target) {
      setError('Pick the restaurant first.');
      setPicking(true);
      return;
    }
    if (!rating) {
      setError('Tap a rating from 1 to 5.');
      return;
    }

    setSaving(mode);
    setError(null);
    try {
      const createsPlace = !target.id;
      const result = await createDish({
        restaurantId: target.id,
        restaurantName: createsPlace ? target.name : undefined,
        restaurantArea: createsPlace ? target.area : undefined,
        restaurantAddress: createsPlace ? target.address : undefined,
        lat: createsPlace ? target.lat : undefined,
        lng: createsPlace ? target.lng : undefined,
        externalPlaceId: createsPlace ? target.externalPlaceId : undefined,
        name: dishName.trim(),
        rating,
        notes: notes.trim() || null,
        photo: photoBlob,
      });
      const place = result.restaurant;
      writeStickyRestaurant({
        id: place.id,
        name: place.name,
        area: place.area,
      });
      setSelected({
        id: place.id,
        name: place.name,
        area: place.area,
        address: place.address,
        lat: place.lat,
        lng: place.lng,
      });
      setPicking(false);
      setQuery('');
      onDishSaved();

      if (mode === SaveMode.next) {
        setLoggedHere((n) => n + 1);
        setJustSaved(true);
        setFormKey((k) => k + 1);
        resetDishFields();
      } else {
        toast.add({
          type: 'success',
          title: 'Saved',
          description: `${dishName.trim() || 'Dish'} (${rating}/5) at ${place.name}`,
        });
        resetDishFields();
        onOpenChange(false);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save dish.');
    } finally {
      setSaving(null);
    }
  }

  const placeMeta = selected
    ? [selected.area, loggedHere > 0 ? `${loggedHere} logged now` : null].filter(Boolean).join(' · ')
    : '';

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <BaseDrawer.VirtualKeyboardProvider>
        <Drawer.Content className="dl-log-sheet">
          <Drawer.Header action={<CloseButton onClick={() => onOpenChange(false)} ariaLabel="Close quick log" />}>
            <Drawer.Title>Log dish</Drawer.Title>
          </Drawer.Header>

          <Drawer.Body>
            <div className="dl-log-form">
              <AnimatePresence initial={false}>
                {error && (
                  <Presence key="error" expand collapse>
                    <Banner tone="danger">{error}</Banner>
                  </Presence>
                )}
              </AnimatePresence>

              <AnimatePresence mode="popLayout" initial={false}>
                {selected && !picking ? (
                  <Presence key="place" kind="glass">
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
                  </Presence>
                ) : (
                  <Presence key="picker" kind="glass" className="dl-picker">
                    <SearchInput value={query} onChange={editQuery} label="Restaurant name" />
                    {locating && suggestions.length === 0 ? (
                      <Skeleton shape="text" lines={3} />
                    ) : (
                      (suggestions.length > 0 || showNewPlaceRow) && (
                        <ListGroup>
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
                  </Presence>
                )}
              </AnimatePresence>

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

              <BlurCrossfade swapKey={formKey}>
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

                  <RatingPicker value={rating} onChange={setRating} disabled={saving !== null} />

                  <div className="dl-dish-input-row">
                    <div className="dl-toolbar-grow">
                      <TextField
                        placeholder="Dish name (optional)"
                        aria-label="Dish name"
                        value={dishName}
                        onChange={(e) => setDishName(e.target.value)}
                        disabled={saving !== null}
                      />
                    </div>
                    {!notesOpen && (
                      <Button variant="ghost" size="sm" icon={<Note size={16} />} onClick={openNote}>
                        Note
                      </Button>
                    )}
                  </div>

                  <AnimatePresence initial={false}>
                    {notesOpen && (
                      <Presence key="note" expand collapse>
                        <TextField
                          ref={noteRef}
                          multiline
                          rows={2}
                          aria-label="Note"
                          placeholder="What made it good or bad?"
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          disabled={saving !== null}
                        />
                      </Presence>
                    )}
                  </AnimatePresence>
                </div>
              </BlurCrossfade>

              <div className="dl-action-pair">
                <Button
                  variant="secondary"
                  size="lg"
                  loading={saving === SaveMode.next}
                  disabled={rating === null || saving !== null}
                  onClick={() => void handleSave(SaveMode.next)}
                >
                  <BlurCrossfade swapKey={justSaved ? 'saved' : 'next'}>
                    {justSaved ? (
                      <span className="dl-button-label">
                        <Check size={18} weight="bold" aria-hidden="true" /> Saved
                      </span>
                    ) : (
                      'Next dish'
                    )}
                  </BlurCrossfade>
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  loading={saving === SaveMode.close}
                  disabled={rating === null || saving !== null}
                  onClick={() => void handleSave(SaveMode.close)}
                >
                  Save
                </Button>
              </div>
            </div>
          </Drawer.Body>
        </Drawer.Content>
      </BaseDrawer.VirtualKeyboardProvider>
    </Drawer.Root>
  );
}
