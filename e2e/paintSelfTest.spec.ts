import { test, expect } from '@playwright/test';
import { demoAppConfig, type DemoFlaw } from './fixtures/demo-app/demoApp.config';
import { openView, viewNamed, type AppConfig } from './support/appConfig';
import { expectedDelays, installStaggerSampler, sectionDelays } from './support/audits/stagger';
import { controlSurfaceProblems, defaultAccentInputs, probeControls } from './support/audits/controlSurfaces';
import {
  canonicalGlassBorder, driftProblems, fidelityProblems, loadTargets, measureView, neutralityProblems, paintOf,
} from './support/fidelity';

/**
 * Proves the stagger, control-surface and visual-fidelity audits can fail: each runs against the demo app with one
 * planted defect and must report it. If a test here fails, fix the audit; never the planted defect.
 */

const broken = (flaw: DemoFlaw): AppConfig => demoAppConfig([flaw]);
const PHONE = { width: 390, height: 844 };

test.describe('paint self-test: section stagger', () => {
  test('a section that skips its place in the stagger is caught', async ({ page }) => {
    const app = broken('stagger-skip');
    const [c] = app.stagger.cases;
    await installStaggerSampler(page, c.sections);
    await openView(page, app, viewNamed(app, c.view), { size: PHONE, backdrop: 'flat' });
    const delays = await sectionDelays(page);
    expect(delays.length).toBeGreaterThan(2);
    expect(delays).not.toEqual(expectedDelays(delays.length, app.stagger.stepMs, app.stagger.capSteps));
    expect(delays[delays.length - 1], 'the last section enters with the title').toBe(0);
  });
});

test.describe('paint self-test: control surfaces', () => {
  test('a disabled control dimmed as a whole is caught', async ({ page }) => {
    const app = broken('dimmed-disabled');
    await openView(page, app, viewNamed(app, 'kit'), { size: PHONE, backdrop: 'checker' });
    const problems = controlSurfaceProblems(await probeControls(page, app.controls), app.controls);
    expect(problems.some((p) => p.includes('"Save" (disabled): opacity 0.50')), problems.join('\n')).toBe(true);
  });

  test('a checkbox on the browser default accent is caught', async ({ page }) => {
    const app = broken('blue-checkbox');
    await openView(page, app, viewNamed(app, 'kit'), { size: PHONE });
    expect(await defaultAccentInputs(page, app.scope)).toHaveLength(1);
  });
});

test.describe('paint self-test: visual fidelity', () => {
  test('a restyled button is caught against the targets file', async ({ page }) => {
    const app = broken('restyled-button');
    const fidelity = app.fidelity;
    if (!fidelity) throw new Error('the demo declares fidelity targets');
    const measured = await measureView(page, app, fidelity, 'settings');
    const problems = fidelityProblems(measured, loadTargets(fidelity).settings, await canonicalGlassBorder(page, fidelity.glassBorder));
    for (const part of ['accent background', 'wider than the glass border', 'background seen as', 'colour', 'border width']) {
      expect(problems.some((p) => p.startsWith('export button:') && p.includes(part)), `${part}\n${problems.join('\n')}`).toBe(true);
    }
    expect(problems.filter((p) => !p.startsWith('export button:')), 'the other targets are untouched').toEqual([]);
  });

  test('a bright, bordered clone of a kit button is caught; the real button is not', async ({ page }) => {
    const app = demoAppConfig();
    const fidelity = app.fidelity;
    if (!fidelity) throw new Error('the demo declares fidelity targets');
    await openView(page, app, viewNamed(app, 'kit'), { size: { width: 430, height: 932 } });
    const glassBorder = await canonicalGlassBorder(page, fidelity.glassBorder);
    const real = page.locator('#kitPage .kit-actions > button').first();
    await real.evaluate((el) => {
      const planted = el.cloneNode(true) as HTMLElement;
      planted.setAttribute('data-testid', 'planted-bright-button');
      // Important, so the restyle wins over the control's own inline glass, as a real restyle would.
      planted.style.setProperty('background', '#ff3b30', 'important');
      planted.style.setProperty('border', '3px solid #0a84ff', 'important');
      planted.style.setProperty('color', '#ffd60a', 'important');
      el.parentElement?.appendChild(planted);
    });

    const realPaint = await paintOf(real, app.shape.strokeClass);
    expect(neutralityProblems('real', realPaint, glassBorder)).toEqual([]);
    expect(driftProblems('real', realPaint, realPaint)).toEqual([]);

    const planted = await paintOf(page.getByTestId('planted-bright-button'), app.shape.strokeClass);
    const neutral = neutralityProblems('planted', planted, glassBorder, realPaint);
    expect(neutral.some((p) => p.includes('accent background'))).toBe(true);
    expect(neutral.some((p) => p.includes('wider than the glass border'))).toBe(true);
    const drift = driftProblems('planted', planted, realPaint);
    for (const part of ['background', 'colour', 'border width']) expect(drift.some((p) => p.startsWith(`planted: ${part}`)), part).toBe(true);
    // A control already tinted in the targets file is not re-flagged by the neutral rules, but any change to it drifts.
    expect(neutralityProblems('tinted in targets', planted, glassBorder, planted)).toEqual([]);
    expect(driftProblems('tinted in targets', realPaint, planted).length).toBeGreaterThan(0);
  });
});
