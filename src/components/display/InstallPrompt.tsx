/**
 * Sticky home-screen install banner and iOS Safari Add to Home Screen steps sheet.
 * Shows on mobile browsers until the app runs in standalone mode; dismissing hides it for the current visit.
 */

import { useCallback, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, type PanInfo } from 'motion/react';
import { Button } from '../common/Button';
import { CloseButton } from '../common/CloseButton';
import { GlassCard } from '../common/GlassCard';
import { Presence } from '../common/Presence';
import { Drawer } from '../overlays/Drawer';
import { DeviceMobile, Plus, TextAlignLeft, UploadSimple } from '../../icons';
import {
  INSTALL_PLATFORM,
  installPlatform,
  promptInstall,
  subscribeInstall,
  type InstallPlatform,
} from '../../lib/installPrompt';

const SWIPE_DISMISS_DISTANCE = 40;
const SWIPE_DISMISS_VELOCITY = 300;

const IOS_INSTALL_STEPS = [
  {
    id: 'menu',
    icon: TextAlignLeft,
    text: "Tap the menu icon on the left of the address bar. If you don't see it, tap the address bar first.",
  },
  {
    id: 'share',
    icon: UploadSimple,
    text: 'Tap Share.',
  },
  {
    id: 'add',
    icon: Plus,
    text: 'Tap View More, then tap Add to Home Screen.',
  },
] as const;

export interface InstallPromptProps {
  /** Display name of the app, shown in the banner label and instructions sheet. */
  appName: string;
  /** Optional lead sentence shown above the iOS steps. */
  lead?: string;
  /** Keep the banner stuck below the top safe area while scrolling (default true). */
  sticky?: boolean;
  /** Override detected platform (useful for previews and tests). */
  forcePlatform?: InstallPlatform;
  className?: string;
}

export function InstallPrompt({
  appName,
  lead,
  sticky = true,
  forcePlatform,
  className = '',
}: InstallPromptProps) {
  const detected = useSyncExternalStore(
    subscribeInstall,
    installPlatform,
    () => INSTALL_PLATFORM.none,
  );
  const platform = forcePlatform ?? detected;
  const [dismissed, setDismissed] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);

  const dismiss = useCallback(() => {
    setDismissed(true);
  }, []);

  const onDragEnd = useCallback(
    (_: unknown, info: PanInfo) => {
      if (info.offset.y < -SWIPE_DISMISS_DISTANCE || info.velocity.y < -SWIPE_DISMISS_VELOCITY) {
        dismiss();
      }
    },
    [dismiss],
  );

  const closeSteps = useCallback(() => {
    setStepsOpen(false);
    dismiss();
  }, [dismiss]);

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        setStepsOpen(true);
      } else {
        closeSteps();
      }
    },
    [closeSteps],
  );

  const handleAction = () => {
    if (platform === INSTALL_PLATFORM.native) {
      void promptInstall();
      return;
    }
    setStepsOpen(true);
  };

  const visible = platform !== INSTALL_PLATFORM.none && !dismissed && !stepsOpen;
  const sheetLead =
    lead ?? `${appName} opens full screen like an app, one tap from your home screen.`;

  return (
    <>
      <AnimatePresence initial={false}>
        {visible && (
          <Presence
            key="install-banner"
            kind="glass"
            collapse
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.6, bottom: 0.1 }}
            onDragEnd={onDragEnd}
            className={`${sticky ? 'kit-install-sticky' : ''} ${className}`.trim()}
          >
            <GlassCard
              solid
              className="kit-install-banner shape-band-control"
              role="region"
              aria-label={`Add ${appName} to your home screen`}
            >
              <DeviceMobile size={22} className="kit-install-icon" aria-hidden="true" />
              <span className="kit-install-title">Get the app</span>
              <Button type="button" variant="primary" size="sm" onClick={handleAction}>
                {platform === INSTALL_PLATFORM.native ? 'Install' : 'How'}
              </Button>
              <CloseButton ariaLabel="Dismiss install banner" onClick={dismiss} />
            </GlassCard>
          </Presence>
        )}
      </AnimatePresence>

      <Drawer.Root open={stepsOpen} onOpenChange={handleOpenChange}>
        <Drawer.Content>
          <Drawer.Header action={<CloseButton onClick={closeSteps} ariaLabel="Close install steps" />}>
            <Drawer.Title>{`Add ${appName} to your home screen`}</Drawer.Title>
          </Drawer.Header>
          <Drawer.Body>
            <div className="kit-install-sheet">
              <p className="kit-install-lead">{sheetLead}</p>
              <ol className="kit-install-steps">
                {IOS_INSTALL_STEPS.map((step, i) => (
                  <li key={step.id} className="kit-install-step">
                    <span className="kit-install-step-num" aria-hidden="true">
                      {i + 1}
                    </span>
                    <span className="kit-install-step-text">{step.text}</span>
                    <step.icon size={22} className="kit-install-step-icon" aria-hidden="true" />
                  </li>
                ))}
              </ol>
              <Button type="button" variant="secondary" size="lg" className="kit-install-done" onClick={closeSteps}>
                Got it
              </Button>
            </div>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Root>
    </>
  );
}
