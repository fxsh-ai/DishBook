/**
 * Small banner prompting mobile browser visitors to add Dishbook to their home screen until it runs as an app.
 * Dismissing hides it until tomorrow; "How" opens iOS Safari Add to Home Screen steps, and "Install" opens
 * the native prompt on browsers that support `beforeinstallprompt`.
 */

import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { AnimatePresence } from 'motion/react';
import { Button } from '../components/common/Button';
import { CloseButton } from '../components/common/CloseButton';
import { GlassCard } from '../components/common/GlassCard';
import { Presence } from '../components/common/Presence';
import { Drawer } from '../components/overlays/Drawer';
import { DeviceMobile, DotsThree, Plus, UploadSimple } from '../icons';
import { toISODate } from '../lib/dates';
import { INSTALL_PLATFORM, installPlatform, promptInstall, subscribeInstall } from '../lib/installPrompt';
import { useSheetSwipeDismiss } from './useSheetSwipeDismiss';

const DISMISS_KEY = 'db-install-dismissed';

/** Storage can throw in private mode; when it does, show the banner. */
function dismissedToday(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === toISODate(new Date());
  } catch (err) {
    console.warn('Install banner: could not read dismissal', err);
    return false;
  }
}

function rememberDismissal(): void {
  try {
    window.localStorage.setItem(DISMISS_KEY, toISODate(new Date()));
  } catch (err) {
    console.warn('Install banner: could not save dismissal', err);
  }
}

const IOS_STEPS = [
  {
    id: 'more',
    icon: DotsThree,
    text: 'Tap the More button next to the address bar or at the bottom of Safari.',
  },
  {
    id: 'share',
    icon: UploadSimple,
    text: "Tap Share. If you don't see it, tap More first.",
  },
  {
    id: 'add',
    icon: Plus,
    text: 'Scroll down and tap Add to Home Screen, then Add.',
  },
] as const;

export function InstallPrompt() {
  const platform = useSyncExternalStore(
    subscribeInstall,
    installPlatform,
    () => INSTALL_PLATFORM.none,
  );
  const [dismissed, setDismissed] = useState(dismissedToday);
  const [stepsOpen, setStepsOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const dismiss = useCallback(() => {
    rememberDismissal();
    setDismissed(true);
  }, []);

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

  useSheetSwipeDismiss(bodyRef, stepsOpen, closeSteps);

  const handleAction = () => {
    if (platform === INSTALL_PLATFORM.native) {
      void promptInstall();
      return;
    }
    setStepsOpen(true);
  };

  const visible = platform !== INSTALL_PLATFORM.none && !dismissed && !stepsOpen;

  return (
    <>
      <AnimatePresence initial={false}>
        {visible && (
          <Presence key="install-banner" kind="glass" expand collapse className="dl-install-sticky">
            <GlassCard
              className="dl-install-banner shape-band-control"
              padding="var(--space-1) var(--space-1) var(--space-1) var(--space-3)"
              role="region"
              aria-label="Add Dishbook to your home screen"
            >
              <DeviceMobile size={22} className="dl-install-icon" aria-hidden="true" />
              <span className="dl-install-title">Get the app</span>
              <Button type="button" variant="primary" size="sm" onClick={handleAction}>
                {platform === INSTALL_PLATFORM.native ? 'Install' : 'How'}
              </Button>
              <CloseButton ariaLabel="Not today" onClick={dismiss} />
            </GlassCard>
          </Presence>
        )}
      </AnimatePresence>

      <Drawer.Root open={stepsOpen} onOpenChange={handleOpenChange}>
        <Drawer.Content>
          <Drawer.Header action={<CloseButton onClick={closeSteps} ariaLabel="Close install steps" />}>
            <Drawer.Title>Add Dishbook to your home screen</Drawer.Title>
          </Drawer.Header>
          <Drawer.Body>
            <div ref={bodyRef} className="dl-install-sheet">
              <p className="dl-install-lead">
                Dishbook opens full screen like an app, one tap from your home screen.
              </p>
              <ol className="dl-install-steps">
                {IOS_STEPS.map((step, i) => (
                  <li key={step.id} className="dl-install-step">
                    <span className="dl-install-step-num" aria-hidden="true">
                      {i + 1}
                    </span>
                    <span className="dl-install-step-text">{step.text}</span>
                    <step.icon size={22} className="dl-install-step-icon" aria-hidden="true" />
                  </li>
                ))}
              </ol>
              <Button type="button" variant="secondary" size="lg" className="dl-install-done" onClick={closeSteps}>
                Got it
              </Button>
            </div>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Root>
    </>
  );
}
