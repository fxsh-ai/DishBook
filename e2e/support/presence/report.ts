import { within, type AppConfig } from '../appConfig';
import type { PresenceRecord } from './explore';
import type { RecorderOptions } from './recorder';
import { judgeAll } from './verdict';

/** The recorder's view of an app: where it paints and which parts are not reactive content. */
export function recorderOptions(app: AppConfig): RecorderOptions {
  const { decor, page, pageSwitching, dialog, layerPattern } = app.presence;
  return { within: within(app.scope), decor, page, pageSwitching, dialog, layerPattern };
}

/**
 * Judges recorded steps (one step = one trigger and phase) and returns one line per failing and warning
 * element, de-duplicated by detector, view and element path.
 */
export function judgeRecords(records: PresenceRecord[]): { failures: string[]; warnings: string[] } {
  const steps = new Map<string, PresenceRecord[]>();
  for (const r of records) {
    const key = `${r.view}|${r.trigger}|${r.phase}`;
    steps.set(key, [...(steps.get(key) ?? []), r]);
  }
  const seen = new Set<string>();
  const failures: string[] = [];
  const warnings: string[] = [];
  for (const group of steps.values()) {
    for (const v of judgeAll(group.map((r) => r.event)).verdicts) {
      const r = group.find((g) => g.event === v.event) ?? group[0];
      const key = `${v.detector}|${r.view}|${r.event.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      (v.severity === 'failure' ? failures : warnings).push(`${v.detector} | ${r.view} | ${r.trigger} (${r.phase}) | ${r.event.label}\n  ${v.timeline}`);
    }
  }
  return { failures, warnings };
}
