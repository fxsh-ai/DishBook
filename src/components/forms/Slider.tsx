import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { Slider as BaseSlider } from '@base-ui/react/slider';
import { animate, motion, useMotionValue, useMotionValueEvent, useTransform } from 'motion/react';
import { spatial, useReducedMotionSetting } from '../../animations/motion';
import { rubberBand } from '../gestures/gesturePhysics';

export interface SliderProps {
  value?: number;
  defaultValue?: number;
  onValueChange?: (value: number) => void;
  /** Fires once on release, for expensive work such as saving. */
  onValueCommitted?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Step for Page Up/Down and Shift+arrow. */
  largeStep?: number;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  name?: string;
  disabled?: boolean;
  className?: string;
}

/** Furthest the track stretches past an end, in px. */
const MAX_STRETCH = 18;
/** How stiffly the track resists: lower pulls out more slowly. */
const RESISTANCE = 0.55;

/**
 * Range slider. Dragging past either end stretches the track toward the pointer with resistance, and
 * release springs it back with a little overshoot. Keyboard input steps normally. Reduced motion keeps
 * the plain clamp.
 */
export function Slider({
  className = '',
  onValueChange,
  onValueCommitted,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  ...props
}: SliderProps) {
  const reduce = useReducedMotionSetting();
  const controlRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const springBack = useRef<ReturnType<typeof animate> | null>(null);
  /** Signed stretch in px: negative past the start, positive past the end. */
  const stretch = useMotionValue(0);
  const width = useRef(1);
  const scaleX = useTransform(stretch, (s) => 1 + Math.abs(s) / width.current);
  const originX = useTransform(stretch, (s) => (s < 0 ? 1 : 0));

  useMotionValueEvent(stretch, 'change', (s) => {
    if (thumbRef.current) thumbRef.current.style.transform = s === 0 ? '' : `translateX(${s}px)`;
  });

  // A drag in progress when the slider unmounts still owns window listeners.
  useEffect(() => () => {
    cleanupRef.current?.();
    springBack.current?.stop();
  }, []);

  const startDrag = (down: ReactPointerEvent) => {
    const control = controlRef.current;
    if (reduce || props.disabled || !control || down.button !== 0 || cleanupRef.current) return;
    springBack.current?.stop();
    const id = down.pointerId;
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      const rect = control.getBoundingClientRect();
      width.current = Math.max(rect.width, 1);
      if (e.clientX < rect.left) stretch.set(rubberBand(e.clientX - rect.left, MAX_STRETCH, RESISTANCE));
      else if (e.clientX > rect.right) stretch.set(rubberBand(e.clientX - rect.right, MAX_STRETCH, RESISTANCE));
      else stretch.set(0);
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      cleanupRef.current?.();
      springBack.current = animate(stretch, 0, spatial.snappy);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    cleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      cleanupRef.current = null;
    };
  };

  return (
    <BaseSlider.Root
      {...props}
      thumbAlignment="edge"
      onValueChange={(v) => onValueChange?.(v as number)}
      onValueCommitted={(v) => onValueCommitted?.(v as number)}
      className={`kit-eslider ${className}`.trim()}
    >
      <BaseSlider.Control ref={controlRef} className="kit-eslider-control" data-testid="slider-control" onPointerDown={startDrag}>
        <motion.div className="kit-eslider-stretch" style={{ scaleX, originX }}>
          <BaseSlider.Track className="kit-eslider-track">
            <BaseSlider.Indicator className="kit-eslider-indicator" />
          </BaseSlider.Track>
        </motion.div>
        <BaseSlider.Thumb ref={thumbRef} className="kit-eslider-thumb" aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} />
      </BaseSlider.Control>
    </BaseSlider.Root>
  );
}
