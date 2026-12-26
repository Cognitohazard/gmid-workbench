import { test, expect, type Page } from '@playwright/test';
import {
  loadDemo,
  confirmImport,
  openSettings,
  closeSettings,
  storedRows,
  storedTables,
  addSheet,
  deviceOption,
} from './helpers';

// Settings: one panel from the ⚙ in the header. Its Solver section resets each setting alone or
// all at once; its Stored data section lists what the browser keeps and deletes it, one item or
// everything; its Appearance section picks the theme. Every deletion is checked against the
// browser's own storage and again after a reload.

const SCREENS = 'e2e/__screens__';

/** Each setting, a value other than its default that it can take, and the default as shown. */
const SETTINGS: [key: string, value: string, byDefault: string][] = [
  ['solveTolRel', '1e-5', '1e-6'],
  ['solveSweeps', '4', '20'],
  ['solveEvaluations', '5000', '10000'],
  ['inwardSteps', '30', '50'],
  ['kclTolRel', '0.002', '1e-3'],
  ['nearMiss', '0.1', '0.05'],
  ['msBudget', '300', '1500'],
  ['evalBudget', '50', '200'],
];

/** Every key this app keeps in localStorage. */
const appKeys = (page: Page): Promise<string[]> =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('gmid.')));

async function loadHalf(page: Page) {
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-half.mostab.csv');
  await confirmImport(page);
  await expect(deviceOption(page, 'nmos_half')).toHaveCount(1);
}

test('settings: every solver setting resets alone, and all reset together', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  const dlg = await openSettings(page, 'solver');

  for (const [key, value, byDefault] of SETTINGS) {
    const row = dlg.locator(`[data-setting="${key}"]`);
    const field = row.locator('input');
    const reset = row.getByRole('button', { name: 'Reset' });
    await expect(field).toHaveValue(byDefault);
    await expect(reset).toHaveAttribute('aria-disabled', 'true');
    await field.fill(value);
    await field.press('Enter');
    await expect(field).toHaveValue(value);
    await expect(row.locator('[data-changed]')).toBeVisible();
    await reset.click();
    await expect(field).toHaveValue(byDefault);
    await expect(row.locator('[data-changed]')).toHaveCount(0);
    await expect(reset).toHaveAttribute('aria-disabled', 'true');
  }
  // Nothing differs from a default, so nothing is stored.
  expect(await appKeys(page)).not.toContain('gmid.solver');
  expect(await appKeys(page)).not.toContain('gmid.picker');

  // Change all of them, then reset all.
  for (const [key, value] of SETTINGS) {
    const field = dlg.locator(`[data-setting="${key}"] input`);
    await field.fill(value);
    await field.press('Enter');
  }
  await expect(dlg.locator('[data-changed]')).toHaveCount(SETTINGS.length);
  await expect(dlg.locator('[data-solver-summary]')).toContainText(`${SETTINGS.length} changed`);
  expect(await appKeys(page)).toEqual(expect.arrayContaining(['gmid.solver', 'gmid.picker']));
  await page.screenshot({ path: `${SCREENS}/settings-solver.png` });
  await dlg.locator('[data-reset-all]').click();
  await expect(dlg.locator('[data-changed]')).toHaveCount(0);
  for (const [key, , byDefault] of SETTINGS)
    await expect(dlg.locator(`[data-setting="${key}"] input`)).toHaveValue(byDefault);
  expect(await appKeys(page)).not.toContain('gmid.solver');
  expect(await appKeys(page)).not.toContain('gmid.picker');

  // A changed value is kept across a reload, and still marked as changed.
  const kept = SETTINGS.filter(([key]) => ['nearMiss', 'msBudget'].includes(key));
  for (const [key, value] of kept) {
    const field = dlg.locator(`[data-setting="${key}"] input`);
    await field.fill(value);
    await field.press('Enter');
  }
  await page.reload();
  await openSettings(page, 'solver');
  await expect(dlg.locator('[data-setting="nearMiss"] input')).toHaveValue('0.1');
  await expect(dlg.locator('[data-setting="msBudget"] input')).toHaveValue('300');
  await expect(dlg.locator('[data-changed]')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('settings: a value past a limit is refused with the limit, and the old value stays', async ({
  page,
}) => {
  await page.goto('/');
  const dlg = await openSettings(page, 'solver');
  for (const [key, value, kept, why] of [
    ['solveTolRel', '1e-30', '1e-6', 'the lowest value is '],
    ['solveSweeps', '100000', '20', 'the highest value is '],
    ['evalBudget', '0', '200', 'the lowest value is '],
  ] as const) {
    const row = dlg.locator(`[data-setting="${key}"]`);
    const field = row.locator('input');
    await expect(field).toHaveValue(kept);
    await field.fill(value);
    await field.press('Enter');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(dlg.locator('.field-reason')).toContainText(why);
    await expect(dlg.locator('.field-reason')).toContainText(`; still ${kept}`);
    await expect(row.locator('[data-changed]')).toHaveCount(0);
    await field.fill(kept);
    await field.press('Enter');
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  }
});

test('a change that the browser does not store is named, until it is stored or dismissed', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const line = page.locator('[data-save-failed]');
  await expect(line).toHaveCount(0);
  // The storage fills: every write of the layout is refused from here on.
  await page.evaluate(() => {
    const w = window as unknown as { full: boolean };
    w.full = true;
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (w.full && k.startsWith('gmid.dash')) throw new DOMException('full', 'QuotaExceededError');
      write.call(this, k, v);
    };
  });
  await addSheet(page);
  await expect(line).toContainText(
    'This browser did not store your last change to the dashboard layout with its sheets. Its ' +
      'storage is full or turned off, so a reload loses the change. Delete stored data to make ' +
      'room, or allow storage in the browser. Then make the change again.',
  );
  // Dismissed, it stays away while the same item is refused.
  await line.getByRole('button', { name: 'dismiss' }).click();
  await expect(line).toHaveCount(0);
  await addSheet(page);
  await expect(line).toHaveCount(0);
  // A write that succeeds ends it, and the next refusal is said again.
  await page.evaluate(() => ((window as unknown as { full: boolean }).full = false));
  await addSheet(page);
  await page.evaluate(() => ((window as unknown as { full: boolean }).full = true));
  await addSheet(page);
  await expect(line).toBeVisible();
  await page.evaluate(() => ((window as unknown as { full: boolean }).full = false));
  await addSheet(page);
  await expect(line).toHaveCount(0);
});

