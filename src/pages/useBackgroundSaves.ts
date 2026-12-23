import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../components/overlays/Toast';
import {
  ApiError,
  createDish,
  deleteDish,
  deleteRestaurant,
  updateDish,
  updateRestaurant,
  type CreateDishPayload,
  type UpdateDishPayload,
} from '../domain/api';
import { loadOutbox, putOutboxItem, removeOutboxItem, type OutboxItem } from '../domain/offlineStore';
import type { Dish, Restaurant } from '../domain/types';

export interface BackgroundCreateDishJob {
  payload: Omit<CreateDishPayload, 'photo'>;
  photoPromise: Promise<Blob | null> | null;
  hasPhoto: boolean;
  placeName: string;
  previewUrl?: string | null;
  autoSaved?: boolean;
}

export interface BackgroundUpdateDishJob {
  dishId: string;
  restaurantId: string;
  payload: Omit<UpdateDishPayload, 'photo'>;
  photoPromise: Promise<Blob | null> | null;
  previewUrl?: string | null;
  autoSaved?: boolean;
}

export interface BackgroundUpdateRestaurantJob {
  restaurantId: string;
  payload: { name?: string; area?: string; address?: string | null };
  autoSaved?: boolean;
}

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

function makeTempId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function isRetryableNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err instanceof ApiError) {
    return err.status === 408 || err.status === 429 || err.status >= 500;
  }
  return true;
}

