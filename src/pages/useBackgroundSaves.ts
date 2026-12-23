import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../components/overlays/Toast';
import { ApiError, createDish, updateDish, type CreateDishPayload, type UpdateDishPayload } from '../domain/api';
import type { Dish, Restaurant } from '../domain/types';

export interface BackgroundCreateDishJob {
  payload: Omit<CreateDishPayload, 'photo'>;
  photoPromise: Promise<Blob | null> | null;
  hasPhoto: boolean;
  placeName: string;
}

export interface BackgroundUpdateDishJob {
  dishId: string;
  payload: Omit<UpdateDishPayload, 'photo'>;
  photoPromise: Promise<Blob | null> | null;
}

type QueueTask = () => Promise<void>;

export function formatSavedDishDescription(
  dishName: string,
  rating: number | null,
  hasPhoto: boolean,
  placeName: string,
): string {
  const label = dishName.trim() || (hasPhoto ? 'Photo' : 'Dish');
  const ratingPart = rating !== null ? ` (${rating}/5)` : '';
  return `${label}${ratingPart} at ${placeName}`;
}

export function useBackgroundSaves({
  onDishCreated,
  onDishUpdated,
  onViewPlace,
}: {
  onDishCreated: (created: { dish: Dish; restaurant: Restaurant }) => void;
  onDishUpdated: (dish: Dish) => void;
  onViewPlace: (restaurantId: string) => void;
}) {
  const toast = useToast();
  const [pendingCount, setPendingCount] = useState(0);
  const queueRef = useRef<QueueTask[]>([]);
  const runningRef = useRef(false);

  // Warn the user if they try to close or refresh the tab while background saves are still uploading.
  useEffect(() => {
    if (pendingCount === 0) return undefined;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [pendingCount]);

  const drain = useCallback(() => {
    if (runningRef.current) return;
    runningRef.current = true;
    const runNext = () => {
      const task = queueRef.current.shift();
      if (!task) {
        runningRef.current = false;
        return;
      }
      void task().finally(() => {
        setPendingCount((n) => Math.max(0, n - 1));
        runNext();
      });
    };
    runNext();
  }, []);

  const enqueueTask = useCallback(
    (task: QueueTask) => {
      queueRef.current.push(task);
      setPendingCount((n) => n + 1);
      drain();
    },
    [drain],
  );

  const enqueueCreate = useCallback(
    (job: BackgroundCreateDishJob) => {
      const run: QueueTask = async () => {
        try {
          const photo = job.photoPromise ? await job.photoPromise : null;
          const result = await createDish({ ...job.payload, photo });
          onDishCreated(result);
          toast.add({
            type: 'success',
            title: 'Saved',
            description: formatSavedDishDescription(
              job.payload.name,
              job.payload.rating,
              job.hasPhoto || photo !== null,
              result.restaurant.name,
            ),
            actionProps: {
              children: 'View',
              onClick: () => onViewPlace(result.restaurant.id),
            },
          });
        } catch (err) {
          toast.add({
            type: 'error',
            title: `Could not save to ${job.placeName}`,
            description: err instanceof ApiError ? err.message : 'Check your connection and retry.',
            timeout: 0,
            actionProps: {
              children: 'Retry',
              onClick: () => enqueueTask(run),
            },
          });
        }
      };
      enqueueTask(run);
    },
    [enqueueTask, onDishCreated, onViewPlace, toast],
  );

  const enqueueUpdate = useCallback(
    (job: BackgroundUpdateDishJob) => {
      const run: QueueTask = async () => {
        try {
          const photo = job.photoPromise ? await job.photoPromise : null;
          const result = await updateDish(job.dishId, { ...job.payload, photo });
          onDishUpdated(result.dish);
          toast.add({ type: 'success', title: 'Dish updated' });
        } catch (err) {
          toast.add({
            type: 'error',
            title: 'Could not update dish',
            description: err instanceof ApiError ? err.message : 'Check your connection and retry.',
            timeout: 0,
            actionProps: {
              children: 'Retry',
              onClick: () => enqueueTask(run),
            },
          });
        }
      };
      enqueueTask(run);
    },
    [enqueueTask, onDishUpdated, toast],
  );

  return {
    pendingCount,
    enqueueCreate,
    enqueueUpdate,
  };
}
