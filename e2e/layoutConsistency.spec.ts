import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { allSizes, openView, viewsFor } from './support/appConfig';
import { layoutProblems, titleBox, titleMisalignments, type TitleBox } from './support/audits/layout';

/**
 * Visual mistakes a person spots at a glance, on every view at every size: lists with uneven items, cards in one
 * section with different edges or corners, a heading with nothing under it, a clipped card, glass that does not
 * blur, fields that do not line up, too many hues. Across views of one kind (nav destinations, pushed subpages), the title sits in the same place.
 */

const views = viewsFor(app, 'layout');

test.describe(`${app.name}: layout consistency`, () => {
  for (const size of allSizes(app)) {
    test(`every view is consistent and titles line up across views at ${size.width}x${size.height}`, async ({ page }) => {
      expect(views.length, 'views to audit').toBeGreaterThan(0);
      const titles: TitleBox[] = [];
      for (const view of views) {
        await openView(page, app, view, { size });
        // Late layout (fit-to-height lists, fonts) settles after the first frame: poll until the audit is clean.
        await expect.poll(() => layoutProblems(page, view.root, app.layout, size.width < 900), { message: `${view.name} at ${size.width}x${size.height}`, timeout: 4000 }).toEqual([]);
        const box = await titleBox(page, view.root, app.layout.title);
        if (box) titles.push({ view: view.name, group: view.navTab ? 'nav' : 'subpage', ...box });
      }
      expect(titleMisalignments(titles)).toEqual([]);
    });
  }
});
