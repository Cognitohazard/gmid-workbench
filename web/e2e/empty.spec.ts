import { test, expect } from '@playwright/test';
import { loadDemo, openSettings } from './helpers';

// An empty screen says what is missing and offers the action that fills it. A control that
// cannot be used keeps its place and its label, stays in the tab order, and says why: in a line
// under it, or, in a dense row, in its tooltip and its description.

const SCREENS = 'e2e/__screens__';

test('empty states: the bench with no tables, and a tab with no panels, each offer their action', async ({
  page,
}) => {
  await page.goto('/');
  const empty = page.locator('[data-empty="no-tables"]');
  await expect(empty).toContainText('No tables loaded');
  await expect(empty).toContainText('Nothing leaves this machine');
  // Load tables opens the file chooser, as the header's Load does.
  const chooser = page.waitForEvent('filechooser');
  await empty.locator('[data-empty-load]').click();
  await chooser;
  await page.screenshot({ path: `${SCREENS}/empty-bench.png` });

  await loadDemo(page);
  await page.locator('.tab.add').click();
  const tab = page.locator('[data-empty="no-panels"]');
  await expect(tab).toContainText('This tab is empty');
  await tab.locator('[data-empty-panel]').click();
  await expect(page.locator('.grid .panel')).toHaveCount(1);
  await expect(tab).toHaveCount(0);
});

test('disabled controls: one condition keeps the corner choices in place, focusable, with the reason', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await page.getByRole('button', { name: '+ sheet' }).click();
  const sp = page.locator('.grid .panel').last();
  const ctl = sp.locator('[data-corner-conditions]');
  await expect(ctl).toBeVisible();
  const all = ctl.locator('[data-mode="all"]');
  const why = sp.locator('[data-corner-why]');
  await expect(why).toHaveText('nmos_demo has one condition, tt');
  for (const m of ['chosen', 'all']) {
    const b = ctl.locator(`[data-mode="${m}"]`);
    await expect(b).toHaveAttribute('aria-disabled', 'true');
    await expect(b).toHaveAttribute('aria-describedby', 'corner-why');
  }
  // In the tab order: the keyboard reaches it from the choice before it.
  await ctl.locator('[data-mode="chosen"]').focus();
  await page.keyboard.press('Tab');
  await expect(all).toBeFocused();
  // And it does nothing, by mouse or by key (forced: a test runner will not click a control
  // marked disabled on its own).
  await all.click({ force: true });
  await page.keyboard.press('Enter');
  await expect(all).toHaveAttribute('aria-pressed', 'false');
  await expect(ctl.locator('[data-mode="base"]')).toHaveAttribute('aria-pressed', 'true');
  await sp.screenshot({ path: `${SCREENS}/disabled-corners.png` });
});

test('disabled controls: a reset at its default is focusable and says why in its description', async ({
  page,
}) => {
  await page.goto('/');
  const dlg = await openSettings(page, 'solver');
  const reset = dlg.locator('[data-setting="nearMiss"]').getByRole('button', { name: 'Reset' });
  await expect(reset).toHaveAttribute('aria-disabled', 'true');
  await expect(reset).toHaveAttribute('aria-description', 'already at its default');
  await reset.focus();
  await expect(reset).toBeFocused();
  // Once there is something to reset, it can be used, and says nothing more.
  const field = dlg.locator('[data-setting="nearMiss"] input');
  await field.fill('0.1');
  await field.press('Enter');
  await expect(reset).not.toHaveAttribute('aria-disabled', 'true');
  await expect(reset).not.toHaveAttribute('aria-description');
  await reset.click();
  await expect(field).toHaveValue('0.05');
});