test('settings: deleting the only table leaves an empty bench, and it stays gone after a reload', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await storedTables(page, 1);
  const dlg = await openSettings(page, 'stored');
  await dlg.locator('[data-stored-row] [data-delete-table]').click();
  await expect(dlg.locator('[data-stored-row]')).toHaveCount(0);
  // Focus stays in the panel rather than falling to the page.
  await expect(dlg.locator('#settings-panel')).toBeFocused();
  await storedTables(page, 0);
  await closeSettings(page);
  await expect(page.locator('.welcome')).toBeVisible();
  await page.reload();
  await expect(page.locator('.welcome')).toBeVisible();
  await storedTables(page, 0);
});

test('settings: stored data deletes one table, a sheet, then everything, and none comes back after a reload', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await loadDemo(page);
  await loadHalf(page);
  await addSheet(page);
  await storedTables(page, 2);

  // Every stored table is listed with a size and a delete button; so is the sheet on the
  // dashboard, and every key the app keeps.
  const dlg = await openSettings(page, 'stored');
  const rows = dlg.locator('[data-stored-row][data-stored="stored"]');
  await expect(rows).toHaveCount(2);
  for (const r of await rows.all())
    await expect(r.locator('[data-stored-size]')).toHaveText(/^[\d.]+\u00a0[kMG]?B$/);
  await expect(dlg.locator('[data-stored-sheet]')).toHaveCount(1);
  await expect(dlg.locator('[data-stored-key="gmid.tables"]')).toBeVisible();
  await expect(dlg.locator('[data-stored-key="gmid.dash.v5"]')).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/settings-stored.png` });

  // Delete one table: it leaves the list, the bench and the browser's storage.
  await storedRows(page, 'nmos_half').locator('[data-delete-table]').click();
  await expect(rows).toHaveCount(1);
  await expect(storedRows(page, 'nmos_demo')).toHaveCount(1);
  await storedTables(page, 1);
  await expect(deviceOption(page, 'nmos_half')).toHaveCount(0);

  // Delete the sheet: its panel goes, and the layout no longer holds it.
  await dlg.locator('[data-stored-sheet] [data-delete-sheet]').click();
  await expect(dlg.locator('[data-stored-sheet]')).toHaveCount(0);
  await closeSettings(page);
  await expect(page.locator('.grid .panel [data-feasibility]')).toHaveCount(0);

  // Gone after a reload.
  await page.reload();
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
  await expect(deviceOption(page, 'nmos_half')).toHaveCount(0);
  await expect(page.locator('.grid .panel [data-feasibility]')).toHaveCount(0);
  await openSettings(page, 'stored');
  await expect(rows).toHaveCount(1);

  // Delete everything asks first; cancelling deletes nothing.
  await dlg.locator('[data-delete-everything]').click();
  await expect(dlg.locator('[data-confirm]')).toContainText('cannot be undone');
  await page.screenshot({ path: `${SCREENS}/settings-confirm.png` });
  await dlg.locator('[data-cancel-delete]').click();
  await expect(dlg.locator('[data-confirm]')).toHaveCount(0);
  await expect(rows).toHaveCount(1);
  await storedTables(page, 1);

  // Confirmed, it deletes every table and every key the app keeps.
  await dlg.locator('[data-delete-everything]').click();
  await dlg.locator('[data-confirm-delete]').click();
  await expect(rows).toHaveCount(0);
  await storedTables(page, 0);
  await expect.poll(() => appKeys(page)).toEqual([]);
  await expect(dlg.locator('[data-stored-key]')).toHaveCount(0);
  await closeSettings(page);
  await expect(page.locator('.welcome')).toBeVisible();

  // And nothing comes back after a reload.
  await page.reload();
  await expect(page.locator('.welcome')).toBeVisible();
  await storedTables(page, 0);
  expect(await appKeys(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('settings: the theme is system, light or dark, and the choice is kept', async ({ page }) => {
  const token = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const dlg = await openSettings(page, 'appearance');
  const choice = (t: string) => dlg.locator(`[data-theme-choice="${t}"]`);

  // System is the default: it follows the system's dark preference and stores nothing.
  await expect(choice('auto')).toHaveAttribute('aria-pressed', 'true');
  await expect(choice('auto')).toHaveText('system');
  await expect.poll(token).toBe('#16181b');

  await choice('light').click();
  await expect(choice('light')).toHaveAttribute('aria-pressed', 'true');
  await expect(choice('auto')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(token).toBe('#f3f6fa');
  await page.screenshot({ path: `${SCREENS}/settings-appearance.png` });

  // Kept across a reload.
  await page.reload();
  await expect.poll(token).toBe('#f3f6fa');
  await openSettings(page, 'appearance');
  await expect(choice('light')).toHaveAttribute('aria-pressed', 'true');

  await choice('dark').click();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(token).toBe('#16181b');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');

  // Back to system: the light system applies, and nothing of the choice is stored.
  await choice('auto').click();
  await expect.poll(token).toBe('#f3f6fa');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined();
  expect(await appKeys(page)).not.toContain('gmid.settings');
});

test('settings: a small setting reads in exponent form, and is typed in any form', async ({
  page,
}) => {
  await page.goto('/');
  const dlg = await openSettings(page, 'solver');
  const row = dlg.locator('[data-setting="solveTolRel"]');
  const field = row.locator('input');
  // Shown as 1e-6, never as a run of zeros to count, and its default says the same.
  await expect(field).toHaveValue('1e-6');
  await expect(row).toContainText('default 1e-6');
  // Read back in every form a designer types: plain, exponent, or SI prefix.
  for (const typed of ['0.00002', '2e-5', '20 µ', '20u']) {
    await field.fill(typed);
    await field.press('Enter');
    await expect(field).toHaveValue('2e-5');
  }
  await row.getByRole('button', { name: 'Reset' }).click();
  await expect(field).toHaveValue('1e-6');

  // 1e-3 itself reads in exponent form, as the tolerances below it do; a value just above it
  // reads plain.
  const kcl = dlg.locator('[data-setting="kclTolRel"]');
  const kclField = kcl.locator('input');
  await expect(kclField).toHaveValue('1e-3');
  await expect(kcl).toContainText('default 1e-3');
  await kclField.fill('0.0011');
  await kclField.press('Enter');
  await expect(kclField).toHaveValue('0.0011');
  await kclField.fill('0.001');
  await kclField.press('Enter');
  await expect(kclField).toHaveValue('1e-3');
});
