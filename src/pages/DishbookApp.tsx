import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence } from 'motion/react';
import { MotionProvider, useReducedMotionSetting } from '../animations/motion';
import { Button } from '../components/common/Button';
import { IconButton } from '../components/common/IconButton';
import { Presence } from '../components/common/Presence';
import { PressableCard } from '../components/common/PressableCard';
import { SearchInput } from '../components/common/SearchInput';
import { SectionHeader } from '../components/common/SectionHeader';
import { SegmentedToggle } from '../components/common/SegmentedToggle';
import { FilterChipGroup } from '../components/forms/FilterChipGroup';
import { NumberField } from '../components/forms/NumberField';
import { Badge } from '../components/display/Badge';
import { Banner } from '../components/display/Banner';
import { EmptyState } from '../components/display/EmptyState';
import { InstallPrompt } from '../components/display/InstallPrompt';
import { Skeleton } from '../components/display/Skeleton';
import { ThinkingPill } from '../components/motion/ThinkingPill';
import { Toast } from '../components/overlays/Toast';
import {
  ApiError,
  enrichRestaurantsBatch,
  fetchRestaurants,
  fetchSession,
  logoutFamily,
  type EnrichedRestaurantPatch,
} from '../domain/api';
import {
  applyOutboxToRestaurants,
  mergeCreatedDish,
  mergeDeletedDish,
  mergeDeletedRestaurant,
  mergeEnrichedRestaurants,
  mergeUpdatedDish,
  mergeUpdatedRestaurant,
} from '../domain/dishMerge';
import {
  loadCachedAuth,
  loadCachedRestaurants,
  loadOutbox,
  saveCachedAuth,
  saveCachedRestaurants,
  type OutboxItem,
} from '../domain/offlineStore';
import {
  DRIVE_MINUTE_OPTIONS,
  driveMinutesToMeters,
  haversineMeters,
  isGenericArea,
  isUnplacedRestaurant,
  UNPLACED_RESTAURANT_ID,
  type RestaurantWithDishes,
} from '../domain/types';
import {
  ArrowCounterClockwise,
  ArrowUp,
  Camera,
  ForkKnife,
  IconProvider,
  Images,
  ListBullets,
  MapTrifold,
  Plus,
  SignOut,
  WifiSlash,
} from '../icons';
import { SWIPE_BACKDROP_ATTR, SWIPE_PAGE_ATTR, useEdgeSwipeBack, useRestaurantHistory, useSmoothScrollToTop } from './navigationHooks';
import { PasscodeGate } from './PasscodeGate';
import { QuickLogDrawer } from './QuickLogDrawer';
import { RestaurantCard } from './RestaurantCard';
import { RestaurantDetailView } from './RestaurantDetailView';
import { RestaurantMapView } from './RestaurantMapView';
import { useBackgroundSaves } from './useBackgroundSaves';

const SORT = { recent: 'recent', rating: 'rating' } as const;
type SortMode = (typeof SORT)[keyof typeof SORT];
const VIEW = { list: 'list', map: 'map' } as const;
type ViewMode = (typeof VIEW)[keyof typeof VIEW];
type Coords = { lat: number; lng: number };

const OTHER_RANGE = 'other';
const DRIVE_CHIPS = DRIVE_MINUTE_OPTIONS.map((m) => ({ value: String(m), label: `${m}m` }));
const OTHER_MINUTES_DEFAULT = 45;
const DETAIL_ENTER_EASE = 'cubic-bezier(0.36, 0.1, 0.22, 1)';
const DETAIL_EXIT_EASE = 'cubic-bezier(0.4, 0, 0.6, 1)';
const DETAIL_ENTER_MS = 340;
const DETAIL_EXIT_MS = 280;

/**
 * Pure GPU-composited full-screen overlay for restaurant detail. Pre-paints at translate3d(100%, 0, 0)
 * for one frame before sliding in so iOS Safari never drops the opening frames, pairs with a 1:1
 * dimming scrim, and hands swipe-back directly to useEdgeSwipeBack with zero competing React renders.
 */
