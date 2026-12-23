import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import {
  addSheet,
  confirmImport,
  deviceDetails,
  pickSheet,
  selectCondition,
  sheetTab,
  showView,
} from './helpers';

// The smallest width that a table gives, where the app says what follows from it: the row of the
// checks and its list, the corners, the note of a table that gives none, the device details and the
// Sizer. The mirror's output has a quarter of the width of its reference, so it is the narrow one.

const SCREENS = 'e2e/__screens__';
const COARSE = readFileSync('e2e/fixtures/demo-coarse.mostab.csv', 'utf8');

/** Load the demo device at each of `corners`, with the smallest width in its header where one is
 *  given. */
async function load(page: Page, corners: readonly string[], minWidth?: string) {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles(
    corners.map((corner) => ({
      name: `demo-${corner}.mostab.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(
        COARSE.replace(/^# corner: .*$/m, `# corner: ${corner}`).replace(/^# W: .*$/m, (w) =>
          minWidth === undefined ? w : `${w}\n# min_width: ${minWidth}`,
        ),
      ),
    })),
  );
  await confirmImport(page);
  if (corners.length > 1) await selectCondition(page, 'tt');
}

/** The simple mirror at 4 µA with an output of a quarter of the reference's width. */
async function mirror(page: Page) {
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Simple current mirror');
  for (const [name, v] of Object.entries({ I_in: '4u', K: '0.25', err_target: '0.4' })) {
    const f = sp.locator(`.svar[data-param="${name}"] .num`);
    await f.fill(v);
    await f.press('Enter');
  }
  return sp;
}

test('smallest width: one row gives the narrowest transistor, and a corner does not repeat it', async ({
  page,
}) => {
  await load(page, ['tt', 'ss'], '4.2e-7');
  const sp = await mirror(page);

  const row = sp.locator('.srules [data-check$="min-width"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(
    /✗\s*smallest width\s*126\.4\u00a0nm \/ 420\u00a0nm\s*−70\u00a0%/,
  );
  await expect(sp.locator('[data-check-sub="min-width"]')).toHaveText(
    /^\s*W ≥ smallest width of the table\s*$/,
  );
  // It follows the row of the saturation limit.
  const order = await sp
    .locator('.srules [data-check]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-check')));
  expect(order.indexOf('min-width')).toBe(order.indexOf('region') + 1);
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    /Non-compliant at tt\s+✗\s*smallest width\s*126\.4\u00a0nm \/ 420\u00a0nm −70\u00a0%/,
  );

  // The row opens the width of every transistor, the narrowest first.
  await row.getByRole('button', { name: 'smallest width' }).click();
  const list = sp.locator('[data-widths] [data-width]');
  await expect(list).toHaveText([
    /this sheet’s device\s*126\.4\u00a0nm\s*420\u00a0nm/,
    /ref\s*505\.8\u00a0nm\s*420\u00a0nm/,
  ]);
  await sp.screenshot({ path: `${SCREENS}/smallest-width-list.png` });

  // The width is the same at every corner, so another corner gives its name and no values.
  await sp.getByRole('button', { name: /^all conditions/ }).click();
  await expect(sp.locator('[data-corner-row="tt"] .ccd')).toContainText(
    /smallest width −70\u00a0%/,
  );
  await expect(sp.locator('[data-corner-row^="ss"] .ccd')).toHaveText(
    /^\s*smallest width, the same at every corner\s*$/,
  );
  await expect(sp.locator('[data-verdict-sentence] .slead')).toHaveText(
    /^\s*Non-compliant at 2 of 2 conditions\s+✗\s*smallest width\s*126\.4\u00a0nm \/ 420\u00a0nm −70\u00a0%\s*$/,
  );
  await sheetTab(sp, 'details');
  await expect(sp.locator('[data-widths-note]')).toHaveCount(0);

  await expect((await deviceDetails(page)).locator('[data-min-width]')).toHaveText('420\u00a0nm');

  // The Sizer has no requirements, so it warns.
  await showView(page, 'sizer');
  const sizer = page.locator('aside.sizer');
  await sizer.getByPlaceholder('1/V').fill('8');
  await sizer.getByPlaceholder('A · e.g. 100u').fill('5u');
  const warning = sizer.locator('.warns li', { hasText: 'smallest width of the table' });
  await expect(warning).toHaveText(/^\s*W of [\d.]+\u00a0nm is below .* 420\u00a0nm\.\s*$/);
  await expect(sizer.locator('.feas .g')).toHaveText('!');
  await sizer.screenshot({ path: `${SCREENS}/smallest-width-sizer.png` });
  await sizer.getByPlaceholder('A · e.g. 100u').fill('100u');
  await expect(warning).toHaveCount(0);
  await expect(sizer.locator('.feas .g')).toHaveText('✓');
});

test('smallest width: a table that gives none gets one note and no row', async ({ page }) => {
  await load(page, ['tt']);
  const sp = await mirror(page);
  await expect(sp.locator('[data-verdict-sentence]')).toContainText('Feasible');
  await expect(sp.locator('.srules [data-check$="min-width"]')).toHaveCount(0);

  await sheetTab(sp, 'details');
  await sp.locator('summary', { hasText: /^notes/ }).click();
  await expect(sp.locator('[data-widths-note]')).toHaveText(
    'The table gives no smallest width, so no width is checked.',
  );
  await sp.screenshot({ path: `${SCREENS}/smallest-width-note.png` });
  await expect((await deviceDetails(page)).locator('[data-min-width]')).toHaveText('not given');
});
