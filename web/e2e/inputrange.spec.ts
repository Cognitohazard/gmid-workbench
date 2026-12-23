// The row of the input range (docs/ui.md, "The input range"): its values and its bar, what a click on
// a name opens, the checks that it stands for, an edit, several conditions, and a phone width.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { addSheet, confirmImport, loadDemoPair, pickSheet, sheetSide } from './helpers';

const rowOf = (sp: Locator) => sp.locator('[data-input-range]');
const barOf = (sp: Locator) => sp.locator('[data-input-range-bar]');
const spoken = (sp: Locator) => barOf(sp).getByRole('img');
const rowsOf = (sp: Locator, id: string) => sp.locator(`tr[data-check="${id}"]`);

async function open(page: Page, title: string) {
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, title);
  return sp;
}

async function setField(sp: Locator, name: string, value: string) {
  const field = sp.locator(`[data-param="${name}"] input:not([type="range"])`);
  await field.fill(value);
  await field.press('Tab');
}

test('the input range: its ends, what sets them, and what a click opens', async ({ page }) => {
  await page.goto('/');
  await loadDemoPair(page);
  const sp = await open(page, '5T OTA');
  const row = rowOf(sp);
  await expect(row).toHaveAttribute('data-input-range', 'pass');
  await expect(row).toContainText(
    /✓input range\s*0\.\d+ to 1\.\d+\sV \/ 1 to 1\.35\sV\s*\+\d+\smV/,
  );
  await expect(spoken(sp)).toHaveAccessibleName(
    /^input range from 0\sV to 1\.8\sV, transistor tail leaves saturation below 0\.\d+\sV, transistor in leaves saturation above 1\.\d+\sV, asked for 1 to 1\.35\sV, typed 1\.1\sV$/,
  );
  // The row stands directly below the saturation of the transistors.
  const names = sp.locator('.srules tr:not(.rsubrow) > td.name .rid');
  const texts = await names.allInnerTexts();
  expect(texts[texts.indexOf('input range') - 1]).toMatch(/^saturation of /);

  // The bar shows these two comparisons, so they take no row while they hold.
  await expect(rowsOf(sp, 'cm-not-below')).toHaveCount(0);
  await expect(rowsOf(sp, 'cm-not-above')).toHaveCount(0);

  // The name of the transistor at an end stands outside its bracket, and opens its card.
  const bar = barOf(sp);
  const tail = bar.getByRole('button', { name: 'tail' });
  await expect(tail).toHaveAttribute('title', /^leaves saturation below 0\.\d+\sV$/);
  const place = async (l: Locator) => (await l.boundingBox())!;
  const [name, bracket] = [await place(tail), await place(bar.locator('.br').first())];
  expect(name.x + name.width).toBeLessThanOrEqual(bracket.x + 0.5);
  await tail.click();
  await expect(sp.locator('.suse[data-block="tail"]')).toHaveClass(/sflash/);

  // The explanation is one click away.
  await row.getByRole('button', { name: 'input range' }).click();
  await expect(sp.getByText(/Transistor in leaves saturation above 1\.\d+/)).toBeVisible();
});

test('the input range follows an edit, and a comparison that fails shows its row', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  const sp = await open(page, '5T OTA');
  const row = rowOf(sp);
  await expect(row).toHaveAttribute('data-input-range', 'pass');

  // Until the new range is known, the old one stays in grey, with no mark.
  const seen = await row.evaluateHandle((el) => {
    const states: string[] = [];
    const note = () =>
      states.push(`${el.className.includes('outdated')} ${el.querySelector('.g')!.textContent}`);
    new MutationObserver(note).observe(el, { attributes: true, subtree: true, childList: true });
    return states;
  });
  await setField(sp, 'CM_hi', '1.7');
  await expect(row).toHaveAttribute('data-input-range', 'fail');
  await expect(row).toContainText(/✗input range.*\/ 1 to 1\.7\sV\s*−\d+\smV/);
  expect(await seen.evaluate((s) => s.filter((x) => x.startsWith('true')))).toContain('true ');

  // The typed input voltage is outside the asked range: that check fails, so it has its row.
  await setField(sp, 'CM_lo', '1.2');
  await expect(rowsOf(sp, 'cm-not-below')).toHaveAttribute('class', /st-fail/);
  await expect(rowsOf(sp, 'cm-not-above')).toHaveCount(0);
});

test('a sheet that asks for no input range gets no mark, and one with no input gets no row', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  const sp = await open(page, 'Two-stage Miller OTA');
  await expect(rowOf(sp)).toContainText(/input range\s*0\.\d+ to 1\.\d+\sV/);
  await expect(rowOf(sp)).toHaveAttribute('data-input-range', '');
  await expect(barOf(sp).locator('[data-asked-range]')).toHaveCount(0);
  await pickSheet(sp, 'Common gate');
  await expect(sp.locator('[data-check]').first()).toBeVisible();
  await expect(rowOf(sp)).toHaveCount(0);
});

test('over several conditions, the row names the one with the smallest margin', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(
      ['demo', 'demo-ss', 'pmos-twin', 'pmos-twin-ss'].map((f) => `e2e/fixtures/${f}.mostab.csv`),
    );
  await confirmImport(page);
  const sp = await open(page, 'Differential pair + tail');
  await sp.locator('[data-mode="all"]').click();
  await expect(sp.locator('[data-input-range-sub]')).toContainText(/worst [+−]\d+\smV at (ss|tt)/);
  await expect(rowOf(sp)).toHaveAttribute('data-input-range', /pass|fail/);
});

test('at a phone width the bar keeps inside the panel, with each name whole', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto('/');
  await loadDemoPair(page);
  const sp = await open(page, '5T OTA');
  await sheetSide(sp, 'result');
  await expect(rowOf(sp)).toHaveAttribute('data-input-range', 'pass');
  const panel = (await sp.boundingBox())!;
  for (const part of [barOf(sp), ...(await barOf(sp).getByRole('button').all())]) {
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(panel.x);
    expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width);
  }
});