export function useBackgroundSaves({
  onOptimisticApply,
  onDishCreated,
  onDishUpdated,
  onDishDeleted,
  onRestaurantUpdated,
  onRestaurantDeleted,
  onOutboxLoaded,
  onViewPlace,
  onAuthExpired,
}: {
  onOptimisticApply: (item: OutboxItem) => void;
  onDishCreated: (
    created: { dish: Dish; restaurant: Restaurant },
    tempIds?: { tempDishId?: string; tempRestaurantId?: string | null },
  ) => void;
  onDishUpdated: (dish: Dish) => void;
  onDishDeleted: (restaurantId: string, dishId: string) => void;
  onRestaurantUpdated: (restaurant: Restaurant) => void;
  onRestaurantDeleted: (restaurantId: string) => void;
  onOutboxLoaded?: (items: OutboxItem[]) => void;
  onViewPlace: (restaurantId: string) => void;
  onAuthExpired?: () => void;
}) {
  const toast = useToast();
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const queueRef = useRef<OutboxItem[]>([]);
  const runningRef = useRef(false);
  const idRemapRef = useRef<Map<string, string>>(new Map());
  const retryTimerRef = useRef<number | null>(null);

  const remapId = (id: string | undefined): string | undefined => {
    if (!id) return id;
    return idRemapRef.current.get(id) ?? id;
  };

  const syncCount = useCallback(() => {
    setPendingCount(queueRef.current.length);
  }, []);

  const drain = useCallback(async () => {
    if (runningRef.current) return;
    if (queueRef.current.length === 0) {
      setSyncing(false);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsOnline(false);
      setSyncing(false);
      return;
    }

    runningRef.current = true;
    setSyncing(true);

    try {
      while (queueRef.current.length > 0) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setIsOnline(false);
          break;
        }
        const item = queueRef.current[0]!;
        try {
          if (item.type === 'createDish') {
            const resolvedRestaurantId = remapId(item.payload.restaurantId);
            const createsPlace = !resolvedRestaurantId;
            const result = await createDish({
              ...item.payload,
              restaurantId: resolvedRestaurantId,
              restaurantName: createsPlace ? item.payload.restaurantName || item.placeName : undefined,
              photo: item.photoBlob,
            });
            if (item.tempDishId) idRemapRef.current.set(item.tempDishId, result.dish.id);
            if (item.tempRestaurantId) idRemapRef.current.set(item.tempRestaurantId, result.restaurant.id);
            onDishCreated(result, {
              tempDishId: item.tempDishId,
              tempRestaurantId: item.tempRestaurantId,
            });
            toast.add({
              type: 'success',
              title: 'Saved',
              description: formatSavedDishDescription(
                item.payload.name,
                item.payload.rating,
                item.hasPhoto || item.photoBlob !== null,
                result.restaurant.name,
              ),
              actionProps: {
                children: 'View',
                onClick: () => onViewPlace(result.restaurant.id),
              },
            });
          } else if (item.type === 'updateDish') {
            const dishId = remapId(item.dishId) ?? item.dishId;
            const result = await updateDish(dishId, { ...item.payload, photo: item.photoBlob });
            onDishUpdated(result.dish);
            toast.add({ type: 'success', title: 'Dish updated' });
          } else if (item.type === 'deleteDish') {
            const dishId = remapId(item.dishId) ?? item.dishId;
            const restaurantId = remapId(item.restaurantId) ?? item.restaurantId;
            await deleteDish(dishId);
            onDishDeleted(restaurantId, dishId);
          } else if (item.type === 'updateRestaurant') {
            const restaurantId = remapId(item.restaurantId) ?? item.restaurantId;
            const result = await updateRestaurant(restaurantId, item.payload);
            onRestaurantUpdated(result.restaurant);
            toast.add({ type: 'success', title: 'Place updated' });
          } else if (item.type === 'deleteRestaurant') {
            const restaurantId = remapId(item.restaurantId) ?? item.restaurantId;
            await deleteRestaurant(restaurantId);
            onRestaurantDeleted(restaurantId);
          }

          queueRef.current.shift();
          await removeOutboxItem(item.id);
          syncCount();
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            onAuthExpired?.();
            break;
          }
          if (isRetryableNetworkError(err)) {
            // Keep safely persisted in IndexedDB; retry when connection returns or on a gentle backoff.
            if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
            retryTimerRef.current = window.setTimeout(() => {
              retryTimerRef.current = null;
              void drain();
            }, 15_000);
            break;
          }
          // Non-retryable 4xx validation error: drop from head and notify with Retry option.
          queueRef.current.shift();
          await removeOutboxItem(item.id);
          syncCount();
          toast.add({
            type: 'error',
            title: item.type === 'createDish' ? `Could not save to ${item.placeName}` : 'Could not sync change',
            description: err instanceof ApiError ? err.message : 'Something went wrong.',
            timeout: 0,
            actionProps: {
              children: 'Retry',
              onClick: () => {
                queueRef.current.push(item);
                syncCount();
                void putOutboxItem(item).then(() => drain());
              },
            },
          });
        }
      }
    } finally {
      runningRef.current = false;
      setSyncing(false);
    }
  }, [
    onAuthExpired,
    onDishCreated,
    onDishDeleted,
    onDishUpdated,
    onRestaurantDeleted,
    onRestaurantUpdated,
    onViewPlace,
    syncCount,
    toast,
  ]);

  // Hydrate persisted offline outbox from IndexedDB on startup.
  useEffect(() => {
    let cancelled = false;
    void loadOutbox().then((stored) => {
      if (cancelled || stored.length === 0) return;
      // Avoid duplicates if enqueue ran before IndexedDB finished opening.
      const existingIds = new Set(queueRef.current.map((i) => i.id));
      const merged = [...stored.filter((s) => !existingIds.has(s.id)), ...queueRef.current].sort(
        (a, b) => a.createdAt - b.createdAt,
      );
      queueRef.current = merged;
      syncCount();
      onOutboxLoaded?.(merged);
      void drain();
    });
    return () => {
      cancelled = true;
    };
  }, [drain, onOutboxLoaded, syncCount]);

  // Automatically flush outbox when regaining connectivity or returning to the app.
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void drain();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        setIsOnline(true);
        void drain();
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisible);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisible);
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    };
  }, [drain]);

  // Warn only while actively uploading over the network; once saved offline in IndexedDB it is safe to close.
  useEffect(() => {
    if (!syncing || !isOnline) return undefined;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [syncing, isOnline]);

  const enqueueItem = useCallback(
    (item: OutboxItem) => {
      queueRef.current.push(item);
      syncCount();
      onOptimisticApply(item);
      void putOutboxItem(item).then(() => drain());
    },
    [drain, onOptimisticApply, syncCount],
  );

  const enqueueCreate = useCallback(
    (job: BackgroundCreateDishJob) => {
      const now = Date.now();
      const id = makeTempId('outbox');
      const tempDishId = makeTempId('temp-dish');
      const tempRestaurantId = job.payload.restaurantId ? null : makeTempId('temp-place');

      const commitWithPhoto = (photoBlob: Blob | null) => {
        const item: OutboxItem = {
          id,
          type: 'createDish',
          createdAt: now,
          tempDishId,
          tempRestaurantId,
          payload: { ...job.payload, eatenAt: job.payload.eatenAt ?? now },
          photoBlob,
          hasPhoto: job.hasPhoto || photoBlob !== null,
          placeName: job.placeName,
        };
        enqueueItem(item);
        if (job.autoSaved) {
          toast.add({
            type: 'info',
            title: isOnline ? 'Auto-saved' : 'Auto-saved offline',
            description: formatSavedDishDescription(
              job.payload.name,
              job.payload.rating,
              item.hasPhoto,
              job.placeName,
            ),
          });
        } else if (!isOnline) {
          toast.add({
            type: 'info',
            title: 'Saved on device',
            description: 'Will sync automatically when back online.',
          });
        }
      };

      if (job.photoPromise) {
        void job.photoPromise
          .then((blob) => commitWithPhoto(blob))
          .catch(() => commitWithPhoto(null));
      } else {
        commitWithPhoto(null);
      }
    },
    [enqueueItem, isOnline, toast],
  );

  const enqueueUpdate = useCallback(
    (job: BackgroundUpdateDishJob) => {
      const now = Date.now();
      const id = makeTempId('outbox');

      const commitWithPhoto = (photoBlob: Blob | null) => {
        const item: OutboxItem = {
          id,
          type: 'updateDish',
          createdAt: now,
          dishId: job.dishId,
          restaurantId: job.restaurantId,
          payload: job.payload,
          photoBlob,
        };
        enqueueItem(item);
        if (job.autoSaved) {
          toast.add({
            type: 'info',
            title: isOnline ? 'Auto-saved' : 'Auto-saved offline',
          });
        } else if (!isOnline) {
          toast.add({
            type: 'info',
            title: 'Saved on device',
            description: 'Will sync automatically when back online.',
          });
        }
      };

      if (job.photoPromise) {
        void job.photoPromise
          .then((blob) => commitWithPhoto(blob))
          .catch(() => commitWithPhoto(null));
      } else {
        commitWithPhoto(null);
      }
    },
    [enqueueItem, isOnline, toast],
  );

  const enqueueDeleteDish = useCallback(
    (restaurantId: string, dishId: string) => {
      enqueueItem({
        id: makeTempId('outbox'),
        type: 'deleteDish',
        createdAt: Date.now(),
        dishId,
        restaurantId,
      });
    },
    [enqueueItem],
  );

  const enqueueUpdateRestaurant = useCallback(
    (job: BackgroundUpdateRestaurantJob) => {
      enqueueItem({
        id: makeTempId('outbox'),
        type: 'updateRestaurant',
        createdAt: Date.now(),
        restaurantId: job.restaurantId,
        payload: job.payload,
      });
      if (job.autoSaved) {
        toast.add({
          type: 'info',
          title: isOnline ? 'Auto-saved' : 'Auto-saved offline',
        });
      }
    },
    [enqueueItem, isOnline, toast],
  );

  const enqueueDeleteRestaurant = useCallback(
    (restaurantId: string) => {
      enqueueItem({
        id: makeTempId('outbox'),
        type: 'deleteRestaurant',
        createdAt: Date.now(),
        restaurantId,
      });
    },
    [enqueueItem],
  );

  return {
    pendingCount,
    syncing,
    isOnline,
    syncNow: drain,
    enqueueCreate,
    enqueueUpdate,
    enqueueDeleteDish,
    enqueueUpdateRestaurant,
    enqueueDeleteRestaurant,
  };
}
