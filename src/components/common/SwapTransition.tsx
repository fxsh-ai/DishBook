/**
 * SwapTransition.tsx: glass-safe fade-in for content that swaps in place.
 *
 * Give the region a `swapKey` (a step, filter value or branch). When the key changes the layer remounts
 * and useLayerFade fades its blocks in, choosing each fading element so backdrop blur holds on every
 * frame. There is no outgoing layer and no height tween: wrap it in a useAnimatedHeight frame when the
 * height changes. Use BlurCrossfade instead when the content holds no glass and needs a real crossfade.
 */

import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useLayerFade } from '../../hooks/useLayerFade';

export interface SwapTransitionProps {
  /** Identity of the current content. Any change fades the new content in. */
  swapKey: string | number;
  children: ReactNode;
  /** Called synchronously on a swap, before the new content renders (for example to reset scroll). */
  onBeforeSwap?: () => void;
  className?: string;
  style?: CSSProperties;
}

export function SwapTransition({ swapKey, children, onBeforeSwap, className = '', style }: SwapTransitionProps) {
  const [currentKey, setCurrentKey] = useState<string | number>(swapKey);

  if (!Object.is(swapKey, currentKey)) {
    onBeforeSwap?.();
    setCurrentKey(swapKey);
  }

  const incomingRef = useRef<HTMLDivElement>(null);
  useLayerFade(incomingRef, currentKey, 'in');

  return (
    <div className={`tab-crossfade-container ${className}`.trim()} style={style} data-swap-layers={1}>
      <div
        ref={incomingRef}
        key={`swap-incoming-${String(currentKey)}`}
        data-testid="swap-layer-incoming"
        data-swap-key={currentKey}
        className="tab-crossfade-layer tab-crossfade-incoming"
        style={{ gridArea: '1 / 1 / 2 / 2' }}
      >
        {children}
      </div>
    </div>
  );
}
