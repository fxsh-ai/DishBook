import type { Page, TestInfo } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { settleApp, type AppConfig } from '../appConfig';
import { collectBoardCandidates, type BoardOptOut, type CandidateScan } from './candidates';
import { judgeBoards, measureBoards, type BoardFailure } from './measure';

export interface AuditContext { view: string; state: string; viewport: string }

export interface BoardFinding extends BoardFailure, AuditContext { source: string }

export interface AuditResult {
  findings: BoardFinding[];
  candidateCount: number;
  optOuts: BoardOptOut[];
  table: { label: string; rules: string[]; leak: number; inside: number | null; delta: number | null; edgeShare: number | null; opacity: number }[];
}

/** Best-effort mapping from a failing element to the source that renders it (`board.sources`); a guess, never asserted. */
export function guessSource(app: Pick<AppConfig, 'board'>, f: Pick<BoardFailure, 'label' | 'testId'>): string {
  const text = `${f.label} ${f.testId}`;
  return app.board.sources.find(([re]) => re.test(text))?.[1] ?? '';
}

/** Resolves after `count` animation frames, so a moving DOM gets time to move without a fixed sleep. */
const nextFrames = (page: Page, count: number) => page.evaluate((n) => new Promise<void>((resolve) => {
  const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
  step(n);
}), count);

/** One static state: settle, read candidates around a screenshot (retrying while the DOM moves), judge. */
export async function auditState(page: Page, app: AppConfig, ctx: AuditContext): Promise<AuditResult> {
  // The pointer rests where the opening click landed; a hovered control wears its hover fill, and the audit reads the default state.
  await page.mouse.move(0, 0);
  await settleApp(page, app);
  await nextFrames(page, 2);
  for (let attempt = 0; attempt < 4; attempt++) {
    const before = await collectBoardCandidates(page, app);
    const png = await page.screenshot();
    const after = await collectBoardCandidates(page, app);
    const signature = (s: CandidateScan) => JSON.stringify(s.candidates.map((c) => [c.path, c.box]));
    if (signature(before) !== signature(after) && attempt < 3) {
      await nextFrames(page, 3);
      continue;
    }
    const measures = await measureBoards(page, png, after.candidates, after.fadeBoxes);
    const failures = judgeBoards(after.candidates, measures);
    return {
      findings: failures.map((f) => ({ ...f, ...ctx, source: guessSource(app, f) })),
      candidateCount: after.candidates.length,
      optOuts: after.optOuts,
      table: after.candidates.map((c) => ({
        label: c.label, rules: c.rules, leak: Math.round(measures[c.idx].leak),
        inside: measures[c.idx].inside === null ? null : Math.round((measures[c.idx].inside ?? 0) * 10) / 10,
        delta: measures[c.idx].delta === null ? null : Math.round((measures[c.idx].delta ?? 0) * 10) / 10,
        edgeShare: measures[c.idx].edgeShare, opacity: Math.round(c.opacity * 100) / 100,
      })),
    };
  }
  throw new Error(`DOM kept changing while auditing ${ctx.view} / ${ctx.state}`);
}

export const formatFinding = (f: BoardFinding) =>
  `${f.detector} | ${f.view} | ${f.state} | ${f.viewport} | ${f.label}${f.source ? ` | ${f.source}` : ''}`;

/** Writes this test's findings beside its results, so a failing run doubles as the inventory of boards to fix. */
export function saveFindings(testInfo: TestInfo, findings: BoardFinding[]): void {
  const dir = path.join(testInfo.project.outputDir, 'board-findings');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${testInfo.testId}.txt`), findings.map(formatFinding).join('\n') + (findings.length ? '\n' : ''));
}
