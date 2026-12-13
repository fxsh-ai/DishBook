import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Button } from '../components/common/Button';
import { CloseButton } from '../components/common/CloseButton';
import { TextField } from '../components/common/TextField';
import { Banner } from '../components/display/Banner';
import { Field } from '../components/forms/Field';
import { AlertDialog } from '../components/overlays/Dialog';
import { Drawer } from '../components/overlays/Drawer';
import { useToast } from '../components/overlays/Toast';
import { ApiError, deleteDish, updateDish } from '../domain/api';
import { compressDishPhoto } from '../domain/photoTools';
import type { Dish } from '../domain/types';
import { Camera, Trash } from '../icons';
import { RatingPicker } from './RatingPicker';

export interface EditDishDrawerProps {
  dish: Dish | null;
  restaurantName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => void;
}

export function EditDishDrawer({
  dish,
  restaurantName,
  open,
  onOpenChange,
  onUpdated,
}: EditDishDrawerProps) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [name, setName] = useState('');
  const [rating, setRating] = useState<1 | 2 | 3 | 4 | 5>(4);
  const [notes, setNotes] = useState('');
  const [newPhotoBlob, setNewPhotoBlob] = useState<Blob | null>(null);
  const [newPreviewUrl, setNewPreviewUrl] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (newPreviewUrl) URL.revokeObjectURL(newPreviewUrl);
    };
  }, [newPreviewUrl]);

  useEffect(() => {
    if (dish && open) {
      setName(dish.name);
      setRating((Math.min(5, Math.max(1, dish.rating)) as 1 | 2 | 3 | 4 | 5) || 4);
      setNotes(dish.notes ?? '');
      setNewPhotoBlob(null);
      setNewPreviewUrl(null);
      setRemovePhoto(false);
      setError(null);
      setConfirmDeleteOpen(false);
    }
  }, [dish, open]);

  if (!dish) return null;

  const displayedPhoto = removePhoto ? null : newPreviewUrl ?? dish.photoUrl;

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setRemovePhoto(false);
    setNewPreviewUrl(URL.createObjectURL(file));
    const { blob } = await compressDishPhoto(file);
    setNewPhotoBlob(blob);
  }

  async function handleSave() {
    if (!dish || saving) return;
    setSaving(true);
    setError(null);
    try {
      await updateDish(dish.id, {
        name: name.trim(),
        rating,
        notes: notes.trim() || null,
        photo: newPhotoBlob,
        removePhoto: removePhoto && !newPhotoBlob,
      });
      toast.add({ type: 'success', title: 'Dish updated' });
      onUpdated();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update dish');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!dish || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteDish(dish.id);
      toast.add({ type: 'info', title: 'Dish deleted' });
      setConfirmDeleteOpen(false);
      onOpenChange(false);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete dish');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <Drawer.Root open={open} onOpenChange={onOpenChange}>
        <Drawer.Content>
          <Drawer.Header action={<CloseButton onClick={() => onOpenChange(false)} ariaLabel="Close edit dish" />}>
            <Drawer.Title>{restaurantName}</Drawer.Title>
          </Drawer.Header>

          <Drawer.Body>
            <div className="dl-log-form">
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
                  <img
                    src={displayedPhoto}
                    alt={name || 'Dish photo'}
                    className="dl-dish-lightbox"
                  />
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
                <Button
                  variant="tinted"
                  size="md"
                  icon={<Camera size={18} />}
                  onClick={() => fileRef.current?.click()}
                >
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
                <Button
                  variant="destructive"
                  size="lg"
                  disabled={saving}
                  onClick={() => setConfirmDeleteOpen(true)}
                >
                  Delete
                </Button>
                <Button variant="primary" size="lg" loading={saving} onClick={() => void handleSave()}>
                  Save changes
                </Button>
              </div>
            </div>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Root>

      <AlertDialog.Root open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialog.Content>
          <AlertDialog.Title>Delete this dish?</AlertDialog.Title>
          <AlertDialog.Description>
            This removes the dish and its photo from your family log.
          </AlertDialog.Description>
          <AlertDialog.Actions>
            <Button variant="danger" loading={deleting} onClick={() => void handleDelete()}>
              Delete dish
            </Button>
            <AlertDialog.Close render={<Button variant="secondary">Cancel</Button>} />
          </AlertDialog.Actions>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </>
  );
}
