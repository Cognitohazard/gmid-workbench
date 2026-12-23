// A typed value outside the table of a transistor that reads it: the message at its field, the
// correction of a length typed without its prefix, and the count under the title. The table is the
// synthetic device, whose lengths run from 180 nm to 2 µm.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { loadDemoPair, pickSheet } from './helpers';

/** The five-transistor OTA in the first sheet panel, calculated. */
async function ota(page: Page): Promise<Locator> {
  await page.goto('/');
  await loadDemoPair(page);
  await page.getByRole('tab', { name: 'Sheets' }).click();
  await page.getByRole('button', { name: '+ sheet' }).click();
  const panel = page.locator('.sheet').first();
  await pickSheet(panel, '5T OTA');
  await expect(verdict(panel)).toContainText('at tt');
  return panel;
}
const verdict = (panel: Locator) => panel.locator('[data-verdict-sentence]');
const field = (panel: Locator, name: string) => panel.locator(`[data-param="${name}"] input.num`);
const message = (panel: Locator, name: string) => panel.locator(`[data-outside="${name}"]`);

async function type(panel: Locator, name: string, text: string): Promise<void> {
  await field(panel, name).fill(text);
  await field(panel, name).press('Enter');
}

test('a length typed without its prefix is named at its field, and one click corrects it', async ({
  page,
}) => {
  const panel = await ota(page);
  const before = await verdict(panel).innerText();
  await type(panel, 'L_in', '0.5');

  await expect(message(panel, 'L_in')).toContainText(
    'L is 0.5\u00a0m. The table has 180\u00a0nm to 2\u00a0µm.',
  );
  await expect(field(panel, 'L_in')).toHaveValue('0.5');
  await expect(field(panel, 'L_in')).toHaveAttribute('aria-invalid', 'true');
  await expect(field(panel, 'L_in')).toHaveAccessibleDescription(/^L is 0\.5\sm\./);
  // The line under the title counts it, and says nothing of the search that did not run.
  await expect(verdict(panel).locator('.slead')).toHaveText(
    /^\s*Undetermined at tt · 1 to correct: L of in\s*$/,
  );
  await expect(verdict(panel)).not.toContainText('V_tail');
  // The message at the field is the only place that tells it.
  await expect(panel.locator('.banner')).toHaveCount(0);
  await expect(panel.locator('[data-check="gain-spec"]')).toContainText('not calculated');
  await expect(panel.locator('[data-check-sub]').first()).toBeVisible();
  for (const place of ['[data-check-sub]', '.sedge[data-design-point]'])
    await expect(panel.locator(place, { hasText: 'outside its table' })).toHaveCount(0);

  await message(panel, 'L_in').getByRole('button', { name: 'use 0.5\u00a0µm' }).click();
  await expect(message(panel, 'L_in')).toHaveCount(0);
  await expect(field(panel, 'L_in')).toHaveValue('500 n');
  await expect(field(panel, 'L_in')).toBeFocused();
  await expect(verdict(panel)).not.toContainText('to correct');
  expect(before).not.toContain('to correct');
});

test('the count names each value once and leads to its field', async ({ page }) => {
  const panel = await ota(page);
  await type(panel, 'L_tail', '500');
  await type(panel, 'L_ld', '5u');
  const count = panel.locator('[data-to-correct]');
  await expect(count).toHaveText(/· 2 to correct: L of tail · L of ld/);
  await expect(message(panel, 'L_tail').getByRole('button')).toHaveText('use 500\u00a0nm');
  // 5 µm is no length without its prefix, so there is nothing to propose.
  await expect(message(panel, 'L_ld')).toHaveText(
    'L is 5\u00a0µm. The table has 180\u00a0nm to 2\u00a0µm.',
  );
  await count.getByRole('button', { name: 'L of ld' }).press('Enter');
  await expect(field(panel, 'L_ld')).toBeFocused();
});

test('the name of a value that a block holds leads to the card of the block', async ({ page }) => {
  // The card has a field of its own, the drain voltage that the simplification types. The length
  // is not that field, so the link leaves the cursor out of it.
  const device = {
    title: 'device',
    polarity: 'n',
    params: [{ name: 'L_own', value: 0.5, unit: 'm' }],
    givens: { L: 'L_own', id: '10u', gm_id: '10', vds: '0.6' },
    equations: [],
    checks: [],
  };
  const sheet = {
    title: 'A length held by a block',
    polarity: 'n',
    formatVersion: 2,
    nodes: 'none',
    params: [],
    blocks: [
      {
        name: 'own',
        doc: device,
        simplifications: [{ name: 'no-channel-length-modulation', vds: '0.6' }],
      },
    ],
    equations: [],
    checks: [],
  };
  await page.goto('/');
  await loadDemoPair(page);
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'held.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await page.getByRole('tab', { name: 'Sheets' }).click();
  await page.getByRole('button', { name: '+ sheet' }).click();
  const panel = page.locator('.sheet').first();
  await pickSheet(panel, sheet.title);
  const card = panel.locator('.suse[data-block="own"]');
  await expect(card.locator('input').first()).toBeVisible();
  await panel.locator('[data-to-correct]').getByRole('button', { name: 'L_own in own' }).click();
  await expect(card).toHaveClass(/sflash/);
  await expect(card.locator('input:focus')).toHaveCount(0);
});

test('a gm/ID that the table does not reach says so at its field', async ({ page }) => {
  const panel = await ota(page);
  await type(panel, 'gm_id_tail', '900');
  await expect(message(panel, 'gm_id_tail')).toContainText(/is 900.*At this bias the table has /);
  await expect(message(panel, 'gm_id_tail').getByRole('button')).toHaveCount(0);
});

test('at the width of a phone the message takes the full width of its row', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 900 });
  const panel = await ota(page);
  await type(panel, 'L_in', '0.5');
  const row = panel.locator('.sfield', { has: page.locator('[data-param="L_in"]') });
  await expect(message(panel, 'L_in')).toBeVisible();
  const [of, at] = await Promise.all([row.boundingBox(), message(panel, 'L_in').boundingBox()]);
  expect(at!.width).toBeCloseTo(of!.width, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);
});
