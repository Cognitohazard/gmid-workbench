import { test, expect, type Locator, type Page } from '@playwright/test';
import { inPanel, N, P, table, typeValue, valueField, whole } from './circuit';
import { addSheet, confirmImport, designList, open, pickQuantity, storedTables } from './helpers';

// The designs of one sheet, in the list beside its title.

const shown = (page: Page): Locator => page.locator('.sheet:visible');

/** The list of the designs of the shown sheet. */
const list = (page: Page) => {
  const root = designList(shown(page));
  const trigger = root.locator('.qtrigger');
  const lines = root.getByRole('option');
  return {
    trigger,
    lines,
    name: root.getByRole('textbox', { name: 'Title of the design' }),
    line: (name: string): Locator => root.locator('.qopt', { hasText: name }),
    /** Opens the list, and picks the line with this name. */
    pick: async (name: string): Promise<void> => {
      await trigger.click();
      await root.locator('.qopt', { hasText: name }).first().click();
    },
  };
};
const button = (page: Page, name: string): Locator =>
  shown(page).getByRole('button', { name, exact: true });
const verdict = (page: Page): Locator => shown(page).locator('[data-feasibility]');

test('each design of a sheet keeps its numbers and its undo, and a reload brings all of them back', async ({
  page,
}) => {
  const { type, field, line: verdictLine } = await open(page, whole());
  const { trigger, lines, pick } = list(page);
  await expect(trigger).toHaveText(/^design 1/);
  await type('gm/ID of M1', '15');

  await pick('+ design');
  await expect(trigger).toHaveText(/^design 2/);
  await expect(field('gm/ID of M1')).toHaveValue('');
  await expect(verdictLine).not.toContainText('Feasible');
  await expect(button(page, 'Undo')).toHaveAttribute('aria-disabled', 'true');
  await type('gm/ID of M1', '20');

  await trigger.click();
  await expect(trigger.locator('.qsym')).toHaveText('design 2');
  // My library has the sheet with the numbers of the file, so the list has no example.
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0)).toHaveText(/^design 1\s*SR ≥ 5\sV\/µs, .* more$/);
  await expect(lines.nth(1)).toHaveText(/^design 2\s*rename$/);
  await expect(lines.nth(2)).toHaveText('+ design');
  await lines.nth(0).click();
  await expect(field('gm/ID of M1')).toHaveValue('15');
  await expect(verdict(page)).toHaveAttribute('data-verdict', 'feasible');

  // `Undo` belongs to the open design, and it never opens another one.
  await button(page, 'Undo').click();
  await expect(field('gm/ID of M1')).toHaveValue('12');
  await expect(trigger).toHaveText(/^design 1/);
  await expect(button(page, 'Undo')).toHaveAttribute('aria-disabled', 'true');
  await pick('design 2');
  await expect(field('gm/ID of M1')).toHaveValue('20');
  await expect(button(page, 'Undo')).toHaveAttribute('aria-disabled', 'false');

  await storedTables(page, 2);
  await page.reload();
  await expect(inPanel(page).design).toBeVisible();
  await expect(trigger).toHaveText(/^design 2/);
  await expect(field('gm/ID of M1')).toHaveValue('20');
  await pick('design 1');
  await expect(field('gm/ID of M1')).toHaveValue('12');
});

test('a changed connection stays in the open design, and the others keep their version of the sheet', async ({
  page,
}) => {
  const { type, field } = await open(page, whole());
  const { trigger, pick } = list(page);
  await button(page, 'Keep').click();
  // An expression belongs to the sheet.
  await type('gm/ID of M3', 'M1.gm_id');
  await expect(verdict(page)).toHaveAttribute('data-verdict', /feasible|non-compliant/);
  await pick('kept');
  await expect(trigger).toHaveText(/^kept \d\d:\d\d/);
  await expect(field('gm/ID of M3')).toHaveValue('8');
  await pick('design 1');
  await expect(field('gm/ID of M3')).toHaveValue(/M1/);
});

test('the file of a design has its name where the sheet has several', async ({ page }) => {
  await open(page, whole());
  const { pick } = list(page);
  const saved = async (): Promise<string> => {
    const file = page.waitForEvent('download');
    await shown(page).locator('[data-export-menu] > summary').click();
    await shown(page).getByRole('menuitem', { name: 'design, with its sheet' }).click();
    return (await file).suggestedFilename();
  };
  const alone = await saved();
  await button(page, 'Keep').click();
  expect(await saved()).toBe(alone.replace('.json', '-design-1.json'));
  await pick('kept');
  expect(await saved()).toMatch(/-kept-\d\d-\d\d\.json$/);
});

