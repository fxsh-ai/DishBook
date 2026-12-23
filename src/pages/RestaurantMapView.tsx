import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, type PanInfo } from 'motion/react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { Button } from '../components/common/Button';
import { IconButton } from '../components/common/IconButton';
import { Badge } from '../components/display/Badge';
import { MINIMAL_DARK_MAP_STYLE } from '../domain/minimalDarkMapStyle';
import {
  formatDriveEstimate,
  getRatingDefinition,
  haversineMeters,
  type RestaurantWithDishes,
} from '../domain/types';
import { ArrowsOutSimple, ForkKnife, Minus, NavigationArrow, Plus, X } from '../icons';
import { ExternalRatingsRow } from './ExternalRatingsRow';

// MapLibre GL uses a 512px world scale at zoom 0.
const WORLD_TILE_SIZE = 512;
const MIN_ZOOM = 2.5;
const MAX_ZOOM = 18;
const DEFAULT_CENTER = { lat: 40.96, lng: -74.08 };
const DEFAULT_ZOOM = 10;
const PREVIEW_SWIPE_DISMISS_PX = 42;

const PREVIEW_SPRING = { type: 'spring', stiffness: 420, damping: 32, mass: 0.85 } as const;
const PREVIEW_INITIAL = { opacity: 0, y: 28, scale: 0.96 } as const;
const PREVIEW_ANIMATE = { opacity: 1, y: 0, scale: 1 } as const;
const PREVIEW_EXIT = { opacity: 0, y: 24, scale: 0.96 } as const;

interface Coords {
  lat: number;
  lng: number;
}

interface Camera {
  lat: number;
  lng: number;
  zoom: number;
}

export interface RestaurantMapViewProps {
  places: RestaurantWithDishes[];
  userCoords: Coords | null;
  onRequestLocation: () => void;
  onOpenPlace: (id: string) => void;
  isOnline: boolean;
}

