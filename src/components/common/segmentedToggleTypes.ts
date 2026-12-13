/**
 * segmentedToggleTypes.ts — Type definitions for universal SegmentedToggle component.
 */

import type React from 'react';
import type { Icon } from '../../icons';
import { BORDER_CONTACT, MOTION_DIRECTION } from './togglePhysics';
import type { BorderContact, MotionDirection } from './togglePhysics';

export { BORDER_CONTACT, MOTION_DIRECTION };
export type { BorderContact, MotionDirection };

export interface ToggleOption<T extends string = string> {
  value: T;
  label: string;
  /** Phosphor icon component from `icons.ts` (auto-switches between regular and fill when selected) or custom node. */
  icon?: Icon | React.ReactNode;
  id?: string;
  ariaLabel?: string;
}

export interface SegmentedToggleProps<T extends string = string> {
  options: ToggleOption<T>[];
  value: T;
  onChange: (val: T) => void;
  variant?: 'default' | 'nav' | 'attached';
  isAttached?: boolean;
  className?: string;
  id?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  isContentHidden?: boolean;
  /** Icon above the label and taller options, for icon-led choices such as a source picker. */
  stacked?: boolean;
  /** Blocks taps, drags and keys; the control fades to read as inert. */
  disabled?: boolean;
}
