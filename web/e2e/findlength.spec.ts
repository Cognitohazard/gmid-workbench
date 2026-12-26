// A length that the tool found, in the Sweep tab: what a sweep and the map say about it, and a click on
// the map that takes it back from the search. The search itself is tested in filenumbers.spec.ts.

import { test, expect } from '@playwright/test';
import { whole } from './circuit';
import { drawMap, open, pickSweep, sheetTab } from './helpers';

const STAYS =
  'L of M3 stays at 500\u00a0nm here, the length found for the design as set. After an edit, it is found again.';

test('a sweep says at which found length it is', async ({ page }) => {
  const { panel, field, type } = await open(page, whole({ gain: 17 }));
  await type('L of M3', 'find');
  await expect(field('L of M3')).toHaveValue('500 n');
  const kept = panel.locator('[data-kept-lengths]:visible');

  await sheetTab(panel, 'sweep');
  await pickSweep(panel, 'M1.gm_id');
  await expect(kept).toHaveText(STAYS);
  await expect(panel.locator('[data-sweep-window]')).toContainText(
    /^With L of M3 at 500\u00a0nm, the design is compliant for gm\/ID of M1 from [\d.]+\s\/V to [\d.]+\s\/V\./,
  );
  // A sweep of the length itself keeps no length.
  await pickSweep(panel, 'L_M3');
  await expect(panel.locator('[data-sweep-window]')).toContainText(
    /^The design is compliant for L of M3 from [\d.]+\snm to 2\sµm\./,
  );
  await expect(kept).toHaveCount(0);
});

test('a click on the map types a length that was found, and undo gives it back to the search', async ({
  page,
}) => {
  const { panel, row, field, type } = await open(page, whole({ gain: 17 }));
  await type('L of M3', 'find');
  await expect(field('L of M3')).toHaveValue('500 n');

  const map = await drawMap(panel, 'M3.gm_id', 'L_M3');
  // The map moves the length itself, so it keeps no length that was found.
  await expect(panel.locator('[data-kept-lengths]:visible')).toHaveCount(0);
  const plot = map.locator('[data-map-plot]');
  const box = (await plot.boundingBox())!;
  await plot.click({ position: { x: box.width - 4, y: 4 } });
  await sheetTab(panel, 'design');
  await expect(field('L of M3')).toHaveValue('2 µ');
  await expect(row('transistors.2').locator('[data-found]')).toHaveCount(0);
  await sheetTab(panel, 'sweep');
  await panel.locator('[data-map-set] button', { hasText: 'undo' }).click();
  await expect(map.locator('[data-map-clear]')).toHaveCount(1);
  await sheetTab(panel, 'design');
  await expect(field('L of M3')).toHaveValue('500 n');
  await expect(row('transistors.2').locator('[data-found]')).toBeVisible();
});
