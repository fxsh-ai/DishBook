import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startInstallTracking } from '../lib/installPrompt';
import { InstallPrompt } from '../components/display/InstallPrompt';

type NavOverrides = {
  userAgent?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  webdriver?: boolean;
};

const originalUserAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
const originalTouchPoints = Object.getOwnPropertyDescriptor(navigator, 'maxTouchPoints');
const originalStandalone = Object.getOwnPropertyDescriptor(navigator, 'standalone');
const originalWebdriver = Object.getOwnPropertyDescriptor(navigator, 'webdriver');
const originalMatchMedia = window.matchMedia;

function setNavigator(overrides: NavOverrides) {
  if ('userAgent' in overrides) {
    Object.defineProperty(navigator, 'userAgent', { value: overrides.userAgent, configurable: true });
  }
  if ('maxTouchPoints' in overrides) {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: overrides.maxTouchPoints, configurable: true });
  }
  if ('standalone' in overrides) {
    Object.defineProperty(navigator, 'standalone', { value: overrides.standalone, configurable: true });
  }
  if ('webdriver' in overrides) {
    Object.defineProperty(navigator, 'webdriver', { value: overrides.webdriver, configurable: true });
  }
}

function setDisplayModeStandalone(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === '(display-mode: standalone)' ? matches : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function restoreDescriptor(key: string, descriptor: PropertyDescriptor | undefined) {
  if (descriptor) {
    Object.defineProperty(navigator, key, descriptor);
  } else {
    delete (navigator as unknown as Record<string, unknown>)[key];
  }
}

describe('InstallPrompt', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setDisplayModeStandalone(false);
    setNavigator({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      maxTouchPoints: 0,
      standalone: false,
      webdriver: false,
    });
  });

  afterEach(() => {
    restoreDescriptor('userAgent', originalUserAgent);
    restoreDescriptor('maxTouchPoints', originalTouchPoints);
    restoreDescriptor('standalone', originalStandalone);
    restoreDescriptor('webdriver', originalWebdriver);
    window.matchMedia = originalMatchMedia;
  });

  it('stays hidden on desktop browsers with no native install prompt', () => {
    render(<InstallPrompt appName="Dishbook" />);
    expect(screen.queryByRole('region', { name: 'Add Dishbook to your home screen' })).not.toBeInTheDocument();
  });

  it('shows the iPhone banner, opens Add to Home Screen steps, and reappears on the next visit', async () => {
    const user = userEvent.setup();
    setNavigator({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      maxTouchPoints: 5,
    });

    const { unmount } = render(<InstallPrompt appName="Dishbook" />);
    expect(screen.getByRole('region', { name: 'Add Dishbook to your home screen' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'How' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Add Dishbook to your home screen')).toBeInTheDocument();
    expect(screen.getByText('Tap View More, then tap Add to Home Screen.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Add Dishbook to your home screen' })).not.toBeInTheDocument();
    });

    // Shows again on the next visit until installed as a standalone app.
    unmount();
    render(<InstallPrompt appName="Dishbook" />);
    expect(screen.getByRole('region', { name: 'Add Dishbook to your home screen' })).toBeInTheDocument();
  });

  it('stays hidden when already installed in standalone mode or under webdriver', () => {
    setNavigator({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      standalone: true,
    });
    const { rerender } = render(<InstallPrompt appName="Dishbook" />);
    expect(screen.queryByRole('region', { name: 'Add Dishbook to your home screen' })).not.toBeInTheDocument();

    setNavigator({ standalone: false });
    setDisplayModeStandalone(true);
    rerender(<InstallPrompt appName="Dishbook" />);
    expect(screen.queryByRole('region', { name: 'Add Dishbook to your home screen' })).not.toBeInTheDocument();

    setDisplayModeStandalone(false);
    setNavigator({ webdriver: true });
    rerender(<InstallPrompt appName="Dishbook" />);
    expect(screen.queryByRole('region', { name: 'Add Dishbook to your home screen' })).not.toBeInTheDocument();
  });

  it('hides for the current visit when dismissed', async () => {
    const user = userEvent.setup();
    setNavigator({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
    });

    render(<InstallPrompt appName="Dishbook" />);
    await user.click(screen.getByRole('button', { name: 'Dismiss install banner' }));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Add Dishbook to your home screen' })).not.toBeInTheDocument();
    });
  });

  it('shows Install and invokes prompt() when beforeinstallprompt fires', async () => {
    const user = userEvent.setup();
    const stop = startInstallTracking();
    const promptSpy = vi.fn().mockResolvedValue(undefined);
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: promptSpy,
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    });

    try {
      render(<InstallPrompt appName="Dishbook" />);
      expect(screen.queryByRole('region', { name: 'Add Dishbook to your home screen' })).not.toBeInTheDocument();

      act(() => {
        window.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(true);
      expect(screen.getByRole('button', { name: 'Install' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Install' }));
      expect(promptSpy).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(screen.queryByRole('region', { name: 'Add Dishbook to your home screen' })).not.toBeInTheDocument();
      });
    } finally {
      stop();
    }
  });
});
