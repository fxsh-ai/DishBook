import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type WheelEvent,
} from 'react';
import { AnimatePresence, motion, type PanInfo } from 'motion/react';
import { Button } from '../components/common/Button';
import { IconButton } from '../components/common/IconButton';
import { Badge } from '../components/display/Badge';
import {
  formatDriveEstimate,
  getRatingDefinition,
  haversineMeters,
  type RestaurantWithDishes,
} from '../domain/types';
import { ArrowsOutSimple, ForkKnife, Minus, NavigationArrow, Plus, X } from '../icons';
import { ExternalRatingsRow } from './ExternalRatingsRow';

const TILE_SIZE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 18;
const DEFAULT_CENTER = { lat: 40.96, lng: -74.08 };
const DEFAULT_ZOOM = 11;
const TILE_OVERSCAN = 1;
const INERTIA_DECAY_MS = 190;
const INERTIA_STOP_SPEED = 0.03;
const FLY_DURATION_MS = 380;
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

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function computeBoundsView(points: Coords[], width: number, height: number): Camera {
  if (points.length === 0) return { ...DEFAULT_CENTER, zoom: DEFAULT_ZOOM };
  if (points.length === 1) return { ...points[0]!, zoom: 14 };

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
  const padW = Math.max(120, width - 104);
  const padH = Math.max(120, height - 170);

  let bestZoom = DEFAULT_ZOOM;
  for (let z = 15; z >= MIN_ZOOM; z -= 0.5) {
    const nw = project(maxLat, minLng, z);
    const se = project(minLat, maxLng, z);
    if (Math.abs(se.x - nw.x) <= padW && Math.abs(se.y - nw.y) <= padH) {
      bestZoom = z;
      break;
    }
  }
  return { ...center, zoom: Math.max(MIN_ZOOM, Math.min(15, bestZoom)) };
}

function tileUrl(z: number, x: number, y: number): string {
  const maxTile = 2 ** z;
  const wrappedX = ((x % maxTile) + maxTile) % maxTile;
  return `https://tile.openstreetmap.org/${z}/${wrappedX}/${y}.png`;
}

/**
 * Dark-mode open-source OpenStreetMap view with GPU-locked stage panning/pinching,
 * inertia momentum glide, animated fly-to transitions, photo pins, and a swipeable preview card.
 */
