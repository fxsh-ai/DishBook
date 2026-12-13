import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Button } from '../components/common/Button';
import { CloseButton } from '../components/common/CloseButton';
import { Container } from '../components/common/Container';
import { SearchInput } from '../components/common/SearchInput';
import { TextField } from '../components/common/TextField';
import { Badge } from '../components/display/Badge';
import { Banner } from '../components/display/Banner';
import { Field } from '../components/forms/Field';
import { Drawer } from '../components/overlays/Drawer';
import { useToast } from '../components/overlays/Toast';
import { ApiError, createDish, fetchNearby } from '../domain/api';
import { compressDishPhoto } from '../domain/photoTools';
import { readStickyRestaurant, writeStickyRestaurant } from '../domain/stickySession';
import {
  formatDistanceMeters,
  type AreaSummary,
  type ExternalNearbyPlace,
  type NearbyResponse,
  type RestaurantWithDishes,
} from '../domain/types';
import { Camera, Check, Images, MapPin, Plus, Trash } from '../icons';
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
  areas: _areas,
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
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [nearby, setNearby] = useState<NearbyResponse | null>(null);
  const [textMatches, setTextMatches] = useState<ExternalNearbyPlace[]>([]);
  const [locating, setLocating] = useState(false);

  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dishName, setDishName] = useState('');
  const [rating, setRating] = useState<1 | 2 | 3 | 4 | 5 | null>(null);
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedThisSession, setSavedThisSession] = useState(0);

  // Revoke object URL on change or unmount
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Auto-detect nearby places silently when drawer opens without a locked restaurant
  useEffect(() => {
    if (!open) return;
    setError(null);
    setSavedThisSession(0);
    setShowNotes(false);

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

    if (typeof navigator !== 'undefined' && navigator.geolocation && !nearby) {
      setLocating(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          setUserCoords(coords);
          void fetchNearby({ lat: coords.lat, lng: coords.lng })
            .then((res) => {
              setNearby(res);
              if (res.currentArea) setNewArea((prev) => prev || res.currentArea || '');
            })
            .catch(() => {})
            .finally(() => setLocating(false));
        },
        () => {
          setLocating(false);
        },
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 120_000 },
      );
    }
  }, [open, lockedRestaurant, restaurants, nearby]);

  // Live type-ahead place search when user types a restaurant name
  useEffect(() => {
    if (!open || !pickingRestaurant) return;
    const q = restaurantQuery.trim();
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
  }, [open, pickingRestaurant, restaurantQuery, userCoords]);

  function resetDishFields() {
    setPhotoBlob(null);
    setPreviewUrl(null);
    setDishName('');
    setRating(null);
    setNotes('');
    setShowNotes(false);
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
    if (gps && !selected) {
      setUserCoords(gps);
      void fetchNearby({ lat: gps.lat, lng: gps.lng })
        .then((res) => {
          setNearby(res);
          if (res.currentArea) setNewArea((prev) => prev || res.currentArea || '');
        })
        .catch(() => {});
    }
  }

  function clearPhoto() {
    setPhotoBlob(null);
    setPreviewUrl(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (libraryInputRef.current) libraryInputRef.current.value = '';
  }

  const quickSuggestions = useMemo(() => {
    const q = restaurantQuery.trim().toLowerCase();
    const items: Array<{ key: string; target: SelectedRestaurantTarget; meta: string }> = [];
    const seen = new Set<string>();

    const add = (key: string, target: SelectedRestaurantTarget, meta: string) => {
      const norm = target.name.trim().toLowerCase();
      if (seen.has(norm)) return;
      seen.add(norm);
      items.push({ key, target, meta });
    };

    if (!q) {
      for (const r of nearby?.loggedNearby.slice(0, 3) ?? []) {
        add(
          `logged-${r.id}`,
          { id: r.id, name: r.name, area: r.area, address: r.address, lat: r.lat, lng: r.lng },
          formatDistanceMeters(r.distanceMeters),
        );
      }
      for (const p of nearby?.externalNearby.slice(0, 4) ?? []) {
        add(
          `ext-${p.externalPlaceId}`,
          {
            name: p.name,
            area: p.area,
            address: p.address,
            lat: p.lat,
            lng: p.lng,
            externalPlaceId: p.externalPlaceId,
          },
          formatDistanceMeters(p.distanceMeters),
        );
      }
      if (items.length < 4) {
        for (const r of restaurants.slice(0, 4)) {
          add(
            `recent-${r.id}`,
            { id: r.id, name: r.name, area: r.area, address: r.address, lat: r.lat, lng: r.lng },
            r.area,
          );
        }
      }
      return items.slice(0, 5);
    }

    for (const r of restaurants) {
      if (r.name.toLowerCase().includes(q) || r.area.toLowerCase().includes(q)) {
        add(
          `match-${r.id}`,
          { id: r.id, name: r.name, area: r.area, address: r.address, lat: r.lat, lng: r.lng },
          r.area,
        );
      }
    }
    for (const p of textMatches) {
      add(
        `photon-${p.externalPlaceId}`,
        {
          name: p.name,
          area: p.area,
          address: p.address,
          lat: p.lat,
          lng: p.lng,
          externalPlaceId: p.externalPlaceId,
        },
        p.area,
      );
    }
    return items.slice(0, 5);
  }, [restaurantQuery, nearby, restaurants, textMatches]);

  function selectTarget(target: SelectedRestaurantTarget) {
    setSelected(target);
    setPickingRestaurant(false);
    setRestaurantQuery('');
    setError(null);
  }

  async function handleSave(addAnother: boolean) {
    if (saving) return;

    let target = selected;
    if (!target && restaurantQuery.trim()) {
      target = {
        name: restaurantQuery.trim(),
        area: newArea.trim() || nearby?.currentArea || 'Paramus',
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
          title: 'Saved',
          description: `${dishName.trim() || 'Dish'} (${rating}/5) at ${result.restaurant.name}`,
        });
        resetDishFields();
        onOpenChange(false);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save dish.');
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
          <div className="dl-log-form dl-log-compact">
            {savedThisSession > 0 && (
              <Banner tone="success" icon={<Check size={16} weight="bold" />}>
                Saved {savedThisSession} at {selected?.name}. Ready for next dish.
              </Banner>
            )}

            {error && <Banner tone="danger">{error}</Banner>}

            {/* Restaurant Bar or Inline Auto-Suggest */}
            {selected && !pickingRestaurant ? (
              <Container variant="panel" className="dl-restaurant-banner">
                <div className="dl-row-inline">
                  <MapPin size={16} aria-hidden="true" />
                  <strong className="dl-dish-name">{selected.name}</strong>
                  <span className="dl-dish-sub">· {selected.area}</span>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setPickingRestaurant(true)}>
                  Change
                </Button>
              </Container>
            ) : (
              <div className="dl-picker-compact">
                <SearchInput
                  value={restaurantQuery}
                  onChange={setRestaurantQuery}
                  label="Restaurant name"
                />

                {quickSuggestions.length > 0 && (
                  <div className="dl-suggestion-chips" role="list" aria-label="Suggested restaurants">
                    {quickSuggestions.map((s) => (
                      <Button
                        key={s.key}
                        variant="secondary"
                        size="sm"
                        className="dl-suggestion-chip"
                        onClick={() => selectTarget(s.target)}
                      >
                        <span>{s.target.name}</span>
                        <Badge tone="neutral">{s.meta}</Badge>
                      </Button>
                    ))}
                  </div>
                )}

                {locating && quickSuggestions.length === 0 && (
                  <span className="dl-dish-sub">Finding nearby restaurants...</span>
                )}

                {restaurantQuery.trim().length > 0 && (
                  <div className="dl-inline-new-place">
                    <TextField
                      placeholder={nearby?.currentArea ? `City (${nearby.currentArea})` : 'City / town'}
                      value={newArea}
                      onChange={(e) => setNewArea(e.target.value)}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Plus size={14} />}
                      onClick={() =>
                        selectTarget({
                          name: restaurantQuery.trim(),
                          area: newArea.trim() || nearby?.currentArea || 'Paramus',
                        })
                      }
                    >
                      Use
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Hidden file inputs */}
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

            {/* Compact Photo Row (fits on one screen without scrolling) */}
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

            {/* 1 to 5 Rating Row */}
            <RatingPicker value={rating} onChange={setRating} disabled={saving} />

            {/* Dish Name + Collapsible Note */}
            <div className="dl-dish-input-row">
              <div className="dl-toolbar-grow">
                <TextField
                  placeholder="Dish name (optional)"
                  aria-label="Dish name"
                  value={dishName}
                  onChange={(e) => setDishName(e.target.value)}
                  disabled={saving}
                />
              </div>
              {!showNotes && (
                <Button variant="ghost" size="sm" onClick={() => setShowNotes(true)}>
                  + Note
                </Button>
              )}
            </div>

            {showNotes && (
              <Field label="Note">
                <TextField
                  placeholder="Optional note"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  disabled={saving}
                />
              </Field>
            )}

            {/* Save Actions */}
            <div className="dl-action-pair">
              <Button
                variant="secondary"
                size="md"
                loading={saving}
                disabled={rating === null}
                onClick={() => void handleSave(false)}
              >
                Save
              </Button>
              <Button
                variant="primary"
                size="md"
                loading={saving}
                disabled={rating === null}
                onClick={() => void handleSave(true)}
              >
                Save + Next
              </Button>
            </div>
          </div>
        </Drawer.Body>
      </Drawer.Content>
    </Drawer.Root>
  );
}
