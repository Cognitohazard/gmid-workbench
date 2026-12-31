// A length that the tool found, in the Sweep tab: what a sweep and the map say about it, and a click on
// the map that takes it back from the search. The search itself is tested in filenumbers.spec.ts.

import { test, expect } from '@playwright/test';
import { whole, says } from './circuit';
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
  // The range stands under the chart and starts without a click.
  const range = panel.locator('[data-sweep-range-of] .ends');
  await expect(range).toHaveText(/^\s*Feasible range\s.*[\d.]+ to [\d.]+/);
  // The bar covers the plot of the chart, so a value stands at the same place on both.
  const chart = panel.locator('.pchart');
  const [left, , right] = JSON.parse((await chart.getAttribute('data-plot-box'))!) as number[];
  const edge = (await chart.boundingBox())!.x;
  const bar = (await panel.locator('[data-sweep-range-of] [role=img]').boundingBox())!;
  expect(Math.abs(bar.x - edge - left)).toBeLessThan(1.5);
  expect(Math.abs(bar.x + bar.width - edge - right)).toBeLessThan(1.5);
  // A sweep of the length itself keeps no length. Its range has the ends of the Sensitivity tab, which are
  // lengths that the table stores.
  await pickSweep(panel, 'L_M3');
  await expect(range).toContainText(/500\snm to 2\sµm/);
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

test('a length that misses by less than the table error is taken, and its list says that none passes', async ({
  page,
}) => {
  const { panel, row, field, type } = await open(page, whole({ gain: 17 }));
  // At 2 µm, the longest length of the table, the gain is 29.34 dB.
  await type('Av', '29.35');
  await type('L of M3', 'find');
  await expect(field('L of M3')).toHaveValue('2 µ');
  await says(
    panel.locator('[data-verdict-sentence]'),
    /^at tt: Borderline \| target missed: Av ≥ 29\.35 dB \| calculated: ◐ 29\.34 dB/,
  );
  const why = row('transistors.2').locator('[data-found] button').first();
  await expect(why).toHaveText(/^◐\sAv sets it$/);
  await why.click();
  const list = page.getByRole('group', { name: 'why L of M3 has this length' });
  await expect(list).toContainText('the smallest miss');
  await expect(list.locator('.parts tr')).toHaveText([
    /^\s*2\sµm\s*Av\s29\.34\sdB ±\s[\d.]+\sdB ≥ 29\.35\sdB\s*◐\s−0\.\d+\s%\s*$/,
    /^\s*1\sµm\s*Av\s[\d.]+\sdB ≥ 29\.35\sdB\s*−\d+\s%\s*$/,
  ]);
  await expect(list).toContainText('No length in the table passes.');
});
