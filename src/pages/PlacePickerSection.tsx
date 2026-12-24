import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ListGroup, ListRow } from '../components/common/ListGroup';
import { SearchInput } from '../components/common/SearchInput';
import { Skeleton } from '../components/display/Skeleton';
import { fetchNearby } from '../domain/api';
import {
  pickObviousPlace,
  rankPlaceSuggestions,
  type SelectedRestaurantTarget,
} from '../domain/placeSuggestions';
import {
  formatDistanceMeters,
  isUnplacedRestaurant,
  type ExternalNearbyPlace,
  type NearbyResponse,
  type RestaurantWithDishes,
} from '../domain/types';
import { ClockCounterClockwise, ForkKnife, MapPin, Plus } from '../icons';

export interface PlacePickerSectionProps {
  active: boolean;
  query: string;
  onQueryChange: (value: string) => void;
  restaurants: RestaurantWithDishes[];
  initialCoords?: { lat: number; lng: number } | null;
  photoGps?: { lat: number; lng: number } | null;
  recentPlace?: SelectedRestaurantTarget | null;
  autoPick?: boolean;
  isOnline?: boolean;
  searchLabel?: string;
  onSelect: (target: SelectedRestaurantTarget) => void;
  onCoordsResolved?: (coords: { lat: number; lng: number }) => void;
  onAreaResolved?: (area: string) => void;
}

