import { test, expect, type Locator, type Page } from '@playwright/test';
import { inPanel, OTA, type Opened } from './circuit';
import { confirmImport, loadDemo, loadSheetFile, openAddMenu } from './helpers';

// The circuit of a sheet as a drawing, in the place of its rows. Each part shows a number and opens its row.

const SCREENS = 'e2e/__screens__';
const TABLES = ['demo-coarse.mostab.csv', 'pmos-demo-coarse.mostab.csv'];

interface OnCanvas extends Opened {
  part: (name: string) => Locator;
  node: (name: string) => Locator;
  /** Each row on the screen, by its id. */
  shownRows: () => Promise<string[]>;
}

async function openCanvas(page: Page, sheet: { title: string }): Promise<OnCanvas> {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(TABLES.map((name) => `e2e/fixtures/${name}`));
  await confirmImport(page);
  await loadSheetFile(page, sheet);
  const opened = inPanel(page);
  const { design } = opened;
  await expect(opened.row('transistors.0')).toBeVisible();
  await design.getByRole('button', { name: 'Canvas', exact: true }).click();
  const part = (name: string): Locator => design.locator(`[data-part="${name}"]`);
  await expect(part('M1')).toBeVisible();
  return {
    ...opened,
    part,
    node: (name) => design.locator(`[data-node="${name}"]`),
    shownRows: () =>
      design
        .locator('[data-parts] [data-row]:visible')
        .evaluateAll((all) => all.map((row) => (row as HTMLElement).dataset.row!)),
  };
}
/** The words that stand at a part or a node, without those beside the pointer. */
const textIn = async (group: Locator): Promise<string> =>
  (await group.locator('text').allTextContents()).join(' ').replace(/\s+/g, ' ').trim();
const COMPLETE = { ...OTA, imposed: { ...OTA.imposed, vinn: 'V_vinp' } };

test('a click on a part opens its row under the drawing', async ({ page }) => {
  const { design, part, node, field, type, shownRows } = await openCanvas(page, OTA);
  expect(await shownRows()).toEqual([]);
  // Blue is what is left to set, and grey is what stands outside the circuit.
  await expect(design.locator('[data-is-open]')).toHaveAttribute('data-node', 'vinn');
  await expect(design.locator('[data-part][data-is-outside]')).toHaveAttribute('data-part', 'CL');
  expect(await textIn(part('CL'))).toBe('load capacitor 2 pF');
  expect(await textIn(node('vdd'))).toBe('vdd1.8 V');
  expect(await textIn(node('ibias'))).toBe('ibias10 µA');
  // The headroom of M1 does not depend on V(vinn), and the one of M2 waits for it.
  await expect(part('M2').locator('[data-is-hatch]')).toHaveCount(1);
  await expect(part('M1')).toContainText(/\d+\smV$/);

  await node('vinn').click();
  expect(await shownRows()).toEqual(['imposed.vinn']);
  await type('V(vinn)', '1.1');
  await expect(node('vinn')).toContainText(/1.1\sV/);
  await expect(design.locator('[data-is-open]')).toHaveCount(0);
  await expect(part('M2')).toContainText(/\d+\smV$/);

  // A transistor comes with those that it shares its sizes with.
  await part('M5').click();
  expect(await shownRows()).toEqual(['transistors.4', 'transistors.5']);
  await expect(part('M5')).toHaveAttribute('aria-pressed', 'true');
  await expect(field('L of M6')).toBeVisible();
  await node('ibias').click();
  await expect(field('bias current')).toHaveValue('10 µ');
  await page.screenshot({ path: `${SCREENS}/canvas.png` });

  await design.getByRole('button', { name: 'Rows', exact: true }).click();
  await expect(part('M5')).toHaveCount(0);
  await expect(field('L of M1')).toBeVisible();
});

test('the drawing works from the keyboard', async ({ page }) => {
  const { part, field, shownRows } = await openCanvas(page, COMPLETE);
  await part('M6').focus();
  for (const next of ['M3', 'M1']) {
    await page.keyboard.press('Tab');
    await expect(part(next)).toBeFocused();
  }
  await part('M6').focus();
  await page.keyboard.press('Enter');
  await expect(field('L of M6')).toBeFocused();
  expect(await shownRows()).toContain('transistors.4');
});

test('each transistor shows the number that is picked, in red without enough headroom', async ({
  page,
}) => {
  const { design, part } = await openCanvas(page, {
    ...COMPLETE,
    headroom: { min: 0.25, kind: 'advisory' },
  });
  const show = design.locator('[data-canvas-show]');
  const missed = design.locator('[data-is-missed]');
  await expect(missed).toHaveText([/^\d+\smV$/]);
  await expect(part('M5').locator('[data-is-missed]')).toHaveCount(1);
  await expect(part('M5').locator('title')).toHaveText(/^headroom \d+\smV, and it needs 250\smV$/);
  await show.selectOption({ label: 'W' });
  await expect(part('M1')).toContainText(/[\d.]+\s[nµ]m$/);
  await expect(missed).toHaveText([/^[\d.]+\s[nµ]m$/]);
  // Without a number, only the headroom that is missed stands there.
  await show.selectOption({ label: 'off' });
  expect(await textIn(part('M1'))).toBe('M1');
  await expect(missed).toHaveText([/^\d+\smV$/]);
});

test('a part with a value to correct is red', async ({ page }) => {
  const { design, part, type } = await openCanvas(page, COMPLETE);
  const wrong = design.locator('[data-is-wrong]');
  await expect(wrong).toHaveCount(0);
  await part('M6').click();
  await type('L of M6', '2*');
  await expect(wrong).toHaveAttribute('data-part', 'M6');
  await expect(part('M6').locator('title')).toHaveText(/^Expected expression after \*\./);
  await type('L of M6', '1 µ');
  await expect(wrong).toHaveCount(0);
});

test('a link to an empty field opens its row under the drawing', async ({ page }) => {
  const { line, field, shownRows } = await openCanvas(page, OTA);
  await line.getByRole('button', { name: 'V(vinn)' }).click();
  await expect(field('V(vinn)')).toBeFocused();
  expect(await shownRows()).toEqual(['imposed.vinn']);
});

test('a phone has the rows alone', async ({ page }) => {
  const { design, row, part } = await openCanvas(page, COMPLETE);
  await page.setViewportSize({ width: 400, height: 900 });
  await expect(part('M1')).toHaveCount(0);
  await expect(design.getByRole('button', { name: 'Canvas', exact: true })).toHaveCount(0);
  await expect(row('transistors.0')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(part('M1')).toBeVisible();
});

test('the canvas of an empty sheet says where to start', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await (await openAddMenu(page)).locator('[data-new="empty"]').click();
  const { design } = inPanel(page);
  await design.getByRole('button', { name: 'Canvas', exact: true }).click();
  await expect(design.locator('[data-canvas-empty]')).toBeVisible();
});
