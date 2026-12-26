import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ListGroup, ListRow } from '../components/common/ListGroup';
import { TextField } from '../components/common/TextField';
import { Collapsible, CollapsibleRoot } from '../components/navigation/Collapsible';
import { fetchRestaurantMenu, type RestaurantMenuResponse } from '../domain/api';
import { isUnplacedRestaurant, type RestaurantWithDishes } from '../domain/types';
import { BookOpen, ForkKnife, Plus } from '../icons';

export interface DishMenuTarget {
  id?: string;
  name: string;
  area?: string | null;
  lat?: number | null;
  lng?: number | null;
  externalPlaceId?: string | null;
}

export interface DishSuggestionItem {
  name: string;
  origin: 'logged' | 'menu' | 'cuisine';
}

const MAX_DISH_SUGGESTIONS = 5;
const menuMemoryCache = new Map<string, RestaurantMenuResponse>();

function menuCacheKey(target: DishMenuTarget): string {
  const normName = target.name.trim().toLowerCase();
  if (target.id && !target.id.startsWith('temp-')) return `id:${target.id}:${normName}`;
  if (target.externalPlaceId) return `ext:${target.externalPlaceId}`;
  return `name:${normName}|${(target.area ?? '').trim().toLowerCase()}`;
}

export function rankDishSuggestions(
  query: string,
  loggedNames: readonly string[],
  menuItems: readonly string[],
  menuSource: 'menu' | 'cuisine' | 'none',
): DishSuggestionItem[] {
  const q = query.trim().toLowerCase();

  const seen = new Set<string>();
  const pool: DishSuggestionItem[] = [];

  for (const raw of loggedNames) {
    const clean = raw.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    pool.push({ name: clean, origin: 'logged' });
  }

  const remoteOrigin: 'menu' | 'cuisine' = menuSource === 'menu' ? 'menu' : 'cuisine';
  for (const raw of menuItems) {
    const clean = raw.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    pool.push({ name: clean, origin: remoteOrigin });
  }

  if (q.length === 0) {
    return pool.slice(0, MAX_DISH_SUGGESTIONS);
  }

  const scored: Array<{ item: DishSuggestionItem; score: number }> = [];
  for (const item of pool) {
    const lower = item.name.toLowerCase();
    if (lower === q) continue;
    let rank = -1;
    if (lower.startsWith(q)) rank = 0;
    else if (lower.split(/\s+/).some((w) => w.startsWith(q))) rank = 1;
    else if (lower.includes(q)) rank = 2;
    if (rank === -1) continue;
    const originBoost = item.origin === 'logged' ? 0 : item.origin === 'menu' ? 0.2 : 0.4;
    scored.push({ item, score: rank + originBoost });
  }

  scored.sort((a, b) => a.score - b.score || a.item.name.localeCompare(b.item.name));
  return scored.slice(0, MAX_DISH_SUGGESTIONS).map((s) => s.item);
}

export interface DishNameAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  target: DishMenuTarget | null;
  restaurant?: RestaurantWithDishes | null;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  isOnline?: boolean;
}