export function PlacePickerSection({
  active,
  query,
  onQueryChange,
  restaurants,
  initialCoords = null,
  photoGps = null,
  recentPlace = null,
  autoPick = false,
  isOnline = true,
  searchLabel = 'Restaurant name',
  onSelect,
  onCoordsResolved,
  onAreaResolved,
}: PlacePickerSectionProps) {
  const autoPickArmed = useRef(autoPick);
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(photoGps ?? initialCoords);
  const [nearby, setNearby] = useState<NearbyResponse | null>(null);
  const [textMatches, setTextMatches] = useState<ExternalNearbyPlace[]>([]);
  const [locating, setLocating] = useState(false);
  const [nearbyFailed, setNearbyFailed] = useState(false);
  const mountedRef = useRef(true);
  const onCoordsResolvedRef = useRef(onCoordsResolved);
  const onAreaResolvedRef = useRef(onAreaResolved);
  onCoordsResolvedRef.current = onCoordsResolved;
  onAreaResolvedRef.current = onAreaResolved;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const locate = useCallback(
    (coords: { lat: number; lng: number }) => {
      setUserCoords(coords);
      onCoordsResolvedRef.current?.(coords);
      if (!isOnline) {
        setNearbyFailed(true);
        setLocating(false);
        return;
      }
      setLocating(true);
      setNearbyFailed(false);
      void fetchNearby(coords)
        .then((res) => {
          if (!mountedRef.current) return;
          setNearby(res);
          if (res.currentArea) onAreaResolvedRef.current?.(res.currentArea);
        })
        .catch(() => {
          if (mountedRef.current) setNearbyFailed(true);
        })
        .finally(() => {
          if (mountedRef.current) setLocating(false);
        });
    },
    [isOnline],
  );

  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) return;
    setLocating(true);
    const requestFallback = () => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (mountedRef.current) locate({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        },
        () => {
          if (mountedRef.current) setLocating(false);
        },
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 180_000 },
      );
    };
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (mountedRef.current) locate({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        if (mountedRef.current) requestFallback();
      },
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 60_000 },
    );
  }, [locate]);

  // Reset and kick off nearby lookup whenever the picker opens.
  useEffect(() => {
    if (!active) return;
    autoPickArmed.current = autoPick;
    setNearby(null);
    setTextMatches([]);
    setNearbyFailed(false);

    const seed = photoGps ?? initialCoords;
    if (seed) {
      locate(seed);
      // Still refine with fresh GPS if no EXIF photo GPS was provided.
      if (!photoGps) requestLocation();
    } else {
      setUserCoords(null);
      requestLocation();
    }
    // Only re-initialize when picker activation or photoGps changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, photoGps]);

  // If offline or lookup failed earlier, retry automatically once reconnected.
  useEffect(() => {
    if (!active || !isOnline || !nearbyFailed) return;
    if (userCoords) locate(userCoords);
    else requestLocation();
  }, [active, isOnline, locate, nearbyFailed, requestLocation, userCoords]);

  const userLat = userCoords?.lat;
  const userLng = userCoords?.lng;

  // Type-ahead place search, biased to where the user is.
  useEffect(() => {
    if (!active) return;
    const q = query.trim();
    if (q.length < 2) {
      setTextMatches([]);
      return;
    }
    if (!isOnline) {
      setTextMatches([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetchNearby({ q, lat: userLat, lng: userLng })
        .then((res) => {
          if (!cancelled) {
            setTextMatches(res.externalNearby);
            if (res.currentArea) onAreaResolvedRef.current?.(res.currentArea);
          }
        })
        .catch(() => {});
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, isOnline, query, userLat, userLng]);

  const realRestaurants = useMemo(
    () => restaurants.filter((r) => !isUnplacedRestaurant(r)),
    [restaurants],
  );

  const suggestions = useMemo(
    () =>
      rankPlaceSuggestions({
        query,
        user: userCoords,
        nearby,
        textMatches,
        restaurants: realRestaurants,
      }),
    [query, userCoords, nearby, textMatches, realRestaurants],
  );

  // Standing in a place: select it without asking. Change is one tap away if the guess is wrong.
  useEffect(() => {
    if (!autoPickArmed.current || !active || query.trim() || nearby === null) return;
    const obvious = pickObviousPlace(suggestions);
    if (!obvious) return;
    autoPickArmed.current = false;
    onSelect(obvious.target);
  }, [active, nearby, onSelect, query, suggestions]);

  const typedName = query.trim();
  const normalizedTyped = typedName.toLowerCase();
  const showRecentPlace = Boolean(
    recentPlace &&
      (!normalizedTyped ||
        recentPlace.name.trim().toLowerCase().includes(normalizedTyped) ||
        recentPlace.area.trim().toLowerCase().includes(normalizedTyped)),
  );
  const filteredSuggestions = useMemo(() => {
    if (!showRecentPlace || !recentPlace) return suggestions;
    const recentName = recentPlace.name.trim().toLowerCase();
    return suggestions.filter((s) => {
      if (recentPlace.id && s.target.id === recentPlace.id) return false;
      if (recentPlace.externalPlaceId && s.target.externalPlaceId === recentPlace.externalPlaceId) return false;
      return s.target.name.trim().toLowerCase() !== recentName;
    });
  }, [recentPlace, showRecentPlace, suggestions]);

  const newPlaceArea = nearby?.currentArea ?? realRestaurants[0]?.area ?? 'Unknown';
  const showNewPlaceRow =
    typedName.length > 0 &&
    !(showRecentPlace && recentPlace?.name.trim().toLowerCase() === normalizedTyped) &&
    !filteredSuggestions.some((s) => s.target.name.trim().toLowerCase() === normalizedTyped);

  function editQuery(next: string) {
    autoPickArmed.current = false;
    onQueryChange(next);
  }

  return (
    <div className="dl-picker">
      <SearchInput value={query} onChange={editQuery} label={searchLabel} />
      {locating && filteredSuggestions.length === 0 && !showRecentPlace ? (
        <Skeleton shape="text" lines={3} />
      ) : (
        (showRecentPlace || filteredSuggestions.length > 0 || showNewPlaceRow) && (
          <ListGroup className="dl-suggestions">
            {showRecentPlace && recentPlace && (
              <ListRow
                key={`recent-${recentPlace.id ?? recentPlace.name}`}
                title={recentPlace.name}
                meta={`Last used · ${recentPlace.area}`}
                icon={<ClockCounterClockwise size={18} />}
                iconTone="accent"
                onClick={() => {
                  autoPickArmed.current = false;
                  onSelect(recentPlace);
                }}
              />
            )}
            {filteredSuggestions.map((s) => (
              <ListRow
                key={s.key}
                title={s.target.name}
                meta={s.logged ? `${s.target.area} · Visited` : s.target.area}
                value={s.distanceMeters === null ? undefined : formatDistanceMeters(s.distanceMeters)}
                icon={s.logged ? <ForkKnife size={18} /> : <MapPin size={18} />}
                iconTone={s.logged ? 'accent' : 'neutral'}
                onClick={() => {
                  autoPickArmed.current = false;
                  onSelect(s.target);
                }}
              />
            ))}
            {showNewPlaceRow && (
              <ListRow
                title={`Add "${typedName}"`}
                meta={`New place in ${newPlaceArea}`}
                icon={<Plus size={18} weight="bold" />}
                onClick={() => {
                  autoPickArmed.current = false;
                  onSelect({
                    name: typedName,
                    area: newPlaceArea,
                    lat: userCoords?.lat ?? null,
                    lng: userCoords?.lng ?? null,
                  });
                }}
              />
            )}
          </ListGroup>
        )
      )}
    </div>
  );
}
