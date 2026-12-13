import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '../components/common/Button';
import { IconButton } from '../components/common/IconButton';
import { PageTransition } from '../components/common/PageTransition';
import { PressableCard } from '../components/common/PressableCard';
import { SearchInput } from '../components/common/SearchInput';
import { SegmentedToggle } from '../components/common/SegmentedToggle';
import { Badge } from '../components/display/Badge';
import { Banner } from '../components/display/Banner';
import { EmptyState } from '../components/display/EmptyState';
import { Skeleton } from '../components/display/Skeleton';
import { FilterChipGroup } from '../components/forms/FilterChipGroup';
import { ProgressiveBlurEdge } from '../components/motion/ProgressiveBlurEdge';
import { Drawer } from '../components/overlays/Drawer';
import { Toast } from '../components/overlays/Toast';
import { ApiError, fetchRestaurants, fetchSession, logoutFamily } from '../domain/api';
import {
  DRIVE_RADIUS_OPTIONS,
  formatDriveEstimate,
  formatShortDate,
  getRatingDefinition,
  haversineMeters,
  type AreaSummary,
  type DriveRadiusOption,
  type RestaurantWithDishes,
} from '../domain/types';
import { Camera, ForkKnife, IconProvider, MapPin, Plus, SignOut, Target } from '../icons';
import { PasscodeGate } from './PasscodeGate';
import { QuickLogDrawer } from './QuickLogDrawer';
import { RestaurantDetailView } from './RestaurantDetailView';

type LocationFilterMode = 'all' | 'city' | 'nearby';
type SortMode = 'recent' | 'rating';

