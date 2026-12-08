import { test, expect } from '@playwright/test';
import { addSheet, confirmImport, pickSheet, selectTable } from './helpers';

// An axis-sign selector is read from the table its devices are sized on: the field shows the
// table's sign and takes no typing, and the line under it says where the value comes from.
test('the 5T OTA on the signed demo PMOS reads its load selector from the table', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/pmos-demo.mostab.csv']);
  await confirmImport(page);
  await selectTable(page, 'nmos_demo');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  // The load mirror on the signed PMOS table, by each block's own entry.
  for (const name of ['ldr', 'ld']) {
    const sel = sp.locator(`.suse[data-block="${name}"]`).locator('.dsel');
    const value = await sel
      .locator('option')
      .evaluateAll((os) =>
        os.map((o) => (o as HTMLOptionElement).value).find((v) => v.includes('"pmos_demo"')),
      );
    expect(value).toBeTruthy();
    await sel.selectOption(value!);
  }

  // The sheet types +1; the table's vgs axis runs negative, so the design is read at -1 and
  // reaches a verdict on its own requirement, not on a search the wrong sign put past the table.
  await expect(sp.locator('[data-feasibility]').first()).toHaveAttribute(
    'data-verdict',
    'non-compliant',
  );
  await expect(sp.locator('[data-verdict-reason] .slead')).toContainText('offset');
  const field = sp.locator('[data-param="ld_sign"] input.num');
  await expect(field).toHaveValue('−1');
  await expect(field).toHaveAttribute('readonly', '');
  await expect(field).toHaveAttribute('aria-readonly', 'true');
  // Its accessible description is the line that says where the value comes from.
  await expect(field).toHaveAccessibleDescription(/^ld_sign is −1, the vgs axis sign/);
  const source = sp.locator('[data-selector="ld_sign"]');
  await expect(source).toHaveAttribute('data-selector-from', 'table');
  await expect(source).toHaveText(
    'ld_sign is −1, the vgs axis sign of the table its devices are sized on: "ld" on table ' +
      'pmos_demo; the sheet types +1',
  );
});
