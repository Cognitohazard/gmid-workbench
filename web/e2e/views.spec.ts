import { test, expect } from '@playwright/test';
import { confirmImport, loadDemo } from './helpers';

// The chrome above the content: the QA summary, the app's view tabs, and Load as a button.

test('the QA summary is one line that opens and closes on click', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  const qa = page.locator('[data-qa]');
  const toggle = qa.locator('[data-qa-toggle]');
  // The demo table has findings, so the summary opens to them.
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toContainText('nmos_demo');
  await expect(toggle).toContainText(
    '1 table checked · nmos_demo · tt · 27°C: 1 warning (4 lengths)',
  );
  // The count matches the list: the four lengths are one folded line.
  await expect(page.locator('[data-qa] .qalist [data-rule]')).toHaveCount(1);
  await expect(toggle).toContainText('click to close');
  await expect(qa.locator('.qalist')).toBeVisible();
  // The four findings, one per length, read as one line that lists the lengths, quantities
  // typeset and lengths in engineering notation; the rule's code is data, not words.
  const line = qa.locator('.qalist .w[data-rule="no-saturation"]');
  await expect(line).toHaveCount(1);
  await expect(line).toHaveText(
    '≈gds never falls along VDS at L = 180 nm, 500 nm, 1 µm, 2 µm: the device may not reach saturation',
  );
  await expect(line.locator('sub').first()).toHaveText('ds');
  await expect(qa.locator('.qalist')).not.toContainText('no-saturation');
  await expect(qa.locator('.qalist')).not.toContainText('e-7');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toContainText('click to open');
  await expect(qa.locator('.qalist')).toBeHidden();
  // Closed, it is one line: the mock's QA row is about 30 px, and two lines would be far taller.
  expect((await qa.boundingBox())!.height).toBeLessThanOrEqual(30);

  // The keyboard opens it again.
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(qa.locator('.qalist')).toBeVisible();
});

test('the views are 32 px tabs; the sizer and the picker each take the full width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await loadDemo(page);
  const tabs = page.locator('[role="tablist"][aria-label="views"]');
  await expect(tabs.getByRole('tab')).toHaveText(['Viewer', 'Sizer', 'Sheets', 'Picker']);
  expect((await tabs.boundingBox())!.height).toBe(32);
  await expect(page.locator('[data-view="viewer"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#pane-viewer')).toBeVisible();

  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  await expect(sizer).toBeVisible();
  await expect(page.locator('#pane-viewer')).toBeHidden();
  // Full width: the sizer spans the window, not a drawer beside the charts.
  expect((await sizer.boundingBox())!.width).toBeGreaterThan(1200);
  // Its header names the device beside L. The viewer's row is not shown: the sizer's own Bias
  // fields are the bias it reads, once.
  await expect(sizer.locator('[data-sizer-device]')).toHaveText('nmos_demo · tt · 27°C');
  await expect(page.locator('[data-viewbar]')).toHaveCount(0);
  await expect(sizer.locator('.bax input').first()).toBeVisible();

  // Arrow keys move between views, and focus follows.
  await page.locator('[data-view="sizer"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-view="sheets"]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-view="picker"]')).toBeFocused();
  await expect(page.locator('[data-view="picker"]')).toHaveAttribute('aria-selected', 'true');
  const picker = page.locator('aside.picker');
  await expect(picker).toBeVisible();
  expect((await picker.boundingBox())!.width).toBeGreaterThan(1200);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-view="viewer"]')).toBeFocused();
  await expect(page.locator('#pane-viewer')).toBeVisible();

  // What a view holds survives a look at another: a typed sizing is still there (the sizer keeps
  // its problem in this browser while its view is not shown).
  await page.locator('[data-view="sizer"]').click();
  await sizer.getByPlaceholder('1/V').fill('15');
  await page.locator('[data-view="viewer"]').click();
  await page.locator('[data-view="sizer"]').click();
  await expect(sizer.getByPlaceholder('1/V')).toHaveValue('15');
});

test('Load is a button in the tab order that opens the file chooser', async ({ page }) => {
  // Start waiting for the chooser before the page loads. Playwright turns on file-chooser
  // interception only when the first listener is added, and does not wait for the browser to
  // confirm it; a listener added just before the key press can lose that race on a busy page,
  // and the chooser the press opens is then never reported.
  const chooser = page.waitForEvent('filechooser');
  await page.goto('/');
  const load = page.locator('[data-load]');
  await expect(load).toHaveText('Load tables');
  // Reached by the keyboard from the top of the page.
  await page.locator('body').press('Tab');
  for (let i = 0; i < 10 && !(await load.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press('Tab');
  await expect(load).toBeFocused();
  await page.keyboard.press('Enter');
  await (await chooser).setFiles('e2e/fixtures/demo-coarse.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
  await expect(page.locator('.load input[type=file]')).toHaveAttribute(
    'aria-label',
    /mostab \.csv tables/,
  );
});

test('the QA summary counts the device’s findings and opens to another table’s', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  // A second table claiming the same condition: each table validates on its own, and the device
  // reports the duplicate. The summary counts it and does not read clean.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-tt-alt.mostab.csv');
  await confirmImport(page);
  const qa = page.locator('[data-qa]');
  await expect(qa.locator('[data-qa-toggle]')).toContainText('2 tables checked');
  await expect(qa.locator('.qalist')).toContainText('2 loaded tables claim "nmos_demo" at tt');
  // The other table's findings are one click away from the list.
  const other = qa.locator('[data-qa-other]');
  await expect(other).toHaveCount(1);
  await expect(other).toContainText('1 warning (4 lengths)');
});

test('a table QA finds nothing in reads clean, closed, and opens to its provenance', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-clean.mostab.csv');
  await confirmImport(page);
  const qa = page.locator('[data-qa]');
  const toggle = qa.locator('[data-qa-toggle]');
  await expect(toggle).toContainText('1 table checked · nmos_clean · tt · 27°C: no warnings');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(qa.locator('.qalist')).toBeHidden();
  await expect(qa.locator('.g').first()).toHaveText('✓');
  // Open, it lists no finding, only where the table came from.
  await toggle.click();
  await expect(qa.locator('.qalist .w')).toHaveCount(0);
  await expect(qa.locator('[data-provenance]')).toContainText('nmos_clean');
});
