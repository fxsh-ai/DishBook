/**
 * Step sheet: one floating bottom sheet that walks through short steps. The card height springs to
 * fit each step while the old content blurs out and the new one blurs in, so the surface reads as
 * the same object changing shape. Swipe down or Escape dismisses, like Drawer.
 *
 * The caller owns the step state and renders only the current step:
 * <StepDrawer.Content step={step}>{step === 'start' ? <Start /> : <Confirm />}</StepDrawer.Content>
 */
import type { ReactNode } from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { BlurCrossfade } from '../motion/BlurCrossfade';

interface ContentProps {
  /** Key of the current step; changing it runs the resize and crossfade. */
  step: string;
  children: ReactNode;
}

function StepDrawerContent({ step, children }: ContentProps) {
  return (
    <Drawer.Portal>
      <Drawer.Backdrop className="ov-backdrop" data-sheet="" />
      <Drawer.Viewport className="ov-sheet-viewport">
        <Drawer.Popup className="ov-sheet ov-step-sheet squircle-lg">
          <div className="ov-sheet-header">
            <div className="ov-sheet-grabber" aria-hidden="true" />
          </div>
          <BlurCrossfade swapKey={step}><div className="ov-step">{children}</div></BlurCrossfade>
        </Drawer.Popup>
      </Drawer.Viewport>
    </Drawer.Portal>
  );
}

function StepDrawerTitle({ children }: { children: ReactNode }) {
  return <Drawer.Title className="ov-title">{children}</Drawer.Title>;
}
function StepDrawerDescription({ children }: { children: ReactNode }) {
  return <Drawer.Description className="ov-description">{children}</Drawer.Description>;
}

export const StepDrawer = {
  Root: Drawer.Root,
  Trigger: Drawer.Trigger,
  Close: Drawer.Close,
  Content: StepDrawerContent,
  Title: StepDrawerTitle,
  Description: StepDrawerDescription,
};
