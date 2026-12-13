/**
 * togglePhysics.ts — Fluid tail lag & boundary squeeze physics for SegmentedToggle.
 * Features:
 * - Viscous trailing lag with active relaxation when motion slows/pauses.
 * - Strict boundary clamping with edge stretching and progressive linear spring squish.
 * - Dynamic wall intensity for progressive glow brightening against borders.
 * - Tactile hold expansion (grows when held, smoothly relaxes).
 * - Vertical wall pressing physics (up/down) with subtle deflection & squish.
 */

export interface SegmentThumbBounds {
  minProg: number;
  maxProg: number;
  leftPercent: number;
  rightPercent: number;
  stretchRatio: number;
  overscrollLeft: number;
  overscrollRight: number;
}

export const BORDER_CONTACT = {
  NONE: 'none',
  LEFT: 'left',
  RIGHT: 'right',
  TOP: 'top',
  BOTTOM: 'bottom',
} as const;
export type BorderContact = (typeof BORDER_CONTACT)[keyof typeof BORDER_CONTACT];

export const MOTION_DIRECTION = {
  IDLE: 'idle',
  LEFT: 'left',
  RIGHT: 'right',
} as const;
export type MotionDirection = (typeof MOTION_DIRECTION)[keyof typeof MOTION_DIRECTION];

export interface VerticalWallResult {
  translateY: number;
  scaleX: number;
  scaleY: number;
  borderContact: BorderContact;
}

export const MAX_VERTICAL_TRANSLATE_PX = 3.0; // Max 3px movement into vertical wall
export const VERTICAL_DEADBAND_PX = 8; // Deadband to ignore slight vertical jitter during horizontal drag
export const VERTICAL_RESISTANCE_DIVISOR = 120; // Requires much more movement (~120px+) for vertical deflection
export const VERTICAL_SQUISH_SCALE_Y = 0.05;
export const VERTICAL_SQUISH_SCALE_X = 0.04;
export const WALL_COMPRESSION_EXPONENT = 2.2;
/** Largest share of one segment the bubble gives up when held against a wall. */
export const WALL_SPAN_SQUASH = 0.22;
export const WALL_SCALE_Y_EXPANSION = 0.15;
export const IN_FLIGHT_THINNING_FACTOR = 0.10;

/**
 * Calculates vertical wall pressing physics:
 * Requires much more movement, produces subtle capped deflection (capped at ±3px) and gentle squish.
 */
export function calculateVerticalWallPhysics(verticalDeltaY: number): VerticalWallResult {
  const absY = Math.abs(verticalDeltaY);
  if (absY <= VERTICAL_DEADBAND_PX) {
    return {
      translateY: 0,
      scaleX: 1,
      scaleY: 1,
      borderContact: 'none',
    };
  }

  const excessY = absY - VERTICAL_DEADBAND_PX;
  const sign = verticalDeltaY < 0 ? -1 : 1;
  const factor = 1.0 - Math.exp(-excessY / VERTICAL_RESISTANCE_DIVISOR);

  const translateY = sign * MAX_VERTICAL_TRANSLATE_PX * factor;
  const scaleY = 1.0 - VERTICAL_SQUISH_SCALE_Y * factor;
  const scaleX = 1.0 + VERTICAL_SQUISH_SCALE_X * factor;

  let borderContact: BorderContact = 'none';
  if (excessY > 35) {
    borderContact = verticalDeltaY < 0 ? 'top' : 'bottom';
  }

  return {
    translateY,
    scaleX,
    scaleY,
    borderContact,
  };
}

/**
 * Computes fluid bubble bounds with tail lag and edge stretch physics.
 * The bubble allows slight elastic stretching from the edges while holding boundaries firmly.
 */
