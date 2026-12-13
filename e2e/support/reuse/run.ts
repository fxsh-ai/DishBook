import type { Page } from '@playwright/test';
import type { AppConfig, ReuseAllowEntry } from '../appConfig';
import { collectFingerprints, type Fingerprint } from './fingerprint';
import { detectHeaders, runStructuralDetectors, type Finding } from './detectors';
import { detectHandBuiltToggles } from './interactions';

export interface ViewReport { fingerprints: Fingerprint[]; findings: Finding[] }

type CensusConfig = Pick<AppConfig, 'scope' | 'reuse'>;

export const fingerprintsOf = (page: Page, app: CensusConfig, view: string) =>
  collectFingerprints(page, { view, scope: app.scope, ignore: app.reuse.ignore, decorative: app.reuse.decorative });

/** Collects fingerprints for the open view and runs every per-view detector. */
export async function auditCurrentView(page: Page, app: CensusConfig, view: string, reopen: () => Promise<void>): Promise<ViewReport> {
  const fingerprints = await fingerprintsOf(page, app, view);
  const vp = page.viewportSize() ?? { width: 430, height: 932 };
  const findings: Finding[] = [
    ...runStructuralDetectors(fingerprints, vp.width, vp.height, app.reuse),
    ...(await detectHeaders(page, view, app.scope, app.reuse.headerOwners)),
  ];
  const scope = { roots: app.scope.split(',').map((s) => `${s.trim()} *`).join(', '), toggleOwners: app.reuse.toggleOwners, choiceCardOwners: app.reuse.choiceCardOwners };
  for (const message of await detectHandBuiltToggles(page, view, scope, reopen)) findings.push({ detector: 'toggle', message });
  return { fingerprints, findings };
}

/**
 * Findings left after the reviewed allowlist, as `[detector] message` lines. Every allowlist entry names
 * one element label and why no shared component fits; never allowlist by view or a broad regex.
 */
export function unallowed(findings: Finding[], allowlist: ReuseAllowEntry[]): { kept: string[]; allowed: number } {
  const lines = [...new Set(findings.map((f) => `[${f.detector}] ${f.message}`))];
  const kept = lines.filter((line) => !allowlist.some((e) => line.startsWith(`[${e.detector}] `) && e.match.test(line)));
  return { kept, allowed: lines.length - kept.length };
}
