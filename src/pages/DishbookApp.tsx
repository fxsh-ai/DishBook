import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { MotionProvider } from '../animations/motion';
import { Button } from '../components/common/Button';
import { IconButton } from '../components/common/IconButton';
import { PageTransition } from '../components/common/PageTransition';
import { Presence } from '../components/common/Presence';
import { SearchInput } from '../components/common/SearchInput';
import { SectionHeader } from '../components/common/SectionHeader';
import { SegmentedToggle } from '../components/common/SegmentedToggle';
import { Banner } from '../components/display/Banner';
import { EmptyState } from '../components/display/EmptyState';
import { Skeleton } from '../components/display/Skeleton';
import { AnimatedList, AnimatedListItem } from '../components/motion/AnimatedList';
import { ProgressiveBlurEdge } from '../components/motion/ProgressiveBlurEdge';
import { Toast } from '../components/overlays/Toast';
import { ApiError, fetchRestaurants, fetchSession, logoutFamily } from '../domain/api';
import { groupByRegion } from '../domain/regions';
import { haversineMeters, type RestaurantWithDishes } from '../domain/types';
import { Camera, ForkKnife, IconProvider, Plus, SignOut } from '../icons';
import { useEdgeSwipeBack, useHideOnScrollDown, useRestaurantHistory } from './navigationHooks';
import { PasscodeGate } from './PasscodeGate';
import { QuickLogDrawer } from './QuickLogDrawer';
import { RestaurantCard } from './RestaurantCard';
import { RestaurantDetailView } from './RestaurantDetailView';

type SortMode = 'recent' | 'rating' | 'nearest';
type Coords = { lat: number; lng: number };

function matchesQuery(place: RestaurantWithDishes, q: string): boolean {
  const hay = [place.name, place.area, place.address ?? '', ...place.dishes.flatMap((d) => [d.name, d.notes ?? ''])];
  return hay.join('\n').toLowerCase().includes(q);
}

function distanceTo(place: RestaurantWithDishes, user: Coords | null): number | null {
  return user && typeof place.lat === 'number' && typeof place.lng === 'number'
    ? haversineMeters(user.lat, user.lng, place.lat, place.lng)
    : null;
}

