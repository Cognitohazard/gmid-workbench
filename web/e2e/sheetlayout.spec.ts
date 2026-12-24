import { test, expect, type Page } from '@playwright/test';
import { addSheet, confirmImport, copyResults, pickSheet, sheetSide, sheetTab } from './helpers';

// The layout of the sheet panel: the verdict above four tabs, two columns in the Design tab from
// a panel width of 64 rem, one column at a time below it, and one sheet in its own scroll box.

async function ota(page: Page) {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/pmos-twin.mostab.csv']);
  await confirmImport(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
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
  const tabs = sp.locator('[role="tablist"] [role="tab"]');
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
  await sp.locator('.swsel select').first().selectOption('CM_dc');
  await expect(tabs.nth(1)).toHaveText(/^Sweep · \S/);
  await sheetTab(sp, 'sensitivity');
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

test('sheet layout: from 64 rem the result column stands beside the design and stays in view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const sp = await ota(page);
  const design = sp.locator('[data-column="design"]');
  const result = sp.locator('[data-column="result"]');
  await expect(design).toBeVisible();
  await expect(result).toBeVisible();
  await expect(sp.locator('[data-side-switch]')).toBeHidden();
  // The design column opens with the targets, then the circuit's environment, the choices and what
  // a search finds; the result column with the checks under the condition controls.
  const groups = await design
    .locator('[data-param-group]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-group')));
  expect(groups).toEqual(['Targets', 'Spec', 'Choices', 'Found']);
  await expect(result.locator('.srules')).toBeVisible();

  // The page never scrolls: the sheet scrolls in its own box, and the result column stays put.
  const sheet = sp.locator('.sheet');
  expect(await sheet.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
  // Scrolled, the head row, the verdict and the tabs stay at the top of the sheet's box, and the
  // result column sticks under the tabs and stays there.
  const tabsBox = async () => (await sp.locator('.stabs').boundingBox())!;
  const before = await tabsBox();
  const head = (await sp.locator('.shead').boundingBox())!.y;
  await sheet.evaluate((e) => (e.scrollTop = 400));
  await expect.poll(async () => sheet.evaluate((e) => e.scrollTop)).toBeGreaterThan(300);
  expect(Math.abs((await sp.locator('.shead').boundingBox())!.y - head)).toBeLessThan(2);
  await expect(sp.locator('[data-verdict-sentence]')).toBeInViewport();
  expect(Math.abs((await tabsBox()).y - before.y)).toBeLessThan(2);
  const stuck = (await result.boundingBox())!.y;
  expect(stuck).toBeGreaterThanOrEqual(before.y + before.height - 1);
  expect(stuck - (before.y + before.height)).toBeLessThan(24);
  await sheet.evaluate((e) => (e.scrollTop = e.scrollHeight));
  expect(Math.abs((await result.boundingBox())!.y - stuck)).toBeLessThan(2);
  // Nothing scrolled under the top block shows through it.
  const covered = await sp.evaluate((panel) => {
    const tabs = panel.querySelector('.stabs')!.getBoundingClientRect();
    const hit = document.elementFromPoint(tabs.right - 4, tabs.top + tabs.height / 2);
    return !!hit?.closest('.stop');
  });
  expect(covered).toBe(true);
  await expect(result.locator('.srules')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(800);
  // A result taller than the box scrolls in its own column.
  const own = await result.evaluate((e) => getComputedStyle(e).overflowY);
  expect(own).toBe('auto');
  const sheetBox = (await sheet.boundingBox())!;
  expect((await result.boundingBox())!.height).toBeLessThanOrEqual(sheetBox.height + 1);

  // Copy results and the netlist export share one Export menu.
  const menu = sp.locator('[data-export-menu]');
  await expect(menu.locator('summary')).toHaveText('Export ▾', { useInnerText: true });
  await menu.locator('summary').click();
  await expect(menu.locator('[data-copy-results]')).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Netlist…' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).not.toHaveAttribute('open');
});

test('sheet layout: below 64 rem a switch shows the design or the result, and Export is More', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 800 });
  const sp = await ota(page);
  const design = sp.locator('[data-column="design"]');
  const result = sp.locator('[data-column="result"]');
  await expect(sp.locator('[data-side-switch]')).toBeVisible();
  await expect(design).toBeVisible();
  await expect(result).toBeHidden();
  await sheetSide(sp, 'result');
  await expect(design).toBeHidden();
  await expect(result.locator('.srules')).toBeVisible();
  // The verdict stays above the switch, and the page does not scroll sideways.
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

test('sheet layout: a link to a check opens the tab and the column that hold it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 800 });
  const sp = await ota(page);
  await sheetTab(sp, 'details');
  // The verdict names the failing check; its link goes to the check's row in the result column.
  await sp.locator('[data-verdict-sentence] .iref').first().click();
  await expect(sp.locator('[data-sheet-tab="design"]')).toHaveAttribute('aria-selected', 'true');
  await expect(sp.locator('[data-column="result"]')).toBeVisible();
  await expect(sp.locator('.srules tr[data-check="offset-spec"]')).toBeInViewport();
});
