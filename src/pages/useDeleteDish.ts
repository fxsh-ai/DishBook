import { useState } from 'react';
import { useToast } from '../components/overlays/Toast';
import { ApiError, deleteDish } from '../domain/api';
import type { Dish } from '../domain/types';

/**
 * Deletes a dish with no confirm dialog: callers reach it through a deliberate gesture
 * (a long-press menu or a hold-to-delete button), so a pop-up would only ask twice.
 */
export function useDeleteDish(onDeleted: () => void) {
  const toast = useToast();
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function remove(dish: Dish) {
    if (deletingId) return;
    setDeletingId(dish.id);
    try {
      await deleteDish(dish.id);
      toast.add({ type: 'info', title: `Deleted ${dish.name || 'dish'}` });
      onDeleted();
    } catch (err) {
      toast.add({ type: 'error', title: err instanceof ApiError ? err.message : 'Could not delete dish' });
    } finally {
      setDeletingId(null);
    }
  }

  return { remove, deletingId };
}
