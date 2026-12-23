import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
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
const MAX_BASE_TILE_ZOOM = 14;
const MAX_LABEL_TILE_ZOOM = 11;
const DEFAULT_CENTER = { lat: 40.96, lng: -74.08 };
const DEFAULT_ZOOM = 11;
const TILE_OVERSCAN = 1;
const INERTIA_DECAY_MS = 185;
const INERTIA_STOP_SPEED = 0.03;
const FLY_DURATION_MS = 340;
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

interface StageTransform {
  dx: number;
  dy: number;
  scale: number;
  originX: number;
  originY: number;
}

interface TileSpec {
  key: string;
  tx: number;
  ty: number;
  z: number;
  url: string;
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
  if (points.length === 1) return { ...points[0]!, zoom: 13.5 };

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
  for (let z = 14.5; z >= MIN_ZOOM; z -= 0.5) {
    const nw = project(maxLat, minLng, z);
    const se = project(minLat, maxLng, z);
    if (Math.abs(se.x - nw.x) <= padW && Math.abs(se.y - nw.y) <= padH) {
      bestZoom = z;
      break;
    }
  }
  return { ...center, zoom: Math.max(MIN_ZOOM, Math.min(14.5, bestZoom)) };
}

type MapTileStyle = 'dark_nolabels' | 'dark_only_labels';

/**
 * Ultra-minimalist dark cartography built on open-source OpenStreetMap data (CARTO Dark Matter @2x).
 * Uses `dark_nolabels` for calm landmass/water/arteries and a capped `dark_only_labels` overlay so
 * street names, highway shields, and residential road webs stay completely out of the way.
 */
function tileUrl(z: number, x: number, y: number, style: MapTileStyle = 'dark_nolabels'): string {
  const maxTile = 2 ** z;
  const wrappedX = ((x % maxTile) + maxTile) % maxTile;
  const sub = ['a', 'b', 'c', 'd'][Math.abs(wrappedX + y) % 4];
  return `https://${sub}.basemaps.cartocdn.com/${style}/${z}/${wrappedX}/${y}@2x.png`;
}

function computeTileList(
  cam: Camera,
  tileZ: number,
  width: number,
  height: number,
  style: MapTileStyle = 'dark_nolabels',
): TileSpec[] {
  const tileScale = 2 ** (cam.zoom - tileZ);
  const centerAtTileZ = project(cam.lat, cam.lng, tileZ);
  const halfWInTileZ = width / (2 * tileScale);
  const halfHInTileZ = height / (2 * tileScale);
  const minTileX = Math.floor((centerAtTileZ.x - halfWInTileZ) / TILE_SIZE) - TILE_OVERSCAN;
  const maxTileX = Math.floor((centerAtTileZ.x + halfWInTileZ) / TILE_SIZE) + TILE_OVERSCAN;
  const minTileY = Math.max(0, Math.floor((centerAtTileZ.y - halfHInTileZ) / TILE_SIZE) - TILE_OVERSCAN);
  const maxTileY = Math.min(
    2 ** tileZ - 1,
    Math.floor((centerAtTileZ.y + halfHInTileZ) / TILE_SIZE) + TILE_OVERSCAN,
  );

  const list: TileSpec[] = [];
  for (let tx = minTileX; tx <= maxTileX; tx += 1) {
    for (let ty = minTileY; ty <= maxTileY; ty += 1) {
      list.push({
        key: `${style}/${tileZ}/${tx}/${ty}`,
        tx,
        ty,
        z: tileZ,
        url: tileUrl(tileZ, tx, ty, style),
      });
    }
  }
  return list;
}

