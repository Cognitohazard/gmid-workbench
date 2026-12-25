import { test, expect } from '@playwright/test';
import { whole } from './circuit';
import { open, sheetTab } from './helpers';

// The results of a sheet that has its circuit, in the lists that pick one or show all of them.

const SCREENS = 'e2e/__screens__';
/** What the test sheet reads of each transistor, beside the values in its row. */
const READ = { M1: ['gm'], M2: ['gds'], M3: [], M4: ['gds'], M6: [], M5: [] };
const GROUPS = [
  ['node voltages', ['V(out)', 'V(ibias)', 'V(net1)', 'V(tail)']],
  ...Object.entries(READ).map(([name, read]) => [
    name,
    ['gm/ID', 'W', 'ID', 'VGS', 'VDS', ...read].map((quantity) => `${quantity} of ${name}`),
  ]),
] as [string, string[]][];
const EQUATIONS = ['SR', 'Rout', 'Av'];
const RESULTS = [...EQUATIONS, ...GROUPS.flatMap(([, names]) => names)];

test('a quantity of a transistor has its name and its unit in the sweep and in the map', async ({
  page,
}) => {
  // The first sweep after the server starts waits for it to build the worker, up to 30 s. The waits in
  // this test allow 60 s.
  test.slow();
  const { panel, line } = await open(page, whole());
  await expect(line).toContainText('Feasible at tt');
  await sheetTab(panel, 'sweep');
  await panel.locator('.swsel select').first().selectOption('gm_id_M3');

  // The list has the same names before and after the curves are calculated.
  const plot = panel.locator('[data-plot]');
  await expect(plot.locator('option')).toHaveText(['margins', ...RESULTS]);
  await expect(panel.locator('.pchart canvas')).toBeVisible({ timeout: 60_000 });
  await expect(plot.locator('option')).toHaveText(['margins', ...RESULTS]);
  await expect(plot.locator(':scope > option')).toHaveText(['margins', ...EQUATIONS]);
  const groups = plot.locator('optgroup');
  await expect(groups).toHaveCount(GROUPS.length);
  for (const [i, [label, names]] of GROUPS.entries()) {
    await expect(groups.nth(i)).toHaveAttribute('label', label);
    await expect(groups.nth(i).locator('option')).toHaveText(names);
  }

  await plot.selectOption({ label: 'gds of M4' });
  await expect(panel.locator('[data-axis-title="y"]')).toHaveText('gds of M4 (S)');
  await expect(panel.locator('[data-sweep-caption]')).toContainText('The curve is gds of M4 in S');
  await expect(panel.locator('.skey')).toHaveText('gds of M4');
  await panel.screenshot({ path: `${SCREENS}/results-sweep.png` });

  await panel.locator('.swsel2 select').selectOption('L_M3');
  const colour = panel.locator('[data-map-colour]');
  await expect(colour.locator('option')).toHaveText(['none', 'gate area', ...RESULTS]);
  await colour.selectOption({ label: 'gds of M4' });
  // The rows that are finished already have their colours.
  await panel.locator('[data-draw-map]').click();
  await expect(panel.locator('[data-map-scale]')).toContainText(/S\s+gds of M4/, {
    timeout: 60_000,
  });
  await panel.screenshot({ path: `${SCREENS}/results-map.png` });
});

test('the Sensitivity tab lists the same results', async ({ page }) => {
  const { panel, line } = await open(page, whole());
  await expect(line).toContainText('Feasible at tt');
  await sheetTab(panel, 'sensitivity');
  const all = panel.locator('[data-all-results]');
  await expect(all.locator('> summary')).toHaveText(`All ${RESULTS.length} results`, {
    timeout: 60_000,
  });
  await all.locator('> summary').click();
  await expect(all.locator('[data-result]')).toHaveText(RESULTS);

  // The view holds the voltages that the tool found, so they stand at the end with that reason.
  const properties = panel.locator('[data-device-properties]');
  await properties.locator('> summary').click();
  const found = ['V(out)', 'V(tail)'];
  await expect(properties.locator('[data-row-group="results"]')).toHaveText(
    [...RESULTS.filter((name) => !found.includes(name)), ...found],
    { timeout: 60_000 },
  );
  await panel.screenshot({ path: `${SCREENS}/results-properties.png` });
});
