import { test, expect, type Locator, type Page } from '@playwright/test';
import { requirement } from './circuit';
import { addSheet, confirmImport, copyResults, pickSweep, sheetTab } from './helpers';

// The layout of the sheet panel: the verdict above four tabs, two columns in the Design tab from
// a panel width of 64 rem, one column below it, and one sheet in its own scroll box.

async function ota(page: Page) {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.gmid', 'e2e/fixtures/pmos-twin.gmid']);
  await confirmImport(page);
  await addSheet(page, '5T OTA');
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  return sp;
}

test('sheet layout: the verdict stays above four tabs, each label says what its tab holds', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 800 });
  const sp = await ota(page);
  const tabs = sp.locator('[data-sheet-tab]');
  await expect(tabs).toHaveText([/^Design$/, /^Sweep$/, /^Sensitivity$/, /^Details · \d+ notes?$/]);
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');

  // The verdict sentence is in view in every tab.
  const sentence = sp.locator('[data-verdict-sentence]');
  for (const t of ['sweep', 'sensitivity', 'details', 'design'] as const) {
    await sheetTab(sp, t);
    await expect(sentence).toBeInViewport();
    await expect(sp.locator(`[data-pane="${t}"]`)).toBeVisible();
    await expect(sp.locator('[data-pane]:visible')).toHaveCount(1);
  }

  // A sweep names its parameter on the tab, and a search for the feasible ranges says so on its own.
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'CM_dc');
  await expect(tabs.nth(1)).toHaveText(/^Sweep · \S/);
  await sheetTab(sp, 'sensitivity');
  // The Sweep tab started the search for the range of its value, and the button would stop that one.
  await expect(tabs.nth(2)).toHaveText('Sensitivity');
  await sp.locator('[data-find-ranges]').click();
  await expect(tabs.nth(2)).toHaveText('Sensitivity · running');
  await sp.locator('[data-find-ranges]').click();
  await expect(tabs.nth(2)).toHaveText('Sensitivity');

  // The arrow keys move between the tabs.
  await tabs.nth(2).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.nth(3)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  expect(errors).toEqual([]);
});

test('sheet layout: from 64 rem the circuit stands beside the requirements, under a head that stays', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const sp = await ota(page);
  const box = async (locator: Locator) => (await locator.boundingBox())!;
  const requirements = sp.locator('.requirements');
  const circuit = sp.locator('[data-parts]');
  const [left, right] = [await box(requirements), await box(circuit)];
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
  expect(Math.abs((await box(sp.locator('.left'))).y - right.y)).toBeLessThan(2);
  expect((await box(sp.locator('section.equations'))).x).toBe(left.x);

  // The page never scrolls: the sheet scrolls in its own box, and the head row, the verdict and the
  // tabs stay at its top.
  const sheet = sp.locator('.sheet');
  expect(await sheet.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
  const tabs = await box(sp.locator('.stabs'));
  const head = await box(sp.locator('.shead'));
  await sheet.evaluate((e) => (e.scrollTop = 400));
  await expect.poll(() => sheet.evaluate((e) => e.scrollTop)).toBeGreaterThan(300);
  expect(Math.abs((await box(sp.locator('.shead'))).y - head.y)).toBeLessThan(2);
  expect(Math.abs((await box(sp.locator('.stabs'))).y - tabs.y)).toBeLessThan(2);
  await expect(sp.locator('[data-verdict-sentence]')).toBeInViewport();
  // Nothing scrolled under the top block shows through it.
  const covered = await sp.evaluate((panel) => {
    const tabs = panel.querySelector('.stabs')!.getBoundingClientRect();
    const hit = document.elementFromPoint(tabs.right - 4, tabs.top + tabs.height / 2);
    return !!hit?.closest('.stop');
  });
  expect(covered).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(800);

  // Copy results and the netlist export share one Export menu.
  const menu = sp.locator('[data-export-menu]');
  await expect(menu.locator('summary')).toHaveText('Export ▾', { useInnerText: true });
  await menu.locator('summary').click();
  await expect(menu.locator('[data-copy-results]')).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Netlist…' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).not.toHaveAttribute('open');
});

test('sheet layout: below 64 rem the groups stand in one column, and Export is More', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 800 });
  const sp = await ota(page);
  // The corners stand first, then the requirements, the circuit and the equations.
  const tops = await Promise.all(
    ['.before', '.requirements', '[data-parts] .tools', 'section.equations'].map(
      async (part) => (await sp.locator(part).first().boundingBox())!.y,
    ),
  );
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  await expect(sp.locator('[data-verdict-sentence]')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);

  // Export moves into More; Copy results is still in it.
  await expect(sp.locator('[data-export-menu] summary')).toHaveText('More ▾', {
    useInnerText: true,
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await copyResults(sp);
  await expect(sp.locator('.scopied')).toBeVisible();
});

test('sheet layout: a link to a requirement opens the tab that holds it', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  const sp = await ota(page);
  await sheetTab(sp, 'details');
  // The verdict names the requirement that fails, and its link goes to the row.
  await sp.locator('[data-verdict-sentence] [data-ref="requirement::offset-spec"]').first().click();
  await expect(sp.locator('[data-sheet-tab="design"]')).toHaveAttribute('aria-selected', 'true');
  await expect(requirement(sp, 'offset')).toBeInViewport();
});
