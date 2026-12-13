/**
 * DeviceFrame: a phone outline for showcasing a screen on a landing page. Pure CSS: bezel,
 * island, side buttons. Children render as the screen at a 390 x 844 aspect; size it with
 * the --device-width custom property (default 300px).
 */
import type { CSSProperties, ReactNode } from 'react';

export interface DeviceFrameProps {
  children: ReactNode;
  /** Describes the screen for screen readers, e.g. "App home screen". */
  label: string;
  /** Rendered width of the device, any CSS length. */
  width?: string;
  className?: string;
}

export function DeviceFrame({ children, label, width, className = '' }: DeviceFrameProps) {
  const style = width ? ({ '--device-width': width } as CSSProperties) : undefined;
  return (
    <figure className={`device-frame ${className}`.trim()} style={style} aria-label={label}>
      <span className="device-frame-key device-frame-key--action" aria-hidden="true" />
      <span className="device-frame-key device-frame-key--up" aria-hidden="true" />
      <span className="device-frame-key device-frame-key--down" aria-hidden="true" />
      <span className="device-frame-key device-frame-key--side" aria-hidden="true" />
      <div className="device-frame-screen">
        {children}
        <span className="device-frame-island" aria-hidden="true" />
      </div>
    </figure>
  );
}
