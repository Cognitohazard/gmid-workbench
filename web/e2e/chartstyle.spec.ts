import { test, expect, type Page } from '@playwright/test';
import { confirmImport, pickSheet } from './helpers';

// The chart style: series take the colour tokens --s1 to --s4 in a fixed order, and the margin
// chart styles each check line by its kind and hatches the span the engine could not calculate.

// The demo pair on its coarse grid, whose drain voltages start at 0.3 V: the 5T OTA's input pair
// and tail device fall below that at the two ends of its CM_dc slider, so a sweep across it has
// spans the engine cannot calculate. On the fine-grid tables the whole sweep is calculated.
async function loadPair(page: Page) {
  await page
    .locator('.load input[type=file]')
    .setInputFiles([
      'e2e/fixtures/demo-coarse.mostab.csv',
      'e2e/fixtures/pmos-demo-coarse.mostab.csv',
    ]);
  await confirmImport(page);
}

test('viewer: a family of curves takes the four series tokens in order', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.mostab.csv');
  await confirmImport(page);
  const foot = page.locator('.grid .panel').first().locator('.pfoot');
  await expect(foot).toContainText('l=2µm');
  // The demo device holds four lengths: one per series slot, shortest first.
  const swatches = foot.locator('.sw');
  await expect(swatches).toHaveCount(4);
  for (let i = 0; i < 4; i++)
    await expect(swatches.nth(i)).toHaveAttribute('style', `background: var(--s${i + 1});`);
  expect(errors).toEqual([]);
});

test('margin chart: lines styled by check kind, and the span the engine could not calculate is hatched', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await loadPair(page);
  await page.getByRole('button', { name: '+ sheet' }).click();
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await sp.locator('.swsel select').first().selectOption('CM_dc');
  // Check each design at the ends of the operating range too, so the range ends' curves join.
  await sp.locator('[data-sweep-range]').check();
  await expect(sp.locator('.pchart canvas')).toBeVisible({ timeout: 60_000 });
  const key = sp.locator('.skey');
  await expect(key).toContainText('worst margin at CM_dc = 1.35 V', { timeout: 60_000 });

  const color = (label: string | RegExp) =>
    key.locator('.kitem', { hasText: label }).first().getAttribute('data-line-color');
  // Requirements take s1–s4 in the order the sheet lists them (the range ends' curves are
  // requirements too, after the authored ones); a fifth is ink.
  expect(await color('gain-spec')).toBe('var(--s1)');
  expect(await color('sr-spec')).toBe('var(--s2)');
  expect(await color('offset-spec')).toBe('var(--s3)');
  expect(await color('worst margin at CM_dc = 1 V')).toBe('var(--s4)');
  expect(await color('worst margin at CM_dc = 1.35 V')).toBe('var(--ink)');
  // Every advisory check is the same grey; a physical limit is ink.
  for (const id of ['gbw-spec', 'pm-spec', 'noise-spec', 'input-sat-margin'])
    expect(await color(id)).toBe('var(--advisory)');
  expect(await color('cm-not-below')).toBe('var(--ink)');
  expect(await color('cm-not-above')).toBe('var(--ink)');
  // The key draws each line's own width and dash.
  await expect(key.locator('.kitem', { hasText: 'gain-spec' }).locator('i')).toHaveAttribute(
    'style',
    /border-top: 2px solid var\(--s1\)/,
  );
  await expect(key.locator('.kitem', { hasText: 'gbw-spec' }).locator('i')).toHaveAttribute(
    'style',
    /border-top: 1\.5px dashed var\(--advisory\)/,
  );
  await expect(key.locator('.kitem', { hasText: 'cm-not-below' }).locator('i')).toHaveAttribute(
    'style',
    /border-top: 1px solid var\(--ink\)/,
  );

  // On the coarse demo pair the design is not calculated at either end of CM_dc's range: both spans
  // are hatched, the upper one reaching the end of the range, and the panel says so in words.
  const chart = sp.locator('.pchart');
  await expect(chart).toHaveAttribute('data-uncalculated', /^850m–\S+ \S+–1\.45$/);
  await expect(sp.locator('[data-uncalculated-note]')).toContainText(
    'where the engine could not calculate the design',
  );

  // One named result plotted instead of the margins: a single requirement-style line in s1,
  // and the same span hatched.
  const plot = sp.locator('[data-plot]');
  const name = await plot.locator('option').nth(1).getAttribute('value');
  await plot.selectOption(name!);
  await expect(sp.locator('[data-plot-curve]')).toHaveAttribute('data-plot-curve', name!);
  await expect(key.locator('.kitem')).toHaveCount(1);
  await expect(key.locator('.kitem i')).toHaveAttribute('style', /2px solid var\(--s1\)/);
  await expect(chart).toHaveAttribute('data-uncalculated', /–1\.45$/);
  expect(errors).toEqual([]);
});

test('margin chart: a sweep the engine calculates throughout has no hatched span', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.mostab.csv');
  await confirmImport(page);
  await page.getByRole('button', { name: '+ sheet' }).click();
  const sp = page.locator('.grid .panel').last();
  await sp.locator('.swsel select').first().selectOption('gm_id');
  await expect(sp.locator('.pchart canvas')).toBeVisible({ timeout: 60_000 });
  await expect(sp.locator('.feas[data-sweep-window]')).toContainText('feasible for gm_id');
  await expect(sp.locator('.pchart')).toHaveAttribute('data-uncalculated', '');
  await expect(sp.locator('[data-uncalculated-note]')).toHaveCount(0);
});
