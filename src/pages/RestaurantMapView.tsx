import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { Button } from '../components/common/Button';
import { GlassCard } from '../components/common/GlassCard';
import { IconButton } from '../components/common/IconButton';
import { Badge } from '../components/display/Badge';
import {
  formatDriveEstimate,
  getRatingDefinition,
  haversineMeters,
  type RestaurantWithDishes,
} from '../domain/types';
import { ArrowsOutSimple, ForkKnife, Minus, NavigationArrow, Plus } from '../icons';
import { ExternalRatingsRow } from './ExternalRatingsRow';

const TILE_SIZE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 18;
const DEFAULT_CENTER = { lat: 40.96, lng: -74.08 };
const DEFAULT_ZOOM = 11;

interface Coords {
  lat: number;
  lng: number;
}

export interface RestaurantMapViewProps {
  places: RestaurantWithDishes[];
  userCoords: Coords | null;
  onRequestLocation: () => void;
  onOpenPlace: (id: string) => void;
  isOnline: boolean;
}

/** Projects WGS84 lat/lng to Web Mercator world pixel coordinates at a given zoom level. */
function project(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * 2 ** zoom;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((lng + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function unproject(x: number, y: number, zoom: number): Coords {
  const scale = TILE_SIZE * 2 ** zoom;
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: Math.max(-85, Math.min(85, lat)), lng: ((lng + 540) % 360) - 180 };
}

function computeBoundsView(
  points: Coords[],
  width: number,
  height: number,
): { center: Coords; zoom: number } {
  if (points.length === 0) return { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM };
  if (points.length === 1) return { center: points[0]!, zoom: 14 };

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }

  const center = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
  const padW = Math.max(120, width - 96);
  const padH = Math.max(120, height - 150);

  let bestZoom = DEFAULT_ZOOM;
  for (let z = 15; z >= MIN_ZOOM; z -= 0.5) {
    const nw = project(maxLat, minLng, z);
    const se = project(minLat, maxLng, z);
    if (Math.abs(se.x - nw.x) <= padW && Math.abs(se.y - nw.y) <= padH) {
      bestZoom = z;
      break;
    }
  }
  return { center, zoom: Math.max(MIN_ZOOM, Math.min(15, bestZoom)) };
}

function tileUrl(z: number, x: number, y: number): string {
  const maxTile = 2 ** z;
  const wrappedX = ((x % maxTile) + maxTile) % maxTile;
  return `https://tile.openstreetmap.org/${z}/${wrappedX}/${y}.png`;
}

/**
 * Lightweight, zero-dependency Web Mercator map view designed for phones and zero-internet use:
 * renders cached/online street tiles when available and stays completely functional with an
 * offline coordinate grid, live GPS dot, interactive pins, and place preview cards when offline.
 */
export function RestaurantMapView({
  places,
  userCoords,
  onRequestLocation,
  onOpenPlace,
  isOnline,
}: RestaurantMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 390, height: 480 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [failedTiles, setFailedTiles] = useState<Record<string, true>>({});

  const mappable = useMemo(
    () => places.filter((p): p is RestaurantWithDishes & { lat: number; lng: number } =>
      typeof p.lat === 'number' && typeof p.lng === 'number',
    ),
    [places],
  );
  const unmappedCount = places.length - mappable.length;

  const initialView = useMemo(() => {
    if (userCoords) {
      const nearbyPoints = mappable
        .filter((p) => haversineMeters(userCoords.lat, userCoords.lng, p.lat, p.lng) <= 50_000)
        .map((p) => ({ lat: p.lat, lng: p.lng }));
      if (nearbyPoints.length > 0) {
        return computeBoundsView([userCoords, ...nearbyPoints], size.width, size.height);
      }
      return { center: userCoords, zoom: 12 };
    }
    return computeBoundsView(
      mappable.map((p) => ({ lat: p.lat, lng: p.lng })),
      size.width,
      size.height,
    );
    // Compute initial viewport once when first mounted with data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [center, setCenter] = useState<Coords>(initialView.center);
  const [zoom, setZoom] = useState<number>(initialView.zoom);
  const centeredOnUserRef = useRef(Boolean(userCoords));

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // When GPS arrives after opening the map, smoothly frame nearby places around the user once.
  useEffect(() => {
    if (!userCoords || centeredOnUserRef.current) return;
    centeredOnUserRef.current = true;
    const nearbyPoints = mappable
      .filter((p) => haversineMeters(userCoords.lat, userCoords.lng, p.lat, p.lng) <= 45_000)
      .map((p) => ({ lat: p.lat, lng: p.lng }));
    const next = nearbyPoints.length > 0
      ? computeBoundsView([userCoords, ...nearbyPoints], size.width, size.height)
      : { center: userCoords, zoom: 12.5 };
    setCenter(next.center);
    setZoom(next.zoom);
  }, [mappable, size.height, size.width, userCoords]);

  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    startCenter: Coords;
    startZoom: number;
    startX: number;
    startY: number;
    startDist: number;
    moved: boolean;
  } | null>(null);

  const clampZoom = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pts = [...activePointersRef.current.values()];
    if (pts.length === 1) {
      gestureRef.current = {
        startCenter: center,
        startZoom: zoom,
        startX: pts[0]!.x,
        startY: pts[0]!.y,
        startDist: 0,
        moved: false,
      };
    } else if (pts.length === 2) {
      const midX = (pts[0]!.x + pts[1]!.x) / 2;
      const midY = (pts[0]!.y + pts[1]!.y) / 2;
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      gestureRef.current = {
        startCenter: center,
        startZoom: zoom,
        startX: midX,
        startY: midY,
        startDist: Math.max(10, dist),
        moved: true,
      };
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(e.pointerId) || !gestureRef.current) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gestureRef.current;
    const pts = [...activePointersRef.current.values()];

    if (pts.length === 1) {
      const dx = pts[0]!.x - g.startX;
      const dy = pts[0]!.y - g.startY;
      if (Math.hypot(dx, dy) > 4) g.moved = true;
      const origin = project(g.startCenter.lat, g.startCenter.lng, g.startZoom);
      setCenter(unproject(origin.x - dx, origin.y - dy, g.startZoom));
    } else if (pts.length >= 2) {
      const midX = (pts[0]!.x + pts[1]!.x) / 2;
      const midY = (pts[0]!.y + pts[1]!.y) / 2;
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      const nextZoom = clampZoom(g.startZoom + Math.log2(Math.max(10, dist) / Math.max(10, g.startDist)));
      const dx = midX - g.startX;
      const dy = midY - g.startY;
      const origin = project(g.startCenter.lat, g.startCenter.lng, nextZoom);
      setZoom(nextZoom);
      setCenter(unproject(origin.x - dx, origin.y - dy, nextZoom));
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size === 0) {
      if (gestureRef.current && !gestureRef.current.moved) {
        setSelectedId(null);
      }
      gestureRef.current = null;
    }
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    const delta = e.deltaY > 0 ? -0.6 : 0.6;
    setZoom((z) => clampZoom(z + delta));
  };

  const centerProj = project(center.lat, center.lng, zoom);
  const toScreen = useCallback(
    (lat: number, lng: number) => {
      const p = project(lat, lng, zoom);
      return {
        x: p.x - centerProj.x + size.width / 2,
        y: p.y - centerProj.y + size.height / 2,
      };
    },
    [centerProj.x, centerProj.y, size.height, size.width, zoom],
  );

  // Compute visible raster tiles for the integer tile zoom level.
  const tileZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(zoom)));
  const tileScale = 2 ** (zoom - tileZoom);
  const renderedTileSize = TILE_SIZE * tileScale;
  const centerAtTileZ = project(center.lat, center.lng, tileZoom);
  const halfWInTileZ = size.width / (2 * tileScale);
  const halfHInTileZ = size.height / (2 * tileScale);
  const minTileX = Math.floor((centerAtTileZ.x - halfWInTileZ) / TILE_SIZE);
  const maxTileX = Math.floor((centerAtTileZ.x + halfWInTileZ) / TILE_SIZE);
  const minTileY = Math.max(0, Math.floor((centerAtTileZ.y - halfHInTileZ) / TILE_SIZE));
  const maxTileY = Math.min(2 ** tileZoom - 1, Math.floor((centerAtTileZ.y + halfHInTileZ) / TILE_SIZE));

  const tiles: Array<{ key: string; url: string; left: number; top: number }> = [];
  for (let tx = minTileX; tx <= maxTileX; tx += 1) {
    for (let ty = minTileY; ty <= maxTileY; ty += 1) {
      const left = (tx * TILE_SIZE - centerAtTileZ.x) * tileScale + size.width / 2;
      const top = (ty * TILE_SIZE - centerAtTileZ.y) * tileScale + size.height / 2;
      const key = `${tileZoom}/${tx}/${ty}`;
      tiles.push({ key, url: tileUrl(tileZoom, tx, ty), left, top });
    }
  }

  const selectedPlace = mappable.find((p) => p.id === selectedId) ?? null;
  const selectedPhoto = selectedPlace?.dishes.find((d) => d.photoUrl)?.photoUrl ?? null;
  const selectedDistance =
    selectedPlace && userCoords
      ? haversineMeters(userCoords.lat, userCoords.lng, selectedPlace.lat, selectedPlace.lng)
      : null;

  const userScreen = userCoords ? toScreen(userCoords.lat, userCoords.lng) : null;

  function handleLocateMe() {
    if (userCoords) {
      setCenter(userCoords);
      setZoom((z) => Math.max(z, 13));
    } else {
      onRequestLocation();
    }
  }

  function handleFitAll() {
    const pts = mappable.map((p) => ({ lat: p.lat, lng: p.lng }));
    if (userCoords) pts.push(userCoords);
    const next = computeBoundsView(pts, size.width, size.height);
    setCenter(next.center);
    setZoom(next.zoom);
  }

  return (
    <section className="dl-map-shell" aria-label="Restaurant map">
      <div
        ref={containerRef}
        className="dl-map-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
      >
        {/* Subtle offline grid so pins stay spatially readable even with zero cached map tiles. */}
        <div className="dl-map-grid" aria-hidden="true" />

        <div className="dl-map-tiles" aria-hidden="true">
          {tiles.map((t) =>
            failedTiles[t.key] ? null : (
              <img
                key={t.key}
                src={t.url}
                alt=""
                draggable={false}
                className="dl-map-tile"
                style={{
                  width: renderedTileSize + 0.5,
                  height: renderedTileSize + 0.5,
                  transform: `translate3d(${Math.round(t.left)}px, ${Math.round(t.top)}px, 0)`,
                }}
                onError={() => setFailedTiles((prev) => (prev[t.key] ? prev : { ...prev, [t.key]: true }))}
              />
            ),
          )}
        </div>

        {/* User GPS location dot */}
        {userScreen && (
          <div
            className="dl-map-user-dot"
            style={{ transform: `translate3d(${userScreen.x}px, ${userScreen.y}px, 0)` }}
            aria-label="Your location"
          >
            <span className="dl-map-user-pulse" aria-hidden="true" />
            <span className="dl-map-user-core" aria-hidden="true" />
          </div>
        )}

        {/* Restaurant pins */}
        {mappable.map((place) => {
          const pos = toScreen(place.lat, place.lng);
          if (pos.x < -40 || pos.x > size.width + 40 || pos.y < -40 || pos.y > size.height + 40) {
            return null;
          }
          const isSelected = place.id === selectedId;
          const tone = place.topRating ? getRatingDefinition(place.topRating).tone : 'neutral';
          return (
            <button
              key={place.id}
              type="button"
              className="dl-map-pin"
              data-tone={tone}
              data-selected={isSelected ? 'true' : undefined}
              aria-label={`${place.name}${place.topRating ? `, rated ${place.topRating} out of 5` : ''}`}
              style={{ transform: `translate3d(${pos.x}px, ${pos.y}px, 0)` }}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedId(place.id);
              }}
            >
              <span className="dl-map-pin-badge">
                {place.topRating !== null ? place.topRating : <ForkKnife size={12} weight="bold" />}
              </span>
              <span className="dl-map-pin-label">{place.name}</span>
            </button>
          );
        })}

        {/* Floating map controls */}
        <div className="dl-map-controls">
          <IconButton
            icon={<Plus size={18} weight="bold" />}
            label="Zoom in"
            variant="tinted"
            className="dl-map-ctrl-btn"
            onClick={() => setZoom((z) => clampZoom(z + 1))}
          />
          <IconButton
            icon={<Minus size={18} weight="bold" />}
            label="Zoom out"
            variant="tinted"
            className="dl-map-ctrl-btn"
            onClick={() => setZoom((z) => clampZoom(z - 1))}
          />
          <IconButton
            icon={<NavigationArrow size={18} weight="fill" />}
            label="Center on my location"
            variant="tinted"
            className="dl-map-ctrl-btn"
            onClick={handleLocateMe}
          />
          {mappable.length > 0 && (
            <IconButton
              icon={<ArrowsOutSimple size={18} />}
              label="Fit all places"
              variant="tinted"
              className="dl-map-ctrl-btn"
              onClick={handleFitAll}
            />
          )}
        </div>

        {/* Status badge (count / offline) */}
        <div className="dl-map-pill-meta">
          <Badge tone="neutral" variant="soft">
            {mappable.length} {mappable.length === 1 ? 'place' : 'places'} on map
            {!isOnline ? ' · Offline' : ''}
          </Badge>
        </div>

        {/* Selected restaurant preview card */}
        {selectedPlace ? (
          <div className="dl-map-preview-wrap">
            <GlassCard solid className="dl-map-preview">
              <div className="dl-map-preview-main">
                {selectedPhoto && (
                  <img
                    src={selectedPhoto}
                    alt={selectedPlace.name}
                    className="dl-map-preview-thumb"
                  />
                )}
                <div className="dl-map-preview-info">
                  <div className="dl-map-preview-head">
                    <h3 className="dl-map-preview-name">{selectedPlace.name}</h3>
                    {selectedPlace.topRating !== null && (
                      <Badge tone={getRatingDefinition(selectedPlace.topRating).tone} variant="soft">
                        {selectedPlace.topRating}/5
                      </Badge>
                    )}
                  </div>
                  <p className="dl-map-preview-meta">
                    {selectedPlace.area}
                    {selectedDistance !== null ? ` · ${formatDriveEstimate(selectedDistance)}` : ''}
                  </p>
                  <ExternalRatingsRow restaurant={selectedPlace} mode="compact" isOnline={isOnline} />
                </div>
              </div>
              <Button variant="primary" size="sm" onClick={() => onOpenPlace(selectedPlace.id)}>
                Open
              </Button>
            </GlassCard>
          </div>
        ) : (
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="dl-map-attribution"
          >
            © OpenStreetMap
          </a>
        )}
      </div>

      {unmappedCount > 0 && (
        <p className="dl-map-footnote">
          {unmappedCount} {unmappedCount === 1 ? 'place is' : 'places are'} missing map coordinates
          {isOnline ? ' — locating them automatically in the background.' : ' (will locate when back online).'}
        </p>
      )}
    </section>
  );
}