function DetailOverlayFrame({
  reduceMotion,
  onAnimatedClose,
  children,
}: {
  reduceMotion: boolean;
  onAnimatedClose: () => void;
  children: (requestClose: () => void) => ReactNode;
}) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    const backdrop = backdropRef.current;
    if (!overlay || !backdrop) return undefined;

    if (reduceMotion) {
      overlay.style.transform = 'translate3d(0, 0, 0)';
      overlay.style.opacity = '0';
      backdrop.style.opacity = '0';
      const raf = window.requestAnimationFrame(() => {
        overlay.style.transition = 'opacity 160ms ease-out';
        overlay.style.opacity = '1';
        backdrop.style.transition = 'opacity 160ms ease-out';
        backdrop.style.opacity = '1';
      });
      return () => window.cancelAnimationFrame(raf);
    }

    // Paint the detail screen off-screen on frame 0 so Safari rasterizes it before frame 1 slides in.
    overlay.style.transition = 'none';
    overlay.style.transform = 'translate3d(100%, 0, 0)';
    backdrop.style.transition = 'none';
    backdrop.style.opacity = '0';

    let raf2 = 0;
    let settleTimer = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (closingRef.current) return;
        overlay.style.transition = `transform ${DETAIL_ENTER_MS}ms ${DETAIL_ENTER_EASE}`;
        overlay.style.transform = 'translate3d(0, 0, 0)';
        backdrop.style.transition = `opacity ${DETAIL_ENTER_MS}ms ${DETAIL_ENTER_EASE}`;
        backdrop.style.opacity = '1';
        settleTimer = window.setTimeout(() => {
          if (!closingRef.current) {
            overlay.style.transition = '';
            backdrop.style.transition = '';
          }
        }, DETAIL_ENTER_MS + 20);
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(settleTimer);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, [reduceMotion]);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    const overlay = overlayRef.current;
    const backdrop = backdropRef.current;
    if (!overlay || !backdrop) {
      onAnimatedClose();
      return;
    }
    overlay.style.pointerEvents = 'none';
    backdrop.style.pointerEvents = 'none';
    if (reduceMotion) {
      overlay.style.transition = 'opacity 140ms ease-out';
      overlay.style.opacity = '0';
      backdrop.style.transition = 'opacity 140ms ease-out';
      backdrop.style.opacity = '0';
      closeTimerRef.current = window.setTimeout(onAnimatedClose, 150);
      return;
    }
    void overlay.offsetWidth;
    overlay.style.transition = `transform ${DETAIL_EXIT_MS}ms ${DETAIL_EXIT_EASE}`;
    overlay.style.transform = 'translate3d(100%, 0, 0)';
    backdrop.style.transition = `opacity ${DETAIL_EXIT_MS}ms ${DETAIL_EXIT_EASE}`;
    backdrop.style.opacity = '0';
    closeTimerRef.current = window.setTimeout(onAnimatedClose, DETAIL_EXIT_MS + 16);
  }, [onAnimatedClose, reduceMotion]);

  return (
    <>
      <div ref={backdropRef} className="dl-detail-backdrop" aria-hidden="true" {...{ [SWIPE_BACKDROP_ATTR]: '' }} />
      <div ref={overlayRef} className="dl-detail-overlay" {...{ [SWIPE_PAGE_ATTR]: '' }}>
        {children(requestClose)}
      </div>
    </>
  );
}

const lastVisit = (p: RestaurantWithDishes) => p.lastEatenAt ?? p.updatedAt;

/** Sorted here, not on the server, so switching sort is instant and needs no reload. */
function sortPlaces(places: RestaurantWithDishes[], mode: SortMode): RestaurantWithDishes[] {
  const byRecent = (a: RestaurantWithDishes, b: RestaurantWithDishes) => lastVisit(b) - lastVisit(a);
  if (mode === SORT.recent) return [...places].sort(byRecent);
  return [...places].sort(
    (a, b) => (b.topRating ?? 0) - (a.topRating ?? 0) || (b.avgRating ?? 0) - (a.avgRating ?? 0) || byRecent(a, b),
  );
}

function matchesQuery(place: RestaurantWithDishes, q: string): boolean {
  const hay = [place.name, place.area, place.address ?? '', ...place.dishes.flatMap((d) => [d.name, d.notes ?? ''])];
  return hay.join('\n').toLowerCase().includes(q);
}

function distanceTo(place: RestaurantWithDishes, user: Coords | null): number | null {
  return user && typeof place.lat === 'number' && typeof place.lng === 'number'
    ? haversineMeters(user.lat, user.lng, place.lat, place.lng)
    : null;
}

/** Location for drive times and the drive range filter. Asks only when told to; reuses a grant silently. */
function useUserCoords() {
  const [coords, setCoords] = useState<Coords | null>(null);
  const [error, setError] = useState<string | null>(null);

  const request = useCallback(() => {
    if (!navigator.geolocation) {
      setError('Location is not available in this browser.');
      return;
    }
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setError('Location requires HTTPS (open the deployed app or localhost, not plain HTTP over LAN).');
      return;
    }
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setError('Location access was denied. Enable it in browser settings to filter by drive time.');
        } else if (err.code === err.TIMEOUT) {
          setError('Location timed out. Try again.');
        } else {
          setError('Could not determine your location right now.');
        }
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120_000 },
    );
  }, []);

  const hasCoordsRef = useRef(false);
  hasCoordsRef.current = coords !== null;

  useEffect(() => {
    let cancelled = false;
    const tryIfGranted = () => {
      void navigator.permissions
        ?.query({ name: 'geolocation' })
        .then((status) => {
          if (!cancelled && status.state === 'granted') request();
        })
        // Browsers without the Permissions API just wait for the user to pick a drive range.
        .catch(() => undefined);
    };
    tryIfGranted();
    const handleOnline = () => {
      if (!hasCoordsRef.current) tryIfGranted();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
  }, [request]);

  return { coords, error, request };
}

