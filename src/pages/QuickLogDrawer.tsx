import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Button } from '../components/common/Button';
import { CloseButton } from '../components/common/CloseButton';
import { Container } from '../components/common/Container';
import { SearchInput } from '../components/common/SearchInput';
import { TextField } from '../components/common/TextField';
import { Badge } from '../components/display/Badge';
import { Banner } from '../components/display/Banner';
import { Field } from '../components/forms/Field';
import { FilterChipGroup } from '../components/forms/FilterChipGroup';
import { Drawer } from '../components/overlays/Drawer';
import { useToast } from '../components/overlays/Toast';
import { ApiError, createDish, fetchNearby } from '../domain/api';
import { compressDishPhoto } from '../domain/photoTools';
import { readStickyRestaurant, writeStickyRestaurant } from '../domain/stickySession';
import {
  formatDistanceMeters,
  type AreaSummary,
  type NearbyResponse,
  type RestaurantWithDishes,
} from '../domain/types';
import { Camera, Check, Images, MapPin, Plus, Target, Trash } from '../icons';
import { RatingPicker } from './RatingPicker';

export interface SelectedRestaurantTarget {
  id?: string;
  name: string;
  area: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  externalPlaceId?: string | null;
}

export interface QuickLogDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restaurants: RestaurantWithDishes[];
  areas: AreaSummary[];
  lockedRestaurant?: RestaurantWithDishes | null;
  onDishSaved: () => void;
}

