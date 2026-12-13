import type { MouseEvent, ReactNode } from 'react';
import { Switch as BaseSwitch } from '@base-ui/react/switch';

export interface SwitchProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  /** Visible label; the row becomes the label so tapping the text toggles too. */
  children?: ReactNode;
  /** Required when there is no visible label. */
  'aria-label'?: string;
  disabled?: boolean;
  name?: string;
  id?: string;
  className?: string;
}

/** Stops the click so toggling inside a pressable list row never presses the row (UI-PRESS-3). */
const stopRowPress = (e: MouseEvent) => e.stopPropagation();

/** On/off switch. The thumb squishes toward its travel direction while held, then springs across. */
export function Switch({ children, className = '', 'aria-label': ariaLabel, ...props }: SwitchProps) {
  const control = (
    <BaseSwitch.Root {...props} aria-label={ariaLabel} onClick={stopRowPress} className={`kit-switch ${children ? '' : className}`.trim()}>
      <BaseSwitch.Thumb className="kit-switch-thumb" />
    </BaseSwitch.Root>
  );
  if (!children) return control;
  return (
    // The label forwards its click to the switch; stopRowPress keeps it from also pressing a parent row.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <label className={`kit-switch-row ${className}`.trim()} onClick={stopRowPress}>
      <span>{children}</span>
      {control}
    </label>
  );
}