export function DishNameAutocomplete({
  value,
  onChange,
  target,
  restaurant,
  placeholder = 'Dish name (optional)',
  ariaLabel = 'Dish name',
  disabled = false,
  isOnline = true,
}: DishNameAutocompleteProps) {
  const listboxId = useId();
  const [menuData, setMenuData] = useState<RestaurantMenuResponse | null>(null);
  const [focused, setFocused] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const blurTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
    };
  }, []);

  const targetKey = target && !isUnplacedRestaurant({ id: target.id ?? '', externalPlaceId: target.externalPlaceId ?? null })
    ? menuCacheKey(target)
    : null;

  const targetId = target?.id;
  const targetName = target?.name ?? '';
  const targetArea = target?.area ?? null;
  const targetLat = target?.lat ?? null;
  const targetLng = target?.lng ?? null;
  const targetExternalPlaceId = target?.externalPlaceId ?? null;
  const isConfirmedPlace = Boolean(targetId || targetExternalPlaceId || (targetLat !== null && targetLng !== null));

  useEffect(() => {
    const cleanName = targetName.trim();
    if (!targetKey || cleanName.length < 2) {
      setMenuData(null);
      return undefined;
    }
    const cached = menuMemoryCache.get(targetKey);
    if (cached && cached.items.length > 0) {
      setMenuData(cached);
      return undefined;
    }
    if (!isOnline) {
      setMenuData(null);
      return undefined;
    }

    let cancelled = false;
    const runLookup = () => {
      void fetchRestaurantMenu({
        restaurantId: targetId && !targetId.startsWith('temp-') ? targetId : undefined,
        name: cleanName,
        area: targetArea,
        lat: targetLat,
        lng: targetLng,
        externalPlaceId: targetExternalPlaceId,
      })
        .then((res) => {
          if (cancelled) return;
          if (res.items.length > 0) {
            menuMemoryCache.set(targetKey, res);
          }
          setMenuData(res);
        })
        .catch(() => {
          if (!cancelled) setMenuData(null);
        });
    };

    if (isConfirmedPlace) {
      runLookup();
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setTimeout(runLookup, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    isConfirmedPlace,
    isOnline,
    targetArea,
    targetExternalPlaceId,
    targetId,
    targetKey,
    targetLat,
    targetLng,
    targetName,
  ]);

  const loggedDishNames = useMemo(() => {
    if (!restaurant) return [];
    return restaurant.dishes.map((d) => d.name).filter((n) => n.trim().length > 0);
  }, [restaurant]);

  const suggestions = useMemo(
    () => rankDishSuggestions(value, loggedDishNames, menuData?.items ?? [], menuData?.source ?? 'none'),
    [value, loggedDishNames, menuData],
  );

  useEffect(() => {
    setHighlighted(-1);
  }, [value, targetKey]);

  const typedDish = value.trim();
  const hasCustomAddRow = typedDish.length > 0 && suggestions.length > 0;
  const totalOptions = suggestions.length + (hasCustomAddRow ? 1 : 0);
  const showSuggestions = focused && !disabled && totalOptions > 0;

  function pickSuggestion(name: string) {
    if (blurTimerRef.current !== null) {
      window.clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
    onChange(name);
    setFocused(false);
    setHighlighted(-1);
  }

  return (
    <div className="dl-dish-autocomplete">
      <TextField
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={showSuggestions}
        aria-controls={showSuggestions ? listboxId : undefined}
        value={value}
        disabled={disabled}
        onFocus={() => {
          if (blurTimerRef.current !== null) {
            window.clearTimeout(blurTimerRef.current);
            blurTimerRef.current = null;
          }
          setFocused(true);
        }}
        onBlur={() => {
          blurTimerRef.current = window.setTimeout(() => {
            blurTimerRef.current = null;
            setFocused(false);
          }, 220);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setFocused(true);
        }}
        onKeyDown={(e) => {
          if (!showSuggestions) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlighted((idx) => (idx + 1) % totalOptions);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlighted((idx) => (idx <= 0 ? totalOptions - 1 : idx - 1));
          } else if (e.key === 'Enter' && highlighted >= 0) {
            if (highlighted < suggestions.length) {
              const chosen = suggestions[highlighted];
              if (chosen) {
                e.preventDefault();
                pickSuggestion(chosen.name);
              }
            } else if (hasCustomAddRow) {
              e.preventDefault();
              pickSuggestion(typedDish);
            }
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            setFocused(false);
          }
        }}
      />
      <CollapsibleRoot open={showSuggestions}>
        <Collapsible className="dl-dish-suggest-collapse">
          <div
            id={listboxId}
            role="listbox"
            tabIndex={-1}
            aria-label="Menu suggestions"
            className="dl-dish-suggest-panel"
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={() => {
              if (blurTimerRef.current !== null) {
                window.clearTimeout(blurTimerRef.current);
                blurTimerRef.current = null;
              }
            }}
          >
            <ListGroup className="dl-suggestions dl-dish-suggestions">
              {suggestions.map((item, idx) => (
                <ListRow
                  key={`${item.origin}-${item.name}`}
                  title={item.name}
                  value={item.origin === 'logged' ? 'Logged' : item.origin === 'menu' ? 'Menu' : 'Popular'}
                  icon={item.origin === 'logged' ? <ForkKnife size={16} /> : <BookOpen size={16} />}
                  iconTone={item.origin === 'logged' ? 'accent' : 'neutral'}
                  className={idx === highlighted ? 'dl-dish-suggest-active' : undefined}
                  onClick={() => pickSuggestion(item.name)}
                />
              ))}
              {hasCustomAddRow && (
                <ListRow
                  key="custom-add-dish"
                  title={`Add "${typedDish}"`}
                  value="Custom"
                  icon={<Plus size={16} weight="bold" />}
                  iconTone="accent"
                  className={highlighted === suggestions.length ? 'dl-dish-suggest-active' : undefined}
                  onClick={() => pickSuggestion(typedDish)}
                />
              )}
            </ListGroup>
          </div>
        </Collapsible>
      </CollapsibleRoot>
    </div>
  );
}
