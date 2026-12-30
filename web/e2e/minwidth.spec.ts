import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { transistorRow, typeValue } from './circuit';
import {
  addSheet,
  confirmImport,
  deviceDetails,
  selectCondition,
  sheetTab,
  showView,
  sizingFields,
  typeSizing,
} from './helpers';

// The smallest width that a table gives, where the app says what follows from it: the line under
// the title, the corners, the note of a table that gives none, the device details and the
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
  await addSheet(page, 'Simple current mirror');
  const sp = page.locator('.grid .panel').last();
  await typeValue(sp, 'Iref of ref', '4u');
  await typeValue(sp, 'K', '0.25');
  await typeValue(sp, 'current error', '0.4');
  return sp;
}

test('smallest width: the line under the title gives the narrowest transistor, and a corner does not repeat it', async ({
  page,
}) => {
  await load(page, ['tt', 'ss'], '4.2e-7');
  const sp = await mirror(page);

  // The line under the title names the transistor, and a click leads to its row.
  const line = sp.locator('[data-verdict-sentence]');
  await expect(line).toContainText(
    /Non-compliant at tt\s+✗\s*smallest width of out\s*142\.9\u00a0nm \/ 420\u00a0nm −66\u00a0%/,
  );
  await line.getByRole('button', { name: 'smallest width of out' }).click();
  await expect(transistorRow(sp, 'out')).toHaveClass(/sflash/);
  await expect(sp.locator('[data-miss]')).toHaveCount(1);
  await expect(transistorRow(sp, 'out').locator('[data-miss]')).toHaveText(
    /^\s*✗\s*smallest width 142\.9\u00a0nm \/ 420\u00a0nm −66\u00a0%\s*$/,
  );

  // The width is the same at every corner, so another corner gives its name and no values.
  await sp.getByRole('button', { name: /^all conditions/ }).click();
  await expect(sp.locator('[data-corner-row="tt"] .ccd')).toContainText(
    /smallest width of out −66\u00a0%/,
  );
  await expect(sp.locator('[data-corner-row^="ss"] .ccd')).toHaveText(
    /^\s*smallest width of out, the same at every corner\s*$/,
  );
  await expect(sp.locator('[data-verdict-sentence] .slead')).toHaveText(
    /^\s*Non-compliant at 2 of 2 conditions\s+✗\s*smallest width of out\s*142\.9\u00a0nm \/ 420\u00a0nm −66\u00a0%\s*! 1 warning\s*$/,
  );
  await sheetTab(sp, 'details');
  await expect(sp.locator('[data-widths-note]')).toHaveCount(0);

  await expect((await deviceDetails(page)).locator('[data-min-width]')).toHaveText('420\u00a0nm');

  // A transistor sized in the Viewer has no requirements, so its W is marked, with the reason under it.
  await showView(page, 'viewer');
  await typeSizing(page, { gm_id: '8', id: '5u' });
  const fields = sizingFields(page);
  const warning = fields.locator('[data-note="W"]');
  await expect(warning).toHaveText(/^\s*W of [\d.]+\u00a0nm is below .* 420\u00a0nm\.\s*$/);
  await expect(fields.locator('[data-size="narrow"]')).toHaveText('!');
  await fields.screenshot({ path: `${SCREENS}/smallest-width-fields.png` });
  await typeSizing(page, { id: '100u' });
  await expect(warning).toHaveCount(0);
  await expect(fields.locator('[data-size="ok"]')).toHaveText('✓');
});

test('smallest width: a table that gives none gets one note', async ({ page }) => {
  await load(page, ['tt']);
  const sp = await mirror(page);
  await expect(sp.locator('[data-verdict-sentence]')).toContainText('Compliant');

  await sheetTab(sp, 'details');
  await sp.locator('summary', { hasText: /^notes/ }).click();
  await expect(sp.locator('[data-widths-note]')).toHaveText(
    'The table gives no smallest width, so no width is checked.',
  );
  await sp.screenshot({ path: `${SCREENS}/smallest-width-note.png` });
  await expect((await deviceDetails(page)).locator('[data-min-width]')).toHaveText('not given');
});
