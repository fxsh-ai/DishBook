/**
 * pageTransitionTokens.test.ts
 *
 * Unit tests for page/surface transition timings and motion tokens.
 */

import { describe, it, expect } from 'vitest';
import {
  TRANSITION_TIMINGS,
  TRANSITION_MOTION,
} from '../../animations/pageTransitionTokens';
import { SPRING_CONFIGS } from '../../lib/animationConfig';

describe('Transition Motion Tokens', () => {
  it('enforces compact travel distances (6-16px desktop, 6-12px mobile)', () => {
    expect(TRANSITION_MOTION.ENTRANCE.DISTANCE_PX).toBeGreaterThanOrEqual(6);
    expect(TRANSITION_MOTION.ENTRANCE.DISTANCE_PX).toBeLessThanOrEqual(16);
    expect(TRANSITION_MOTION.ENTRANCE.DISTANCE_PX_MOBILE).toBeGreaterThanOrEqual(6);
    expect(TRANSITION_MOTION.ENTRANCE.DISTANCE_PX_MOBILE).toBeLessThanOrEqual(12);
    expect(TRANSITION_MOTION.ENTRANCE.OVERSHOOT_PX).toBe(0);
  });

  it('enforces spring deceleration physics (tension 300, friction 26)', () => {
    expect(TRANSITION_TIMINGS.SPRING_STIFFNESS).toBe(300);
    expect(TRANSITION_TIMINGS.SPRING_DAMPING).toBe(26);
    expect(SPRING_CONFIGS.ENTRANCE).toEqual({
      stiffness: 300,
      damping: 26,
      mass: 1,
    });
  });

  it('enforces initial travel transforms matching compact motion distances (UI-ENTER-3)', () => {
    expect(TRANSITION_TIMINGS.TRANSFORMS.PAGE_ENTER_INITIAL).toBe('translate3d(0, 10px, 0)');
    expect(TRANSITION_TIMINGS.TRANSFORMS.PAGE_ENTER_MOBILE_INITIAL).toBe('translate3d(0, 10px, 0)');
    expect(TRANSITION_TIMINGS.TRANSFORMS.POPUP_ENTER_INITIAL).toBe('scale(0.97) translate3d(0, 24px, 0)');
    expect(TRANSITION_TIMINGS.TRANSFORMS.POPUP_ENTER_MOBILE_INITIAL).toBe('scale(0.97) translate3d(0, 24px, 0)');
  });
});
