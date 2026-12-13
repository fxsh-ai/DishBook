import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '../components/common/Button';
import { TextField } from '../components/common/TextField';
import { Banner } from '../components/display/Banner';
import { Field, Form } from '../components/forms/Field';
import { AlertDialog, Dialog } from '../components/overlays/Dialog';
import { ApiError, deleteRestaurant, updateRestaurant } from '../domain/api';
import type { Restaurant } from '../domain/types';

export interface EditRestaurantDialogProps {
  restaurant: Restaurant | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: (restaurant: Restaurant) => void;
  onDeleted: (id: string) => void;
}

export function EditRestaurantDialog({
  restaurant,
  open,
  onOpenChange,
  onUpdated,
  onDeleted,
}: EditRestaurantDialogProps) {
  const [name, setName] = useState('');
  const [area, setArea] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (restaurant && open) {
      setName(restaurant.name);
      setArea(restaurant.area);
      setAddress(restaurant.address ?? '');
      setError(null);
      setConfirmDeleteOpen(false);
    }
  }, [restaurant, open]);

  if (!restaurant) return null;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!restaurant || !name.trim() || !area.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await updateRestaurant(restaurant.id, {
        name: name.trim(),
        area: area.trim(),
        address: address.trim() || null,
      });
      onUpdated(res.restaurant);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save restaurant');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!restaurant || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteRestaurant(restaurant.id);
      setConfirmDeleteOpen(false);
      onOpenChange(false);
      onDeleted(restaurant.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete restaurant');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Content size="lg">
          <Dialog.Title>Edit restaurant</Dialog.Title>
          <Dialog.Description>Update the restaurant name, neighborhood area, or address.</Dialog.Description>

          {error && <Banner tone="danger">{error}</Banner>}

          <Form
            onSubmit={(e) => {
              void handleSave(e);
            }}
          >
            <Field label="Restaurant name">
              <TextField value={name} onChange={(e) => setName(e.target.value)} disabled={saving} />
            </Field>
            <Field label="Area or neighborhood">
              <TextField value={area} onChange={(e) => setArea(e.target.value)} disabled={saving} />
            </Field>
            <Field label="Address (optional)">
              <TextField value={address} onChange={(e) => setAddress(e.target.value)} disabled={saving} />
            </Field>

            <Dialog.Actions>
              <Button
                type="submit"
                variant="primary"
                loading={saving}
                disabled={!name.trim() || !area.trim()}
              >
                Save changes
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={saving}
                onClick={() => setConfirmDeleteOpen(true)}
              >
                Delete place
              </Button>
              <Dialog.Close render={<Button variant="secondary">Cancel</Button>} />
            </Dialog.Actions>
          </Form>
        </Dialog.Content>
      </Dialog.Root>

      <AlertDialog.Root open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialog.Content>
          <AlertDialog.Title>Delete {restaurant.name}?</AlertDialog.Title>
          <AlertDialog.Description>
            This permanently deletes the restaurant and all of its logged dishes and photos.
          </AlertDialog.Description>
          <AlertDialog.Actions>
            <Button
              variant="danger"
              loading={deleting}
              onClick={() => {
                void handleDelete();
              }}
            >
              Delete permanently
            </Button>
            <AlertDialog.Close render={<Button variant="secondary">Keep</Button>} />
          </AlertDialog.Actions>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </>
  );
}
