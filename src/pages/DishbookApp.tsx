import { Fragment, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence } from 'motion/react';
import { MotionProvider, useReducedMotionSetting } from '../animations/motion';
import { Button } from '../components/common/Button';
import { IconButton } from '../components/common/IconButton';
import { Presence } from '../components/common/Presence';
import { SearchInput } from '../components/common/SearchInput';
import { SectionHeader } from '../components/common/SectionHeader';
import { SegmentedToggle } from '../components/common/SegmentedToggle';
import { FilterChipGroup } from '../components/forms/FilterChipGroup';
import { NumberField } from '../components/forms/NumberField';
import { Banner } from '../components/display/Banner';
import { EmptyState } from '../components/display/EmptyState';
import { InstallPrompt } from '../components/display/InstallPrompt';
import { Skeleton } from '../components/display/Skeleton';
import { ThinkingPill } from '../components/motion/ThinkingPill';
import { Toast } from '../components/overlays/Toast';
import { ApiError, fetchRestaurants, fetchSession, logoutFamily } from '../domain/api';
import { mergeCreatedDish, mergeUpdatedDish } from '../domain/dishMerge';
import { groupByRegion } from '../domain/regions';
import {
  DRIVE_MINUTE_OPTIONS,
  driveMinutesToMeters,
  haversineMeters,
  type RestaurantWithDishes,
} from '../domain/types';
import { ArrowUp, Camera, ForkKnife, IconProvider, Plus, SignOut } from '../icons';
import { SWIPE_BACKDROP_ATTR, SWIPE_PAGE_ATTR, useEdgeSwipeBack, useRestaurantHistory, useSmoothScrollToTop } from './navigationHooks';
import { PasscodeGate } from './PasscodeGate';
import { QuickLogDrawer } from './QuickLogDrawer';
import { RestaurantCard } from './RestaurantCard';
import { RestaurantDetailView } from './RestaurantDetailView';
import { useBackgroundSaves } from './useBackgroundSaves';