/** Location for drive times and the Nearest sort. Asks only when told to; reuses a grant silently. */
function useUserCoords() {
  const [coords, setCoords] = useState<Coords | null>(null);
  const [error, setError] = useState<string | null>(null);

  const request = useCallback(() => {
    if (!navigator.geolocation) {
      setError('Location is not available in this browser.');
      return;
    }
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => setError('Allow location access to sort by distance.'),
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
      // Browsers without the Permissions API just wait for the user to pick Nearest.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [request]);

  return { coords, error, request };
}

function DishbookShell() {
  const [authState, setAuthState] = useState<'loading' | 'locked' | 'unconfigured' | 'ready'>('loading');
  const [restaurants, setRestaurants] = useState<RestaurantWithDishes[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [quickLog, setQuickLog] = useState<{ open: boolean; locked: RestaurantWithDishes | null }>({ open: false, locked: null });

  const location = useUserCoords();
  const [activeRestaurantId, openRestaurant] = useRestaurantHistory();
  const fetchSort = sortMode === 'rating' ? 'rating' : 'recent';

  const loadData = useCallback(async () => {
    setLoadingList(true);
    setLoadError(null);
    try {
      const res = await fetchRestaurants({ sort: fetchSort });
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
  }, [fetchSort]);

  useEffect(() => {
    let cancelled = false;
    fetchSession()
      .then((res) => {
        if (cancelled) return;
        if (!res.configured) setAuthState('unconfigured');
        else if (res.authenticated) {
          setAuthState('ready');
          if (new URLSearchParams(window.location.search).get('quicklog') === '1') setQuickLog({ open: true, locked: null });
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

  const regions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? restaurants.filter((r) => matchesQuery(r, q)) : restaurants;
    const sorted =
      sortMode === 'nearest' && location.coords
        ? [...list].sort((a, b) => (distanceTo(a, location.coords) ?? Infinity) - (distanceTo(b, location.coords) ?? Infinity))
        : list;
    return groupByRegion(sorted, location.coords);
  }, [restaurants, query, sortMode, location.coords]);

  const activeRestaurant = restaurants.find((r) => r.id === activeRestaurantId) ?? null;
  const goBack = useCallback(() => openRestaurant(null), [openRestaurant]);
  useEdgeSwipeBack(activeRestaurant !== null, goBack);
  const dockHidden = useHideOnScrollDown(activeRestaurantId ?? 'browse');

  function handleSortChange(next: SortMode) {
    setSortMode(next);
    if (next === 'nearest' && !location.coords) location.request();
  }

  function openQuickLog(locked: RestaurantWithDishes | null = null) {
    setQuickLog({ open: true, locked });
  }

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
      <PageTransition activePage={activeRestaurant ? `place-${activeRestaurant.id}` : 'browse'}>
        {activeRestaurant ? (
          <RestaurantDetailView
            restaurant={activeRestaurant}
            onBack={goBack}
            onDataChanged={() => void loadData()}
            onRestaurantDeleted={() => {
              goBack();
              void loadData();
            }}
          />
        ) : (
          <main className="dl-page">
            <header className="dl-topbar">
              <div className="dl-brand">
                <img src="/icons/icon-192.png" alt="" className="dl-brand-icon" />
                <h1 className="dl-brand-title">Dishbook</h1>
              </div>
              <IconButton icon={<SignOut size={20} />} label="Lock app" variant="plain" onClick={() => void handleSignOut()} />
            </header>

            <section className="dl-controls" aria-label="Search and sort">
              <SearchInput value={query} onChange={setQuery} label="Search restaurant, city, or dish" />
              <SegmentedToggle<SortMode>
                ariaLabel="Sort places"
                value={sortMode}
                onChange={handleSortChange}
                options={[
                  { value: 'recent', label: 'Recent' },
                  { value: 'rating', label: 'Top rated' },
                  { value: 'nearest', label: 'Nearest' },
                ]}
              />
            </section>

            <AnimatePresence initial={false}>
              {(loadError || (sortMode === 'nearest' && location.error)) && (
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
                body={restaurants.length === 0 ? 'Tap Log dish to snap your first plate and rate it.' : 'Try a different search.'}
                action={
                  restaurants.length === 0 ? (
                    <Button variant="primary" icon={<Camera size={18} />} onClick={() => openQuickLog(null)}>
                      Log first dish
                    </Button>
                  ) : (
                    <Button variant="secondary" onClick={() => setQuery('')}>
                      Clear search
                    </Button>
                  )
                }
              />
            ) : (
              regions.map((region) => (
                <Fragment key={region.key}>
                  {regions.length > 1 && <SectionHeader className="dl-region-header">{region.label}</SectionHeader>}
                  <AnimatedList label={region.label} className="dl-restaurant-list">
                    {region.places.map((place) => (
                      <AnimatedListItem key={place.id}>
                        <RestaurantCard place={place} distanceMeters={distanceTo(place, location.coords)} onOpen={openRestaurant} />
                      </AnimatedListItem>
                    ))}
                  </AnimatedList>
                </Fragment>
              ))
            )}
          </main>
        )}
      </PageTransition>

      <ProgressiveBlurEdge edge="bottom" />

      <div className="dl-dock" data-hidden={dockHidden || undefined}>
        <div className="dl-dock-inner">
          <Button
            variant="primary"
            size="lg"
            icon={<Plus size={20} weight="bold" />}
            className="dl-dock-btn"
            onClick={() => openQuickLog(activeRestaurant)}
          >
            {activeRestaurant ? `Log at ${activeRestaurant.name}` : 'Log dish'}
          </Button>
        </div>
      </div>

      <QuickLogDrawer
        open={quickLog.open}
        onOpenChange={(open) => setQuickLog((s) => ({ ...s, open }))}
        restaurants={restaurants}
        lockedRestaurant={quickLog.locked}
        onDishSaved={() => void loadData()}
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
