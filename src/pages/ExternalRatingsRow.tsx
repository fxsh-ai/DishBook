import { useEffect, useRef } from 'react';
import { Badge } from '../components/display/Badge';
import { enrichRestaurantRatings, type EnrichedRestaurantPatch } from '../domain/api';
import type { Restaurant } from '../domain/types';
import { ArrowSquareOut, Star } from '../icons';

function formatReviewCount(count?: number | null): string {
  if (typeof count !== 'number' || count <= 0) return '';
  if (count >= 1000) return ` (${(count / 1000).toFixed(1).replace(/\.0$/, '')}k)`;
  return ` (${count})`;
}

export function buildGoogleSearchUrl(place: Pick<Restaurant, 'name' | 'area' | 'address' | 'googleUrl'>): string {
  if (place.googleUrl) return place.googleUrl;
  const q = [place.name, place.address || place.area].filter(Boolean).join(' ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export function buildYelpSearchUrl(place: Pick<Restaurant, 'name' | 'area' | 'address' | 'yelpUrl'>): string {
  if (place.yelpUrl) return place.yelpUrl;
  const params = new URLSearchParams({
    find_desc: place.name,
    find_loc: place.address || place.area || '',
  });
  return `https://www.yelp.com/search?${params.toString()}`;
}

export interface ExternalRatingsRowProps {
  restaurant: Restaurant;
  mode?: 'compact' | 'detail';
  isOnline?: boolean;
  onEnriched?: (patch: EnrichedRestaurantPatch) => void;
}

/**
 * Displays Google and Yelp ratings for a restaurant. In detail mode, triggers on-demand enrichment
 * when online and offers direct links to Google Maps and Yelp.
 */
export function ExternalRatingsRow({
  restaurant,
  mode = 'compact',
  isOnline = true,
  onEnriched,
}: ExternalRatingsRowProps) {
  const attemptedRef = useRef<string | null>(null);
  const hasGoogle = typeof restaurant.googleRating === 'number';
  const hasYelp = typeof restaurant.yelpRating === 'number';

  useEffect(() => {
    if (mode !== 'detail' || !isOnline || !onEnriched) return;
    if (restaurant.id.startsWith('temp-')) return;
    const needsEnrich = !hasGoogle || !hasYelp || restaurant.lat === null || restaurant.lng === null;
    if (!needsEnrich || attemptedRef.current === restaurant.id) return;
    attemptedRef.current = restaurant.id;

    let cancelled = false;
    void enrichRestaurantRatings(restaurant.id)
      .then((res) => {
        if (!cancelled) onEnriched(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasGoogle, hasYelp, isOnline, mode, onEnriched, restaurant.id, restaurant.lat, restaurant.lng]);

  if (mode === 'compact') {
    if (!hasGoogle && !hasYelp) return null;
    return (
      <div className="dl-ext-ratings dl-ext-ratings--compact" aria-label="External ratings">
        {hasGoogle && (
          <Badge tone="neutral" variant="soft" className="dl-ext-badge" icon={<Star size={11} weight="fill" />}>
            Google {restaurant.googleRating!.toFixed(1)}
          </Badge>
        )}
        {hasYelp && (
          <Badge tone="neutral" variant="soft" className="dl-ext-badge" icon={<Star size={11} weight="fill" />}>
            Yelp {restaurant.yelpRating!.toFixed(1)}
          </Badge>
        )}
      </div>
    );
  }

  return (
    <div className="dl-ext-ratings dl-ext-ratings--detail" aria-label="Google and Yelp ratings">
      <a
        href={buildGoogleSearchUrl(restaurant)}
        target="_blank"
        rel="noopener noreferrer"
        className="dl-ext-link"
      >
        <Star size={14} weight="fill" aria-hidden="true" className="dl-ext-star dl-ext-star--google" />
        <span>
          {hasGoogle
            ? `Google ${restaurant.googleRating!.toFixed(1)}${formatReviewCount(restaurant.googleReviewCount)}`
            : 'Google'}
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
        <span>
          {hasYelp
            ? `Yelp ${restaurant.yelpRating!.toFixed(1)}${formatReviewCount(restaurant.yelpReviewCount)}`
            : 'Yelp'}
        </span>
        <ArrowSquareOut size={13} aria-hidden="true" className="dl-ext-out" />
      </a>
    </div>
  );
}