/** Projects WGS84 lat/lng to Web Mercator world pixel coordinates matching MapLibre's 512px zoom scale. */
function project(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = WORLD_TILE_SIZE * 2 ** zoom;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((lng + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

function computeBoundsView(points: Coords[], width: number, height: number): Camera {
  if (points.length === 0) return { ...DEFAULT_CENTER, zoom: DEFAULT_ZOOM };
  if (points.length === 1) return { ...points[0]!, zoom: 12.5 };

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
  const padH = Math.max(120, height - 160);

  let bestZoom = DEFAULT_ZOOM;
  for (let z = 13.5; z >= MIN_ZOOM; z -= 0.5) {
    const nw = project(maxLat, minLng, z);
    const se = project(minLat, maxLng, z);
    if (Math.abs(se.x - nw.x) <= padW && Math.abs(se.y - nw.y) <= padH) {
      bestZoom = z;
      break;
    }
  }
  return { ...center, zoom: Math.max(MIN_ZOOM, Math.min(13.5, bestZoom)) };
}

function computeLngLatBounds(points: Coords[]): [[number, number], [number, number]] | null {
  if (points.length < 2) return null;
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
  if (minLat === maxLat && minLng === maxLng) return null;
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

function supportsWebGL(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (!('WebGLRenderingContext' in window)) return false;
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('webgl2') || canvas.getContext('webgl');
    return Boolean(ctx);
  } catch {
    return false;
  }
}

/**
 * Ultra-minimalist dark-mode vector map powered by MapLibre GL + OpenFreeMap (100% open-source OpenStreetMap data,
 * zero API keys, silky 60fps native zoom/pan/pinch) with GPU-synced photo pins and a swipeable preview card.
 */
export function RestaurantMapView({
  places,
  userCoords,
  onRequestLocation,
  onOpenPlace,
  isOnline,
}: RestaurantMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const pinRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const userDotRef = useRef<HTMLDivElement | null>(null);
  const zoomTargetRef = useRef<number | null>(null);

  const [size, setSize] = useState({ width: 390, height: 500 });
  const sizeRef = useRef(size);
  sizeRef.current = size;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [glReady, setGlReady] = useState(false);

  const mappable = useMemo(
    () =>
      places.filter(
        (p): p is RestaurantWithDishes & { lat: number; lng: number } =>
          typeof p.lat === 'number' && typeof p.lng === 'number',
      ),
    [places],
  );
  const mappableRef = useRef(mappable);
  mappableRef.current = mappable;
  const unmappedCount = places.length - mappable.length;

  const userCoordsRef = useRef(userCoords);
  userCoordsRef.current = userCoords;

  const initialCamera = useMemo<Camera>(() => {
    if (userCoords) {
      const nearbyPoints = mappable
        .filter((p) => haversineMeters(userCoords.lat, userCoords.lng, p.lat, p.lng) <= 50_000)
        .map((p) => ({ lat: p.lat, lng: p.lng }));
      if (nearbyPoints.length > 0) {
        return computeBoundsView([userCoords, ...nearbyPoints], size.width, size.height);
      }
      return { ...userCoords, zoom: 11.5 };
    }
    return computeBoundsView(
      mappable.map((p) => ({ lat: p.lat, lng: p.lng })),
      size.width,
      size.height,
    );
    // Compute initial viewport once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fallback camera used when WebGL is unavailable (e.g. headless tests).
  const [fallbackCamera, setFallbackCamera] = useState<Camera>(initialCamera);
  const centeredOnUserRef = useRef(Boolean(userCoords));

  const syncOverlayPositions = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const { width, height } = sizeRef.current;
    const pad = 120;

    for (const place of mappableRef.current) {
      const el = pinRefs.current.get(place.id);
      if (!el) continue;
      const pt = map.project([place.lng, place.lat]);
      const visible = pt.x >= -pad && pt.x <= width + pad && pt.y >= -pad && pt.y <= height + pad;
      el.style.display = visible ? '' : 'none';
      if (visible) {
        el.style.transform = `translate3d(${pt.x}px, ${pt.y}px, 0)`;
      }
    }

    const userEl = userDotRef.current;
    const coords = userCoordsRef.current;
    if (userEl && coords) {
      const pt = map.project([coords.lng, coords.lat]);
      userEl.style.transform = `translate3d(${pt.x}px, ${pt.y}px, 0)`;
    }
  }, []);

  // Track container dimensions and keep MapLibre resized cleanly.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
        mapRef.current?.resize();
        syncOverlayPositions();
      }
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [syncOverlayPositions]);

  // Mount MapLibre GL lazily when WebGL is supported.
  useEffect(() => {
    if (!supportsWebGL()) return undefined;
    const host = mapHostRef.current;
    if (!host) return undefined;

    let disposed = false;
    let mapInstance: MapLibreMap | null = null;
    let resizeRaf = 0;

    void Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl.css'),
      import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
    ])
      .then(([maplibregl, , workerMod]) => {
        if (disposed || !mapHostRef.current) return;
        if (workerMod?.default) {
          maplibregl.setWorkerUrl(workerMod.default);
        }
        const map = new maplibregl.Map({
          container: mapHostRef.current,
          style: MINIMAL_DARK_MAP_STYLE,
          center: [initialCamera.lng, initialCamera.lat],
          zoom: initialCamera.zoom,
          minZoom: MIN_ZOOM,
          maxZoom: MAX_ZOOM,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          attributionControl: false,
          fadeDuration: 160,
        });
        // Keep pinch-to-zoom silky while locking North up on touchscreens.
        map.touchZoomRotate.disableRotation();

        mapInstance = map;
        mapRef.current = map;

        const handleSync = () => syncOverlayPositions();
        const handleZoomEnd = () => {
          zoomTargetRef.current = null;
          syncOverlayPositions();
        };
        const handleBackgroundClick = () => setSelectedId(null);

        map.on('load', () => {
          map.resize();
          syncOverlayPositions();
        });
        map.on('move', handleSync);
        map.on('render', handleSync);
        map.on('resize', handleSync);
        map.on('zoomend', handleZoomEnd);
        map.on('click', handleBackgroundClick);

        // Resize once layout and lazy-loaded maplibre-gl.css settle so the WebGL canvas always matches container bounds.
        map.resize();
        resizeRaf = window.requestAnimationFrame(() => {
          resizeRaf = 0;
          if (disposed || mapRef.current !== map) return;
          map.resize();
          const pts = mappableRef.current.map((p) => ({ lat: p.lat, lng: p.lng }));
          if (userCoordsRef.current) pts.push(userCoordsRef.current);
          const bounds = computeLngLatBounds(pts);
          if (bounds) {
            map.fitBounds(bounds, {
              padding: { top: 64, bottom: 72, left: 48, right: 68 },
              maxZoom: 13.5,
              duration: 0,
            });
          }
          syncOverlayPositions();
        });

        setGlReady(true);
        syncOverlayPositions();
      })
      .catch(() => {
        // Fall back cleanly to the offline coordinate grid if WebGL fails to initialize.
      });

    return () => {
      disposed = true;
      if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
      mapRef.current = null;
      setGlReady(false);
      if (mapInstance) {
        mapInstance.remove();
      }
    };
  }, [initialCamera.lat, initialCamera.lng, initialCamera.zoom, syncOverlayPositions]);

  // Re-sync overlay pins whenever places, userCoords, or glReady update.
  useEffect(() => {
    if (glReady) {
      syncOverlayPositions();
    }
  }, [glReady, mappable, userCoords, syncOverlayPositions]);

  // Gently frame the user's nearby places once GPS arrives after initial mount.
  useEffect(() => {
    if (!userCoords || centeredOnUserRef.current) return;
    centeredOnUserRef.current = true;
    const nearbyPoints = mappable
      .filter((p) => haversineMeters(userCoords.lat, userCoords.lng, p.lat, p.lng) <= 50_000)
      .map((p) => ({ lat: p.lat, lng: p.lng }));
    const target =
      nearbyPoints.length > 0
        ? computeBoundsView([userCoords, ...nearbyPoints], sizeRef.current.width, sizeRef.current.height)
        : { ...userCoords, zoom: 11.5 };

    if (mapRef.current) {
      mapRef.current.flyTo({ center: [target.lng, target.lat], zoom: target.zoom, duration: 480 });
    } else {
      setFallbackCamera(target);
    }
  }, [mappable, userCoords]);

  const fallbackCenterProj = useMemo(
    () => project(fallbackCamera.lat, fallbackCamera.lng, fallbackCamera.zoom),
    [fallbackCamera.lat, fallbackCamera.lng, fallbackCamera.zoom],
  );

  const toFallbackScreen = useCallback(
    (lat: number, lng: number) => {
      const p = project(lat, lng, fallbackCamera.zoom);
      return {
        x: p.x - fallbackCenterProj.x + size.width / 2,
        y: p.y - fallbackCenterProj.y + size.height / 2,
      };
    },
    [fallbackCamera.zoom, fallbackCenterProj.x, fallbackCenterProj.y, size.height, size.width],
  );

  const selectedPlace = mappable.find((p) => p.id === selectedId) ?? null;
  const selectedPhotos = useMemo(
    () => (selectedPlace ? selectedPlace.dishes.flatMap((d) => (d.photoUrl ? [d.photoUrl] : [])) : []),
    [selectedPlace],
  );
  const selectedTopDish = useMemo(
    () => selectedPlace?.dishes.find((d) => d.name.trim().length > 0) ?? null,
    [selectedPlace],
  );
  const selectedDistance =
    selectedPlace && userCoords
      ? haversineMeters(userCoords.lat, userCoords.lng, selectedPlace.lat, selectedPlace.lng)
      : null;

  const fallbackUserScreen = !glReady && userCoords ? toFallbackScreen(userCoords.lat, userCoords.lng) : null;

  function handleZoomButton(delta: number) {
    const map = mapRef.current;
    if (map) {
      const base = zoomTargetRef.current ?? map.getZoom();
      const nextZoom = clampZoom(base + delta);
      zoomTargetRef.current = nextZoom;
      map.zoomTo(nextZoom, { duration: 240 });
      return;
    }
    setFallbackCamera((prev) => ({ ...prev, zoom: clampZoom(prev.zoom + delta) }));
  }

  function handleSelectPin(place: RestaurantWithDishes & { lat: number; lng: number }) {
    setSelectedId(place.id);
    const map = mapRef.current;
    if (map) {
      const targetZoom = Math.max(map.getZoom(), 12.5);
      map.easeTo({
        center: [place.lng, place.lat],
        zoom: targetZoom,
        offset: [0, -Math.round(sizeRef.current.height * 0.14)],
        duration: 360,
      });
      return;
    }
    setFallbackCamera((prev) => ({ lat: place.lat, lng: place.lng, zoom: Math.max(prev.zoom, 12.5) }));
  }

  function handleLocateMe() {
    if (!userCoords) {
      onRequestLocation();
      return;
    }
    const map = mapRef.current;
    if (map) {
      map.flyTo({
        center: [userCoords.lng, userCoords.lat],
        zoom: Math.max(map.getZoom(), 12.5),
        duration: 460,
      });
      return;
    }
    setFallbackCamera((prev) => ({ ...userCoords, zoom: Math.max(prev.zoom, 12.5) }));
  }

  function handleFitAll() {
    const pts = mappable.map((p) => ({ lat: p.lat, lng: p.lng }));
    if (userCoords) pts.push(userCoords);
    const map = mapRef.current;
    if (map) {
      const bounds = computeLngLatBounds(pts);
      if (bounds) {
        map.fitBounds(bounds, {
          padding: { top: 76, bottom: 96, left: 48, right: 48 },
          maxZoom: 13.5,
          duration: 460,
        });
      } else if (pts[0]) {
        map.flyTo({ center: [pts[0].lng, pts[0].lat], zoom: 12.5, duration: 460 });
      }
      return;
    }
    setFallbackCamera(computeBoundsView(pts, size.width, size.height));
  }

  function handlePreviewDragEnd(_: unknown, info: PanInfo) {
    if (info.offset.y > PREVIEW_SWIPE_DISMISS_PX || info.velocity.y > 260) {
      setSelectedId(null);
    }
  }

  return (
    <section className="dl-map-shell" data-theme="dark" aria-label="Restaurant map">
      <div ref={containerRef} className="dl-map-canvas">
        {/* Subtle dark offline coordinate grid underneath WebGL canvas */}
        <div className="dl-map-grid" aria-hidden="true" />

        {/* Native GPU-accelerated OpenFreeMap + MapLibre GL vector canvas */}
        <div ref={mapHostRef} className="dl-map-gl" />

        {/* Pointer-transparent overlay: passes all map gestures straight to MapLibre while keeping photo pins interactive */}
        <div className="dl-map-overlay">
          {userCoords && (
            <div
              ref={userDotRef}
              className="dl-map-user-dot"
              style={
                fallbackUserScreen
                  ? { transform: `translate3d(${fallbackUserScreen.x}px, ${fallbackUserScreen.y}px, 0)` }
                  : undefined
              }
              aria-label="Your location"
            >
              <span className="dl-map-user-pulse" aria-hidden="true" />
              <span className="dl-map-user-core" aria-hidden="true" />
            </div>
          )}

          {mappable.map((place) => {
            const fallbackPos = !glReady ? toFallbackScreen(place.lat, place.lng) : null;
            const isSelected = place.id === selectedId;
            const tone = place.topRating ? getRatingDefinition(place.topRating).tone : 'neutral';
            const thumb = place.dishes.find((d) => d.photoUrl)?.photoUrl ?? null;

            return (
              <div
                key={place.id}
                ref={(node) => {
                  if (node) pinRefs.current.set(place.id, node);
                  else pinRefs.current.delete(place.id);
                }}
                className="dl-map-pin-anchor"
                data-selected={isSelected ? 'true' : undefined}
                style={
                  fallbackPos ? { transform: `translate3d(${fallbackPos.x}px, ${fallbackPos.y}px, 0)` } : undefined
                }
              >
                <button
                  type="button"
                  className="dl-map-pin"
                  data-tone={tone}
                  data-selected={isSelected ? 'true' : undefined}
                  data-has-photo={thumb ? 'true' : undefined}
                  aria-label={`${place.name}${place.topRating ? `, rated ${place.topRating} out of 5` : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSelectPin(place);
                  }}
                >
                  {thumb ? (
                    <span className="dl-map-pin-photo-wrap">
                      <img src={thumb} alt="" className="dl-map-pin-photo" decoding="async" draggable={false} />
                      {place.topRating !== null && (
                        <span className="dl-map-pin-score" data-tone={tone}>
                          {place.topRating}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="dl-map-pin-badge">
                      {place.topRating !== null ? place.topRating : <ForkKnife size={13} weight="bold" />}
                    </span>
                  )}
                  <span className="dl-map-pin-label">{place.name}</span>
                </button>
              </div>
            );
          })}
        </div>

        {/* Soft edge vignette for dark map depth */}
        <div className="dl-map-vignette" aria-hidden="true" />

        {/* Floating dark glass controls */}
        <div className="dl-map-controls">
          <IconButton
            icon={<Plus size={18} weight="bold" />}
            label="Zoom in"
            variant="plain"
            className="dl-map-ctrl-btn"
            onClick={() => handleZoomButton(1)}
          />
          <IconButton
            icon={<Minus size={18} weight="bold" />}
            label="Zoom out"
            variant="plain"
            className="dl-map-ctrl-btn"
            onClick={() => handleZoomButton(-1)}
          />
          <IconButton
            icon={<NavigationArrow size={18} weight="fill" />}
            label="Center on my location"
            variant="plain"
            className="dl-map-ctrl-btn"
            onClick={handleLocateMe}
          />
          {mappable.length > 0 && (
            <IconButton
              icon={<ArrowsOutSimple size={18} />}
              label="Fit all places"
              variant="plain"
              className="dl-map-ctrl-btn"
              onClick={handleFitAll}
            />
          )}
        </div>

        {/* Top-left count / offline glass pill */}
        <div className="dl-map-pill-meta">
          <span className="dl-map-status-chip">
            {mappable.length} {mappable.length === 1 ? 'place' : 'places'} on map
            {unmappedCount > 0 ? ` · ${unmappedCount} ${isOnline ? 'locating' : 'offline'}` : ''}
            {!isOnline && unmappedCount === 0 ? ' · Offline' : ''}
          </span>
        </div>

        {!selectedPlace && (
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="dl-map-attribution"
          >
            © OpenStreetMap · OpenFreeMap
          </a>
        )}

        {/* Animated swipeable restaurant preview card */}
        <AnimatePresence>
          {selectedPlace && (
            <motion.div
              key={selectedPlace.id}
              className="dl-map-preview-wrap"
              initial={PREVIEW_INITIAL}
              animate={PREVIEW_ANIMATE}
              exit={PREVIEW_EXIT}
              transition={PREVIEW_SPRING}
              drag="y"
              dragConstraints={{ top: 0, bottom: 120 }}
              dragElastic={{ top: 0.08, bottom: 0.35 }}
              onDragEnd={handlePreviewDragEnd}
            >
              <div className="dl-map-preview">
                <div className="dl-map-preview-media">
                  {selectedPhotos[0] ? (
                    <>
                      <img
                        src={selectedPhotos[0]}
                        alt={selectedPlace.name}
                        className="dl-map-preview-thumb"
                        decoding="async"
                      />
                      {selectedPhotos.length > 1 && (
                        <span className="dl-map-preview-photo-count">+{selectedPhotos.length - 1}</span>
                      )}
                    </>
                  ) : (
                    <div className="dl-map-preview-placeholder" aria-hidden="true">
                      <ForkKnife size={24} />
                    </div>
                  )}
                </div>

                <div className="dl-map-preview-body">
                  <div className="dl-map-preview-top">
                    <div className="dl-map-preview-title-row">
                      <h3 className="dl-map-preview-name">{selectedPlace.name}</h3>
                      {selectedPlace.topRating !== null && (
                        <Badge tone={getRatingDefinition(selectedPlace.topRating).tone} variant="soft">
                          {selectedPlace.topRating}/5
                        </Badge>
                      )}
                    </div>
                    <button
                      type="button"
                      className="dl-map-preview-close"
                      aria-label="Close preview"
                      onClick={() => setSelectedId(null)}
                    >
                      <X size={14} weight="bold" />
                    </button>
                  </div>

                  <p className="dl-map-preview-meta">
                    {selectedPlace.area}
                    {selectedDistance !== null ? ` · ${formatDriveEstimate(selectedDistance)}` : ''}
                  </p>

                  {selectedTopDish && (
                    <p className="dl-map-preview-dish">
                      {selectedTopDish.rating !== null ? `${selectedTopDish.rating}/5 · ` : ''}
                      {selectedTopDish.name}
                    </p>
                  )}

                  <div className="dl-map-preview-foot">
                    <ExternalRatingsRow restaurant={selectedPlace} mode="compact" isOnline={isOnline} />
                    <Button variant="primary" size="sm" onClick={() => onOpenPlace(selectedPlace.id)}>
                      Open
                    </Button>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
