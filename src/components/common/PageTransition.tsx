/**
 * PageTransition.tsx — Shared sequential page-switch host (UI-ENTER-4, UI-ENTER-3, UI-BLUR-5).
 *
 * Coordinates zero-overlap hand-offs between screens:
 * 1. Outgoing screen fades opacity 1 -> 0 over 120ms (80ms reduced) with zero lift or scale.
 * 2. Incoming screen stays held invisible (data-page-switch-holding) until outgoing reaches 0.
 * 3. Outgoing hides/unmounts and incoming runs its UI-ENTER-3 group entrance (or blur-safe surface fade).
 */

import React, { useLayoutEffect, useRef, useState } from 'react';
import { tagPageFadeSurfaces } from '../../animations/pageFadePartition';
import {
  PAGE_LAYER_ANIM_CLASS,
  PAGE_LAYER_CONTEXT,
  PAGE_SWITCH_HOLDING_ATTR,
  PAGE_SWITCH_PHASE,
  PageSwitchLayerContext,
  mergePageSwitchLayer,
  resolveMultiPageLayerRole,
  resolveOutletLayers,
  syncPageOutletCache,
  usePageSwitchLayer,
  useSequentialPageSwitch,
  type PageSwitchPhase,
} from '../../animations/pageSwitchCore';

export interface PageTransitionProps {
  activePage: string;
  children: React.ReactNode;
  animateInitial?: boolean;
  isReduced?: boolean;
  /** Scales the exit and settle timings, e.g. 0.85 for a lighter motion tier. Defaults to 1. */
  durationScale?: number;
  resetScroll?: boolean;
  className?: string;
  layerClassName?: string;
  style?: React.CSSProperties;
  onPhaseChange?: (phase: PageSwitchPhase, visibleKey: string) => void;
}

const CONTAINER_BASE_STYLE: React.CSSProperties = {
  position: 'relative',
  width: '100%',
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  alignItems: 'start',
};

function childPageKey(child: React.ReactElement): string {
  const dataPage = (child.props as Record<string, unknown>)['data-page'];
  if (typeof dataPage === 'string' && dataPage.length > 0) return dataPage;
  return child.key !== null ? String(child.key).replace(/^\.\$/, '') : '';
}

function isMultiPageStack(elements: React.ReactElement[]): boolean {
  if (elements.length > 1) return true;
  if (elements.length !== 1) return false;
  return typeof (elements[0]?.props as Record<string, unknown> | undefined)?.['data-page'] === 'string';
}