test('the open design is renamed in its line, and two designs never have one name', async ({
  page,
}) => {
  await open(page, whole());
  const { trigger, name, pick, line } = list(page);
  await pick('rename');
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('design 1');
  await name.fill('ADC buffer');
  await page.keyboard.press('Enter');
  await expect(trigger).toHaveText(/^ADC buffer/);
  await expect(trigger).toBeFocused();

  // `Escape` and an empty text keep the name.
  for (const [text, key] of [
    ['bias loop', 'Escape'],
    [' ', 'Enter'],
  ]) {
    await pick('rename');
    await name.fill(text);
    await page.keyboard.press(key);
    await expect(trigger).toHaveText(/^ADC buffer/);
  }

  await pick('+ design');
  await pick('rename');
  await name.fill('ADC buffer');
  // The field keeps the text when it is left.
  await shown(page).getByLabel('Title of the sheet').click();
  await expect(trigger).toHaveText(/^ADC buffer \(2\)/);
  await button(page, 'Undo').click();
  await expect(trigger).toHaveText(/^design 1/);
  await trigger.click();
  await expect(line('ADC buffer')).toHaveCount(1);
});

test('the example of the library never changes, and its numbers fill the design that is empty', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles([table(N), table(P)]);
  await confirmImport(page);
  await addSheet(page, '5T OTA', { empty: true });
  const { trigger, lines, pick, line } = list(page);
  const field = valueField(shown(page), 'gm/ID of in');
  await expect(field).toHaveValue('');
  // Every number differs from an empty design, so the line of the example has only its name.
  await trigger.click();
  await expect(line('example')).toHaveText('example');
  await page.keyboard.press('Escape');
  await shown(page).locator('[data-use-example]').click();
  await expect(trigger).toHaveText(/^design 1/);
  await expect(field).not.toHaveValue('');
  const ofExample = await field.inputValue();
  await typeValue(shown(page), 'gm/ID of in', '21');

  // The example stands last, before the entry for a new design.
  await trigger.click();
  await expect(lines.nth(1)).toHaveText(new RegExp(`^example\\s*.*${ofExample}`));
  await lines.nth(1).click();
  await expect(field).toHaveValue(ofExample);
  await trigger.click();
  await expect(line('design 1')).toContainText('21');
  await expect(line('example')).toHaveText('example');
  await page.keyboard.press('Escape');

  await typeValue(shown(page), 'gm/ID of in', '9');
  await expect(trigger).toHaveText(/^design 2/);
  await expect(field).toHaveValue('9');
  await button(page, 'Undo').click();
  await expect(trigger).toHaveText(/^design 2/);
  await expect(field).toHaveValue(ofExample);
  await pick('example');
  await expect(field).toHaveValue(ofExample);
  await pick('design 1');
  await expect(field).toHaveValue('21');
});

test('a sheet with two designs asks before it closes, and the letters of a name go to its line', async ({
  page,
}) => {
  const { type } = await open(page, whole());
  const { trigger, pick, line } = list(page);
  await pick('+ design');
  // An empty design is nothing to lose, so it doesn't count.
  await type('gm/ID of M1', '20');
  await pick('rename');
  await list(page).name.fill('bias loop');
  await page.keyboard.press('Enter');
  await trigger.click();
  await page.keyboard.type('bi');
  await expect(line('bias loop')).toBeFocused();
  await page.keyboard.type('x');
  await page.keyboard.press('Escape');

  const close = shown(page).locator('.sclose');
  const question = shown(page).getByRole('group', {
    name: 'Close OTA with a circuit with its 2 designs?',
  });
  await close.click();
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(close).toBeFocused();
  await close.click();
  await question.getByRole('button', { name: 'Close' }).click();
  await expect(shown(page)).toHaveCount(0);
});

test('the list is as wide as the head of the sheet on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await open(page, whole());
  const { trigger } = list(page);
  await button(page, 'Keep').click();
  await trigger.click();
  const menu = (await designList(shown(page)).locator('.qmenu').boundingBox())!;
  const head = (await shown(page).locator('.stitle').boundingBox())!;
  expect(menu.x).toBeCloseTo(head.x, 0);
  expect(menu.width).toBeCloseTo(head.width, 0);
  const below = (await trigger.boundingBox())!;
  expect(menu.y).toBeGreaterThanOrEqual(below.y + below.height);
  await page.keyboard.press('Escape');
  await pickQuantity(designList(shown(page)), '+');
  await expect(trigger).toHaveText(/^design 2/);
});
