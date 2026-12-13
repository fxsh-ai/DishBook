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
  formatShortDate,
  getRatingDefinition,
  type AreaSummary,
  type Dish,
  type RestaurantWithDishes,
} from '../domain/types';
import { Camera, ForkKnife, IconProvider, MapPin, Plus, SignOut } from '../icons';
import { EditDishDrawer } from './EditDishDrawer';
import { PasscodeGate } from './PasscodeGate';
import { QuickLogDrawer } from './QuickLogDrawer';
import { RestaurantDetailView } from './RestaurantDetailView';

type BrowseMode = 'places' | 'dishes';
type SortMode = 'recent' | 'rating';
type RatingFilter = 'all' | '5' | '4';

function DishbookShell() {
  const [authState, setAuthState] = useState<'loading' | 'locked' | 'unconfigured' | 'ready'>('loading');
  const [restaurants, setRestaurants] = useState<RestaurantWithDishes[]>([]);
  const [areas, setAreas] = useState<AreaSummary[]>([]);
  const [totalDishes, setTotalDishes] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [selectedArea, setSelectedArea] = useState<string>('');
  const [browseMode, setBrowseMode] = useState<BrowseMode>('places');
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all');

  const [activeRestaurantId, setActiveRestaurantId] = useState<string | null>(null);
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  const [quickLogLocked, setQuickLogLocked] = useState<RestaurantWithDishes | null>(null);
  const [editingDishContext, setEditingDishContext] = useState<{ dish: Dish; restaurantName: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoadingList(true);
    setLoadError(null);
    try {
      const res = await fetchRestaurants({
        sort: sortMode,
      });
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

  const filteredRestaurants = useMemo(() => {
    const q = query.trim().toLowerCase();
    const minRating = ratingFilter === '5' ? 5 : ratingFilter === '4' ? 4 : 0;

    let list = restaurants;
    if (selectedArea) {
      list = list.filter((r) => r.area.toLowerCase() === selectedArea.toLowerCase());
    }

    if (minRating > 0) {
      list = list
        .map((r) => ({ ...r, dishes: r.dishes.filter((d) => d.rating >= minRating) }))
        .filter((r) => r.dishes.length > 0);
    }

    if (q) {
      list = list.filter((r) => {
        if (r.name.toLowerCase().includes(q)) return true;
        if (r.area.toLowerCase().includes(q)) return true;
        if (r.address && r.address.toLowerCase().includes(q)) return true;
        return r.dishes.some(
          (d) =>
            d.name.toLowerCase().includes(q) ||
            (d.notes && d.notes.toLowerCase().includes(q)),
        );
      });
    }

    return list;
  }, [restaurants, selectedArea, query, ratingFilter]);

  const flatDishes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows: Array<{ dish: Dish; restaurant: RestaurantWithDishes }> = [];
    for (const r of filteredRestaurants) {
      for (const dish of r.dishes) {
        if (
          !q ||
          r.name.toLowerCase().includes(q) ||
          r.area.toLowerCase().includes(q) ||
          dish.name.toLowerCase().includes(q) ||
          (dish.notes && dish.notes.toLowerCase().includes(q))
        ) {
          rows.push({ dish, restaurant: r });
        }
      }
    }
    if (sortMode === 'rating') {
      rows.sort((a, b) => b.dish.rating - a.dish.rating || b.dish.eatenAt - a.dish.eatenAt);
    } else {
      rows.sort((a, b) => b.dish.eatenAt - a.dish.eatenAt);
    }
    return rows;
  }, [filteredRestaurants, query, sortMode]);

  const areaOptions = useMemo(() => {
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

                <section className="dl-controls" aria-label="Search and filters">
                  <SearchInput
                    value={query}
                    onChange={setQuery}
                    label="Search restaurant, area, or dish"
                  />

                  {areas.length > 0 && (
                    <div className="dl-area-strip">
                      <FilterChipGroup
                        label="Filter by area"
                        options={areaOptions}
                        value={[selectedArea || '__all__']}
                        onValueChange={(next) => {
                          const picked = next[0];
                          if (!picked || picked === '__all__') setSelectedArea('');
                          else setSelectedArea(picked);
                        }}
                      />
                    </div>
                  )}

                  <div className="dl-toolbar-row">
                    <div className="dl-toolbar-grow">
                      <SegmentedToggle<BrowseMode>
                        ariaLabel="View mode"
                        value={browseMode}
                        onChange={setBrowseMode}
                        options={[
                          { value: 'places', label: 'Places', icon: MapPin },
                          { value: 'dishes', label: 'Dishes', icon: ForkKnife },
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

                  {browseMode === 'dishes' && (
                    <FilterChipGroup<RatingFilter>
                      label="Filter by dish rating"
                      options={[
                        { value: 'all', label: 'All ratings' },
                        { value: '5', label: '5 Get again' },
                        { value: '4', label: '4+ Good' },
                      ]}
                      value={[ratingFilter]}
                      onValueChange={(next) => setRatingFilter(next[0] ?? 'all')}
                    />
                  )}
                </section>

                {loadError && <Banner tone="danger">{loadError}</Banner>}

                {loadingList && restaurants.length === 0 ? (
                  <div className="dl-restaurant-list">
                    <Skeleton shape="block" />
                    <Skeleton shape="block" />
                  </div>
                ) : browseMode === 'places' ? (
                  filteredRestaurants.length === 0 ? (
                    <EmptyState
                      icon={<ForkKnife size={28} />}
                      title={restaurants.length === 0 ? 'No restaurants logged yet' : 'No matching places'}
                      body={
                        restaurants.length === 0
                          ? 'Tap Log Dish below to snap your first plate and rate it 1 to 5.'
                          : 'Try clearing your search or switching areas.'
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
                              setSelectedArea('');
                              setRatingFilter('all');
                            }}
                          >
                            Clear filters
                          </Button>
                        )
                      }
                    />
                  ) : (
                    <div className="dl-restaurant-list">
                      {filteredRestaurants.map((place) => {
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
                                  <Badge tone="accent">{place.area}</Badge>
                                  <span>
                                    {place.dishCount} {place.dishCount === 1 ? 'dish' : 'dishes'}
                                  </span>
                                  {place.lastEatenAt && <span>{formatShortDate(place.lastEatenAt)}</span>}
                                </div>
                              </div>
                              {topDef && (
                                <Badge tone={topDef.tone} variant="solid">
                                  Best {place.topRating}/5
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
                                        <Badge tone={def.tone} variant="solid">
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
                                    <Badge key={dish.id} tone={def.tone}>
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
                  )
                ) : flatDishes.length === 0 ? (
                  <EmptyState
                    icon={<ForkKnife size={28} />}
                    title="No dishes match"
                    body="Try another search term, area, or rating filter."
                  />
                ) : (
                  <div className="dl-dish-grid">
                    {flatDishes.map(({ dish, restaurant }) => {
                      const def = getRatingDefinition(dish.rating);
                      return (
                        <PressableCard
                          key={dish.id}
                          className="dl-dish-tile"
                          onClick={() =>
                            setEditingDishContext({ dish, restaurantName: restaurant.name })
                          }
                        >
                          <div className="dl-dish-tile-media">
                            {dish.photoUrl ? (
                              <img
                                src={dish.photoUrl}
                                alt={dish.name || 'Dish photo'}
                                loading="lazy"
                              />
                            ) : (
                              <ForkKnife size={28} aria-hidden="true" />
                            )}
                            <span className="dl-thumb-rating">
                              <Badge tone={def.tone} variant="solid">
                                {dish.rating}
                              </Badge>
                            </span>
                          </div>
                          <div className="dl-dish-tile-body">
                            <span className="dl-dish-name">{dish.name || 'Unnamed dish'}</span>
                            <span className="dl-dish-sub">
                              {restaurant.name} · {restaurant.area}
                            </span>
                          </div>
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

      <EditDishDrawer
        dish={editingDishContext?.dish ?? null}
        restaurantName={editingDishContext?.restaurantName ?? ''}
        open={editingDishContext !== null}
        onOpenChange={(next) => {
          if (!next) setEditingDishContext(null);
        }}
        onUpdated={() => void loadData()}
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