export function calculateSegmentThumbBounds(
  headProgress: number,
  tailProgress: number,
  count: number,
  _itemWidth: number,
  isDragging: boolean
): SegmentThumbBounds {
  if (count <= 0) {
    return {
      minProg: 0,
      maxProg: 0,
      leftPercent: 0,
      rightPercent: 100,
      stretchRatio: 1,
      overscrollLeft: 0,
      overscrollRight: 0,
    };
  }

  const pillWidthPercent = 100 / count;

  if (!isDragging) {
    const clamped = Math.max(0, Math.min(count - 1, headProgress));
    return {
      minProg: clamped,
      maxProg: clamped,
      leftPercent: clamped * pillWidthPercent,
      rightPercent: 100 - (clamped + 1) * pillWidthPercent,
      stretchRatio: 1,
      overscrollLeft: 0,
      overscrollRight: 0,
    };
  }

  // Calculate raw overscroll past physical borders
  const rawMin = Math.min(headProgress, tailProgress);
  const rawMax = Math.max(headProgress, tailProgress);
  const overscrollLeft = Math.max(0, -rawMin);
  const overscrollRight = Math.max(0, rawMax - (count - 1));

  // Clamped bounds for position
  const clampedMin = Math.max(0, Math.min(count - 1, rawMin));
  const clampedMax = Math.max(0, Math.min(count - 1, rawMax));

  let spanMin: number;
  let spanMax: number;
  let stretchRatio = 1.0;

  if (overscrollLeft > 0) {
    // When pushing against left wall, pin to left boundary (no stretching into next tabs)
    spanMin = 0;
    spanMax = 0;
  } else if (overscrollRight > 0) {
    // When pushing against right wall, pin to right boundary (no stretching into previous tabs)
    spanMin = count - 1;
    spanMax = count - 1;
  } else {
    // In-flight motion between items: smooth elastic tail stretch
    const rawSpan = clampedMax - clampedMin;
    const MAX_STRETCH_SPAN = 0.42;
    const smoothSpan = MAX_STRETCH_SPAN * Math.tanh(rawSpan / MAX_STRETCH_SPAN);
    stretchRatio = 1.0 + smoothSpan;
    const midpoint = (clampedMin + clampedMax) / 2;
    spanMin = Math.max(0, midpoint - smoothSpan / 2);
    spanMax = Math.min(count - 1, midpoint + smoothSpan / 2);
  }

  // Holding against a wall squashes the bubble toward that wall: its far edge eases in,
  // so the wall is felt through the shape (no color change), and it never passes the edge.
  const overscroll = Math.max(overscrollLeft, overscrollRight);
  const squash = overscroll > 0 ? WALL_SPAN_SQUASH * (1 - Math.exp(-overscroll * WALL_COMPRESSION_EXPONENT)) : 0;
  const leftPercent = (spanMin + (overscrollRight > 0 ? squash : 0)) * pillWidthPercent;
  const rightPercent = 100 - (spanMax + 1 - (overscrollLeft > 0 ? squash : 0)) * pillWidthPercent;

  return {
    minProg: clampedMin,
    maxProg: clampedMax,
    leftPercent,
    rightPercent,
    stretchRatio,
    overscrollLeft,
    overscrollRight,
  };
}

export const HOLD_SCALE_GROWTH = 1.06; // 6% tactile expansion when held

/**
 * Calculates volume-conserving scale deformation with linear spring squish against walls:
 * Spring force F = -kx means displacement produces progressive stiffness (squishes less easily as pushed further).
 */
export function calculateSqueezeScale(
  stretchRatio: number,
  isPressed: boolean,
  overscrollLeft: number,
  overscrollRight: number,
  verticalDeltaY: number = 0
): { scaleX: number; scaleY: number; translateY: number; verticalContact: BorderContact; wallIntensity: number } {
  const overscroll = Math.max(overscrollLeft, overscrollRight);

  // Progressive spring compression against wall: compresses narrower as pushed further
  const MAX_WALL_COMPRESSION = 0.35;
  const wallCompression = overscroll > 0 ? MAX_WALL_COMPRESSION * (1 - Math.exp(-overscroll * WALL_COMPRESSION_EXPONENT)) : 0;
  const wallIntensity = Math.min(1.0, overscroll * 2.0);

  // When compressing against wall, scaleX squishes inward (< 1.0)
  const wallScaleX = 1.0 - wallCompression;
  const wallScaleY = 1.0 + wallCompression * WALL_SCALE_Y_EXPANSION;

  // Tactile growth when held/pressed is continuous throughout hold and wall contact
  const pressGrowth = isPressed ? HOLD_SCALE_GROWTH : 1.0;

  // In-flight volume conservation (thinning vertically when stretching horizontally)
  const inFlightThinning = Math.max(0.90, 1.0 - (stretchRatio - 1.0) * IN_FLIGHT_THINNING_FACTOR);

  // Vertical wall pressing physics
  const vertPhysics = calculateVerticalWallPhysics(verticalDeltaY);

  const scaleX = pressGrowth * wallScaleX * vertPhysics.scaleX;
  const scaleY = pressGrowth * (overscroll > 0.005 ? wallScaleY : inFlightThinning) * vertPhysics.scaleY;

  return {
    scaleX,
    scaleY,
    translateY: vertPhysics.translateY,
    verticalContact: vertPhysics.borderContact,
    wallIntensity,
  };
}
