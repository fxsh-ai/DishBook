import { useCallback, useEffect, useRef, useState } from 'react';
import { IconButton } from '../components/common/IconButton';
import { Badge } from '../components/display/Badge';
import { enrichRestaurantRatings, type EnrichedRestaurantPatch } from '../domain/api';
import { isGenericArea, isUnplacedRestaurant, type Restaurant } from '../domain/types';
import { ArrowCounterClockwise, ArrowSquareOut, Star } from '../icons';

function formatReviewCount(count?: number | null): string {
  if (typeof count !== 'number' || count <= 0) return '';
  if (count >= 1000) return ` (${(count / 1000).toFixed(1).replace(/\.0$/, '')}k)`;
  return ` (${count})`;
}

export function buildGoogleSearchUrl(place: Pick<Restaurant, 'name' | 'area' | 'address' | 'googleUrl'>): string {
  if (place.googleUrl) return place.googleUrl;
  const q = [place.name, place.address || (isGenericArea(place.area) ? '' : place.area)].filter(Boolean).join(' ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export function buildYelpSearchUrl(place: Pick<Restaurant, 'name' | 'area' | 'address' | 'yelpUrl'>): string {
  if (place.yelpUrl) return place.yelpUrl;
  const params = new URLSearchParams({
    find_desc: place.name,
    find_loc: place.address || (isGenericArea(place.area) ? '' : place.area) || '',
  });
  return `https://www.yelp.com/search?${params.toString()}`;
}

const RATINGS_MODE = { compact: 'compact', detail: 'detail' } as const;
type RatingsMode = (typeof RATINGS_MODE)[keyof typeof RATINGS_MODE];

export interface ExternalRatingsRowProps {
  restaurant: Restaurant;
  mode?: RatingsMode;
  isOnline?: boolean;
  onEnriched?: (patch: EnrichedRestaurantPatch) => void;
}

/**
 * Displays Google and Yelp ratings for a restaurant. In detail mode, triggers on-demand enrichment
 * when online (and again on reconnect) and offers direct links to Google Maps and Yelp.
 */
export function ExternalRatingsRow({
  restaurant,
  mode = RATINGS_MODE.compact,
  isOnline = true,
  onEnriched,
}: ExternalRatingsRowProps) {
  const attemptedKeyRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const [loading, setLoading] = useState(false);
  const googleRating = typeof restaurant.googleRating === 'number' ? restaurant.googleRating : null;
  const yelpRating = typeof restaurant.yelpRating === 'number' ? restaurant.yelpRating : null;
  const hasGoogle = googleRating !== null;
  const hasYelp = yelpRating !== null;
  const unplaced = isUnplacedRestaurant(restaurant);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runEnrich = useCallback(
    (force: boolean) => {
      if (!isOnline || !onEnriched || unplaced || restaurant.id.startsWith('temp-')) return;
      setLoading(true);
      void enrichRestaurantRatings(restaurant.id, force)
        .then((res) => {
          if (mountedRef.current) onEnriched(res);
        })
        .catch(() => {})
        .finally(() => {
          if (mountedRef.current) setLoading(false);
        });
    },
    [isOnline, onEnriched, restaurant.id, unplaced],
  );

  useEffect(() => {
    if (mode !== RATINGS_MODE.detail || !isOnline || !onEnriched || unplaced) return;
    if (restaurant.id.startsWith('temp-')) return;
    const needsEnrich =
      !hasGoogle ||
      !hasYelp ||
      restaurant.lat === null ||
      restaurant.lng === null ||
      isGenericArea(restaurant.area);
    const attemptKey = `${restaurant.id}:online`;
    if (!needsEnrich || attemptedKeyRef.current === attemptKey) return;
    attemptedKeyRef.current = attemptKey;
    runEnrich(false);
  }, [hasGoogle, hasYelp, isOnline, mode, onEnriched, restaurant.area, restaurant.id, restaurant.lat, restaurant.lng, runEnrich, unplaced]);

  // Reset attempt tracking when going offline so reconnecting retries missing ratings/location.
  useEffect(() => {
    if (!isOnline) {
      attemptedKeyRef.current = null;
    }
  }, [isOnline]);

  if (unplaced) return null;

  if (mode === RATINGS_MODE.compact) {
    if (!hasGoogle && !hasYelp) return null;
    return (
      <div className="dl-ext-ratings dl-ext-ratings--compact" aria-label="External ratings">
        {googleRating !== null && (
          <Badge tone="neutral" variant="soft" className="dl-ext-badge" icon={<Star size={11} weight="fill" />}>
            Google {googleRating.toFixed(1)}
          </Badge>
        )}
        {yelpRating !== null && (
          <Badge tone="neutral" variant="soft" className="dl-ext-badge" icon={<Star size={11} weight="fill" />}>
            Yelp {yelpRating.toFixed(1)}
          </Badge>
        )}
      </div>
    );
  }

  const googleText =
    googleRating !== null
      ? `${googleRating.toFixed(1)}${formatReviewCount(restaurant.googleReviewCount)}`
      : loading
        ? 'Loading...'
        : 'No score';
  const yelpText =
    yelpRating !== null
      ? `${yelpRating.toFixed(1)}${formatReviewCount(restaurant.yelpReviewCount)}`
      : loading
        ? 'Loading...'
        : 'No score';

  return (
    <div className="dl-ext-ratings dl-ext-ratings--detail" aria-label="Google and Yelp ratings">
      <a
        href={buildGoogleSearchUrl(restaurant)}
        target="_blank"
        rel="noopener noreferrer"
        className="dl-ext-link"
      >
        <Star size={14} weight="fill" aria-hidden="true" className="dl-ext-star dl-ext-star--google" />
        <span className="dl-ext-source">Google</span>{' '}
        <span className="dl-ext-score" data-muted={!hasGoogle || undefined}>
          {googleText}
        </span>
        <ArrowSquareOut size={13} aria-hidden="true" className="dl-ext-out" />
      </a>
      <a
        href={buildYelpSearchUrl(restaurant)}
        target="_blank"
        rel="noopener noreferrer"
        className="dl-ext-link"
      >
        <Star size={14} weight="fill" aria-hidden="true" className="dl-ext-star dl-ext-star--yelp" />
        <span className="dl-ext-source">Yelp</span>{' '}
        <span className="dl-ext-score" data-muted={!hasYelp || undefined}>
          {yelpText}
        </span>
        <ArrowSquareOut size={13} aria-hidden="true" className="dl-ext-out" />
      </a>
      {isOnline && onEnriched && (!hasGoogle || !hasYelp) && (
        <IconButton
          icon={<ArrowCounterClockwise size={16} />}
          label="Refresh Google and Yelp ratings"
          variant="plain"
          size="sm"
          disabled={loading}
          onClick={() => runEnrich(true)}
        />
      )}
    </div>
  );
}