export function QuickLogDrawer({
  open,
  onOpenChange,
  restaurants,
  areas,
  lockedRestaurant = null,
  onDishSaved,
}: QuickLogDrawerProps) {
  const toast = useToast();
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const libraryInputRef = useRef<HTMLInputElement | null>(null);

  const [selected, setSelected] = useState<SelectedRestaurantTarget | null>(null);
  const [pickingRestaurant, setPickingRestaurant] = useState(false);
  const [restaurantQuery, setRestaurantQuery] = useState('');
  const [newArea, setNewArea] = useState('');
  const [nearby, setNearby] = useState<NearbyResponse | null>(null);
  const [locating, setLocating] = useState(false);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);

  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dishName, setDishName] = useState('');
  const [rating, setRating] = useState<1 | 2 | 3 | 4 | 5 | null>(null);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedThisSession, setSavedThisSession] = useState(0);

  // Revoke object URL on change or unmount
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Initialize restaurant selection whenever drawer opens
  useEffect(() => {
    if (!open) return;
    setError(null);
    setGeoMessage(null);
    setSavedThisSession(0);

    if (lockedRestaurant) {
      setSelected({
        id: lockedRestaurant.id,
        name: lockedRestaurant.name,
        area: lockedRestaurant.area,
        address: lockedRestaurant.address,
        lat: lockedRestaurant.lat,
        lng: lockedRestaurant.lng,
      });
      setPickingRestaurant(false);
      return;
    }

    const sticky = readStickyRestaurant();
    if (sticky) {
      const stillExists = restaurants.find((r) => r.id === sticky.id);
      if (stillExists) {
        setSelected({
          id: stillExists.id,
          name: stillExists.name,
          area: stillExists.area,
          address: stillExists.address,
          lat: stillExists.lat,
          lng: stillExists.lng,
        });
        setPickingRestaurant(false);
        return;
      }
    }

    setSelected(null);
    setPickingRestaurant(true);
  }, [open, lockedRestaurant, restaurants]);

  function resetDishFields() {
    setPhotoBlob(null);
    setPreviewUrl(null);
    setDishName('');
    setRating(null);
    setNotes('');
    setError(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (libraryInputRef.current) libraryInputRef.current.value = '';
  }

  async function lookupCoords(lat: number, lng: number, autoSelectClosest = false) {
    setLocating(true);
    setGeoMessage(null);
    try {
      const res = await fetchNearby(lat, lng);
      setNearby(res);
      if (res.currentArea && !newArea) {
        setNewArea(res.currentArea);
      }
      if (autoSelectClosest && !selected) {
        const closestLogged = res.loggedNearby[0];
        if (closestLogged && closestLogged.distanceMeters <= 120) {
          setSelected({
            id: closestLogged.id,
            name: closestLogged.name,
            area: closestLogged.area,
            address: closestLogged.address,
            lat: closestLogged.lat,
            lng: closestLogged.lng,
          });
          setPickingRestaurant(false);
          setGeoMessage(`Matched ${closestLogged.name} from photo location`);
        }
      }
    } catch {
      setGeoMessage('Could not look up nearby places right now. You can still pick or type one.');
    } finally {
      setLocating(false);
    }
  }

  function requestDeviceGps() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoMessage('Location is not available in this browser.');
      return;
    }
    setLocating(true);
    setGeoMessage(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void lookupCoords(pos.coords.latitude, pos.coords.longitude, false);
      },
      () => {
        setLocating(false);
        setGeoMessage('Location permission denied. Pick a logged place or type a name below.');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 },
    );
  }

  async function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    const localUrl = URL.createObjectURL(file);
    setPreviewUrl(localUrl);
    const { blob, gps } = await compressDishPhoto(file);
    setPhotoBlob(blob);
    if (gps && !selected && !nearby) {
      void lookupCoords(gps.lat, gps.lng, true);
    }
  }

  function clearPhoto() {
    setPhotoBlob(null);
    setPreviewUrl(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (libraryInputRef.current) libraryInputRef.current.value = '';
  }

  const filteredExisting = useMemo(() => {
    const q = restaurantQuery.trim().toLowerCase();
    if (!q) return restaurants.slice(0, 6);
    return restaurants
      .filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.area.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [restaurants, restaurantQuery]);

  const areaChipOptions = useMemo(() => {
    const names = new Set<string>();
    if (nearby?.currentArea) names.add(nearby.currentArea);
    for (const a of areas.slice(0, 8)) names.add(a.area);
    return [...names].map((area) => ({ value: area, label: area }));
  }, [areas, nearby]);

  function selectTarget(target: SelectedRestaurantTarget) {
    setSelected(target);
    setPickingRestaurant(false);
    setRestaurantQuery('');
    setError(null);
  }

  function commitNewRestaurantFromQuery() {
    const trimmedName = restaurantQuery.trim();
    if (!trimmedName) return;
    const areaVal = newArea.trim() || nearby?.currentArea || 'Other';
    selectTarget({ name: trimmedName, area: areaVal });
  }

  async function handleSave(addAnother: boolean) {
    if (saving) return;

    let target = selected;
    if (!target && restaurantQuery.trim()) {
      target = {
        name: restaurantQuery.trim(),
        area: newArea.trim() || nearby?.currentArea || 'Other',
      };
    }

    if (!target) {
      setError('Pick or type the restaurant first.');
      setPickingRestaurant(true);
      return;
    }

    if (!rating) {
      setError('Tap a rating from 1 to 5.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const result = await createDish({
        restaurantId: target.id,
        restaurantName: target.id ? undefined : target.name,
        restaurantArea: target.id ? undefined : target.area,
        restaurantAddress: target.id ? undefined : target.address,
        lat: target.id ? undefined : target.lat,
        lng: target.id ? undefined : target.lng,
        externalPlaceId: target.id ? undefined : target.externalPlaceId,
        name: dishName.trim(),
        rating,
        notes: notes.trim() || null,
        photo: photoBlob,
      });

      writeStickyRestaurant({
        id: result.restaurant.id,
        name: result.restaurant.name,
        area: result.restaurant.area,
      });

      setSelected({
        id: result.restaurant.id,
        name: result.restaurant.name,
        area: result.restaurant.area,
        address: result.restaurant.address,
        lat: result.restaurant.lat,
        lng: result.restaurant.lng,
      });

      onDishSaved();

      if (addAnother) {
        setSavedThisSession((n) => n + 1);
        resetDishFields();
      } else {
        toast.add({
          type: 'success',
          title: 'Dish saved',
          description: `${dishName.trim() || 'Dish'} (${rating}/5) at ${result.restaurant.name}`,
        });
        resetDishFields();
        onOpenChange(false);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save dish. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Content>
        <Drawer.Header action={<CloseButton onClick={() => onOpenChange(false)} ariaLabel="Close quick log" />}>
          <Drawer.Title>Log dish</Drawer.Title>
        </Drawer.Header>

        <Drawer.Body>
          <div className="dl-log-form">
            {savedThisSession > 0 && (
              <Banner tone="success" icon={<Check size={16} weight="bold" />}>
                Saved {savedThisSession} {savedThisSession === 1 ? 'dish' : 'dishes'} at {selected?.name}. Ready for the next plate.
              </Banner>
            )}

            {error && <Banner tone="danger">{error}</Banner>}

            {/* Sticky Restaurant Selection */}
            {selected && !pickingRestaurant ? (
              <Container variant="panel" className="dl-restaurant-banner">
                <div className="dl-restaurant-info">
                  <div className="dl-row-inline">
                    <MapPin size={16} weight="fill" aria-hidden="true" />
                    <strong className="dl-dish-name">{selected.name}</strong>
                  </div>
                  <span className="dl-dish-sub">{selected.area}</span>
                </div>
                <Button variant="tinted" size="sm" onClick={() => setPickingRestaurant(true)}>
                  Change
                </Button>
              </Container>
            ) : (
              <Container variant="panel" className="dl-picker-panel">
                <div className="dl-row-between">
                  <span className="dl-dish-name">Where are you eating?</span>
                  <Button
                    variant="tinted"
                    size="sm"
                    icon={<Target size={16} />}
                    loading={locating}
                    onClick={requestDeviceGps}
                  >
                    Find nearby
                  </Button>
                </div>

                {geoMessage && <span className="dl-dish-sub">{geoMessage}</span>}

                <SearchInput
                  value={restaurantQuery}
                  onChange={setRestaurantQuery}
                  label="Search or type restaurant name"
                />

                {/* Nearby GPS suggestions */}
                {nearby && (nearby.loggedNearby.length > 0 || nearby.externalNearby.length > 0) && !restaurantQuery.trim() && (
                  <div className="dl-picker-suggestions">
                    {nearby.loggedNearby.map((r) => (
                      <Button
                        key={r.id}
                        variant="secondary"
                        size="sm"
                        className="dl-suggestion-row"
                        onClick={() =>
                          selectTarget({
                            id: r.id,
                            name: r.name,
                            area: r.area,
                            address: r.address,
                            lat: r.lat,
                            lng: r.lng,
                          })
                        }
                      >
                        <span>
                          {r.name} · {r.area}
                        </span>
                        <Badge tone="success">{formatDistanceMeters(r.distanceMeters)}</Badge>
                      </Button>
                    ))}
                    {nearby.externalNearby.slice(0, 5).map((p) => (
                      <Button
                        key={p.externalPlaceId}
                        variant="ghost"
                        size="sm"
                        className="dl-suggestion-row"
                        onClick={() =>
                          selectTarget({
                            name: p.name,
                            area: p.area,
                            address: p.address,
                            lat: p.lat,
                            lng: p.lng,
                            externalPlaceId: p.externalPlaceId,
                          })
                        }
                      >
                        <span>
                          {p.name} · {p.area}
                        </span>
                        <Badge tone="neutral">{formatDistanceMeters(p.distanceMeters)}</Badge>
                      </Button>
                    ))}
                  </div>
                )}

                {/* Existing logged restaurants */}
                {filteredExisting.length > 0 && (
                  <div className="dl-picker-suggestions">
                    {filteredExisting.map((r) => (
                      <Button
                        key={r.id}
                        variant="secondary"
                        size="sm"
                        className="dl-suggestion-row"
                        onClick={() =>
                          selectTarget({
                            id: r.id,
                            name: r.name,
                            area: r.area,
                            address: r.address,
                            lat: r.lat,
                            lng: r.lng,
                          })
                        }
                      >
                        <span>{r.name}</span>
                        <Badge tone="neutral">{r.area}</Badge>
                      </Button>
                    ))}
                  </div>
                )}

                {/* Create new restaurant inline */}
                {restaurantQuery.trim().length > 0 && (
                  <>
                    <Field label="Area or neighborhood">
                      <TextField
                        placeholder={nearby?.currentArea || 'e.g. West Village, Flushing, Downtown'}
                        value={newArea}
                        onChange={(e) => setNewArea(e.target.value)}
                      />
                    </Field>

                    {areaChipOptions.length > 0 && (
                      <div className="dl-area-strip">
                        <FilterChipGroup
                          label="Quick area suggestions"
                          options={areaChipOptions}
                          value={newArea ? [newArea] : []}
                          onValueChange={(vals) => {
                            if (vals[0]) setNewArea(vals[0]);
                          }}
                        />
                      </div>
                    )}

                    <Button
                      variant="tinted"
                      size="md"
                      icon={<Plus size={16} />}
                      onClick={commitNewRestaurantFromQuery}
                    >
                      Use &ldquo;{restaurantQuery.trim()}&rdquo; ({newArea.trim() || nearby?.currentArea || 'Other'})
                    </Button>
                  </>
                )}
              </Container>
            )}

            {/* Hidden file inputs for 1-tap camera or photo library */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              aria-label="Take dish photo"
              className="dl-hidden-input"
              onChange={(e) => {
                void handlePhotoChange(e);
              }}
            />
            <input
              ref={libraryInputRef}
              type="file"
              accept="image/*"
              aria-label="Choose dish photo from library"
              className="dl-hidden-input"
              onChange={(e) => {
                void handlePhotoChange(e);
              }}
            />

            {/* Photo capture or preview */}
            {previewUrl ? (
              <div className="dl-photo-preview-wrap">
                <img src={previewUrl} alt="Dish preview" className="dl-photo-preview-img" />
                <div className="dl-photo-preview-bar">
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Camera size={16} />}
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    Retake
                  </Button>
                  <Button variant="danger" size="sm" icon={<Trash size={16} />} onClick={clearPhoto}>
                    Remove
                  </Button>
                </div>
              </div>
            ) : (
              <div className="dl-photo-actions">
                <Button
                  variant="tinted"
                  size="lg"
                  icon={<Camera size={20} />}
                  onClick={() => cameraInputRef.current?.click()}
                >
                  Take photo
                </Button>
                <Button
                  variant="secondary"
                  size="lg"
                  icon={<Images size={20} />}
                  onClick={() => libraryInputRef.current?.click()}
                >
                  Library
                </Button>
              </div>
            )}

            {/* 1 to 5 Rating Tap Bar */}
            <RatingPicker value={rating} onChange={setRating} disabled={saving} />

            {/* Dish Name & Optional Note */}
            <Field label="Dish name (optional, can add later)">
              <TextField
                placeholder="e.g. Spicy Vodka Rigatoni, Pork Soup Dumplings"
                value={dishName}
                onChange={(e) => setDishName(e.target.value)}
                disabled={saving}
              />
            </Field>

            <Field label="Quick note (optional)">
              <TextField
                placeholder="e.g. Shared with Mom, ask for extra crispy"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                disabled={saving}
              />
            </Field>

            {/* Save actions */}
            <div className="dl-action-pair">
              <Button
                variant="secondary"
                size="lg"
                loading={saving}
                disabled={rating === null}
                onClick={() => void handleSave(false)}
              >
                Save &amp; Done
              </Button>
              <Button
                variant="primary"
                size="lg"
                loading={saving}
                disabled={rating === null}
                onClick={() => void handleSave(true)}
              >
                Save + Next Dish
              </Button>
            </div>
          </div>
        </Drawer.Body>
      </Drawer.Content>
    </Drawer.Root>
  );
}
