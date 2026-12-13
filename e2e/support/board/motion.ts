import type { Page } from '@playwright/test';
import type { AppConfig, AppTransition } from '../appConfig';
import { DURATION_MS, FRAME_MS } from '../motionRun';
import { captureAnimation } from '../visualAudit';
import { guessSource, type BoardFinding } from './audit';
import { collectBoardCandidates, type CandidateScan } from './candidates';
import { judgeBoards, measureBoards, type BoardFailure } from './measure';

/**
 * A settled screenshot cannot show a board that disappears for 200ms of a crossfade or morph. The transition is
 * stepped deterministically (fake clock, paused CSS/WAAPI animations) and the board audit runs on frames at
 * 10/30/50/70/90% of it plus the first and last frame. A candidate that is a board at both ends must be a board on
 * every sampled frame: fill contrast and edge limits scale with its cumulative opacity, and blur is required until
 * the subtree is almost gone. Twin consistency and double borders are static properties, judged by boardCoverage.
 */

const SAMPLE_FRACTIONS = [0.1, 0.3, 0.5, 0.7, 0.9];
const MOTION_DETECTORS = new Set<BoardFailure['detector']>(['no-board', 'board-unblurred']);

export interface MotionBoardResult {
  findings: BoardFinding[];
  /** Frames the audit judged (first, samples, last). */
  sampled: number;
  /** Candidates read across the sampled frames. */
  candidates: number;
}

/** Captures `transition` (its start view already open on the fake clock, checker backdrop) and judges its boards. */
export async function boardsThroughTransition(page: Page, app: AppConfig, transition: AppTransition): Promise<MotionBoardResult> {
  const duration = transition.durationMs ?? DURATION_MS;
  const onGrid = (t: number) => Math.round(t / FRAME_MS) * FRAME_MS;
  const first = 0;
  const last = Math.floor(duration / FRAME_MS) * FRAME_MS;
  const samples = SAMPLE_FRACTIONS.map((f) => onGrid(duration * f));

  // Candidates are read inside the capture so they describe exactly the DOM each screenshot shows.
  const frames = await captureAnimation<CandidateScan>(page, app.scope, () => transition.trigger(page), {
    durationMs: duration,
    stepMs: FRAME_MS,
    probe: { at: [first, ...samples, last], run: (p) => collectBoardCandidates(p, app, { minOpacity: 0.1 }) },
  });

  const judged = new Map<number, BoardFailure[]>();
  const present = new Map<number, Set<string>>();
  for (const frame of frames) {
    if (!frame.probe) continue;
    const { candidates, fadeBoxes } = frame.probe;
    const measures = await measureBoards(page, frame.png, candidates, fadeBoxes);
    // The endpoints are settled screens: judge them exactly. Mid-transition frames are scaled by opacity.
    const midway = frame.t !== first && frame.t !== last;
    judged.set(frame.t, judgeBoards(candidates, measures, { scaleByOpacity: midway }).filter((f) => MOTION_DETECTORS.has(f.detector)));
    present.set(frame.t, new Set(candidates.map((c) => c.path)));
  }

  const failedAt = (t: number) => new Set((judged.get(t) ?? []).map((f) => f.path));
  const boardAtBothEnds = (path: string) => [first, last].every((t) => present.get(t)?.has(path) && !failedAt(t).has(path));
  const findings = samples.flatMap((t) => (judged.get(t) ?? [])
    .filter((f) => boardAtBothEnds(f.path))
    .map((f) => ({
      ...f,
      view: transition.name,
      state: `t=${t}ms (${Math.round((t / duration) * 100)}%) opacity ${f.opacity}`,
      viewport: 'phone',
      source: guessSource(app, f),
    })));
  return {
    findings,
    sampled: frames.filter((f) => f.probe).length,
    candidates: frames.reduce((n, f) => n + (f.probe?.candidates.length ?? 0), 0),
  };
}
