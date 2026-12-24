import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '../components/common/Button';
import { IconButton } from '../components/common/IconButton';
import { TextField } from '../components/common/TextField';
import { Badge } from '../components/display/Badge';
import { Collapsible, CollapsibleRoot } from '../components/navigation/Collapsible';
import {
  enrichRestaurantRatings,
  saveRestaurantRatings,
  type EnrichedRestaurantPatch,
} from '../domain/api';
import { isGenericArea, isUnplacedRestaurant, type Restaurant } from '../domain/types';
import { ArrowCounterClockwise, ArrowSquareOut, PencilSimple, Star } from '../icons';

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

function parseOptionalScore(raw: string): number | null | 'invalid' {
  const clean = raw.trim();
  if (!clean) return null;
  const num = Number(clean);
  if (!Number.isFinite(num) || num < 1 || num > 5) return 'invalid';
  return Math.round(num * 10) / 10;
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
 * Displays Google Maps and Yelp ratings visually on restaurant cards and detail views.
 * In detail mode, triggers on-demand enrichment when online and allows quick inline score entry
 * so ratings always work even when Google/Yelp API keys are not configured.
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
  const [apiStatus, setApiStatus] = useState<{ google: boolean; yelp: boolean } | null>(null);
  const [editing, setEditing] = useState(false);
  const [googleInput, setGoogleInput] = useState('');
  const [yelpInput, setYelpInput] = useState('');
  const [savingScores, setSavingScores] = useState(false);
  const [scoreError, setScoreError] = useState<string | null>(null);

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

  useEffect(() => {
    setEditing(false);
    setScoreError(null);
  }, [restaurant.id]);

  const runEnrich = useCallback(
    (force: boolean) => {
      if (!isOnline || !onEnriched || unplaced || restaurant.id.startsWith('temp-')) return;
      setLoading(true);
      void enrichRestaurantRatings(restaurant.id, force)
        .then((res) => {
          if (!mountedRef.current) return;
          if (typeof res.googleConfigured === 'boolean' || typeof res.yelpConfigured === 'boolean') {
            setApiStatus({
              google: Boolean(res.googleConfigured),
              yelp: Boolean(res.yelpConfigured),
            });
          }
          onEnriched(res);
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
    const attemptKey = `${restaurant.id}:${restaurant.name.trim().toLowerCase()}:online`;
    if (!needsEnrich || attemptedKeyRef.current === attemptKey) return;
    attemptedKeyRef.current = attemptKey;
    runEnrich(false);
  }, [hasGoogle, hasYelp, isOnline, mode, onEnriched, restaurant.area, restaurant.id, restaurant.lat, restaurant.lng, restaurant.name, runEnrich, unplaced]);

  // Reset attempt tracking when going offline so reconnecting retries missing ratings/location.
  useEffect(() => {
    if (!isOnline) {
      attemptedKeyRef.current = null;
    }
  }, [isOnline]);

  function openEditor() {
    setGoogleInput(googleRating !== null ? googleRating.toFixed(1) : '');
    setYelpInput(yelpRating !== null ? yelpRating.toFixed(1) : '');
    setScoreError(null);
    setEditing(true);
  }

  async function handleSaveScores(e: FormEvent) {
    e.preventDefault();
    if (savingScores || restaurant.id.startsWith('temp-')) return;
    const parsedGoogle = parseOptionalScore(googleInput);
    const parsedYelp = parseOptionalScore(yelpInput);
    if (parsedGoogle === 'invalid' || parsedYelp === 'invalid') {
      setScoreError('Enter ratings between 1.0 and 5.0.');
      return;
    }
    setSavingScores(true);
    setScoreError(null);
    try {
      const saved = await saveRestaurantRatings(restaurant.id, {
        googleRating: parsedGoogle,
        yelpRating: parsedYelp,
      });
      if (!mountedRef.current) return;
      onEnriched?.({
        id: restaurant.id,
        area: restaurant.area,
        lat: restaurant.lat,
        lng: restaurant.lng,
        address: restaurant.address,
        googleRating: saved.googleRating,
        googleReviewCount: saved.googleRating === null ? null : (restaurant.googleReviewCount ?? null),
        googleUrl: restaurant.googleUrl ?? null,
        yelpRating: saved.yelpRating,
        yelpReviewCount: saved.yelpRating === null ? null : (restaurant.yelpReviewCount ?? null),
        yelpUrl: restaurant.yelpUrl ?? null,
        replaceRatings: true,
      });
      setEditing(false);
    } catch {
      if (mountedRef.current) setScoreError('Could not save ratings. Try again.');
    } finally {
      if (mountedRef.current) setSavingScores(false);
    }
  }

  if (unplaced) return null;

  if (mode === RATINGS_MODE.compact) {
    if (!hasGoogle && !hasYelp) return null;
    return (
      <div className="dl-ext-ratings dl-ext-ratings--compact" aria-label="External ratings">
        {googleRating !== null && (
          <Badge
            tone="neutral"
            variant="soft"
            className="dl-ext-badge dl-ext-badge--google"
            icon={<Star size={12} weight="fill" className="dl-ext-star--google" />}
          >
            Google {googleRating.toFixed(1)}
          </Badge>
        )}
        {yelpRating !== null && (
          <Badge
            tone="neutral"
            variant="soft"
            className="dl-ext-badge dl-ext-badge--yelp"
            icon={<Star size={12} weight="fill" className="dl-ext-star--yelp" />}
          >
            Yelp {yelpRating.toFixed(1)}
          </Badge>
        )}
      </div>
    );
  }

  const canAutoRefresh =
    isOnline &&
    Boolean(onEnriched) &&
    !restaurant.id.startsWith('temp-') &&
    (!hasGoogle || !hasYelp) &&
    (apiStatus === null || (!hasGoogle && apiStatus.google) || (!hasYelp && apiStatus.yelp));
  const canEditScores = isOnline && !restaurant.id.startsWith('temp-');

  const googleText =
    googleRating !== null
      ? `${googleRating.toFixed(1)}${formatReviewCount(restaurant.googleReviewCount)}`
      : loading
        ? 'Loading…'
        : 'Maps';
  const yelpText =
    yelpRating !== null
      ? `${yelpRating.toFixed(1)}${formatReviewCount(restaurant.yelpReviewCount)}`
      : loading
        ? 'Loading…'
        : 'Reviews';

  return (
    <div className="dl-ext-ratings-wrap">
      <div className="dl-ext-ratings dl-ext-ratings--detail" aria-label="Google and Yelp ratings">
        <a
          href={buildGoogleSearchUrl(restaurant)}
          target="_blank"
          rel="noopener noreferrer"
          className="dl-ext-link"
          data-rated={hasGoogle ? 'true' : undefined}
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
          data-rated={hasYelp ? 'true' : undefined}
        >
          <Star size={14} weight="fill" aria-hidden="true" className="dl-ext-star dl-ext-star--yelp" />
          <span className="dl-ext-source">Yelp</span>{' '}
          <span className="dl-ext-score" data-muted={!hasYelp || undefined}>
            {yelpText}
          </span>
          <ArrowSquareOut size={13} aria-hidden="true" className="dl-ext-out" />
        </a>
        {canAutoRefresh && (
          <IconButton
            icon={<ArrowCounterClockwise size={16} />}
            label="Refresh Google and Yelp ratings"
            variant="plain"
            size="sm"
            disabled={loading}
            onClick={() => runEnrich(true)}
          />
        )}
        {canEditScores && (
          <IconButton
            icon={<PencilSimple size={16} />}
            label={hasGoogle || hasYelp ? 'Edit Google and Yelp ratings' : 'Add Google and Yelp ratings'}
            variant="plain"
            size="sm"
            onClick={() => (editing ? setEditing(false) : openEditor())}
          />
        )}
      </div>

      <CollapsibleRoot open={editing}>
        <Collapsible>
          <form className="dl-ext-edit-form" onSubmit={(e) => void handleSaveScores(e)}>
            <div className="dl-ext-edit-fields">
              <TextField
                aria-label="Google Maps rating"
                placeholder="Google (e.g. 4.6)"
                inputMode="decimal"
                value={googleInput}
                onChange={(e) => setGoogleInput(e.target.value)}
                disabled={savingScores}
              />
              <TextField
                aria-label="Yelp rating"
                placeholder="Yelp (e.g. 4.4)"
                inputMode="decimal"
                value={yelpInput}
                onChange={(e) => setYelpInput(e.target.value)}
                disabled={savingScores}
              />
            </div>
            {scoreError && <p className="dl-ext-edit-error">{scoreError}</p>}
            <div className="dl-ext-edit-actions">
              <Button variant="ghost" size="sm" disabled={savingScores} onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" loading={savingScores}>
                Save ratings
              </Button>
            </div>
          </form>
        </Collapsible>
      </CollapsibleRoot>
    </div>
  );
}

