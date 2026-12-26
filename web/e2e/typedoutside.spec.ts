// A typed value outside the table of a transistor that reads it: the message at its field, the
// correction of a length typed without its prefix, and the count under the title. The table is the
// synthetic device, whose lengths run from 180 nm to 2 µm.

import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  OTA,
  outcome,
  partRow,
  requirement,
  transistorRow,
  typeValue,
  valueField,
} from './circuit';
import { addSheet, loadDemoPair, open } from './helpers';

/** The five-transistor OTA in the first sheet panel, calculated. */
async function ota(page: Page): Promise<Locator> {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const panel = page.locator('.sheet').first();
  await expect(verdict(panel)).toContainText('at tt', { timeout: 20_000 });
  return panel;
}
const verdict = (panel: Locator) => panel.locator('[data-verdict-sentence]');
/** The message under the fields of a transistor. */
const message = (panel: Locator, name: string) => transistorRow(panel, name).locator('.below');

test('a length typed without its prefix is named at its field, and one click corrects it', async ({
  page,
}) => {
  const panel = await ota(page);
  const length = valueField(panel, 'L of in');
  await expect(verdict(panel)).not.toContainText('to correct');
  await typeValue(panel, 'L of in', '0.5');

  await expect(message(panel, 'in')).toContainText(
    'L is 0.5\u00a0m. The table has 180\u00a0nm to 2\u00a0µm.',
  );
  await expect(length).toHaveValue('0.5');
  await expect(length).toHaveAttribute('aria-invalid', 'true');
  await expect(length).toHaveAccessibleDescription(/^L is 0\.5\sm\./);
  // The line under the title counts it, and says nothing of the search that did not run.
  await expect(verdict(panel).locator('.slead')).toHaveText(
    /^\s*Undetermined at tt · 1 to correct: L of in\s*$/,
  );
  await expect(verdict(panel)).not.toContainText('V(mir)');
  // The message at the field is the only place that tells it.
  await expect(panel.locator('.banner')).toHaveCount(0);
  await expect(outcome(requirement(panel, 'gain'))).toHaveAccessibleName('not calculated');
  for (const place of ['.requirement', '.sedge[data-design-point]'])
    await expect(panel.locator(place, { hasText: 'outside its table' })).toHaveCount(0);

  await message(panel, 'in').getByRole('button', { name: 'use 0.5\u00a0µm' }).click();
  await expect(message(panel, 'in')).toHaveCount(0);
  await expect(length).toHaveValue('500 n');
  await expect(length).toBeFocused();
  await expect(verdict(panel)).not.toContainText('to correct');
});

test('the count names each value once and leads to its field', async ({ page }) => {
  const panel = await ota(page);
  await typeValue(panel, 'L of tail', '500');
  await typeValue(panel, 'L of ldr', '5u');
  const count = panel.locator('[data-to-correct]');
  await expect(count).toHaveText(/· 2 to correct: L of tail, ldr/);
  await expect(message(panel, 'tail').getByRole('button')).toHaveText('use 500\u00a0nm');
  // 5 µm is no length without its prefix, so there is nothing to propose.
  await expect(message(panel, 'ldr')).toHaveText(
    'L is 5\u00a0µm. The table has 180\u00a0nm to 2\u00a0µm.',
  );
  await count.getByRole('button', { name: 'ldr' }).press('Enter');
  await expect(valueField(panel, 'L of ldr')).toBeFocused();
});

test('the name of a value that a block holds leads to the row of the block', async ({ page }) => {
  const long = {
    ...OTA,
    transistors: OTA.transistors.map((t) => (t.name === 'M1' ? { ...t, L: 0.5 } : t)),
  };
  const { panel } = await open(page, {
    ...{ formatVersion: 3, title: 'A length held by a block' },
    ports: ['vdd', 'out', 'in'],
    imposed: { vdd: 1.8, in: 1.1 },
    elements: [{ name: 'IB', kind: 'I', between: ['vdd', 'ib'], value: 1e-5 }],
    blocks: [
      {
        ...{ name: 'X1', ref: 'ota' },
        ports: { vdd: 'vdd', out: 'out', vinp: 'in', vinn: 'in', ibias: 'ib' },
      },
    ],
    sheets: [{ name: 'ota', sheet: long }],
  });
  await panel.locator('[data-to-correct]').getByRole('button').first().click();
  await expect(partRow(panel, 'X1')).toHaveClass(/sflash/);
});

test('a gm/ID that the table does not reach says so at its field', async ({ page }) => {
  const panel = await ota(page);
  await typeValue(panel, 'gm/ID of in', '900');
  await expect(message(panel, 'in')).toContainText(
    /^\s*gm\/ID is 900\s\/V\. At this .* the table has /,
  );
  await expect(message(panel, 'in').getByRole('button')).toHaveCount(0);
});

test('at the width of a phone the message takes the width of the fields', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 900 });
  const panel = await ota(page);
  await typeValue(panel, 'L of in', '0.5');
  await expect(message(panel, 'in')).toBeVisible();
  const [of, at] = await Promise.all([
    transistorRow(panel, 'in').boundingBox(),
    message(panel, 'in').boundingBox(),
  ]);
  expect(at!.x + at!.width).toBeCloseTo(of!.x + of!.width, 0);
  expect(at!.width).toBeGreaterThan(0.75 * of!.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);
});
