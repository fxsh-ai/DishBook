import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewsFor } from './support/appConfig';
import { auditFields } from './support/audits/fields';

/**
 * Rendered twin of the placeholderPresence and inputSquircle standards tests. On every view:
 *  1. each visible text input / textarea has a non-empty placeholder;
 *  2. focusing a text input that sits inside a squircle surface (a host clipped by a path() clip-path) shows no
 *     rectangular outline: the input and its ancestors up to that host draw no CSS outline, and the input has no
 *     square CSS border of its own. A CSS outline or border follows a rectangle, the squircle clips it into
 *     cut-off corners.
 */

/**
 * Reviewed exceptions, each with a reason. Entries only shrink: fix the field, then delete the entry.
 *  - outline: `.auth-input` class (ModalFormField / tutor composer): the focus ring is a 2px CSS outline on the bare input inside a squircle host.
 *  - placeholder: label text of fields that render no placeholder because the caller passes no aria-label (SettingsTab).
 */
const ALLOW = {
  outline: [{ match: /auth-input/, reason: 'ModalInput/ModalTextarea focus ring is a rectangular CSS outline inside the squircle shell' }],
  placeholder: [{ match: /Test details: (Course|Test name)/, reason: 'SettingsTab passes no aria-label to ModalInput, so no placeholder renders' }],
};
const allowed = (list: { match: RegExp }[], text: string) => list.some((a) => a.match.test(text));

const views = viewsFor(app, 'fields');

test.describe(`${app.name}: input fields: placeholder and focus shape, per view`, () => {
  test.describe.configure({ timeout: 180_000 });
  test('declares views to audit', () => {
    expect(views.length).toBeGreaterThan(0);
  });
  for (const view of views) {
    test(view.name, async ({ page }) => {
      await openView(page, app, view, { size: { width: 390, height: 844 }, backdrop: 'flat' });
      const fields = await auditFields(page);
      const noPlaceholder = fields.filter((f) => f.missingPlaceholder).map((f) => `${f.label}: no placeholder`);
      const rect = fields.filter((f) => f.rectOutline).map((f) => `${f.label} ${f.cls}: ${f.rectOutline}`);
      expect(noPlaceholder.filter((t) => !allowed(ALLOW.placeholder, t))).toEqual([]);
      expect(rect.filter((t) => !allowed(ALLOW.outline, t))).toEqual([]);
    });
  }
});
