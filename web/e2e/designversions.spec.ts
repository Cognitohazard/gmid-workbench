import { test, expect, type Locator, type Page } from '@playwright/test';
import { inPanel, valueField, whole } from './circuit';
import { designList, open, storedTables } from './helpers';

// A design whose sheet has changed for another design since: its mark, and the panel with both versions.

const shown = (page: Page): Locator => page.locator('.sheet:visible');
const versions = (page: Page) => {
  const sheet = shown(page);
  const panel = sheet.locator('[data-version-panel]');
  const list = designList(sheet);
  return {
    mark: sheet.locator('[data-version-mark]'),
    panel,
    trigger: list.locator('.qtrigger'),
    line: (name: string): Locator => list.locator('.qopt', { hasText: name }),
    row: (name: string): Locator =>
      panel.getByRole('row').filter({ has: page.getByRole('rowheader', { name }) }),
    button: (name: string): Locator => sheet.getByRole('button', { name, exact: true }),
    pick: async (name: string): Promise<void> => {
      await list.locator('.qtrigger').click();
      await list.locator('.qopt', { hasText: name }).first().click();
    },
  };
};

/** Ties the length of M3 to the one of M1. The row then has a button in place of the field. */
async function tieLength(page: Page): Promise<void> {
  const field = valueField(shown(page), 'L of M3');
  await field.fill('M1.L');
  await field.press('Enter');
}

/** Types the line of an equation in place of the one that the sheet has. */
async function typeEquation(page: Page, name: string, line: string): Promise<void> {
  const equations = shown(page).getByRole('region', { name: 'Equations' });
  await equations.getByTitle(`change ${name}`, { exact: true }).click();
  const field = shown(page).getByLabel(`equation of ${name}`, { exact: true });
  await field.fill(line);
  await field.press('Enter');
}

test('a design with an earlier version of the sheet takes the newer one, and undo gives it back', async ({
  page,
}) => {
  const { field } = await open(page, whole());
  const { mark, panel, trigger, line, row, button, pick } = versions(page);
  await button('Keep').click();
  await expect(mark).toHaveCount(0);

  // The sheet now ties what the kept design has as a number, and its gain is half of what it was.
  await tieLength(page);
  await typeEquation(page, 'Av', 'Av = M1.gm*Rout/4');
  await expect(mark).toHaveCount(0);
  await trigger.click();
  await expect(line('kept')).toContainText(/ · older version$/);
  await line('kept').click();

  await expect(mark).toHaveText('newer version');
  await mark.click();
  await expect(panel.getByRole('columnheader', { name: 'newer version' })).toHaveText(
    /^newer version\s*design 1$/,
  );
  await expect(row('L of M3')).toContainText(/500\snm.*as\sM1/);
  await expect(row('Av')).toHaveCount(1);
  await expect(panel.locator('[data-taken-out]')).toHaveText('Update takes out L of M3 500 nm.');
  // The gain of 25.6 dB goes below its limit of 20 dB.
  await expect(panel.locator('[data-verdict-change]')).toHaveText(
    /✗\s+With the newer version, kept \d\d:\d\d is non-compliant: Av/,
  );

  // The panel can lie over the row that the name of the requirement leads to, so it closes.
  await panel.locator('[data-verdict-change]').getByRole('button', { name: 'Av' }).click();
  await expect(panel).toHaveCount(0);
  await expect(field('Av')).toBeFocused();
  await mark.click();

  await panel.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(mark).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(field('L of M3')).toHaveCount(0);
  await button('Undo').click();
  await expect(field('L of M3')).toHaveValue('500 n');
  await expect(mark).toHaveText('newer version');
  await pick('design 1');
  await expect(mark).toHaveCount(0);
});

test('a design keeps its own version of the sheet until the sheet changes again', async ({
  page,
}) => {
  await open(page, whole());
  const { mark, panel, trigger, line, button, pick } = versions(page);
  await button('Keep').click();
  await tieLength(page);
  await pick('kept');
  await mark.click();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(mark).toBeFocused();
  await mark.click();
  await panel.getByRole('button', { name: 'Keep own version', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(mark).toHaveText('own version');

  await storedTables(page, 2);
  await page.reload();
  await expect(inPanel(page).design).toBeVisible();
  await expect(mark).toHaveText('own version');
  await mark.click();
  await expect(panel.getByRole('button')).toHaveText(['Use the newer version']);
  await expect(panel.locator('[data-taken-out]')).toHaveText(
    'The newer version takes out L of M3 500 nm.',
  );
  await pick('design 1');
  await expect(panel).toHaveCount(0);
  await trigger.click();
  await expect(line('kept')).toContainText('older version');
  await page.keyboard.press('Escape');

  await typeEquation(page, 'Av', 'Av = M1.gm*Rout*sqrt(-1)');
  await pick('kept');
  await expect(mark).toHaveText('newer version');
  await mark.click();
  await expect(panel.locator('[data-verdict-change]')).toHaveText(
    /\?\s+With the newer version, kept \d\d:\d\d is undetermined: Av gives no number\.$/,
  );
});

test('a design has one verdict on the screen, with the newer version and beside another design', async ({
  page,
}) => {
  const { type } = await open(page, whole());
  const { mark, panel, button, pick } = versions(page);
  const verdict = shown(page).locator('[data-feasibility]');
  // The length lies between two stored ones, so the gain of 23.69 dB has a table error of a few percent.
  await type('L of M1', '300n');
  await type('Av', '23.6');
  await button('Keep').click();
  // The gain is 23.56 dB now.
  await typeEquation(page, 'Av', 'Av = 0.985*M1.gm*Rout');
  await expect(verdict).toHaveText('◐ borderline');

  await pick('kept');
  await expect(verdict).toHaveText('✓ compliant');
  await mark.click();
  const change = panel.locator('[data-verdict-change]');
  await expect(change).toHaveText(
    /^\s*◐\s+With the newer version, kept \d\d:\d\d is borderline: Av\s*$/,
  );
  await panel.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(verdict).toHaveText('◐ borderline');

  await button('Compare').click();
  const compare = shown(page).locator('[data-compare-panel]');
  await compare.locator('.qtrigger').click();
  await compare.getByRole('option', { name: 'before the last change' }).click();
  await expect(compare.locator('[data-verdicts]')).toHaveText(/compliant\s*borderline/);
  const gain = compare.locator('[data-result]', { hasText: 'Av' });
  await expect(gain.locator('.g')).toHaveText(['!', '◐']);
});

test('the panel with the two versions is as wide as the head of the sheet on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await open(page, whole());
  const { mark, panel, button, pick } = versions(page);
  await button('Keep').click();
  await typeEquation(page, 'Av', 'Av = 2*M1.gm*Rout');
  await pick('kept');
  await mark.click();
  const box = (await panel.boundingBox())!;
  const head = (await shown(page).locator('.stitle').boundingBox())!;
  expect(box.x).toBeCloseTo(head.x, 0);
  expect(box.width).toBeCloseTo(head.width, 0);
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
