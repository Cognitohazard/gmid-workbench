import { test, expect, type Locator, type Page } from '@playwright/test';
import { ldoSheet } from '../../src/sheet/file/fromnetlist.fixtures';
import { confirmImport, loadSheetFile } from './helpers';

// The requirements and the equations of a sheet file as lines: what a line becomes when it is typed,
// where the cursor goes, the message at a mistake with its button, and the rows with their numbers.

const equations = (page: Page): Locator => page.getByRole('region', { name: 'Equations' });
const requirements = (page: Page): Locator => page.getByRole('region', { name: 'Requirements' });
const newEquation = (page: Page): Locator => page.getByRole('combobox', { name: 'new equation' });
const newRequirement = (page: Page): Locator =>
  page.getByRole('combobox', { name: 'new requirement' });
/** The open line of an equation. */
const lineOf = (page: Page, name: string): Locator =>
  page.getByRole('combobox', { name: `equation of ${name}`, exact: true });
/** The names of the equation rows in their order. The one of an empty line has a `?`. */
const rows = (page: Page): Promise<string[]> =>
  equations(page)
    .locator('[data-row] [data-field]:is(button, [role=combobox])')
    .evaluateAll((all) =>
      all.map((el) => {
        const name = (el.ariaLabel ?? el.title).replace(/^(change|equation of) /, '');
        const text = el instanceof HTMLInputElement ? el.value.split('=')[1].trim() : el.innerHTML;
        return text ? name : `${name}?`;
      }),
    );

/** Opens the LDO from its netlist, without a requirement or an equation. */
async function openLdo(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  await loadSheetFile(page, ldoSheet());
  await expect(equations(page)).toBeVisible();
}

test('x', async ({ page }) => {
  await openLdo(page);
  await page.screenshot({ path: '/tmp/s2.png' });
  await newRequirement(page).fill('T0 >= 45 dB');
  await newRequirement(page).press('Enter');
  await expect(newRequirement(page)).toBeFocused();
  await page.keyboard.type('err <= 15 mV');
  await page.keyboard.press('Enter');
  expect(await rows(page)).toEqual(['T0?', 'err?']);
  await page.screenshot({ path: '/tmp/s3.png' });
  await equations(page).locator('.empty').first().click();
  await expect(lineOf(page, 'T0')).toBeFocused();
  await page.keyboard.type('beta*A_ea');
  await page.keyboard.press('Enter');
  expect(await rows(page)).toEqual(['T0', 'beta?', 'A_ea?', 'err?']);
  await expect(lineOf(page, 'beta')).toBeFocused();
  await page.keyboard.type('R2/(R1 + R2)');
  await page.keyboard.press('Enter');
  await page.keyboard.type('2*M1_gm*M8.');
  await page.screenshot({ path: '/tmp/s4.png' });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.screenshot({ path: '/tmp/s5.png' });
});
