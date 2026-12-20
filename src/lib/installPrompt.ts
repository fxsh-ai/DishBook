/**
 * Tracks whether Dishbook can be installed to the home screen and how.
 * Chrome and Android fire `beforeinstallprompt` (often before React mounts), so it is captured at startup.
 * iOS Safari has no install API; the prompt shows Add to Home Screen steps instead.
 */

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const INSTALL_PLATFORM = {
  native: 'native',
  ios: 'ios',
  none: 'none',
} as const;

export type InstallPlatform = (typeof INSTALL_PLATFORM)[keyof typeof INSTALL_PLATFORM];

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return true;
  const iosStandalone = Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  const mediaStandalone =
    typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  return iosStandalone || mediaStandalone;
}

export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  // iPadOS reports a Mac user agent; touch points tell them apart.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function installPlatform(): InstallPlatform {
  // Automated browsers never see the prompt, so it cannot cover the page under test.
  if (isStandalone() || (typeof navigator !== 'undefined' && navigator.webdriver)) {
    return INSTALL_PLATFORM.none;
  }
  if (deferred) return INSTALL_PLATFORM.native;
  return isIos() ? INSTALL_PLATFORM.ios : INSTALL_PLATFORM.none;
}

export function subscribeInstall(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Opens the browser's native install dialog. Resolves true when the user accepted. */
export async function promptInstall(): Promise<boolean> {
  const event = deferred;
  if (!event) return false;
  deferred = null;
  await event.prompt();
  const { outcome } = await event.userChoice;
  notify();
  return outcome === 'accepted';
}

/** Captures browser install events for the lifetime of the page. Returns a teardown callback. */
export function startInstallTracking(): () => void {
  const onBeforeInstall = (event: Event) => {
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    notify();
  };
  const onAppInstalled = () => {
    deferred = null;
    notify();
  };
  window.addEventListener('beforeinstallprompt', onBeforeInstall);
  window.addEventListener('appinstalled', onAppInstalled);
  return () => {
    window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    window.removeEventListener('appinstalled', onAppInstalled);
  };
}