export function RestaurantMapView({
  places,
  userCoords,
  onRequestLocation,
  onOpenPlace,
  isOnline,
}: RestaurantMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 390, height: 500 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [failedTiles, setFailedTiles] = useState<Record<string, true>>({});
  const [loadedTiles, setLoadedTiles] = useState<Record<string, true>>({});

  const mappable = useMemo(
    () =>
      places.filter(
        (p): p is RestaurantWithDishes & { lat: number; lng: number } =>
          typeof p.lat === 'number' && typeof p.lng === 'number',
      ),
    [places],
  );
  const unmappedCount = places.length - mappable.length;

  const initialCamera = useMemo<Camera>(() => {
    if (userCoords) {
      const nearbyPoints = mappable
        .filter((p) => haversineMeters(userCoords.lat, userCoords.lng, p.lat, p.lng) <= 50_000)
        .map((p) => ({ lat: p.lat, lng: p.lng }));
      if (nearbyPoints.length > 0) {
        return computeBoundsView([userCoords, ...nearbyPoints], size.width, size.height);
      }
      return { ...userCoords, zoom: 12.5 };
    }
    return computeBoundsView(
      mappable.map((p) => ({ lat: p.lat, lng: p.lng })),
      size.width,
      size.height,
    );
    // Compute initial viewport once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [camera, setCamera] = useState<Camera>(initialCamera);
  const cameraRef = useRef<Camera>(initialCamera);
  cameraRef.current = camera;

  // Pending GPU transform on stageRef that resets synchronously after React commits a new camera.
  const pendingStageResetRef = useRef(false);
  const animRafRef = useRef<number | null>(null);
  const centeredOnUserRef = useRef(Boolean(userCoords));

  const applyStageTransform = useCallback((dx: number, dy: number, scale: number, originX?: number, originY?: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    if (dx === 0 && dy === 0 && scale === 1) {
      stage.style.transform = '';
      stage.style.transformOrigin = '';
      stage.style.setProperty('--map-inv-scale', '1');
      return;
    }
    const ox = originX ?? size.width / 2;
    const oy = originY ?? size.height / 2;
    stage.style.transformOrigin = `${ox}px ${oy}px`;
    stage.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
    stage.style.setProperty('--map-inv-scale', String(1 / scale));
  }, [size.height, size.width]);

  const cancelAnimation = useCallback(() => {
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
  }, []);

  const commitCamera = useCallback((next: Camera) => {
    pendingStageResetRef.current = true;
    cameraRef.current = next;
    setCamera(next);
  }, []);

  // Synchronously clear the GPU stage transform right after React commits the updated camera coordinates.
  useLayoutEffect(() => {
    if (!pendingStageResetRef.current) return;
    pendingStageResetRef.current = false;
    applyStageTransform(0, 0, 1);
  }, [camera, applyStageTransform]);

  useEffect(() => {
    return () => cancelAnimation();
  }, [cancelAnimation]);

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

  const flyTo = useCallback(
    (target: Camera, durationMs = FLY_DURATION_MS) => {
      cancelAnimation();
      const clampedTarget: Camera = {
        lat: Math.max(-85, Math.min(85, target.lat)),
        lng: ((target.lng + 540) % 360) - 180,
        zoom: clampZoom(target.zoom),
      };
      const start = cameraRef.current;
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reduceMotion || durationMs <= 0) {
        commitCamera(clampedTarget);
        return;
      }

      const startProj = project(start.lat, start.lng, start.zoom);
      const endProjAtStartZ = project(clampedTarget.lat, clampedTarget.lng, start.zoom);
      const totalDx = startProj.x - endProjAtStartZ.x;
      const totalDy = startProj.y - endProjAtStartZ.y;
      const zoomDiff = clampedTarget.zoom - start.zoom;

      // If flying across continents, commit directly so tiles swap immediately without huge stretch.
      if (Math.hypot(totalDx, totalDy) > size.width * 3 || Math.abs(zoomDiff) > 3.5) {
        commitCamera(clampedTarget);
        return;
      }

      const startTime = performance.now();
      const step = (now: number) => {
        const rawT = Math.min(1, (now - startTime) / durationMs);
        const t = easeOutCubic(rawT);
        const currentScale = 2 ** (zoomDiff * t);
        const currentDx = totalDx * t * currentScale;
        const currentDy = totalDy * t * currentScale;
        applyStageTransform(currentDx, currentDy, currentScale, size.width / 2, size.height / 2);

        if (rawT < 1) {
          animRafRef.current = window.requestAnimationFrame(step);
        } else {
          animRafRef.current = null;
          commitCamera(clampedTarget);
        }
      };
      animRafRef.current = window.requestAnimationFrame(step);
    },
    [applyStageTransform, cancelAnimation, commitCamera, size.height, size.width],
  );

  // When GPS arrives after opening the map, smoothly frame nearby places around the user once.
  useEffect(() => {
    if (!userCoords || centeredOnUserRef.current) return;
    centeredOnUserRef.current = true;
    const nearbyPoints = mappable
      .filter((p) => haversineMeters(userCoords.lat, userCoords.lng, p.lat, p.lng) <= 45_000)
      .map((p) => ({ lat: p.lat, lng: p.lng }));
    const next =
      nearbyPoints.length > 0
        ? computeBoundsView([userCoords, ...nearbyPoints], size.width, size.height)
        : { ...userCoords, zoom: 12.5 };
    flyTo(next, 480);
  }, [flyTo, mappable, size.height, size.width, userCoords]);

  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const gestureRef = useRef<{
    baseCamera: Camera;
    startX: number;
    startY: number;
    startDist: number;
    originX: number;
    originY: number;
    dx: number;
    dy: number;
    scale: number;
    vx: number;
    vy: number;
    lastX: number;
    lastY: number;
    lastTime: number;
    moved: boolean;
  } | null>(null);

  const computeCameraFromStage = useCallback(
    (base: Camera, dx: number, dy: number, scale: number, originX: number, originY: number): Camera => {
      const nextZoom = clampZoom(base.zoom + Math.log2(scale));
      const actualScale = 2 ** (nextZoom - base.zoom);
      const baseProj = project(base.lat, base.lng, base.zoom);
      // Viewport center (W/2, H/2) after transform T(dx, dy) * S(scale around origin) maps back to:
      const cx = size.width / 2;
      const cy = size.height / 2;
      const worldOffsetX = (cx - dx - originX) / actualScale + originX - cx;
      const worldOffsetY = (cy - dy - originY) / actualScale + originY - cy;
      const nextCoords = unproject(baseProj.x + worldOffsetX, baseProj.y + worldOffsetY, base.zoom);
      return { ...nextCoords, zoom: nextZoom };
    },
    [size.height, size.width],
  );

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a, .dl-map-preview-wrap')) return;
    cancelAnimation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const rect = containerRef.current?.getBoundingClientRect();
    const localX = rect ? e.clientX - rect.left : e.clientX;
    const localY = rect ? e.clientY - rect.top : e.clientY;
    activePointersRef.current.set(e.pointerId, { x: localX, y: localY });

    const pts = [...activePointersRef.current.values()];
    const now = performance.now();
    if (pts.length === 1) {
      gestureRef.current = {
        baseCamera: cameraRef.current,
        startX: pts[0]!.x,
        startY: pts[0]!.y,
        startDist: 0,
        originX: size.width / 2,
        originY: size.height / 2,
        dx: 0,
        dy: 0,
        scale: 1,
        vx: 0,
        vy: 0,
        lastX: pts[0]!.x,
        lastY: pts[0]!.y,
        lastTime: now,
        moved: false,
      };
    } else if (pts.length === 2) {
      // Commit any in-progress single-finger pan cleanly before starting pinch.
      if (gestureRef.current && (gestureRef.current.dx !== 0 || gestureRef.current.dy !== 0)) {
        const committed = computeCameraFromStage(
          gestureRef.current.baseCamera,
          gestureRef.current.dx,
          gestureRef.current.dy,
          gestureRef.current.scale,
          gestureRef.current.originX,
          gestureRef.current.originY,
        );
        commitCamera(committed);
      }
      const midX = (pts[0]!.x + pts[1]!.x) / 2;
      const midY = (pts[0]!.y + pts[1]!.y) / 2;
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      gestureRef.current = {
        baseCamera: cameraRef.current,
        startX: midX,
        startY: midY,
        startDist: Math.max(12, dist),
        originX: midX,
        originY: midY,
        dx: 0,
        dy: 0,
        scale: 1,
        vx: 0,
        vy: 0,
        lastX: midX,
        lastY: midY,
        lastTime: now,
        moved: true,
      };
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(e.pointerId) || !gestureRef.current) return;
    const rect = containerRef.current?.getBoundingClientRect();
    const localX = rect ? e.clientX - rect.left : e.clientX;
    const localY = rect ? e.clientY - rect.top : e.clientY;
    activePointersRef.current.set(e.pointerId, { x: localX, y: localY });

    const g = gestureRef.current;
    const pts = [...activePointersRef.current.values()];
    const now = performance.now();
    const dt = Math.max(4, now - g.lastTime);

    if (pts.length === 1) {
      const dx = pts[0]!.x - g.startX;
      const dy = pts[0]!.y - g.startY;
      if (Math.hypot(dx, dy) > 4) g.moved = true;
      const instVx = (pts[0]!.x - g.lastX) / dt;
      const instVy = (pts[0]!.y - g.lastY) / dt;
      g.vx = g.vx * 0.45 + instVx * 0.55;
      g.vy = g.vy * 0.45 + instVy * 0.55;
      g.lastX = pts[0]!.x;
      g.lastY = pts[0]!.y;
      g.lastTime = now;
      g.dx = dx;
      g.dy = dy;
      g.scale = 1;
      applyStageTransform(dx, dy, 1, g.originX, g.originY);
    } else if (pts.length >= 2) {
      const midX = (pts[0]!.x + pts[1]!.x) / 2;
      const midY = (pts[0]!.y + pts[1]!.y) / 2;
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      const rawScale = Math.max(12, dist) / Math.max(12, g.startDist);
      const clampedZ = clampZoom(g.baseCamera.zoom + Math.log2(rawScale));
      const scale = 2 ** (clampedZ - g.baseCamera.zoom);
      g.dx = midX - g.startX;
      g.dy = midY - g.startY;
      g.scale = scale;
      g.vx = 0;
      g.vy = 0;
      g.moved = true;
      applyStageTransform(g.dx, g.dy, scale, g.originX, g.originY);
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const pointerPos = activePointersRef.current.get(e.pointerId);
    activePointersRef.current.delete(e.pointerId);
    const g = gestureRef.current;
    if (!g) return;

    if (activePointersRef.current.size > 0) {
      // Transitioning from 2 fingers back to 1: commit pinch and reset remaining pointer baseline.
      const committed = computeCameraFromStage(g.baseCamera, g.dx, g.dy, g.scale, g.originX, g.originY);
      commitCamera(committed);
      const remaining = [...activePointersRef.current.values()][0]!;
      gestureRef.current = {
        baseCamera: committed,
        startX: remaining.x,
        startY: remaining.y,
        startDist: 0,
        originX: size.width / 2,
        originY: size.height / 2,
        dx: 0,
        dy: 0,
        scale: 1,
        vx: 0,
        vy: 0,
        lastX: remaining.x,
        lastY: remaining.y,
        lastTime: performance.now(),
        moved: true,
      };
      return;
    }

    gestureRef.current = null;

    if (!g.moved && pointerPos) {
      const now = performance.now();
      const prevTap = lastTapRef.current;
      if (prevTap && now - prevTap.time < 300 && Math.hypot(pointerPos.x - prevTap.x, pointerPos.y - prevTap.y) < 36) {
        // Double-tap zooms smoothly into the tapped spot.
        lastTapRef.current = null;
        const baseProj = project(cameraRef.current.lat, cameraRef.current.lng, cameraRef.current.zoom);
        const tapCoords = unproject(
          baseProj.x + (pointerPos.x - size.width / 2),
          baseProj.y + (pointerPos.y - size.height / 2),
          cameraRef.current.zoom,
        );
        flyTo({ ...tapCoords, zoom: cameraRef.current.zoom + 1.3 }, 320);
        return;
      }
      lastTapRef.current = { time: now, x: pointerPos.x, y: pointerPos.y };
      setSelectedId(null);
      return;
    }

    const releaseAge = performance.now() - g.lastTime;
    const speed = releaseAge < 90 ? Math.hypot(g.vx, g.vy) : 0;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (!reduceMotion && g.scale === 1 && speed > 0.14) {
      // Smooth iOS-style momentum glide on the exact same GPU stage.
      let curDx = g.dx;
      let curDy = g.dy;
      let vx = g.vx;
      let vy = g.vy;
      let prevTime = performance.now();

      const glide = (now: number) => {
        const dt = Math.min(34, Math.max(1, now - prevTime));
        prevTime = now;
        const decay = Math.exp(-dt / INERTIA_DECAY_MS);
        vx *= decay;
        vy *= decay;
        curDx += vx * dt;
        curDy += vy * dt;
        applyStageTransform(curDx, curDy, 1, g.originX, g.originY);

        if (Math.hypot(vx, vy) > INERTIA_STOP_SPEED) {
          animRafRef.current = window.requestAnimationFrame(glide);
        } else {
          animRafRef.current = null;
          commitCamera(computeCameraFromStage(g.baseCamera, curDx, curDy, 1, g.originX, g.originY));
        }
      };
      animRafRef.current = window.requestAnimationFrame(glide);
      return;
    }

    commitCamera(computeCameraFromStage(g.baseCamera, g.dx, g.dy, g.scale, g.originX, g.originY));
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    const delta = e.deltaY > 0 ? -0.7 : 0.7;
    flyTo({ ...cameraRef.current, zoom: cameraRef.current.zoom + delta }, 180);
  };

  const centerProj = project(camera.lat, camera.lng, camera.zoom);
  const toScreen = useCallback(
    (lat: number, lng: number) => {
      const p = project(lat, lng, camera.zoom);
      return {
        x: p.x - centerProj.x + size.width / 2,
        y: p.y - centerProj.y + size.height / 2,
      };
    },
    [camera.zoom, centerProj.x, centerProj.y, size.height, size.width],
  );

  // Compute visible OpenStreetMap tiles with 1-tile overscan so panning reveals pre-loaded tiles seamlessly.
  const tileZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(camera.zoom)));
  const tileScale = 2 ** (camera.zoom - tileZoom);
  const renderedTileSize = TILE_SIZE * tileScale;
  const centerAtTileZ = project(camera.lat, camera.lng, tileZoom);
  const halfWInTileZ = size.width / (2 * tileScale);
  const halfHInTileZ = size.height / (2 * tileScale);
  const minTileX = Math.floor((centerAtTileZ.x - halfWInTileZ) / TILE_SIZE) - TILE_OVERSCAN;
  const maxTileX = Math.floor((centerAtTileZ.x + halfWInTileZ) / TILE_SIZE) + TILE_OVERSCAN;
  const minTileY = Math.max(0, Math.floor((centerAtTileZ.y - halfHInTileZ) / TILE_SIZE) - TILE_OVERSCAN);
  const maxTileY = Math.min(
    2 ** tileZoom - 1,
    Math.floor((centerAtTileZ.y + halfHInTileZ) / TILE_SIZE) + TILE_OVERSCAN,
  );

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

  const userScreen = userCoords ? toScreen(userCoords.lat, userCoords.lng) : null;

  function handleSelectPin(place: RestaurantWithDishes & { lat: number; lng: number }) {
    setSelectedId(place.id);
    // Smoothly center the selected pin slightly above center so it sits cleanly above the bottom preview card.
    const targetZoom = Math.max(cameraRef.current.zoom, 13);
    const pinProj = project(place.lat, place.lng, targetZoom);
    const shiftedCenter = unproject(pinProj.x, pinProj.y + size.height * 0.12, targetZoom);
    flyTo({ ...shiftedCenter, zoom: targetZoom }, 360);
  }

  function handleLocateMe() {
    if (userCoords) {
      flyTo({ ...userCoords, zoom: Math.max(cameraRef.current.zoom, 13.5) }, 420);
    } else {
      onRequestLocation();
    }
  }

  function handleFitAll() {
    const pts = mappable.map((p) => ({ lat: p.lat, lng: p.lng }));
    if (userCoords) pts.push(userCoords);
    flyTo(computeBoundsView(pts, size.width, size.height), 420);
  }

  function handlePreviewDragEnd(_: unknown, info: PanInfo) {
    if (info.offset.y > PREVIEW_SWIPE_DISMISS_PX || info.velocity.y > 260) {
      setSelectedId(null);
    }
  }

  return (
    <section className="dl-map-shell" data-theme="dark" aria-label="Restaurant map">
      <div
        ref={containerRef}
        className="dl-map-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
      >
        {/* Subtle dark offline coordinate grid underneath tiles */}
        <div className="dl-map-grid" aria-hidden="true" />

        {/* Single unified GPU-transformed stage: tiles, GPS beacon, and pins stay 100% pixel-locked during drag/pinch/fly */}
        <div ref={stageRef} className="dl-map-stage">
          <div className="dl-map-tiles" aria-hidden="true">
            {tiles.map((t) =>
              failedTiles[t.key] ? null : (
                <img
                  key={t.key}
                  src={t.url}
                  alt=""
                  draggable={false}
                  decoding="async"
                  className="dl-map-tile"
                  data-loaded={loadedTiles[t.key] ? 'true' : undefined}
                  style={{
                    width: renderedTileSize + 0.75,
                    height: renderedTileSize + 0.75,
                    transform: `translate3d(${t.left}px, ${t.top}px, 0)`,
                  }}
                  onLoad={() => setLoadedTiles((prev) => (prev[t.key] ? prev : { ...prev, [t.key]: true }))}
                  onError={() => setFailedTiles((prev) => (prev[t.key] ? prev : { ...prev, [t.key]: true }))}
                />
              ),
            )}
          </div>

          {/* User GPS location beacon */}
          {userScreen && (
            <div
              className="dl-map-user-dot"
              style={{ transform: `translate3d(${userScreen.x}px, ${userScreen.y}px, 0) scale(var(--map-inv-scale, 1))` }}
              aria-label="Your location"
            >
              <span className="dl-map-user-pulse" aria-hidden="true" />
              <span className="dl-map-user-core" aria-hidden="true" />
            </div>
          )}

          {/* Restaurant photo/rating pins */}
          {mappable.map((place) => {
            const pos = toScreen(place.lat, place.lng);
            if (pos.x < -size.width || pos.x > size.width * 2 || pos.y < -size.height || pos.y > size.height * 2) {
              return null;
            }
            const isSelected = place.id === selectedId;
            const tone = place.topRating ? getRatingDefinition(place.topRating).tone : 'neutral';
            const thumb = place.dishes.find((d) => d.photoUrl)?.photoUrl ?? null;

            return (
              <div
                key={place.id}
                className="dl-map-pin-anchor"
                data-selected={isSelected ? 'true' : undefined}
                style={{ transform: `translate3d(${pos.x}px, ${pos.y}px, 0) scale(var(--map-inv-scale, 1))` }}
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
            onClick={() => flyTo({ ...cameraRef.current, zoom: cameraRef.current.zoom + 1.1 }, 260)}
          />
          <IconButton
            icon={<Minus size={18} weight="bold" />}
            label="Zoom out"
            variant="plain"
            className="dl-map-ctrl-btn"
            onClick={() => flyTo({ ...cameraRef.current, zoom: cameraRef.current.zoom - 1.1 }, 260)}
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
            {!isOnline ? ' · Offline' : ''}
          </span>
        </div>

        {!selectedPlace && (
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="dl-map-attribution"
          >
            © OpenStreetMap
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

      {unmappedCount > 0 && (
        <p className="dl-map-footnote">
          {unmappedCount} {unmappedCount === 1 ? 'place is' : 'places are'} missing map coordinates
          {isOnline ? ' — locating them automatically in the background.' : ' (will locate when back online).'}
        </p>
      )}
    </section>
  );
}
