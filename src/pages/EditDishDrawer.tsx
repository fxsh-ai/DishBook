import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Button } from '../components/common/Button';
import { CloseButton } from '../components/common/CloseButton';
import { TextField } from '../components/common/TextField';
import { Banner } from '../components/display/Banner';
import { Field } from '../components/forms/Field';
import { HoldToConfirm } from '../components/gestures/HoldToConfirm';
import { Drawer } from '../components/overlays/Drawer';
import { useToast } from '../components/overlays/Toast';
import { ApiError, updateDish } from '../domain/api';
import {
  averageEaterRatings,
  formatEaters,
  parseEaterRatings,
  parseEaters,
  type EaterRatings,
} from '../domain/family';
import { compressDishPhoto } from '../domain/photoTools';
import type { Dish } from '../domain/types';
import { Camera, Trash } from '../icons';
import { useDeleteDish } from './useDeleteDish';
import { RatingPicker } from './RatingPicker';
import type { BackgroundUpdateDishJob } from './useBackgroundSaves';
import { useSheetSwipeDismiss } from './useSheetSwipeDismiss';
import { WhoAtePicker } from './WhoAtePicker';

export interface EditDishDrawerProps {
  dish: Dish | null;
  restaurantName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => void;
  onEnqueueUpdate?: (job: BackgroundUpdateDishJob) => void;
  onEnqueueDelete?: (restaurantId: string, dishId: string) => void;
}

export function EditDishDrawer({
  dish,
  restaurantName,
  open,
  onOpenChange,
  onUpdated,
  onEnqueueUpdate,
  onEnqueueDelete,
}: EditDishDrawerProps) {
  const toast = useToast();
  const skipAutoSaveRef = useRef(false);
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

  useEffect(() => {
    return () => {
      if (newPreviewUrl) URL.revokeObjectURL(newPreviewUrl);
    };
  }, [newPreviewUrl]);

  useEffect(() => {
    if (dish && open) {
      skipAutoSaveRef.current = false;
      setCachedDish(dish);
      setName(dish.name);
      setRating(
        dish.rating === null ? null : ((Math.min(5, Math.max(1, dish.rating)) as 1 | 2 | 3 | 4 | 5) || 4),
      );
      setNotes(dish.notes ?? '');
      setEaters(parseEaters(dish.loggedBy));
      setEaterRatings(parseEaterRatings(dish.loggedBy));
      photoCompressionRef.current = null;
      setNewPhotoBlob(null);
      setNewPreviewUrl(null);
      setRemovePhoto(false);
      setError(null);
    }
  }, [dish, open]);

  const displayedPhoto = removePhoto ? null : (newPreviewUrl ?? activeDish?.photoUrl ?? null);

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

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setRemovePhoto(false);
    setNewPhotoBlob(null);
    setNewPreviewUrl(URL.createObjectURL(file));
    const compression = compressDishPhoto(file).then(({ blob }) => {
      if (photoCompressionRef.current === compression) {
        setNewPhotoBlob(blob);
      }
      return blob;
    });
    photoCompressionRef.current = compression;
  }

  async function handleSave(autoSaved = false) {
    if (!activeDish || saving) return;
    const hasNewPhoto = Boolean(newPhotoBlob || photoCompressionRef.current);
    const photoPromise = newPhotoBlob ? Promise.resolve(newPhotoBlob) : photoCompressionRef.current;
    const effectiveRating = rating ?? averageEaterRatings(eaters, eaterRatings);
    const payload = {
      name: name.trim(),
      rating: effectiveRating,
      notes: notes.trim() || null,
      loggedBy: formatEaters(eaters, eaterRatings),
      removePhoto: removePhoto && !hasNewPhoto,
    };

    if (onEnqueueUpdate) {
      skipAutoSaveRef.current = true;
      onEnqueueUpdate({
        dishId: activeDish.id,
        restaurantId: activeDish.restaurantId,
        payload,
        photoPromise,
        previewUrl: newPreviewUrl,
        autoSaved,
      });
      onOpenChange(false);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const photo = photoPromise ? await photoPromise : null;
      await updateDish(activeDish.id, { ...payload, photo });
      toast.add({ type: 'success', title: autoSaved ? 'Auto-saved' : 'Dish updated' });
      onUpdated();
      skipAutoSaveRef.current = true;
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update dish');
    } finally {
      setSaving(false);
    }
  }

  function handleDismiss() {
    if (skipAutoSaveRef.current || !activeDish) {
      onOpenChange(false);
      return;
    }
    const effectiveRating = rating ?? averageEaterRatings(eaters, eaterRatings);
    const normalizedOriginalLoggedBy = formatEaters(
      parseEaters(activeDish.loggedBy),
      parseEaterRatings(activeDish.loggedBy),
    );
    const isDirty =
      name.trim() !== activeDish.name ||
      effectiveRating !== activeDish.rating ||
      (notes.trim() || null) !== (activeDish.notes ?? null) ||
      formatEaters(eaters, eaterRatings) !== normalizedOriginalLoggedBy ||
      Boolean(newPhotoBlob || photoCompressionRef.current) ||
      (removePhoto && Boolean(activeDish.photoUrl));

    if (isDirty) {
      void handleSave(true);
      return;
    }
    onOpenChange(false);
  }

  closeRequestRef.current = handleDismiss;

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
            <Drawer.Title>{restaurantName}</Drawer.Title>
          </Drawer.Header>

          <Drawer.Body>
            <div className="dl-log-form" ref={formRef}>
              {error && <Banner tone="danger">{error}</Banner>}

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

              <RatingPicker value={rating} onChange={setRating} disabled={saving} />

              <Field label="Dish name">
                <TextField
                  placeholder="Name this dish"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={saving}
                />
              </Field>

              <WhoAtePicker
                value={eaters}
                onChange={handleEatersChange}
                ratings={eaterRatings}
                onRatingsChange={handleEaterRatingsChange}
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
                <Button variant="primary" size="lg" loading={saving} onClick={() => void handleSave(false)}>
                  Save changes
                </Button>
              </div>
            </div>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Root>
    </>
  );
}
