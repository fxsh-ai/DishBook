import { useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { Button } from '../components/common/Button';
import { Presence } from '../components/common/Presence';
import { Banner } from '../components/display/Banner';
import { AlertDialog } from '../components/overlays/Dialog';
import { useToast } from '../components/overlays/Toast';
import { ApiError, deleteDish } from '../domain/api';
import type { Dish } from '../domain/types';

export interface DeleteDishDialogProps {
  /** The dish to delete; null keeps the dialog closed. */
  dish: Dish | null;
  onClose: () => void;
  onDeleted: () => void;
}

export function DeleteDishDialog({ dish, onClose, onDeleted }: DeleteDishDialogProps) {
  const toast = useToast();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete() {
    if (!dish || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteDish(dish.id);
      toast.add({ type: 'info', title: 'Dish deleted' });
      onClose();
      onDeleted();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete dish');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <AlertDialog.Root
      open={dish !== null}
      onOpenChange={(open) => {
        if (open) return;
        setError(null);
        onClose();
      }}
    >
      <AlertDialog.Content>
        <AlertDialog.Title>Delete {dish?.name ? `“${dish.name}”` : 'this dish'}?</AlertDialog.Title>
        <AlertDialog.Description>This removes the dish and its photo from your family log.</AlertDialog.Description>
        <AnimatePresence initial={false}>
          {error && (
            <Presence key="error" expand collapse>
              <Banner tone="danger">{error}</Banner>
            </Presence>
          )}
        </AnimatePresence>
        <AlertDialog.Actions>
          <Button variant="danger" loading={deleting} onClick={() => void handleDelete()}>
            Delete dish
          </Button>
          <AlertDialog.Close render={<Button variant="secondary">Cancel</Button>} />
        </AlertDialog.Actions>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}
