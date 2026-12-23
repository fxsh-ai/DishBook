import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence } from 'motion/react';
import { Button } from '../components/common/Button';
import { CloseButton } from '../components/common/CloseButton';
import { Presence } from '../components/common/Presence';
import { TextField } from '../components/common/TextField';
import { Banner } from '../components/display/Banner';
import { Field, Form } from '../components/forms/Field';
import { HoldToConfirm } from '../components/gestures/HoldToConfirm';
import { Drawer } from '../components/overlays/Drawer';
import { ApiError, deleteRestaurant, updateRestaurant } from '../domain/api';
import type { Restaurant } from '../domain/types';
import { Trash } from '../icons';
import type { BackgroundUpdateRestaurantJob } from './useBackgroundSaves';
import { useSheetSwipeDismiss } from './useSheetSwipeDismiss';

/** Deleting a place takes all its dishes, so the hold is longer than a dish's. */
const DELETE_PLACE_HOLD_MS = 1600;

export interface EditRestaurantDrawerProps {
  restaurant: Restaurant;
  dishCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => void;
  onDeleted: () => void;
  onEnqueueUpdate?: (job: BackgroundUpdateRestaurantJob) => void;
  onEnqueueDelete?: (restaurantId: string) => void;
}

/** The same sheet as editing a dish: fields, then hold to delete beside Save. */
export function EditRestaurantDrawer({
  restaurant,
  dishCount,
  open,
  onOpenChange,
  onUpdated,
  onDeleted,
  onEnqueueUpdate,
  onEnqueueDelete,
}: EditRestaurantDrawerProps) {
  const [name, setName] = useState('');
  const [area, setArea] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const skipAutoSaveRef = useRef(false);
  const closeRequestRef = useRef<() => void>(() => onOpenChange(false));
  useSheetSwipeDismiss(bodyRef, open, () => closeRequestRef.current());

  useEffect(() => {
    if (!open) return;
    skipAutoSaveRef.current = false;
    setName(restaurant.name);
    setArea(restaurant.area);
    setAddress(restaurant.address ?? '');
    setError(null);
  }, [restaurant, open]);

  async function run(action: () => Promise<void>, failure: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : failure);
    } finally {
      setBusy(false);
    }
  }

  function commitSave(autoSaved = false) {
    const cleanName = name.trim();
    const cleanArea = area.trim();
    if (!cleanName || !cleanArea) return;
    const payload = { name: cleanName, area: cleanArea, address: address.trim() || null };

    if (onEnqueueUpdate) {
      skipAutoSaveRef.current = true;
      onEnqueueUpdate({ restaurantId: restaurant.id, payload, autoSaved });
      onOpenChange(false);
      return;
    }

    void run(async () => {
      await updateRestaurant(restaurant.id, payload);
      skipAutoSaveRef.current = true;
      onOpenChange(false);
      onUpdated();
    }, 'Could not save the place');
  }

  function handleSave(e: FormEvent) {
    e.preventDefault();
    commitSave(false);
  }

  function handleDelete() {
    skipAutoSaveRef.current = true;
    if (onEnqueueDelete) {
      onEnqueueDelete(restaurant.id);
      onOpenChange(false);
      onDeleted();
      return;
    }
    void run(async () => {
      await deleteRestaurant(restaurant.id);
      onOpenChange(false);
      onDeleted();
    }, 'Could not delete the place');
  }

  function handleDismiss() {
    if (skipAutoSaveRef.current) {
      onOpenChange(false);
      return;
    }
    const cleanName = name.trim();
    const cleanArea = area.trim();
    const cleanAddr = address.trim() || null;
    const isDirty =
      cleanName !== restaurant.name || cleanArea !== restaurant.area || cleanAddr !== (restaurant.address ?? null);
    if (isDirty && cleanName && cleanArea) {
      commitSave(true);
      return;
    }
    onOpenChange(false);
  }

  closeRequestRef.current = handleDismiss;

  const dishes = dishCount === 1 ? '1 dish' : `${dishCount} dishes`;

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else handleDismiss();
      }}
    >
      <Drawer.Content>
        <Drawer.Header action={<CloseButton onClick={handleDismiss} ariaLabel="Close edit place" />}>
          <Drawer.Title>Edit place</Drawer.Title>
        </Drawer.Header>
        <Drawer.Body>
          <div ref={bodyRef}>
            <Form onSubmit={handleSave} className="dl-log-form">
              <AnimatePresence initial={false}>
                {error && (
                  <Presence key="error" expand collapse>
                    <Banner tone="danger">{error}</Banner>
                  </Presence>
                )}
              </AnimatePresence>
              <Field label="Name">
                <TextField
                  value={name}
                  placeholder="e.g. Rumba Cubana"
                  onChange={(e) => setName(e.target.value)}
                  disabled={busy}
                />
              </Field>
              <Field label="Area">
                <TextField
                  value={area}
                  placeholder="e.g. Fort Lee"
                  onChange={(e) => setArea(e.target.value)}
                  disabled={busy}
                />
              </Field>
              <Field label="Address (optional)">
                <TextField
                  value={address}
                  placeholder="e.g. 12 Main St"
                  onChange={(e) => setAddress(e.target.value)}
                  disabled={busy}
                />
              </Field>
              <p className="dl-log-hint">Deleting removes the place and its {dishes}.</p>
              <div className="dl-action-pair">
                <HoldToConfirm
                  label="Hold to delete"
                  confirmedLabel="Deleted"
                  icon={<Trash size={18} />}
                  holdMs={DELETE_PLACE_HOLD_MS}
                  disabled={busy}
                  onConfirm={handleDelete}
                />
                <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!name.trim() || !area.trim()}>
                  Save
                </Button>
              </div>
            </Form>
          </div>
        </Drawer.Body>
      </Drawer.Content>
    </Drawer.Root>
  );
}
