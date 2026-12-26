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
import {
  loadIdRemaps,
  loadOutbox,
  putOutboxItem,
  remapDishGeoHint,
  removeDishGeoHint,
  removeOutboxItem,
  rewriteOutboxItemIds,
  rewriteStoredOutboxIdsBatch,
  saveDishGeoHint,
  saveIdRemaps,
  type DishGeoHint,
  type OutboxItem,
} from '../domain/offlineStore';
import { UNPLACED_RESTAURANT_ID, type Dish, type Restaurant } from '../domain/types';

export interface BackgroundCreateDishJob {
  payload: Omit<CreateDishPayload, 'photo'>;
  photoPromise: Promise<Blob | null> | null;
  hasPhoto: boolean;
  placeName: string;
  previewUrl?: string | null;
  autoSaved?: boolean;
  geoHint?: DishGeoHint | null;
}

export interface BackgroundUpdateDishJob {
  dishId: string;
  restaurantId: string;
  tempTargetRestaurantId?: string | null;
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
  if (err instanceof TypeError) return true;
  return err instanceof DOMException && err.name === 'AbortError';
}

const RETRY_DELAYS_MS = [3_000, 6_000, 12_000, 20_000] as const;

export function useBackgroundSaves({
  authReady = true,
  onOptimisticApply,
  onDishCreated,
  onDishUpdated,
  onDishDeleted,
  onRestaurantUpdated,
  onRestaurantDeleted,
  onTempRestaurantResolved,
  onOutboxLoaded,
  onViewPlace,
  onAuthExpired,
}: {
  authReady?: boolean;
  onOptimisticApply: (item: OutboxItem) => void;
  onDishCreated: (
    created: { dish: Dish; restaurant: Restaurant },
    tempIds?: { tempDishId?: string; tempRestaurantId?: string | null },
  ) => void;
  onDishUpdated: (
    dish: Dish,
    movedToRestaurant?: Restaurant,
    tempTargetRestaurantId?: string | null,
  ) => void;
  onDishDeleted: (restaurantId: string, dishId: string) => void;
  onRestaurantUpdated: (restaurant: Restaurant) => void;
  onRestaurantDeleted: (restaurantId: string) => void;
  onTempRestaurantResolved?: (tempId: string, realId: string) => void;
  onOutboxLoaded?: (items: OutboxItem[]) => void;
  onViewPlace: (restaurantId: string) => void;
  onAuthExpired?: () => void;
}) {
  const toast = useToast();
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));

  const queueRef = useRef<OutboxItem[]>([]);
  const runningRef = useRef(false);
  const activeDrainRef = useRef<Promise<void> | null>(null);
  const drainRequestedRef = useRef(false);
  const drainForceRequestedRef = useRef(false);
  const idRemapRef = useRef<Map<string, string>>(new Map());
  const pendingPhotosRef = useRef<Map<string, Promise<Blob | null>>>(new Map());
  const retryTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef(0);
  const authReadyRef = useRef(authReady);
  authReadyRef.current = authReady;

  // Keep toast and callbacks in refs so `drain` stays referentially stable and never cancels its retry timer on toast updates.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const callbacksRef = useRef({
    onOptimisticApply,
    onDishCreated,
    onDishUpdated,
    onDishDeleted,
    onRestaurantUpdated,
    onRestaurantDeleted,
    onTempRestaurantResolved,
    onOutboxLoaded,
    onViewPlace,
    onAuthExpired,
  });
  callbacksRef.current = {
    onOptimisticApply,
    onDishCreated,
    onDishUpdated,
    onDishDeleted,
    onRestaurantUpdated,
    onRestaurantDeleted,
    onTempRestaurantResolved,
    onOutboxLoaded,
    onViewPlace,
    onAuthExpired,
  };

  const remapId = (id: string | undefined): string | undefined => {
    if (!id) return id;
    let current = id;
    for (let hops = 0; hops < 4; hops += 1) {
      const next = idRemapRef.current.get(current);
      if (!next || next === current) break;
      current = next;
    }
    return current;
  };

  const applyIdRemaps = useCallback(
    async (entries: ReadonlyArray<{ oldId: string; newId: string; isRestaurant?: boolean }>) => {
      const valid = entries.filter((e) => Boolean(e.oldId && e.newId && e.oldId !== e.newId));
      if (valid.length === 0) return;
      for (const { oldId, newId } of valid) {
        idRemapRef.current.set(oldId, newId);
        queueRef.current = queueRef.current.map((queued) => rewriteOutboxItemIds(queued, oldId, newId));
      }
      const pairs = valid.map(({ oldId, newId }) => [oldId, newId] as const);
      await saveIdRemaps(pairs);
      await rewriteStoredOutboxIdsBatch(pairs);
      for (const { oldId, newId, isRestaurant } of valid) {
        if (isRestaurant) {
          callbacksRef.current.onTempRestaurantResolved?.(oldId, newId);
        }
      }
    },
    [],
  );

  const syncCount = useCallback(() => {
    setPendingCount(queueRef.current.length);
  }, []);

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const drain = useCallback(async (force = false): Promise<void> => {
    if (!authReadyRef.current) return;
    if (runningRef.current) {
      drainRequestedRef.current = true;
      if (force) drainForceRequestedRef.current = true;
      if (activeDrainRef.current) {
        await activeDrainRef.current;
      }
      return;
    }
    if (queueRef.current.length === 0) {
      setSyncing(false);
      setSyncError(null);
      return;
    }
    if (!force && typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsOnline(false);
      setSyncing(false);
      return;
    }

    clearRetryTimer();
    runningRef.current = true;
    setSyncing(true);
    setSyncError(null);

    const runLoop = (async () => {
      let processedAny = false;
      let blockedByError = false;
      let forceActive = force;

      try {
        while (queueRef.current.length > 0) {
          if (!authReadyRef.current) break;
          if (!forceActive && typeof navigator !== 'undefined' && navigator.onLine === false) {
            setIsOnline(false);
            blockedByError = true;
            break;
          }
          const item = queueRef.current[0]!;
          try {
            // Await any in-flight client photo compression right before uploading so queue order stays strictly FIFO.
            let photoBlob: Blob | null =
              item.type === 'createDish' || item.type === 'updateDish' ? item.photoBlob : null;
            const pendingPhoto = pendingPhotosRef.current.get(item.id);
            if (pendingPhoto) {
              let photoTimer: ReturnType<typeof setTimeout> | null = null;
              const resolvedPhoto = await Promise.race([
                pendingPhoto.catch(() => null),
                new Promise<null>((resolve) => {
                  photoTimer = globalThis.setTimeout(() => resolve(null), 20_000);
                }),
              ]).finally(() => {
                if (photoTimer !== null) globalThis.clearTimeout(photoTimer);
              });
              photoBlob = resolvedPhoto ?? photoBlob;
              pendingPhotosRef.current.delete(item.id);
            }

            const remaps: Array<{ oldId: string; newId: string; isRestaurant?: boolean }> = [];
            let afterRemove: (() => void) | null = null;

            if (item.type === 'createDish') {
              const isUnplaced =
                item.payload.restaurantId === UNPLACED_RESTAURANT_ID ||
                (!item.payload.restaurantId && !item.payload.restaurantName);
              const rawRestId = item.payload.restaurantId ? remapId(item.payload.restaurantId) : undefined;
              const resolvedRestaurantId = isUnplaced
                ? UNPLACED_RESTAURANT_ID
                : rawRestId && !rawRestId.startsWith('temp-')
                  ? rawRestId
                  : undefined;
              const createsPlace = !isUnplaced && !resolvedRestaurantId;
              const result = await createDish({
                ...item.payload,
                restaurantId: resolvedRestaurantId,
                restaurantName: createsPlace ? item.payload.restaurantName || item.placeName : undefined,
                photo: photoBlob,
              });
              if (item.tempDishId) {
                remaps.push({ oldId: item.tempDishId, newId: result.dish.id, isRestaurant: false });
                void remapDishGeoHint(item.tempDishId, result.dish.id);
              }
              const resolvedTempPlace = item.tempRestaurantId ?? (rawRestId?.startsWith('temp-') ? rawRestId : null);
              if (resolvedTempPlace) {
                remaps.push({ oldId: resolvedTempPlace, newId: result.restaurant.id, isRestaurant: true });
              }
              afterRemove = () => {
                callbacksRef.current.onDishCreated(result, {
                  tempDishId: item.tempDishId,
                  tempRestaurantId: resolvedTempPlace,
                });
                toastRef.current.add({
                  type: 'success',
                  title: isUnplaced ? 'Saved to Needs a place' : 'Saved',
                  description: isUnplaced
                    ? 'Assign a location whenever you are ready.'
                    : formatSavedDishDescription(
                        item.payload.name,
                        item.payload.rating,
                        photoBlob !== null,
                        result.restaurant.name,
                      ),
                  actionProps: {
                    children: 'View',
                    onClick: () => callbacksRef.current.onViewPlace(result.restaurant.id),
                  },
                });
              };
            } else if (item.type === 'updateDish') {
              const dishId = remapId(item.dishId) ?? item.dishId;
              const rawTargetId = item.payload.restaurantId ? remapId(item.payload.restaurantId) : undefined;
              const remappedTargetId = rawTargetId && !rawTargetId.startsWith('temp-') ? rawTargetId : undefined;
              const tempTargetId =
                item.tempTargetRestaurantId ?? (rawTargetId?.startsWith('temp-') ? rawTargetId : null);
              const result = await updateDish(dishId, {
                ...item.payload,
                restaurantId: remappedTargetId,
                photo: photoBlob,
              });
              if (tempTargetId && result.restaurant) {
                remaps.push({ oldId: tempTargetId, newId: result.restaurant.id, isRestaurant: true });
              }
              if (result.restaurant && result.restaurant.id !== UNPLACED_RESTAURANT_ID) {
                void removeDishGeoHint(dishId);
              }
              const movedPlace = result.restaurant;
              afterRemove = () => {
                callbacksRef.current.onDishUpdated(result.dish, movedPlace, tempTargetId);
                toastRef.current.add(
                  movedPlace
                    ? {
                        type: 'success',
                        title: `Moved to ${movedPlace.name}`,
                        actionProps: {
                          children: 'View',
                          onClick: () => callbacksRef.current.onViewPlace(movedPlace.id),
                        },
                      }
                    : { type: 'success', title: 'Dish updated' },
                );
              };
            } else if (item.type === 'deleteDish') {
              const dishId = remapId(item.dishId) ?? item.dishId;
              const restaurantId = remapId(item.restaurantId) ?? item.restaurantId;
              try {
                await deleteDish(dishId);
              } catch (delErr) {
                if (!(delErr instanceof ApiError && delErr.status === 404)) throw delErr;
              }
              void removeDishGeoHint(dishId);
              afterRemove = () => callbacksRef.current.onDishDeleted(restaurantId, dishId);
            } else if (item.type === 'updateRestaurant') {
              const restaurantId = remapId(item.restaurantId) ?? item.restaurantId;
              const result = await updateRestaurant(restaurantId, item.payload);
              afterRemove = () => {
                callbacksRef.current.onRestaurantUpdated(result.restaurant);
                toastRef.current.add({ type: 'success', title: 'Place updated' });
              };
            } else if (item.type === 'deleteRestaurant') {
              const restaurantId = remapId(item.restaurantId) ?? item.restaurantId;
              try {
                await deleteRestaurant(restaurantId);
              } catch (delErr) {
                if (!(delErr instanceof ApiError && delErr.status === 404)) throw delErr;
              }
              afterRemove = () => callbacksRef.current.onRestaurantDeleted(restaurantId);
            }

            // Delete the synced item BEFORE rewriting remaining stored outbox items so IndexedDB never resurrects it.
            queueRef.current.shift();
            await removeOutboxItem(item.id);
            if (remaps.length > 0) {
              await applyIdRemaps(remaps);
            }
            afterRemove?.();
            setIsOnline(true);
            retryAttemptRef.current = 0;
            processedAny = true;
            syncCount();
          } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
              blockedByError = true;
              callbacksRef.current.onAuthExpired?.();
              break;
            }
            if (isRetryableNetworkError(err)) {
              blockedByError = true;
              const delay = RETRY_DELAYS_MS[Math.min(retryAttemptRef.current, RETRY_DELAYS_MS.length - 1)]!;
              retryAttemptRef.current += 1;
              const errMsg = err instanceof ApiError ? err.message : 'Connection issue. Retrying automatically.';
              setSyncError(errMsg);
              if (forceActive || drainForceRequestedRef.current) {
                toastRef.current.add({
                  type: 'error',
                  title: 'Could not sync yet',
                  description: errMsg,
                });
              }
              clearRetryTimer();
              retryTimerRef.current = window.setTimeout(() => {
                retryTimerRef.current = null;
                void drain();
              }, delay);
              break;
            }
            // Non-retryable 4xx validation error: drop from head and notify with Retry option.
            queueRef.current.shift();
            pendingPhotosRef.current.delete(item.id);
            await removeOutboxItem(item.id);
            syncCount();
            toastRef.current.add({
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

          if (drainForceRequestedRef.current) {
            forceActive = true;
          }
        }
      } finally {
        runningRef.current = false;
        activeDrainRef.current = null;
        setSyncing(false);
        if (processedAny && queueRef.current.length === 0) {
          setSyncError(null);
        }
        if (drainRequestedRef.current) {
          const nextForce = drainForceRequestedRef.current;
          drainRequestedRef.current = false;
          drainForceRequestedRef.current = false;
          if (!blockedByError && queueRef.current.length > 0 && authReadyRef.current) {
            void drain(nextForce);
          }
        }
      }
    })();

    activeDrainRef.current = runLoop;
    await runLoop;
  }, [applyIdRemaps, clearRetryTimer, syncCount]);

  // Hydrate persisted offline outbox and ID remaps from IndexedDB once on startup.
  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadIdRemaps(), loadOutbox()]).then(([remaps, stored]) => {
      if (cancelled) return;
      for (const [k, v] of Object.entries(remaps)) {
        idRemapRef.current.set(k, v);
      }
      if (stored.length === 0) return;
      const rewrittenStored = stored.map((item) => {
        let next = item;
        for (const [oldId, newId] of idRemapRef.current.entries()) {
          next = rewriteOutboxItemIds(next, oldId, newId);
        }
        return next;
      });
      const existingIds = new Set(queueRef.current.map((i) => i.id));
      const merged = [...rewrittenStored.filter((s) => !existingIds.has(s.id)), ...queueRef.current].sort(
        (a, b) => a.createdAt - b.createdAt,
      );
      queueRef.current = merged;
      syncCount();
      callbacksRef.current.onOutboxLoaded?.(merged);
      if (authReadyRef.current) {
        void drain();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [drain, syncCount]);

  // Start draining automatically as soon as the session unlocks.
  useEffect(() => {
    if (authReady && queueRef.current.length > 0) {
      retryAttemptRef.current = 0;
      void drain();
    }
  }, [authReady, drain]);

  // Automatically flush outbox when regaining connectivity or returning to the app.
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      retryAttemptRef.current = 0;
      void drain();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        setIsOnline(true);
        retryAttemptRef.current = 0;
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
      clearRetryTimer();
    };
  }, [clearRetryTimer, drain]);

  const enqueueItem = useCallback(
    (item: OutboxItem) => {
      queueRef.current.push(item);
      syncCount();
      callbacksRef.current.onOptimisticApply(item);
      void putOutboxItem(item).then(() => drain());
    },
    [drain, syncCount],
  );

  const enqueueCreate = useCallback(
    (job: BackgroundCreateDishJob): { tempDishId: string; tempRestaurantId: string | null } => {
      const now = Date.now();
      const id = makeTempId('outbox');
      const tempDishId = makeTempId('temp-dish');
      const isUnplaced =
        job.payload.restaurantId === UNPLACED_RESTAURANT_ID ||
        (!job.payload.restaurantId && !job.payload.restaurantName);
      const tempRestaurantId = isUnplaced || job.payload.restaurantId ? null : makeTempId('temp-place');

      if (isUnplaced && job.geoHint) {
        void saveDishGeoHint(tempDishId, job.geoHint);
      }

      const item: OutboxItem = {
        id,
        type: 'createDish',
        createdAt: now,
        tempDishId,
        tempRestaurantId,
        payload: { ...job.payload, eatenAt: job.payload.eatenAt ?? now },
        photoBlob: null,
        hasPhoto: job.hasPhoto || job.photoPromise !== null,
        placeName: job.placeName,
      };

      if (job.photoPromise) {
        const photoTask = job.photoPromise
          .then(async (blob) => {
            if (blob) {
              const queued = queueRef.current.find((q) => q.id === id);
              if (queued && queued.type === 'createDish') {
                queued.photoBlob = blob;
                queued.hasPhoto = true;
                callbacksRef.current.onOptimisticApply(queued);
                await putOutboxItem(queued);
              }
            }
            return blob;
          })
          .catch(() => null);
        pendingPhotosRef.current.set(id, photoTask);
      }

      enqueueItem(item);
      if (job.autoSaved) {
        toastRef.current.add({
          type: 'info',
          title: isOnline ? 'Auto-saved' : 'Auto-saved offline',
          description: isUnplaced
            ? 'Saved to Needs a place.'
            : formatSavedDishDescription(
                job.payload.name,
                job.payload.rating,
                item.hasPhoto,
                job.placeName,
              ),
        });
      } else if (!isOnline) {
        toastRef.current.add({
          type: 'info',
          title: 'Saved on device',
          description: 'Will sync automatically when back online.',
        });
      }

      return { tempDishId, tempRestaurantId };
    },
    [enqueueItem, isOnline],
  );

  const enqueueUpdate = useCallback(
    (job: BackgroundUpdateDishJob): { tempTargetRestaurantId: string | null } => {
      const now = Date.now();
      const id = makeTempId('outbox');
      const tempTargetRestaurantId =
        job.tempTargetRestaurantId ??
        (!job.payload.restaurantId && job.payload.restaurantName ? makeTempId('temp-place') : null);

      const item: OutboxItem = {
        id,
        type: 'updateDish',
        createdAt: now,
        dishId: job.dishId,
        restaurantId: job.restaurantId,
        tempTargetRestaurantId,
        payload: job.payload,
        photoBlob: null,
      };

      if (job.photoPromise) {
        const photoTask = job.photoPromise
          .then(async (blob) => {
            if (blob) {
              const queued = queueRef.current.find((q) => q.id === id);
              if (queued && queued.type === 'updateDish') {
                queued.photoBlob = blob;
                callbacksRef.current.onOptimisticApply(queued);
                await putOutboxItem(queued);
              }
            }
            return blob;
          })
          .catch(() => null);
        pendingPhotosRef.current.set(id, photoTask);
      }

      enqueueItem(item);
      if (job.autoSaved) {
        toastRef.current.add({
          type: 'info',
          title: isOnline ? 'Auto-saved' : 'Auto-saved offline',
        });
      } else if (!isOnline) {
        toastRef.current.add({
          type: 'info',
          title: 'Saved on device',
          description: 'Will sync automatically when back online.',
        });
      }

      return { tempTargetRestaurantId };
    },
    [enqueueItem, isOnline],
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
        toastRef.current.add({
          type: 'info',
          title: isOnline ? 'Auto-saved' : 'Auto-saved offline',
        });
      }
    },
    [enqueueItem, isOnline],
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

  const syncNow = useCallback(() => {
    retryAttemptRef.current = 0;
    return drain(true);
  }, [drain]);

  return {
    pendingCount,
    syncing,
    syncError,
    isOnline,
    syncNow,
    enqueueCreate,
    enqueueUpdate,
    enqueueDeleteDish,
    enqueueUpdateRestaurant,
    enqueueDeleteRestaurant,
  };
}

