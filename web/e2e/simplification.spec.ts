import { test, expect, type Page } from '@playwright/test';
import { confirmImport, pickSheet } from './helpers';

// Declaring a simplification from the sheet panel: the sheet's control after the verdict line, a
// block's in its row, the engine's reading of each device, the simplified circuit's report in a
// place of its own, and the declaration a group that did not settle offers, undone in one click.

/** The 5T OTA on the demo device and its p-channel twin, once its verdict is in. */
async function fiveT(page: Page, verdict = /feasible|non-compliant/) {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/pmos-demo.mostab.csv']);
  await confirmImport(page);
  await page.getByRole('button', { name: '+ sheet' }).click();
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', verdict, {
    timeout: 60_000,
  });
  return sp;
}

test('a declaration on the sheet reads each device, and the simplified circuit is reported apart', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const sp = await fiveT(page);
  await expect(sp.locator('[data-simplified]')).toHaveCount(0);
  await expect(sp.locator('[data-read-as]')).toHaveCount(0);

  await sp.locator('[data-sheet-simplification]').selectOption('bare');
  const report = sp.locator('[data-simplified]');
  await expect(report).toBeVisible({ timeout: 60_000 });
  await expect(sp.locator('[data-simplified-mark]')).toHaveText(
    'simplified circuit · drain voltage held at the gate voltage · declared on the sheet',
  );
  // The engine says how each device is read: the diode-connected ones as they are.
  await expect(sp.locator('[data-block="bias"] [data-read-as]')).toHaveAttribute(
    'data-read-as',
    'dio',
  );
  await expect(sp.locator('[data-block="ldr"] [data-read-as]')).toHaveAttribute(
    'data-read-as',
    'dio',
  );
  await expect(sp.locator('[data-block="tail"] [data-read-as]')).toHaveText(
    'simplified · from the sheet',
  );
  // The report: its own title, the values found beside the design's, and what it costs.
  await expect(report).toContainText('Simplified circuit — not the design');
  await expect(report.locator('[data-simplified-declared]')).toContainText(
    'bias, ldr are diode-connected and the same on both circuits',
  );
  await expect(report.locator('[data-simplified-values] [data-value]')).toHaveCount(2);
  await expect(report.locator('[data-simplified-cost] [data-cost]')).toHaveCount(2);
  await expect(report.locator('[data-cost="V_tail"]')).toContainText('CM_in = CM_dc');

  // A typed declaration on one block's entry is nearer than the sheet's.
  await sp.locator('[data-block-simplification="ld"]').selectOption('typed');
  await expect(sp.locator('[data-block="ld"] [data-read-as]')).toHaveAttribute(
    'data-read-as',
    'own',
    { timeout: 60_000 },
  );
  await expect(sp.locator('[data-block="ld"] [data-read-as]')).toContainText(
    'own declaration, drain voltage held at a typed value',
  );
  await expect(sp.locator('[data-block="in"] [data-read-as]')).toHaveText(
    'simplified · from the sheet',
  );

  // Taken back on the sheet and on the block, the report goes.
  await sp.locator('[data-block-simplification="ld"]').selectOption('none');
  await sp.locator('[data-sheet-simplification]').selectOption('none');
  await expect(report).toHaveCount(0, { timeout: 60_000 });
  await expect(sp.locator('[data-simplified-mark]')).toHaveCount(0);
  await expect(sp.locator('[data-read-as]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a group that did not settle offers the simplification that separates it, with undo', async ({
  page,
}) => {
  // Constructed: one round for linked unknowns, where the 5T OTA needs two, so its group does not
  // settle and the engine names the simplification that would separate it.
  await page.addInitScript(() =>
    localStorage.setItem('gmid.solver', JSON.stringify({ solveSweeps: 1 })),
  );
  const sp = await fiveT(page, /undetermined/);
  const offer = sp.locator('[data-separate="sheet"]');
  await expect(offer).toContainText('V_tail · out_share did not settle');
  await expect(sp.locator('[data-sheet-simplification]')).toHaveValue('none');

  await offer.getByRole('button').click();
  await expect(sp.locator('[data-sheet-simplification]')).toHaveValue('bare');
  await expect(sp.locator('[data-declared]')).toContainText('Declared on the sheet:');
  await expect(sp.locator('[data-simplified]')).toBeVisible({ timeout: 60_000 });
  // Declared, the offer is not made again.
  await expect(offer).toHaveCount(0);

  await sp.locator('[data-declared-undo]').click();
  await expect(sp.locator('[data-sheet-simplification]')).toHaveValue('none');
  await expect(sp.locator('[data-declared]')).toHaveCount(0);
  await expect(offer).toBeVisible({ timeout: 60_000 });

  // An edit since the declaration retires its undo rather than overwrite newer work.
  await offer.getByRole('button').click();
  await expect(sp.locator('[data-declared]')).toBeVisible();
  await sp.locator('[data-sheet-simplification]').selectOption('none');
  await expect(sp.locator('[data-declared]')).toHaveCount(0);
});
