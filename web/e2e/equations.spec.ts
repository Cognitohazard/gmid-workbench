import { test, expect, type Page } from '@playwright/test';
import { addSheet, loadDemoPair, sheetTab } from './helpers';

/** The values of the telescopic OTA, which has some of the longest equations of the library. */
async function openValues(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, 'Telescopic');
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'details');
  await sp.locator('[data-values] > summary').click();
  const equation = (name: string) => sp.locator(`[data-item="value::${name}"] .eqbox`);
  await expect(equation('Rout')).toBeVisible();
  return equation;
}

const pastTheEdge = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('equations: a long equation breaks, then stacks its terms, then scrolls in its own box', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  const equation = await openValues(page, 1280);
  // At this width the noise sum has room for its terms side by side.
  await expect(equation('vn_in').locator('msqrt')).toBeVisible();
  await expect(equation('vn_in').locator('mtable')).toHaveCount(0);
  await expect(equation('GBW').locator('mfrac')).toBeVisible();
  expect(await pastTheEdge(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'e2e/__screens__/equations-1280.png' });

  await page.setViewportSize({ width: 400, height: 900 });
  // The offset has no room beside its name and its value. It takes the next line, and there the
  // width under the value too. The gain stays on the line of its name.
  const place = (name: string) =>
    equation(name).evaluate((el) => {
      const value = el.parentElement!.querySelector('.sval')!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return { below: box.top >= value.bottom - 1, under: box.right > value.left };
    });
  await expect.poll(() => place('vos')).toEqual({ below: true, under: true });
  expect(await place('Av')).toEqual({ below: false, under: false });
  await expect(equation('vn_in').locator('msqrt > mtable > mtr')).toHaveCount(3);
  await expect(equation('vn_in')).not.toHaveAttribute('tabindex');
  expect(await pastTheEdge(page)).toBeLessThanOrEqual(0);
  await equation('vn_in').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'e2e/__screens__/equations-400.png' });

  // Here the offset is too wide in every form, so its box scrolls and takes the focus.
  await page.setViewportSize({ width: 320, height: 900 });
  await expect(equation('vos')).toHaveAttribute('tabindex', '0');
  await expect(equation('vn_in')).not.toHaveAttribute('tabindex');

  // With room again, the terms stand side by side again.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(equation('vn_in').locator('mtable')).toHaveCount(0);
  await expect(equation('vos')).not.toHaveAttribute('tabindex');
  expect(errors).toEqual([]);
});

test('equations: the tooltip and a copy give the equation as typed', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const equation = await openValues(page, 1280);
  const typed = 'Gm_out/(2*pi*CL)';
  await expect(equation('GBW')).toHaveAttribute('title', typed);

  // A selection that starts inside the denominator still copies the whole equation.
  await equation('GBW')
    .locator('mfrac > :nth-child(2)')
    .evaluate((el) => window.getSelection()!.selectAllChildren(el));
  await page.keyboard.press('ControlOrMeta+c');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(typed);

  // Over two rows, each equation is as typed, with the text around it.
  await expect(page.locator('[data-item="value::Av"]')).not.toContainText('not calculated');
  await page.evaluate(() => {
    const row = (name: string) => document.querySelector(`[data-item="value::${name}"] .seq`)!;
    const range = document.createRange();
    range.setStartBefore(row('Av'));
    range.setEndAfter(row('GBW'));
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.press('ControlOrMeta+c');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/Av =\s*Gm_out\*Rout\s+[\d.]+/);
  expect(text).toContain(typed);
});
