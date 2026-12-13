import type { Page } from '@playwright/test';
import { openView, viewNamed, type AppConfig, type AppTransition } from './appConfig';
import { captureAnimation, type Frame } from './visualAudit';

export const FRAME_MS = 16;
export const DURATION_MS = 900;
export const MOTION_SIZE = { width: 430, height: 932 };

/** Opens a transition's start view on the fake clock (paused later by captureAnimation) with the chosen backdrop. */
export async function startTransition(page: Page, app: AppConfig, transition: AppTransition, backdrop: 'checker' | 'flat'): Promise<void> {
  await page.clock.install();
  await openView(page, app, viewNamed(app, transition.from), { size: MOTION_SIZE, backdrop });
}

export function transitionNamed(app: AppConfig, name: string): AppTransition {
  const transition = app.transitions.find((t) => t.name === name);
  if (!transition) throw new Error(`${app.name}: no transition named "${name}"`);
  return transition;
}

/** Captures every frame of the transition. */
export function captureTransition(page: Page, app: AppConfig, transition: AppTransition): Promise<Frame[]> {
  return captureAnimation(page, app.scope, () => transition.trigger(page), { durationMs: transition.durationMs ?? DURATION_MS, stepMs: FRAME_MS });
}