/**
 * Minimalist dark-mode OpenStreetMap view with GPU-locked panning/pinching, cursor-anchored wheel zoom,
 * seamless back-layer tile retention during zoom transitions, momentum glide, photo pins, and a swipeable preview card.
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
  const sizeRef = useRef(size);
  sizeRef.current = size;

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
      return { ...userCoords, zoom: 12 };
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

  // Because @2x tiles are 512px retina, shifting zoom down by 0.65 keeps edges crisp while stripping minor road clutter.
  const tileZoom = Math.max(MIN_ZOOM, Math.min(MAX_BASE_TILE_ZOOM, Math.floor(camera.zoom - 0.65)));
  // Cap labels at z=11 so only sparse city & town names appear (never dense street names or highway shields).
  const labelZoom = Math.max(MIN_ZOOM, Math.min(MAX_LABEL_TILE_ZOOM, tileZoom));
  const prevTileZoomRef = useRef(tileZoom);
  const [backLayer, setBackLayer] = useState<{ z: number; tiles: TileSpec[] } | null>(null);
  const backLayerTimerRef = useRef<number | null>(null);

  const stageTransformRef = useRef<StageTransform>({ dx: 0, dy: 0, scale: 1, originX: 195, originY: 250 });
  const flyTargetRef = useRef<Camera | null>(null);
  const pendingStageResetRef = useRef(false);
  const animRafRef = useRef<number | null>(null);
  const centeredOnUserRef = useRef(Boolean(userCoords));

  const applyStageTransform = useCallback(
    (dx: number, dy: number, scale: number, originX?: number, originY?: number) => {
      const ox = originX ?? sizeRef.current.width / 2;
      const oy = originY ?? sizeRef.current.height / 2;
      stageTransformRef.current = { dx, dy, scale, originX: ox, originY: oy };
      const stage = stageRef.current;
      if (!stage) return;
      if (dx === 0 && dy === 0 && scale === 1) {
        stage.style.transform = '';
        stage.style.transformOrigin = '';
        stage.style.setProperty('--map-inv-scale', '1');
        return;
      }
      stage.style.transformOrigin = `${ox}px ${oy}px`;
      stage.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
      stage.style.setProperty('--map-inv-scale', String(1 / scale));
    },
    [],
  );

  const computeCameraFromStage = useCallback(
    (base: Camera, dx: number, dy: number, scale: number, originX: number, originY: number): Camera => {
      const nextZoom = clampZoom(base.zoom + Math.log2(scale));
      const actualScale = 2 ** (nextZoom - base.zoom);
      const baseProj = project(base.lat, base.lng, base.zoom);
      const cx = sizeRef.current.width / 2;
      const cy = sizeRef.current.height / 2;
      const worldOffsetX = (cx - dx - originX) / actualScale + originX - cx;
      const worldOffsetY = (cy - dy - originY) / actualScale + originY - cy;
      const nextCoords = unproject(baseProj.x + worldOffsetX, baseProj.y + worldOffsetY, base.zoom);
      return { ...nextCoords, zoom: nextZoom };
    },
    [],
  );

  const getVisualCamera = useCallback((): Camera => {
    const t = stageTransformRef.current;
    if (t.dx === 0 && t.dy === 0 && t.scale === 1) return cameraRef.current;
    return computeCameraFromStage(cameraRef.current, t.dx, t.dy, t.scale, t.originX, t.originY);
  }, [computeCameraFromStage]);

  const cancelAnimation = useCallback(() => {
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    flyTargetRef.current = null;
  }, []);

  const commitCamera = useCallback((next: Camera) => {
    pendingStageResetRef.current = true;
    cameraRef.current = next;
    setCamera(next);
  }, []);

  // Snapshot the previous zoom's tiles as a seamless back-layer whenever tileZoom changes.
  useEffect(() => {
    if (prevTileZoomRef.current === tileZoom) return;
    const oldZ = prevTileZoomRef.current;
    prevTileZoomRef.current = tileZoom;
    setBackLayer({
      z: oldZ,
      tiles: computeTileList(cameraRef.current, oldZ, sizeRef.current.width, sizeRef.current.height),
    });
    if (backLayerTimerRef.current !== null) window.clearTimeout(backLayerTimerRef.current);
    backLayerTimerRef.current = window.setTimeout(() => {
      backLayerTimerRef.current = null;
      setBackLayer(null);
    }, 480);
  }, [tileZoom]);

  // Synchronously clear the GPU stage transform right after React commits the updated camera coordinates.
  useLayoutEffect(() => {
    if (!pendingStageResetRef.current) return;
    pendingStageResetRef.current = false;
    applyStageTransform(0, 0, 1);
  }, [camera, applyStageTransform]);

  useEffect(() => {
    return () => {
      cancelAnimation();
      if (backLayerTimerRef.current !== null) window.clearTimeout(backLayerTimerRef.current);
    };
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
      // Snapshot where the map visually is RIGHT NOW so chained zoom clicks never snap back.
      const start = getVisualCamera();
      cancelAnimation();

      const clampedTarget: Camera = {
        lat: Math.max(-85, Math.min(85, target.lat)),
        lng: ((target.lng + 540) % 360) - 180,
        zoom: clampZoom(target.zoom),
      };
      flyTargetRef.current = clampedTarget;

      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reduceMotion || durationMs <= 0) {
        flyTargetRef.current = null;
        commitCamera(clampedTarget);
        return;
      }

      const base = cameraRef.current;
      const startProjAtBase = project(start.lat, start.lng, base.zoom);
      const endProjAtBase = project(clampedTarget.lat, clampedTarget.lng, base.zoom);
      const baseProj = project(base.lat, base.lng, base.zoom);

      const startOffsetX = startProjAtBase.x - baseProj.x;
      const startOffsetY = startProjAtBase.y - baseProj.y;
      const endOffsetX = endProjAtBase.x - baseProj.x;
      const endOffsetY = endProjAtBase.y - baseProj.y;
      const startZoomDelta = start.zoom - base.zoom;
      const endZoomDelta = clampedTarget.zoom - base.zoom;

      // If flying very far or across many zoom levels, commit directly so fresh tiles load right away.
      if (
        Math.hypot(endOffsetX - startOffsetX, endOffsetY - startOffsetY) > sizeRef.current.width * 2.5 ||
        Math.abs(endZoomDelta) > 2.2
      ) {
        flyTargetRef.current = null;
        commitCamera(clampedTarget);
        return;
      }

      const startTime = performance.now();
      const step = (now: number) => {
        const rawT = Math.min(1, (now - startTime) / durationMs);
        const t = easeOutCubic(rawT);
        const zDelta = startZoomDelta + (endZoomDelta - startZoomDelta) * t;
        const currentScale = 2 ** zDelta;
        const worldOffsetX = startOffsetX + (endOffsetX - startOffsetX) * t;
        const worldOffsetY = startOffsetY + (endOffsetY - startOffsetY) * t;
        const currentDx = -worldOffsetX * currentScale;
        const currentDy = -worldOffsetY * currentScale;
        applyStageTransform(currentDx, currentDy, currentScale, sizeRef.current.width / 2, sizeRef.current.height / 2);

        if (rawT < 1) {
          animRafRef.current = window.requestAnimationFrame(step);
        } else {
          animRafRef.current = null;
          flyTargetRef.current = null;
          commitCamera(clampedTarget);
        }
      };
      animRafRef.current = window.requestAnimationFrame(step);
    },
    [applyStageTransform, cancelAnimation, commitCamera, getVisualCamera],
  );

  // Non-passive wheel & Safari gesture listeners: prevents page scroll/page-zoom and zooms cleanly toward the cursor.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    let wheelCommitTimer: number | null = null;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // Snapshot current visual position if an animation was running.
      if (animRafRef.current !== null) {
        const live = getVisualCamera();
        cancelAnimation();
        commitCamera(live);
      }
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;

      // Normalize both trackpad pinch (ctrlKey) and mouse wheel ticks smoothly.
      const step = e.ctrlKey ? -e.deltaY * 0.012 : -e.deltaY * 0.003;
      const clampedStep = Math.max(-0.6, Math.min(0.6, step));
      const cur = getVisualCamera();
      const nextZoom = clampZoom(cur.zoom + clampedStep);
      const scaleFactor = 2 ** (nextZoom - cur.zoom);
      if (Math.abs(scaleFactor - 1) < 0.001) return;

      // Keep the geographic point under the cursor fixed while zooming.
      const curProj = project(cur.lat, cur.lng, cur.zoom);
      const cx = sizeRef.current.width / 2;
      const cy = sizeRef.current.height / 2;
      const worldOffsetX = (cx - cursorX) / scaleFactor + cursorX - cx;
      const worldOffsetY = (cy - cursorY) / scaleFactor + cursorY - cy;
      const nextCoords = unproject(curProj.x + worldOffsetX, curProj.y + worldOffsetY, cur.zoom);
      const nextCam: Camera = { ...nextCoords, zoom: nextZoom };

      // Apply immediately to GPU stage for 60fps wheel response, then commit cleanly once wheel settles.
      const base = cameraRef.current;
      const baseProj = project(base.lat, base.lng, base.zoom);
      const nextProjAtBase = project(nextCam.lat, nextCam.lng, base.zoom);
      const totalScale = 2 ** (nextCam.zoom - base.zoom);
      if (totalScale < 0.65 || totalScale > 1.55) {
        commitCamera(nextCam);
      } else {
        applyStageTransform(
          -(nextProjAtBase.x - baseProj.x) * totalScale,
          -(nextProjAtBase.y - baseProj.y) * totalScale,
          totalScale,
          cx,
          cy,
        );
      }

      if (wheelCommitTimer !== null) window.clearTimeout(wheelCommitTimer);
      wheelCommitTimer = window.setTimeout(() => {
        wheelCommitTimer = null;
        commitCamera(getVisualCamera());
      }, 140);
    };

    const preventSafariGesture = (e: Event) => e.preventDefault();

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    el.addEventListener('gesturechange', preventSafariGesture, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', preventSafariGesture);
      el.removeEventListener('gesturechange', preventSafariGesture);
      if (wheelCommitTimer !== null) window.clearTimeout(wheelCommitTimer);
    };
  }, [applyStageTransform, cancelAnimation, commitCamera, getVisualCamera]);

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
        : { ...userCoords, zoom: 12 };
    flyTo(next, 420);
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

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a, .dl-map-preview-wrap')) return;
    if (animRafRef.current !== null) {
      const live = getVisualCamera();
      cancelAnimation();
      commitCamera(live);
    }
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
      const live = getVisualCamera();
      if (live !== cameraRef.current) {
        commitCamera(live);
      }
      const midX = (pts[0]!.x + pts[1]!.x) / 2;
      const midY = (pts[0]!.y + pts[1]!.y) / 2;
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      gestureRef.current = {
        baseCamera: live,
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
    if (pendingStageResetRef.current) return;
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

      // Seamlessly rebase mid-pinch if scaled far so outer tiles never clip blank during pinch-out.
      if (scale < 0.68 || scale > 1.55) {
        const rebased = computeCameraFromStage(g.baseCamera, g.dx, g.dy, scale, g.originX, g.originY);
        commitCamera(rebased);
        g.baseCamera = rebased;
        g.startX = midX;
        g.startY = midY;
        g.originX = midX;
        g.originY = midY;
        g.startDist = Math.max(12, dist);
        g.dx = 0;
        g.dy = 0;
        g.scale = 1;
        return;
      }

      applyStageTransform(g.dx, g.dy, scale, g.originX, g.originY);
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const pointerPos = activePointersRef.current.get(e.pointerId);
    activePointersRef.current.delete(e.pointerId);
    const g = gestureRef.current;
    if (!g) return;

    if (activePointersRef.current.size > 0) {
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
        lastTapRef.current = null;
        const baseProj = project(cameraRef.current.lat, cameraRef.current.lng, cameraRef.current.zoom);
        const tapCoords = unproject(
          baseProj.x + (pointerPos.x - size.width / 2),
          baseProj.y + (pointerPos.y - size.height / 2),
          cameraRef.current.zoom,
        );
        flyTo({ ...tapCoords, zoom: cameraRef.current.zoom + 1.2 }, 300);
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

  const tiles = useMemo(
    () => computeTileList(camera, tileZoom, size.width, size.height, 'dark_nolabels'),
    [camera, size.height, size.width, tileZoom],
  );

  const labelTiles = useMemo(
    () => computeTileList(camera, labelZoom, size.width, size.height, 'dark_only_labels'),
    [camera, labelZoom, size.height, size.width],
  );

  const renderTileLayer = (layerTiles: TileSpec[], layerZ: number, variant: 'base' | 'back' | 'label') => {
    const scale = 2 ** (camera.zoom - layerZ);
    const renderedSize = TILE_SIZE * scale;
    const centerAtZ = project(camera.lat, camera.lng, layerZ);
    const isBack = variant === 'back';
    const className =
      variant === 'back'
        ? 'dl-map-tile dl-map-tile--back'
        : variant === 'label'
          ? 'dl-map-tile dl-map-tile--label'
          : 'dl-map-tile';

    return layerTiles.map((t) => {
      if (failedTiles[t.key]) return null;
      const left = (t.tx * TILE_SIZE - centerAtZ.x) * scale + size.width / 2;
      const top = (t.ty * TILE_SIZE - centerAtZ.y) * scale + size.height / 2;
      return (
        <img
          key={isBack ? `back-${t.key}` : t.key}
          src={t.url}
          alt=""
          draggable={false}
          decoding="async"
          className={className}
          data-loaded={isBack || loadedTiles[t.key] ? 'true' : undefined}
          style={{
            width: renderedSize + 0.75,
            height: renderedSize + 0.75,
            transform: `translate3d(${left}px, ${top}px, 0)`,
          }}
          onLoad={
            isBack
              ? undefined
              : () => setLoadedTiles((prev) => (prev[t.key] ? prev : { ...prev, [t.key]: true }))
          }
          onError={() => setFailedTiles((prev) => (prev[t.key] ? prev : { ...prev, [t.key]: true }))}
        />
      );
    });
  };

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

  function handleZoomButton(delta: number) {
    const anchor = flyTargetRef.current ?? getVisualCamera();
    flyTo({ ...anchor, zoom: anchor.zoom + delta }, 240);
  }

  function handleSelectPin(place: RestaurantWithDishes & { lat: number; lng: number }) {
    setSelectedId(place.id);
    const baseZoom = flyTargetRef.current?.zoom ?? getVisualCamera().zoom;
    const targetZoom = Math.max(baseZoom, 13);
    const pinProj = project(place.lat, place.lng, targetZoom);
    const shiftedCenter = unproject(pinProj.x, pinProj.y + size.height * 0.12, targetZoom);
    flyTo({ ...shiftedCenter, zoom: targetZoom }, 340);
  }

  function handleLocateMe() {
    if (userCoords) {
      const curZoom = flyTargetRef.current?.zoom ?? getVisualCamera().zoom;
      flyTo({ ...userCoords, zoom: Math.max(curZoom, 13) }, 380);
    } else {
      onRequestLocation();
    }
  }

  function handleFitAll() {
    const pts = mappable.map((p) => ({ lat: p.lat, lng: p.lng }));
    if (userCoords) pts.push(userCoords);
    flyTo(computeBoundsView(pts, size.width, size.height), 380);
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
      >
        {/* Subtle dark offline coordinate grid underneath tiles */}
        <div className="dl-map-grid" aria-hidden="true" />

        {/* Single unified GPU-transformed stage: tiles, GPS beacon, and pins stay 100% pixel-locked during drag/pinch/fly */}
        <div ref={stageRef} className="dl-map-stage">
          <div className="dl-map-tiles" aria-hidden="true">
            {backLayer && renderTileLayer(backLayer.tiles, backLayer.z, 'back')}
            {renderTileLayer(tiles, tileZoom, 'base')}
            {renderTileLayer(labelTiles, labelZoom, 'label')}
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
            © OpenStreetMap · CARTO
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