function DishbookShell() {
  const [authState, setAuthState] = useState<'loading' | 'locked' | 'unconfigured' | 'ready'>('loading');
  const [restaurants, setRestaurants] = useState<RestaurantWithDishes[]>([]);
  const [areas, setAreas] = useState<AreaSummary[]>([]);
  const [totalDishes, setTotalDishes] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [locationMode, setLocationMode] = useState<LocationFilterMode>('all');
  const [selectedCity, setSelectedCity] = useState<string>('');
  const [driveRadius, setDriveRadius] = useState<DriveRadiusOption['value']>('10');
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>('recent');

  const [activeRestaurantId, setActiveRestaurantId] = useState<string | null>(null);
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  const [quickLogLocked, setQuickLogLocked] = useState<RestaurantWithDishes | null>(null);

  const loadData = useCallback(async () => {
    setLoadingList(true);
    setLoadError(null);
    try {
      const res = await fetchRestaurants({ sort: sortMode });
      setRestaurants(res.restaurants);
      setAreas(res.areas);
      setTotalDishes(res.totalDishes);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthState('locked');
        return;
      }
      setLoadError(err instanceof ApiError ? err.message : 'Could not load your restaurant log.');
    } finally {
      setLoadingList(false);
    }
  }, [sortMode]);

  useEffect(() => {
    let cancelled = false;
    fetchSession()
      .then((res) => {
        if (cancelled) return;
        if (!res.configured) {
          setAuthState('unconfigured');
        } else if (res.authenticated) {
          setAuthState('ready');
          const params = new URLSearchParams(window.location.search);
          if (params.get('quicklog') === '1') {
            setQuickLogOpen(true);
          }
        } else {
          setAuthState('locked');
        }
      })
      .catch(() => {
        if (!cancelled) setAuthState('locked');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (authState === 'ready') {
      void loadData();
    }
  }, [authState, loadData]);

  const requestNearMeCoords = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationError('Location is not available in this browser.');
      return;
    }
    setLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocating(false);
      },
      () => {
        setLocating(false);
        setLocationError('Allow location access to filter by drive distance.');
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120_000 },
    );
  }, []);

  function handleLocationModeChange(next: LocationFilterMode) {
    setLocationMode(next);
    if (next === 'nearby' && !userCoords) {
      requestNearMeCoords();
    }
  }

  const filteredRestaurants = useMemo(() => {
    const q = query.trim().toLowerCase();
    const radiusObj = DRIVE_RADIUS_OPTIONS.find((d) => d.value === driveRadius) ?? DRIVE_RADIUS_OPTIONS[1]!;

    let list = restaurants.map((r) => ({
      place: r,
      distanceMeters:
        userCoords && typeof r.lat === 'number' && typeof r.lng === 'number'
          ? haversineMeters(userCoords.lat, userCoords.lng, r.lat, r.lng)
          : null,
    }));

    if (locationMode === 'city' && selectedCity) {
      list = list.filter((item) => item.place.area.toLowerCase() === selectedCity.toLowerCase());
    } else if (locationMode === 'nearby' && userCoords) {
      list = list
        .filter((item) => item.distanceMeters !== null && item.distanceMeters <= radiusObj.maxMeters)
        .sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));
    }

    if (q) {
      list = list.filter(({ place }) => {
        if (place.name.toLowerCase().includes(q)) return true;
        if (place.area.toLowerCase().includes(q)) return true;
        if (place.address && place.address.toLowerCase().includes(q)) return true;
        return place.dishes.some(
          (d) =>
            d.name.toLowerCase().includes(q) ||
            (d.notes && d.notes.toLowerCase().includes(q)),
        );
      });
    }

    return list;
  }, [restaurants, locationMode, selectedCity, driveRadius, userCoords, query]);

  const cityOptions = useMemo(() => {
    return [
      { value: '__all__', label: `All (${restaurants.length})` },
      ...areas.map((a) => ({ value: a.area, label: `${a.area} (${a.restaurantCount})` })),
    ];
  }, [areas, restaurants.length]);

  const activeRestaurant = useMemo(
    () => restaurants.find((r) => r.id === activeRestaurantId) ?? null,
    [restaurants, activeRestaurantId],
  );

  function openQuickLog(locked: RestaurantWithDishes | null = null) {
    setQuickLogLocked(locked);
    setQuickLogOpen(true);
  }

  async function handleSignOut() {
    await logoutFamily().catch(() => {});
    setAuthState('locked');
    setActiveRestaurantId(null);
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
    return (
      <PasscodeGate
        configured={authState !== 'unconfigured'}
        onUnlocked={() => setAuthState('ready')}
      />
    );
  }

  return (
    <Drawer.Provider>
      <Drawer.Indent>
        <div className="dl-shell">
          <PageTransition activePage={activeRestaurant ? `place-${activeRestaurant.id}` : 'browse'}>
            {activeRestaurant ? (
              <RestaurantDetailView
                restaurant={activeRestaurant}
                onBack={() => setActiveRestaurantId(null)}
                onAddDishHere={(place) => openQuickLog(place)}
                onDataChanged={() => void loadData()}
                onRestaurantDeleted={() => {
                  setActiveRestaurantId(null);
                  void loadData();
                }}
              />
            ) : (
              <main className="dl-page">
                <header className="dl-topbar">
                  <div className="dl-brand">
                    <img src="/icons/icon-192.png" alt="Dishbook" className="dl-brand-icon" />
                    <div>
                      <h1 className="dl-brand-title">Dishbook</h1>
                      <div className="dl-brand-meta">
                        {restaurants.length} {restaurants.length === 1 ? 'place' : 'places'} · {totalDishes}{' '}
                        {totalDishes === 1 ? 'dish' : 'dishes'}
                      </div>
                    </div>
                  </div>

                  <IconButton
                    icon={<SignOut size={20} />}
                    label="Lock app"
                    variant="plain"
                    onClick={() => void handleSignOut()}
                  />
                </header>

                <section className="dl-controls" aria-label="Search and location filters">
                  <SearchInput
                    value={query}
                    onChange={setQuery}
                    label="Search restaurant, city, or dish"
                  />

                  <div className="dl-toolbar-row">
                    <div className="dl-toolbar-grow">
                      <SegmentedToggle<LocationFilterMode>
                        ariaLabel="Filter by location"
                        value={locationMode}
                        onChange={handleLocationModeChange}
                        options={[
                          { value: 'all', label: 'All' },
                          { value: 'city', label: 'City', icon: MapPin },
                          { value: 'nearby', label: 'Near me', icon: Target },
                        ]}
                      />
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setSortMode((s) => (s === 'recent' ? 'rating' : 'recent'))}
                    >
                      {sortMode === 'recent' ? 'Recent' : 'Top rated'}
                    </Button>
                  </div>

                  {locationMode === 'city' && areas.length > 0 && (
                    <div className="dl-area-strip">
                      <FilterChipGroup
                        label="Filter by city"
                        options={cityOptions}
                        value={[selectedCity || '__all__']}
                        onValueChange={(next) => {
                          const picked = next[0];
                          if (!picked || picked === '__all__') setSelectedCity('');
                          else setSelectedCity(picked);
                        }}
                      />
                    </div>
                  )}

                  {locationMode === 'nearby' && (
                    <div className="dl-nearby-controls">
                      <div className="dl-area-strip">
                        <FilterChipGroup<DriveRadiusOption['value']>
                          label="Maximum drive time"
                          options={DRIVE_RADIUS_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                          value={[driveRadius]}
                          onValueChange={(next) => {
                            if (next[0]) setDriveRadius(next[0]);
                          }}
                        />
                      </div>
                      {locating && <span className="dl-dish-sub">Getting your location...</span>}
                      {locationError && (
                        <div className="dl-row-between">
                          <span className="dl-dish-sub">{locationError}</span>
                          <Button variant="ghost" size="sm" onClick={requestNearMeCoords}>
                            Retry
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {loadError && <Banner tone="danger">{loadError}</Banner>}

                {loadingList && restaurants.length === 0 ? (
                  <div className="dl-restaurant-list">
                    <Skeleton shape="block" />
                    <Skeleton shape="block" />
                  </div>
                ) : filteredRestaurants.length === 0 ? (
                  <EmptyState
                    icon={<ForkKnife size={28} />}
                    title={restaurants.length === 0 ? 'No restaurants logged yet' : 'No matching places'}
                    body={
                      restaurants.length === 0
                        ? 'Tap Log Dish below to snap your first plate and rate it 1 to 5.'
                        : locationMode === 'nearby'
                          ? 'Try increasing the drive time or switching back to All.'
                          : 'Try clearing your search or picking another city.'
                    }
                    action={
                      restaurants.length === 0 ? (
                        <Button
                          variant="primary"
                          icon={<Camera size={18} />}
                          onClick={() => openQuickLog(null)}
                        >
                          Log first dish
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setQuery('');
                            setLocationMode('all');
                            setSelectedCity('');
                          }}
                        >
                          Show all places
                        </Button>
                      )
                    }
                  />
                ) : (
                  <div className="dl-restaurant-list">
                    {filteredRestaurants.map(({ place, distanceMeters }) => {
                      const topDef = place.topRating ? getRatingDefinition(place.topRating) : null;
                      const photoDishes = place.dishes.filter((d) => d.photoUrl).slice(0, 5);
                      const highlightDishes = place.dishes.slice(0, 3);

                      return (
                        <PressableCard
                          key={place.id}
                          className="dl-restaurant-card"
                          onClick={() => setActiveRestaurantId(place.id)}
                        >
                          <div className="dl-restaurant-head">
                            <div className="dl-restaurant-info">
                              <h2 className="dl-restaurant-name">{place.name}</h2>
                              <div className="dl-restaurant-meta">
                                <span>{place.area}</span>
                                <span>·</span>
                                <span>
                                  {place.dishCount} {place.dishCount === 1 ? 'dish' : 'dishes'}
                                </span>
                                {distanceMeters !== null && (
                                  <>
                                    <span>·</span>
                                    <span>{formatDriveEstimate(distanceMeters)}</span>
                                  </>
                                )}
                                {distanceMeters === null && place.lastEatenAt && (
                                  <>
                                    <span>·</span>
                                    <span>{formatShortDate(place.lastEatenAt)}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            {topDef && (
                              <Badge tone={topDef.tone} variant="soft">
                                {place.topRating}/5
                              </Badge>
                            )}
                          </div>

                          {photoDishes.length > 0 && (
                            <div className="dl-photo-strip">
                              {photoDishes.map((dish) => {
                                const def = getRatingDefinition(dish.rating);
                                return (
                                  <div key={dish.id} className="dl-photo-thumb">
                                    <img
                                      src={dish.photoUrl!}
                                      alt={dish.name || 'Dish photo'}
                                      loading="lazy"
                                    />
                                    <span className="dl-thumb-rating">
                                      <Badge tone={def.tone} variant="soft">
                                        {dish.rating}
                                      </Badge>
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {highlightDishes.length > 0 && (
                            <div className="dl-dish-pills">
                              {highlightDishes.map((dish) => {
                                const def = getRatingDefinition(dish.rating);
                                return (
                                  <Badge key={dish.id} tone={def.tone} variant="soft">
                                    {dish.rating} · {dish.name || 'Unnamed dish'}
                                  </Badge>
                                );
                              })}
                            </div>
                          )}
                        </PressableCard>
                      );
                    })}
                  </div>
                )}
              </main>
            )}
          </PageTransition>

          <ProgressiveBlurEdge edge="bottom" />

          <div className="dl-dock">
            <div className="dl-dock-inner">
              <Button
                variant="primary"
                size="lg"
                icon={<Plus size={20} weight="bold" />}
                className="dl-dock-btn"
                onClick={() => openQuickLog(activeRestaurant)}
              >
                {activeRestaurant ? `Log at ${activeRestaurant.name}` : 'Log Dish'}
              </Button>
            </div>
          </div>
        </div>
      </Drawer.Indent>

      <QuickLogDrawer
        open={quickLogOpen}
        onOpenChange={setQuickLogOpen}
        restaurants={restaurants}
        areas={areas}
        lockedRestaurant={quickLogLocked}
        onDishSaved={() => void loadData()}
      />
    </Drawer.Provider>
  );
}

export function DishbookApp() {
  return (
    <IconProvider>
      <Toast.Provider timeout={3500}>
        <DishbookShell />
      </Toast.Provider>
    </IconProvider>
  );
}