const SORT = { recent: 'recent', rating: 'rating' } as const;
type SortMode = (typeof SORT)[keyof typeof SORT];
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

  useEffect(() => {
    let cancelled = false;
    void navigator.permissions
      ?.query({ name: 'geolocation' })
      .then((status) => {
        if (!cancelled && status.state === 'granted') request();
      })
      // Browsers without the Permissions API just wait for the user to pick a drive range.
      .catch(() => undefined);
    return () => {
      cancelled = true;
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
  const [driveRange, setDriveRange] = useState<string | null>(null);
  const [otherMinutes, setOtherMinutes] = useState(OTHER_MINUTES_DEFAULT);
  const [quickLog, setQuickLog] = useState<{ open: boolean; locked: RestaurantWithDishes | null }>({
    open: false,
    locked: null,
  });
  const [showBackToTop, setShowBackToTop] = useState(false);
  const sortListRef = useRef<HTMLDivElement | null>(null);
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
  const [activeRestaurantId, openRestaurant] = useRestaurantHistory();

  const loadData = useCallback(async () => {
    setLoadingList(true);
    setLoadError(null);
    try {
      const res = await fetchRestaurants();
      setRestaurants(res.restaurants);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthState('locked');
        return;
      }
      setLoadError(err instanceof ApiError ? err.message : 'Could not load your restaurant log.');
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchSession()
      .then((res) => {
        if (cancelled) return;
        if (!res.configured) setAuthState('unconfigured');
        else if (res.authenticated) {
          setAuthState('ready');
          if (new URLSearchParams(window.location.search).get('quicklog') === '1')
            setQuickLog({ open: true, locked: null });
        } else setAuthState('locked');
      })
      .catch(() => {
        if (!cancelled) setAuthState('locked');
      });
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

  // Gently warm the browser HTTP cache for card thumbnails in small batches so fast scrolling
  // paints images immediately without flooding the network during first paint.
  useEffect(() => {
    if (restaurants.length === 0 || typeof Image === 'undefined') return undefined;
    const urls: string[] = [];
    for (const r of restaurants) {
      let count = 0;
      for (const d of r.dishes) {
        if (!d.photoUrl) continue;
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

  const regions = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const list = sortPlaces(q ? restaurants.filter((r) => matchesQuery(r, q)) : restaurants, deferredSortMode);
    const minutes = driveRange === OTHER_RANGE ? otherMinutes : driveRange ? Number(driveRange) : null;
    if (minutes === null || !location.coords) return groupByRegion(list, location.coords);
    const maxMeters = driveMinutesToMeters(minutes);
    // A drive range is one flat list, in the chosen sort.
    const coords = location.coords;
    const inRange = list.filter((place) => {
      const meters = distanceTo(place, coords);
      return meters !== null && meters <= maxMeters;
    });
    return inRange.length ? [{ key: 'drive', label: `Within ${minutes} min`, home: false, places: inRange }] : [];
  }, [restaurants, deferredQuery, deferredSortMode, driveRange, otherMinutes, location.coords]);

  const activeRestaurant = restaurants.find((r) => r.id === activeRestaurantId) ?? null;

  const openPlace = useCallback(
    (id: string) => {
      openRestaurant(id);
    },
    [openRestaurant],
  );
  const handleDishCreated = useCallback((created: Parameters<typeof mergeCreatedDish>[1]) => {
    setRestaurants((prev) => mergeCreatedDish(prev, created));
  }, []);
  const handleDishUpdated = useCallback((dish: Parameters<typeof mergeUpdatedDish>[1]) => {
    setRestaurants((prev) => mergeUpdatedDish(prev, dish));
  }, []);
  const backgroundSaves = useBackgroundSaves({
    onDishCreated: handleDishCreated,
    onDishUpdated: handleDishUpdated,
    onViewPlace: openPlace,
  });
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

  const openQuickLog = useCallback((locked: RestaurantWithDishes | null = null) => {
    setQuickLog({ open: true, locked });
  }, []);

  async function handleSignOut() {
    try {
      await logoutFamily();
      setAuthState('locked');
      openRestaurant(null);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not lock the app. Try again.');
    }
  }

  if (authState === 'loading') {
    return (
      <main className="dl-page">
        <Skeleton shape="block" />
        <Skeleton shape="text" lines={3} />
      </main>
    );
  }

  if (authState === 'locked' || authState === 'unconfigured') {
    return <PasscodeGate configured={authState !== 'unconfigured'} onUnlocked={() => setAuthState('ready')} />;
  }

  const empty = regions.length === 0;

  return (
    <div className="dl-shell">
      <main className="dl-page" aria-hidden={activeRestaurant !== null ? true : undefined}>
          <header className="dl-topbar">
            <div className="dl-brand">
              <img src="/icons/icon-192.png" alt="" className="dl-brand-icon" />
              <h1 className="dl-brand-title">Dishbook</h1>
            </div>
            <IconButton
              icon={<SignOut size={20} />}
              label="Lock app"
              variant="plain"
              onClick={() => void handleSignOut()}
            />
          </header>

          <InstallPrompt appName="Dishbook" />

          <section className="dl-controls" aria-label="Search and sort">
            <SearchInput value={query} onChange={setQuery} label="Search restaurant, city, or dish" />
            <SegmentedToggle<SortMode>
              ariaLabel="Sort places"
              value={sortMode}
              onChange={setSortMode}
              options={[
                { value: 'recent', label: 'Recent' },
                { value: 'rating', label: 'Top rated' },
              ]}
            />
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

          {loadingList && restaurants.length === 0 ? (
            <div className="dl-restaurant-list">
              <Skeleton shape="block" />
              <Skeleton shape="block" />
            </div>
          ) : empty ? (
            <EmptyState
              icon={<ForkKnife size={28} />}
              title={restaurants.length === 0 ? 'No restaurants logged yet' : 'No matching places'}
              body={
                restaurants.length === 0
                  ? 'Tap Log dish to snap your first plate and rate it.'
                  : driveRange
                    ? 'Try a longer drive or a different search.'
                    : 'Try a different search.'
              }
              action={
                restaurants.length === 0 ? (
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
              {regions.map((region, rIdx) => (
                <Fragment key={region.key}>
                  {region.key === 'drive' ? (
                    <div className="dl-region-header-row">
                      <SectionHeader className="dl-region-header">{region.label}</SectionHeader>
                      <Button variant="ghost" size="sm" onClick={() => setDriveRange(null)}>
                        Show all
                      </Button>
                    </div>
                  ) : (
                    regions.length > 1 && <SectionHeader className="dl-region-header">{region.label}</SectionHeader>
                  )}
                  <ul aria-label={region.label} className="dl-restaurant-list">
                    {region.places.map((place, pIdx) => (
                      <li key={place.id} className="dl-restaurant-item">
                        <RestaurantCard
                          place={place}
                          distanceMeters={distanceTo(place, location.coords)}
                          eager={rIdx === 0 && pIdx < 8}
                          onOpen={openPlace}
                        />
                      </li>
                    ))}
                  </ul>
                </Fragment>
              ))}
            </div>
          )}
      </main>

      {activeRestaurant && (
        <DetailOverlayFrame key={activeRestaurant.id} reduceMotion={reduceMotion} onAnimatedClose={goBack}>
          {(requestClose) => (
            <RestaurantDetailView
              restaurant={activeRestaurant}
              onBack={requestClose}
              onDataChanged={() => void loadData()}
              onEnqueueDishUpdate={backgroundSaves.enqueueUpdate}
              onRestaurantDeleted={() => {
                goBack();
                void loadData();
              }}
            />
          )}
        </DetailOverlayFrame>
      )}

      <div className="dl-save-banner-wrap" aria-live="polite">
        <AnimatePresence initial={false}>
          {backgroundSaves.pendingCount > 0 && (
            <Presence key="saving-pill" kind="leaf">
              <ThinkingPill
                className="dl-save-pill"
                label={
                  backgroundSaves.pendingCount > 1
                    ? `Loading · Saving ${backgroundSaves.pendingCount} · Don't close app`
                    : "Loading · Saving… Don't close app"
                }
              />
            </Presence>
          )}
        </AnimatePresence>
      </div>

      <div className="dl-dock">
        <Button
          variant="primary"
          icon={<Plus size={20} weight="bold" />}
          className="dl-dock-btn shape-capsule"
          aria-label={activeRestaurant ? `Log dish at ${activeRestaurant.name}` : 'Log dish'}
          onClick={() => openQuickLog(activeRestaurant)}
        >
          Log dish
        </Button>
        <AnimatePresence initial={false}>
          {showBackToTop && !activeRestaurant && (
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
        restaurants={restaurants}
        lockedRestaurant={quickLog.locked}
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