export function PageTransition({
  activePage,
  children,
  animateInitial = true,
  isReduced = false,
  durationScale = 1,
  resetScroll = false,
  className = '',
  layerClassName = '',
  style,
  onPhaseChange,
}: PageTransitionProps) {
  const parentLayerState = usePageSwitchLayer();
  const containerRef = useRef<HTMLDivElement>(null);
  const outgoingRef = useRef<HTMLDivElement>(null);

  const { phase, visibleKey, outgoingKey, targetKey } = useSequentialPageSwitch(
    activePage,
    () => outgoingRef.current,
    { animateInitial, isReduced, durationScale },
  );

  const elements = React.Children.toArray(children).filter(React.isValidElement);
  const multiPage = isMultiPageStack(elements);
  const [cachedOutlets, setCachedOutlets] = useState<Record<string, React.ReactNode>>(() => ({
    [activePage]: children,
  }));

  const cachedKeys = Object.keys(cachedOutlets);
  const needsPrune = phase !== PAGE_SWITCH_PHASE.EXITING && (cachedKeys.length !== 1 || cachedKeys[0] !== visibleKey);
  if (!multiPage && (cachedOutlets[activePage] !== children || needsPrune)) {
    setCachedOutlets((prev) => syncPageOutletCache(prev, activePage, children, phase, visibleKey, outgoingKey));
  }

  // Fire pre-paint so gesture hosts (e.g. useSwipeBack) clear their off-screen transform before the first frame of the new route.
  useLayoutEffect(() => {
    onPhaseChange?.(phase, visibleKey);
  }, [onPhaseChange, phase, visibleKey]);

  const prevVisibleRef = useRef(visibleKey);
  useLayoutEffect(() => {
    if (resetScroll && phase !== PAGE_SWITCH_PHASE.EXITING && prevVisibleRef.current !== visibleKey) {
      if (typeof window !== 'undefined' && window.scrollY > 0) window.scrollTo(0, 0);
    }
    if (phase !== PAGE_SWITCH_PHASE.EXITING) prevVisibleRef.current = visibleKey;
  }, [phase, visibleKey, resetScroll]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || phase !== PAGE_SWITCH_PHASE.ENTERING) return undefined;
    const enteringLayer = Array.from(container.children).find(
      (child) => child.getAttribute('data-page-layer') === visibleKey,
    ) as HTMLElement | undefined;
    if (!enteringLayer || enteringLayer.querySelector('[data-page-entrance-active="true"]')) return undefined;
    tagPageFadeSurfaces(enteringLayer);
    if (enteringLayer.querySelector('[data-page-fade]') || typeof MutationObserver === 'undefined') return undefined;
    // Only watch an initially empty layer (e.g. Suspense/lazy mount) until its first paintable surfaces arrive;
    // re-tagging after content is already fading would strip data-page-fade from wrappers and restart sibling fades.
    const observer = new MutationObserver(() => {
      tagPageFadeSurfaces(enteringLayer);
      if (enteringLayer.querySelector('[data-page-fade]')) observer.disconnect();
    });
    observer.observe(enteringLayer, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [visibleKey, phase]);

  const layers = multiPage
    ? elements.map((child) => {
        const pageKey = childPageKey(child);
        return {
          pageKey,
          node: child as React.ReactNode,
          role: resolveMultiPageLayerRole(pageKey, phase, visibleKey, outgoingKey, targetKey),
        };
      })
    : resolveOutletLayers({ activePage, outlet: children, phase, visibleKey, outgoingKey, targetKey, cachedOutlets });

  const layerPrefix = layerClassName ? `${layerClassName} ` : '';

  return (
    <div
      ref={containerRef}
      data-testid="page-transition-container"
      className={`page-transition-container ${className}`.trim()}
      style={{ ...CONTAINER_BASE_STYLE, ...style }}
    >
      {layers.map(({ pageKey, node, role }) => {
        const isCurrent = role === 'entering' || role === 'idle';
        const isInactiveVisible = role === 'exiting' || role === 'holding';
        const layerStyle: React.CSSProperties = {
          width: '100%',
          gridColumn: '1 / -1',
          gridRow: '1 / -1',
          display: role === 'exited' ? 'none' : 'block',
          willChange: 'auto',
          ...(role === 'holding' ? { visibility: 'hidden', pointerEvents: 'none' } : {}),
          ...(role === 'idle' ? { transform: 'none' } : {}),
        };

        return (
          <div
            key={`page-layer-${pageKey}`}
            ref={role === 'exiting' ? outgoingRef : undefined}
            data-page-layer={pageKey}
            data-testid={`page-layer-${pageKey}`}
            {...(role === 'holding' ? { [PAGE_SWITCH_HOLDING_ATTR]: 'true' } : {})}
            className={`${layerPrefix}page-transition-layer ${PAGE_LAYER_ANIM_CLASS[role]}`}
            style={layerStyle}
            aria-hidden={isCurrent ? undefined : true}
            {...(isInactiveVisible ? { inert: true } : {})}
          >
            <PageSwitchLayerContext.Provider value={mergePageSwitchLayer(parentLayerState, PAGE_LAYER_CONTEXT[role])}>
              {node}
            </PageSwitchLayerContext.Provider>
          </div>
        );
      })}
    </div>
  );
}

export default PageTransition;