function DishbookShell() {
  const reduceMotion = useReducedMotionSetting();
  const [authState, setAuthState] = useState<'loading' | 'locked' | 'unconfigured' | 'ready'>('loading');
  const [restaurants, setRestaurants] = useState<RestaurantWithDishes[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>(SORT.recent);
  const [viewMode, setViewMode] = useState<ViewMode>(VIEW.list);
  const [driveRange, setDriveRange] = useState<string | null>(null);
  const [otherMinutes, setOtherMinutes] = useState(OTHER_MINUTES_DEFAULT);
  const [quickLog, setQuickLog] = useState<{ open: boolean; locked: RestaurantWithDishes | null }>({
    open: false,
    locked: null,
  });
  const [showBackToTop, setShowBackToTop] = useState(false);
  const sortListRef = useRef<HTMLDivElement | null>(null);
  const hasHydratedCacheRef = useRef(false);
  const enrichStartedRef = useRef(false);
  const scrollToTop = useSmoothScrollToTop();
  const deferredQuery = useDeferredValue(query);
  const deferredSortMode = useDeferredValue(sortMode);
  const prevSortModeRef = useRef(deferredSortMode);

  // Subtle GPU crossfade when toggling Recent / Top rated without unmounting cards or reloading photos.
  useLayoutEffect(() => {
    if (prevSortModeRef.current === deferredSortMode) return;
    prevSortModeRef.current = deferredSortMode;
    const listEl = sortListRef.current;
    if (!listEl || typeof listEl.animate !== 'function') return;
    if (reduceMotion) {
      listEl.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
      return;
    }
    listEl.animate(
      [
        { opacity: 0.25, transform: 'translate3d(0, 6px, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }, [deferredSortMode, reduceMotion]);

  const location = useUserCoords();
  const [activeRestaurantId, openRestaurant, replaceActiveRestaurantId] = useRestaurantHistory();
  const lastPulledAtRef = useRef(0);
  const mutationEpochRef = useRef(0);
  const pullInFlightRef = useRef(false);
  const [manualSyncing, setManualSyncing] = useState(false);

  // Persist restaurant list to IndexedDB whenever it changes so the app works completely offline.
  useEffect(() => {
    if (!hasHydratedCacheRef.current || authState !== 'ready') return;
    void saveCachedRestaurants(restaurants);
  }, [authState, restaurants]);

  const loadData = useCallback(async (silent = false, retryOnEpochMismatch = true) => {
    const epochAtStart = mutationEpochRef.current;
    pullInFlightRef.current = true;
    if (!silent) {
      setLoadingList(true);
      setLoadError(null);
    }
    let shouldRetry = false;
    try {
      const [res, pendingOutbox] = await Promise.all([fetchRestaurants(), loadOutbox()]);
      // If a local save or outbox sync landed while this pull was in flight, do not overwrite newer state.
      if (mutationEpochRef.current !== epochAtStart) {
        shouldRetry = retryOnEpochMismatch && pendingOutbox.length === 0;
        return;
      }
      const merged =
        pendingOutbox.length > 0 ? applyOutboxToRestaurants(res.restaurants, pendingOutbox) : res.restaurants;
      hasHydratedCacheRef.current = true;
      lastPulledAtRef.current = Date.now();
      setRestaurants(merged);
      void saveCachedRestaurants(merged);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        void saveCachedAuth(false);
        setAuthState('locked');
        return;
      }
      if (silent) return;
      // If we already have cached local data, stay quietly usable offline instead of showing a blocking error.
      const cached = await loadCachedRestaurants();
      if (cached && cached.length > 0) {
        const pendingOutbox = await loadOutbox();
        hasHydratedCacheRef.current = true;
        setRestaurants(pendingOutbox.length > 0 ? applyOutboxToRestaurants(cached, pendingOutbox) : cached);
      } else {
        setLoadError(err instanceof ApiError ? err.message : 'Could not load your restaurant log.');
      }
    } finally {
      pullInFlightRef.current = false;
      if (!silent) setLoadingList(false);
    }
    if (shouldRetry) {
      await loadData(true, false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [cachedAuth, cachedPlaces, pendingOutbox] = await Promise.all([
        loadCachedAuth(),
        loadCachedRestaurants(),
        loadOutbox(),
      ]);
      if (cancelled) return;
      if (cachedPlaces && cachedPlaces.length > 0) {
        hasHydratedCacheRef.current = true;
        setRestaurants(pendingOutbox.length > 0 ? applyOutboxToRestaurants(cachedPlaces, pendingOutbox) : cachedPlaces);
      }
      if (cachedAuth && typeof navigator !== 'undefined' && navigator.onLine === false) {
        setAuthState('ready');
        return;
      }

      try {
        const res = await fetchSession();
        if (cancelled) return;
        if (!res.configured) setAuthState('unconfigured');
        else if (res.authenticated) {
          void saveCachedAuth(true);
          setAuthState('ready');
          if (new URLSearchParams(window.location.search).get('quicklog') === '1')
            setQuickLog({ open: true, locked: null });
        } else {
          void saveCachedAuth(false);
          setAuthState('locked');
        }
      } catch {
        if (cancelled) return;
        // Offline launch: allow full local access if the family previously unlocked this device.
        setAuthState(cachedAuth ? 'ready' : 'locked');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (authState === 'ready') void loadData();
  }, [authState, loadData]);

  useEffect(() => {
    if (authState !== 'ready') return undefined;
    const onScroll = () => {
      const y = window.scrollY;
      setShowBackToTop((prev) => (prev ? y > 240 : y > 420));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [authState]);

  // Gently warm the browser/SW cache for dish photos in small batches so scrolling and offline browsing paint immediately.
  useEffect(() => {
    if (restaurants.length === 0 || typeof Image === 'undefined') return undefined;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return undefined;
    const urls: string[] = [];
    for (const r of restaurants) {
      let count = 0;
      for (const d of r.dishes) {
        if (!d.photoUrl || d.photoUrl.startsWith('blob:')) continue;
        urls.push(d.photoUrl);
        count += 1;
        if (count >= 3) break;
      }
    }
    if (urls.length === 0) return undefined;
    let cancelled = false;
    let cursor = 0;
    const CONCURRENCY = 4;

    const loadNext = () => {
      if (cancelled || cursor >= urls.length) return;
      const url = urls[cursor++];
      if (!url) return;
      const img = new Image();
      img.decoding = 'async';
      img.onload = loadNext;
      img.onerror = loadNext;
      img.src = url;
    };

    const startTimer = window.setTimeout(() => {
      for (let i = 0; i < CONCURRENCY; i += 1) loadNext();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [restaurants]);

  const activeDriveMinutes =
    driveRange === OTHER_RANGE ? otherMinutes : driveRange ? Number(driveRange) : null;

  const unplacedBucket = useMemo(
    () => restaurants.find((r) => isUnplacedRestaurant(r) && r.dishes.length > 0) ?? null,
    [restaurants],
  );
  const realRestaurants = useMemo(
    () => restaurants.filter((r) => !isUnplacedRestaurant(r)),
    [restaurants],
  );

  const filteredPlaces = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const list = sortPlaces(q ? realRestaurants.filter((r) => matchesQuery(r, q)) : realRestaurants, deferredSortMode);
    if (activeDriveMinutes === null || !location.coords) return list;
    const maxMeters = driveMinutesToMeters(activeDriveMinutes);
    const coords = location.coords;
    return list.filter((place) => {
      const meters = distanceTo(place, coords);
      return meters !== null && meters <= maxMeters;
    });
  }, [realRestaurants, deferredQuery, deferredSortMode, activeDriveMinutes, location.coords]);

  const activeRestaurant = restaurants.find((r) => r.id === activeRestaurantId) ?? null;

  const openPlace = useCallback(
    (id: string) => {
      openRestaurant(id);
    },
    [openRestaurant],
  );
  const handleOptimisticApply = useCallback((item: OutboxItem) => {
    mutationEpochRef.current += 1;
    hasHydratedCacheRef.current = true;
    setRestaurants((prev) => applyOutboxToRestaurants(prev, [item]));
  }, []);
  const handleOutboxLoaded = useCallback((items: OutboxItem[]) => {
    if (items.length === 0) return;
    mutationEpochRef.current += 1;
    setRestaurants((prev) => (prev.length > 0 ? applyOutboxToRestaurants(prev, items) : prev));
  }, []);
  const handleDishCreated = useCallback(
    (
      created: Parameters<typeof mergeCreatedDish>[1],
      tempIds?: Parameters<typeof mergeCreatedDish>[2],
    ) => {
      mutationEpochRef.current += 1;
      setRestaurants((prev) => mergeCreatedDish(prev, created, tempIds));
    },
    [],
  );
  const handleDishUpdated = useCallback(
    (
      dish: Parameters<typeof mergeUpdatedDish>[1],
      movedToRestaurant?: Parameters<typeof mergeUpdatedDish>[2],
      tempTargetRestaurantId?: string | null,
    ) => {
      mutationEpochRef.current += 1;
      setRestaurants((prev) =>
        mergeUpdatedDish(prev, dish, movedToRestaurant, { tempTargetRestaurantId }),
      );
    },
    [],
  );
  const handleDishDeleted = useCallback((restaurantId: string, dishId: string) => {
    mutationEpochRef.current += 1;
    setRestaurants((prev) => mergeDeletedDish(prev, restaurantId, dishId));
  }, []);
  const handleRestaurantUpdated = useCallback((restaurant: Parameters<typeof mergeUpdatedRestaurant>[2] & { id: string }) => {
    mutationEpochRef.current += 1;
    setRestaurants((prev) => mergeUpdatedRestaurant(prev, restaurant.id, restaurant));
  }, []);
  const handleRestaurantDeleted = useCallback((restaurantId: string) => {
    mutationEpochRef.current += 1;
    setRestaurants((prev) => mergeDeletedRestaurant(prev, restaurantId));
  }, []);
  const handlePlaceEnriched = useCallback((patch: EnrichedRestaurantPatch) => {
    mutationEpochRef.current += 1;
    setRestaurants((prev) => mergeEnrichedRestaurants(prev, [patch]));
  }, []);
  const handleAuthExpired = useCallback(() => {
    void saveCachedAuth(false);
    setAuthState('locked');
  }, []);

  const backgroundSaves = useBackgroundSaves({
    authReady: authState === 'ready',
    onOptimisticApply: handleOptimisticApply,
    onOutboxLoaded: handleOutboxLoaded,
    onDishCreated: handleDishCreated,
    onDishUpdated: handleDishUpdated,
    onDishDeleted: handleDishDeleted,
    onRestaurantUpdated: handleRestaurantUpdated,
    onRestaurantDeleted: handleRestaurantDeleted,
    onTempRestaurantResolved: replaceActiveRestaurantId,
    onViewPlace: openPlace,
    onAuthExpired: handleAuthExpired,
  });

  const handleManualSync = useCallback(async () => {
    if (manualSyncing) return;
    setManualSyncing(true);
    try {
      await backgroundSaves.syncNow();
      await loadData(true);
    } finally {
      setManualSyncing(false);
    }
  }, [backgroundSaves, loadData, manualSyncing]);

  // Pull fresh family changes on focus, pageshow, visibility, reconnect, and periodically while open.
  useEffect(() => {
    if (authState !== 'ready') return undefined;
    const pullIfStale = (minGapMs = 2_000) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (pullInFlightRef.current || backgroundSaves.pendingCount > 0 || backgroundSaves.syncing) return;
      if (Date.now() - lastPulledAtRef.current < minGapMs) return;
      void loadData(true);
    };
    const handleVisible = () => {
      if (document.visibilityState === 'visible') pullIfStale(2_000);
    };
    const handleFocus = () => pullIfStale(2_000);
    const handleOnline = () => pullIfStale(0);
    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('pageshow', handleFocus);
    document.addEventListener('visibilitychange', handleVisible);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') pullIfStale(18_000);
    }, 20_000);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('pageshow', handleFocus);
      document.removeEventListener('visibilitychange', handleVisible);
      window.clearInterval(intervalId);
    };
  }, [authState, backgroundSaves.pendingCount, backgroundSaves.syncing, loadData]);

  const [enrichEpoch, setEnrichEpoch] = useState(0);
  const prevOnlineRef = useRef(backgroundSaves.isOnline);
  const prevPendingRef = useRef(backgroundSaves.pendingCount);
  const lastEnrichEpochRef = useRef(-1);

  // Re-arm location and rating enrichment whenever the device reconnects or finishes syncing offline saves.
  useEffect(() => {
    const reconnected = !prevOnlineRef.current && backgroundSaves.isOnline;
    const finishedSync = prevPendingRef.current > 0 && backgroundSaves.pendingCount === 0 && backgroundSaves.isOnline;
    prevOnlineRef.current = backgroundSaves.isOnline;
    prevPendingRef.current = backgroundSaves.pendingCount;
    if (reconnected || finishedSync) {
      enrichStartedRef.current = false;
      setEnrichEpoch((n) => n + 1);
      if (finishedSync && lastPulledAtRef.current === 0 && !pullInFlightRef.current) {
        void loadData(true);
      }
    }
  }, [backgroundSaves.isOnline, backgroundSaves.pendingCount, loadData]);

  const hasEnrichable = useMemo(
    () =>
      realRestaurants.some(
        (r) =>
          !r.id.startsWith('temp-') &&
          (r.lat === null ||
            r.lng === null ||
            isGenericArea(r.area) ||
            r.googleRating === null ||
            r.yelpRating === null),
      ),
    [realRestaurants],
  );

  // Lazily enrich places missing map coordinates, area, or Google/Yelp ratings when online and after reconnecting.
  useEffect(() => {
    if (authState !== 'ready' || !backgroundSaves.isOnline || !hasEnrichable) return undefined;
    if (enrichStartedRef.current && lastEnrichEpochRef.current === enrichEpoch) return undefined;
    enrichStartedRef.current = true;
    lastEnrichEpochRef.current = enrichEpoch;

    let cancelled = false;
    let activeTimer: number | null = null;
    const runBatch = async (batchesLeft: number) => {
      if (cancelled || batchesLeft <= 0) return;
      try {
        const res = await enrichRestaurantsBatch();
        if (cancelled) return;
        if (res.updated.length > 0) {
          setRestaurants((prev) => mergeEnrichedRestaurants(prev, res.updated));
        }
        if (res.remaining > 0 && res.updated.length > 0) {
          activeTimer = window.setTimeout(() => {
            void runBatch(batchesLeft - 1);
          }, 1200);
        }
      } catch {
        // Allow retry on reconnect if a transient network error hit mid-batch.
        enrichStartedRef.current = false;
      }
    };

    const initialDelayMs = enrichEpoch > 0 ? 300 : 800;
    activeTimer = window.setTimeout(() => {
      void runBatch(4);
    }, initialDelayMs);

    return () => {
      cancelled = true;
      if (activeTimer !== null) window.clearTimeout(activeTimer);
    };
  }, [authState, backgroundSaves.isOnline, enrichEpoch, hasEnrichable]);

  const goBack = useCallback(() => {
    openRestaurant(null);
  }, [openRestaurant]);
  useEdgeSwipeBack(activeRestaurant !== null, goBack);

  function handleDriveRangeChange(next: string[]) {
    const value = next[0] ?? null;
    setDriveRange(value);
    if (value && !location.coords) location.request();
  }

  function activateCustomMinutes() {
    setDriveRange(OTHER_RANGE);
    if (!location.coords) location.request();
  }

  function handleCustomMinutesChange(value: number | null) {
    setOtherMinutes(value ?? OTHER_MINUTES_DEFAULT);
    activateCustomMinutes();
  }

  function handleViewModeChange(next: ViewMode) {
    setViewMode(next);
    if (next === VIEW.map && !location.coords) {
      location.request();
    }
  }

  const openQuickLog = useCallback((locked: RestaurantWithDishes | null = null) => {
    setQuickLog({ open: true, locked: locked && !isUnplacedRestaurant(locked) ? locked : null });
  }, []);

  async function handleSignOut() {
    try {
      await logoutFamily();
      void saveCachedAuth(false);
      setAuthState('locked');
      openRestaurant(null);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not lock the app. Try again.');
    }
  }

  // Keep the map screen pinned to the mobile viewport with zero outer page scrolling.
  useEffect(() => {
    if (authState !== 'ready' || viewMode !== VIEW.map) return undefined;
    window.scrollTo(0, 0);
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyOverscroll = body.style.overscrollBehavior;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';
    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      body.style.overscrollBehavior = prevBodyOverscroll;
    };
  }, [authState, viewMode]);

  if (authState === 'loading') {
    return (
      <main className="dl-page">
        <Skeleton shape="block" />
        <Skeleton shape="text" lines={3} />
      </main>
    );
  }

  if (authState === 'locked' || authState === 'unconfigured') {
    return (
      <PasscodeGate
        configured={authState !== 'unconfigured'}
        onUnlocked={() => {
          void saveCachedAuth(true);
          setAuthState('ready');
        }}
      />
    );
  }

  const empty = filteredPlaces.length === 0;
  const showRetryPill =
    backgroundSaves.pendingCount > 0 && backgroundSaves.isOnline && !backgroundSaves.syncing && Boolean(backgroundSaves.syncError);
  const showSavingPill = backgroundSaves.pendingCount > 0 && backgroundSaves.isOnline && !showRetryPill;
  const showOfflinePill = !backgroundSaves.isOnline;
  const unplacedPhotos = unplacedBucket
    ? unplacedBucket.dishes
        .flatMap((d) => (d.photoUrl ? [{ id: d.id, photoUrl: d.photoUrl }] : []))
        .slice(0, 3)
    : [];

  return (
    <div className="dl-shell" data-view={viewMode}>
      <main className="dl-page" aria-hidden={activeRestaurant !== null ? true : undefined}>
          <header className="dl-topbar">
            <div className="dl-brand">
              <img src="/icons/icon-192.png" alt="" className="dl-brand-icon" />
              <h1 className="dl-brand-title">Dishbook</h1>
            </div>
            <div className="dl-topbar-actions">
              <IconButton
                icon={
                  <ArrowCounterClockwise
                    size={20}
                    className={manualSyncing || backgroundSaves.syncing ? 'dl-sync-spin' : undefined}
                  />
                }
                label="Sync now"
                variant="plain"
                disabled={manualSyncing}
                onClick={() => void handleManualSync()}
              />
              <Button
                variant={viewMode === VIEW.map ? 'primary' : 'secondary'}
                size="sm"
                icon={viewMode === VIEW.map ? <ListBullets size={17} /> : <MapTrifold size={17} />}
                onClick={() => handleViewModeChange(viewMode === VIEW.map ? VIEW.list : VIEW.map)}
              >
                {viewMode === VIEW.map ? 'List' : 'Map'}
              </Button>
              <IconButton
                icon={<SignOut size={20} />}
                label="Lock app"
                variant="plain"
                onClick={() => void handleSignOut()}
              />
            </div>
          </header>

          <InstallPrompt appName="Dishbook" />

          <section className="dl-controls" aria-label="Search and sort">
            <SearchInput value={query} onChange={setQuery} label="Search restaurant, city, or dish" />
            {viewMode === VIEW.list && (
              <SegmentedToggle<SortMode>
                ariaLabel="Sort places"
                value={sortMode}
                onChange={setSortMode}
                options={[
                  { value: 'recent', label: 'Recent' },
                  { value: 'rating', label: 'Top rated' },
                ]}
              />
            )}
            <div className="dl-drive-row">
              <FilterChipGroup
                label="Within a drive"
                className="dl-chip-row dl-drive-chips"
                options={DRIVE_CHIPS}
                value={driveRange && driveRange !== OTHER_RANGE ? [driveRange] : []}
                onValueChange={handleDriveRangeChange}
              />
              <div
                className="dl-drive-stepper-wrap"
                data-active={driveRange === OTHER_RANGE ? 'true' : undefined}
                onFocusCapture={(e) => {
                  activateCustomMinutes();
                  if (e.target instanceof HTMLInputElement) {
                    const input = e.target;
                    input.select();
                    window.requestAnimationFrame(() => input.select());
                  }
                }}
              >
                <NumberField
                  aria-label="Drive minutes"
                  className="dl-drive-stepper"
                  value={otherMinutes}
                  min={5}
                  max={180}
                  step={5}
                  onValueChange={handleCustomMinutesChange}
                />
                <span className="dl-drive-unit" aria-hidden="true">
                  m
                </span>
              </div>
            </div>
          </section>

          <AnimatePresence initial={false}>
            {(loadError || (driveRange && location.error)) && (
              <Presence key="error" expand collapse>
                <Banner tone={loadError ? 'danger' : 'warning'}>{loadError ?? location.error}</Banner>
              </Presence>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {unplacedBucket && viewMode === VIEW.list && !query.trim() && (
              <Presence key="unplaced-tray" expand collapse>
                <PressableCard
                  className="dl-unplaced-tray"
                  onClick={() => openPlace(UNPLACED_RESTAURANT_ID)}
                >
                  <div className="dl-unplaced-tray-info">
                    <div className="dl-unplaced-tray-head">
                      <span className="dl-unplaced-tray-title">Needs a place</span>
                      <Badge tone="accent" variant="soft">
                        {unplacedBucket.dishes.length}
                      </Badge>
                    </div>
                    <p className="dl-unplaced-tray-sub">
                      {unplacedBucket.dishes.length === 1
                        ? '1 logged dish waiting for a restaurant'
                        : `${unplacedBucket.dishes.length} logged dishes waiting for a restaurant`}
                    </p>
                  </div>
                  {unplacedPhotos.length > 0 ? (
                    <div className="dl-unplaced-tray-thumbs" aria-hidden="true">
                      {unplacedPhotos.map((d) => (
                        <img key={d.id} src={d.photoUrl} alt="" className="dl-unplaced-tray-thumb" />
                      ))}
                    </div>
                  ) : (
                    <Images size={22} aria-hidden="true" className="dl-unplaced-tray-icon" />
                  )}
                </PressableCard>
              </Presence>
            )}
          </AnimatePresence>

          {loadingList && restaurants.length === 0 ? (
            <div className="dl-restaurant-list">
              <Skeleton shape="block" />
              <Skeleton shape="block" />
            </div>
          ) : viewMode === VIEW.map ? (
            <RestaurantMapView
              places={filteredPlaces}
              userCoords={location.coords}
              onRequestLocation={location.request}
              onOpenPlace={openPlace}
              isOnline={backgroundSaves.isOnline}
            />
          ) : empty ? (
            <EmptyState
              icon={<ForkKnife size={28} />}
              title={realRestaurants.length === 0 ? 'No restaurants logged yet' : 'No matching places'}
              body={
                realRestaurants.length === 0
                  ? 'Tap Log dish to snap your first plate and rate it.'
                  : driveRange
                    ? 'Try a longer drive or a different search.'
                    : 'Try a different search.'
              }
              action={
                realRestaurants.length === 0 ? (
                  <Button variant="primary" icon={<Camera size={18} />} onClick={() => openQuickLog(null)}>
                    Log first dish
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setQuery('');
                      setDriveRange(null);
                    }}
                  >
                    {driveRange ? 'Show all places' : 'Clear search'}
                  </Button>
                )
              }
            />
          ) : (
            // Reuse mounted cards across sort changes so SegmentedToggle's pill glides at 60fps with a smooth GPU crossfade.
            <div ref={sortListRef} className="dl-sort-list">
              {activeDriveMinutes !== null && location.coords && (
                <div className="dl-region-header-row">
                  <SectionHeader className="dl-region-header">Within {activeDriveMinutes} min</SectionHeader>
                  <Button variant="ghost" size="sm" onClick={() => setDriveRange(null)}>
                    Show all
                  </Button>
                </div>
              )}
              <ul
                aria-label={sortMode === SORT.rating ? 'Top rated restaurants' : 'Recent restaurants'}
                className="dl-restaurant-list"
              >
                {filteredPlaces.map((place, pIdx) => (
                  <li key={place.id} className="dl-restaurant-item">
                    <RestaurantCard
                      place={place}
                      distanceMeters={distanceTo(place, location.coords)}
                      eager={pIdx < 8}
                      onOpen={openPlace}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
      </main>

      {activeRestaurant && (
        <DetailOverlayFrame key={activeRestaurant.id} reduceMotion={reduceMotion} onAnimatedClose={goBack}>
          {(requestClose) => (
            <RestaurantDetailView
              restaurant={activeRestaurant}
              restaurants={realRestaurants}
              userCoords={location.coords}
              onBack={requestClose}
              onDataChanged={() => void loadData()}
              onEnqueueDishUpdate={backgroundSaves.enqueueUpdate}
              onEnqueueDishDelete={backgroundSaves.enqueueDeleteDish}
              onEnqueueRestaurantUpdate={backgroundSaves.enqueueUpdateRestaurant}
              onEnqueueRestaurantDelete={backgroundSaves.enqueueDeleteRestaurant}
              onPlaceEnriched={handlePlaceEnriched}
              isOnline={backgroundSaves.isOnline}
              onRestaurantDeleted={goBack}
            />
          )}
        </DetailOverlayFrame>
      )}

      <div className="dl-save-banner-wrap" aria-live="polite">
        <AnimatePresence initial={false} mode="wait">
          {showRetryPill ? (
            <Presence key="retry-pill" kind="leaf">
              <Button
                variant="secondary"
                size="sm"
                icon={<ArrowCounterClockwise size={15} weight="bold" />}
                className="dl-sync-retry-pill shape-capsule"
                onClick={() => void backgroundSaves.syncNow()}
              >
                {backgroundSaves.pendingCount > 1
                  ? `${backgroundSaves.pendingCount} unsynced · Retry`
                  : 'Sync paused · Retry'}
              </Button>
            </Presence>
          ) : showSavingPill ? (
            <Presence key="saving-pill" kind="leaf">
              <ThinkingPill
                className="dl-save-pill"
                label={
                  backgroundSaves.pendingCount > 1
                    ? `Syncing ${backgroundSaves.pendingCount}…`
                    : 'Syncing…'
                }
              />
            </Presence>
          ) : showOfflinePill ? (
            <Presence key="offline-pill" kind="leaf">
              <span role="status" className="dl-offline-pill">
                <WifiSlash size={15} weight="bold" aria-hidden="true" />
                <span>
                  {backgroundSaves.pendingCount > 0
                    ? `Offline · ${backgroundSaves.pendingCount} saved on device`
                    : 'Offline · Saved locally'}
                </span>
              </span>
            </Presence>
          ) : null}
        </AnimatePresence>
      </div>

      <div className="dl-dock">
        <Button
          variant="primary"
          icon={<Plus size={20} weight="bold" />}
          className="dl-dock-btn shape-capsule"
          aria-label={
            activeRestaurant && !isUnplacedRestaurant(activeRestaurant)
              ? `Log dish at ${activeRestaurant.name}`
              : 'Log dish'
          }
          onClick={() => openQuickLog(activeRestaurant)}
        >
          Log dish
        </Button>
        <AnimatePresence initial={false}>
          {showBackToTop && !activeRestaurant && viewMode === VIEW.list && (
            <Presence
              key="back-to-top"
              kind="leaf"
              className="dl-top-btn-wrap"
              onTouchStart={(e) => {
                // Trigger immediately on touchstart so the button fires on the first touch WebKit delivers.
                e.preventDefault();
                scrollToTop();
              }}
            >
              <IconButton
                icon={<ArrowUp size={20} weight="bold" />}
                label="Back to top"
                variant="tinted"
                className="dl-top-btn"
                onClick={scrollToTop}
              />
            </Presence>
          )}
        </AnimatePresence>
      </div>

      <QuickLogDrawer
        open={quickLog.open}
        onOpenChange={(open) => setQuickLog((s) => ({ ...s, open }))}
        restaurants={realRestaurants}
        lockedRestaurant={quickLog.locked}
        userCoords={location.coords}
        isOnline={backgroundSaves.isOnline}
        onViewPlace={openPlace}
        onDishSaved={() => void loadData()}
        onEnqueueSave={backgroundSaves.enqueueCreate}
      />
    </div>
  );
}

export function DishbookApp() {
  return (
    <MotionProvider>
      <IconProvider>
        <Toast.Provider timeout={3500}>
          <DishbookShell />
        </Toast.Provider>
      </IconProvider>
    </MotionProvider>
  );
}
