/**
 * BlurCrossfade.tsx: swaps content through a soft blur while the box springs to the new height.
 *
 * The outgoing layer pops out of flow (AnimatePresence popLayout) so the box measures only the
 * incoming content. Blur and opacity run on the layers (effects, no bounce); height runs on the box
 * (spatial). Never wrap GlassCard in it: a filtered or fading ancestor isolates the glass backdrop.
 * Reduced motion: plain crossfade, height snaps.
 */
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { easeOut, instant, springs, useReducedMotionSetting } from '../../animations/motion';

export interface BlurCrossfadeProps {
  /** Changing this key swaps the content. */
  swapKey: string | number;
  children: ReactNode;
  className?: string;
}

const CROSSFADE_DURATION_MS = 300;
const BLUR = 'blur(6px)';
const MS_PER_SECOND = 1000;
const fade: Transition = { duration: CROSSFADE_DURATION_MS / MS_PER_SECOND, ease: easeOut };

export function BlurCrossfade({ swapKey, children, className }: BlurCrossfadeProps) {
  const reduce = useReducedMotionSetting();
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | 'auto'>('auto');

  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (!inner) return;
    const measure = () => setHeight(inner.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  const hidden = reduce ? { opacity: 0 } : { opacity: 0, filter: BLUR };
  // A settled blur(0px) would still make the layer a backdrop root, so the filter is dropped at rest.
  const shown = reduce ? { opacity: 1 } : { opacity: 1, filter: 'blur(0px)', transitionEnd: { filter: 'none' } };

  return (
    <motion.div
      className={`kit-blur-crossfade ${className ?? ''}`.trim()}
      initial={false}
      animate={{ height }}
      transition={reduce ? instant : springs.default}
    >
      <div ref={innerRef} className="kit-blur-crossfade__inner">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.div key={swapKey} className="kit-blur-crossfade__layer" initial={hidden} animate={shown} exit={hidden} transition={fade}>
            {children}
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
