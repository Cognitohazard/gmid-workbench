import { expect, test, type Page } from '@playwright/test';
import { projectOf } from '../../src/sheet/file';
import { ratioMirror } from '../../src/sheet/file/file.fixtures';
import { libraryFile, open, openList } from './helpers';

// The grey lines that say how far a small error moves a value: a node that only output resistances hold, and
// typed values that fix a node only weakly. Each has a list and advice that a press follows.

/** The common-source stage of the library without the loop around its output, with a supply from `least`. At 1.19 V,
 *  its output leaves its limit. */
const stage = (least = 1.19) =>
  libraryFile('stages/cs-amp-current-source-load', 'Stage', ({ sheet, design }) => {
    Object.assign(sheet, {
      feedback: undefined,
      imposed: { ...sheet.imposed, in: 'find' },
      checks: [{ id: 'swing', kind: 'critical', lhs: 'V(out)', op: '>=' }],
    });
    Object.assign(design, {
      values: {
        ...design.values,
        VDD: { value: 1.2, operatingRange: { min: least, max: 1.2 } },
        'V(out)': 0.6,
      },
      requirements: { swing: 0.55 },
    });
  });

const mirror = () => projectOf(ratioMirror(2.02e-5));

/** The name and the number of each row of the open list. */
const rowsOf = (page: Page) => openList(page).locator('.parts tr');

test('a node that only output resistances hold leads to its feedback', async ({ page }) => {
  const { design, row, line } = await open(page, stage());
  const out = row('node.out');
  const hint = out.locator('[data-hint]');
  await expect(hint).toHaveText(/^1 % of ID,(in|load) moves it ± \d+\smV\. Add feedback\.\s*$/);
  await hint.locator('.moves').click();
  await expect(rowsOf(page)).toHaveText([/^ID,\w+\s*± \d+\smV$/, /^ID,\w+\s*± \d+\smV$/]);
  await expect(openList(page).locator('p')).toHaveText('Only output resistances hold V(out).');
  await page.keyboard.press('Escape');

  // The line under the verdict says where the voltage has gone, and its link opens the same field.
  const under = design.page().locator('.sheet:visible [data-loose]');
  await expect(line).toContainText('Non-compliant');
  await expect(under).toHaveText(
    /^V\(out\) is [\d.]+\sm?V at .*1\.19\sV, not 0\.6\sV\.\s+Add feedback\.\s*$/,
  );
  await under.getByRole('button', { name: 'Add feedback' }).click();
  const field = out.getByLabel('feedback to');
  await expect(field).toBeFocused();
  await expect(field.locator('option')).toHaveText(['nothing', 'in', 'vbp']);

  // Nothing requires a voltage at the gate, so no loop can hold it.
  const gate = row('node.in');
  await gate.locator('[data-opens]').click();
  await gate.getByLabel('feedback to').selectOption('vbp');
  await expect(gate.getByRole('alert')).toHaveText(
    'A loop needs a required voltage. Type V(in) first.',
  );
  await expect(gate.getByLabel('feedback to')).toHaveValue('');
  await gate.getByRole('button', { name: 'close' }).click();

  await hint.getByRole('button', { name: 'Add feedback' }).click();
  await expect(field).toBeFocused();
  await field.selectOption('in');
  await expect(out.locator('.gives')).toHaveText('feedback to in');
  await expect(line).toContainText('Compliant');
  await expect(hint).toHaveCount(0);
  await expect(under).toHaveCount(0);

  await design.getByRole('button', { name: /^Undo/ }).click();
  await expect(out.locator('.gives')).toHaveText('');
  await expect(hint).toBeVisible();
});

test('a corner without an operating point asks for the feedback too, and a phone shows its field', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 760 });
  const { design, row, line } = await open(page, stage(1.1));
  await expect(line).toContainText('no operating point with ID of in = 13.1 µA at VDD = 1.1');
  const sheet = design.page().locator('.sheet:visible');
  const under = sheet.locator('[data-loose]');
  await expect(under).toHaveText(/^Only output resistances hold V\(out\)\.\s+Add feedback\.\s*$/);
  await expect(sheet.locator('[data-may-give-one]')).toHaveCount(0);
  await under.getByRole('button', { name: 'Add feedback' }).click();
  const field = row('node.out').getByLabel('feedback to');
  await expect(field).toBeFocused();
  // The head of the sheet stays at the top, and the field has to stand below it.
  const isOnTop = (el: HTMLElement): boolean => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return document.elementFromPoint(left + width / 2, top + height / 2) === el;
  };
  expect(await field.evaluate(isOnTop)).toBe(true);
});

test('a press on a typed value leaves it open and types the weakly fixed one', async ({ page }) => {
  const { design, row } = await open(page, mirror());
  const g = row('node.g');
  const hint = g.locator('[data-hint]');
  await expect(hint).toHaveText(
    /^1 % of \S+ moves it (± \d+\smV|by more than 0\.1\sV)\.\s+Type V\(g\) in place of [\w,]+, [\w,]+ or [\w,]+\.\s*$/,
  );
  await hint.locator('.moves').click();
  await expect(rowsOf(page)).toHaveCount(3);
  await page.keyboard.press('Escape');

  const before = await g.locator('.value').innerText();
  await hint.locator('[data-in-place-of="K"]').click();
  const field = g.getByRole('textbox');
  await expect(field).toBeFocused();
  await expect(hint).toHaveCount(0);
  await expect(row('transistors.1').locator('[data-range]')).toBeVisible();

  // One Undo takes both back.
  await design.getByRole('button', { name: /^Undo/ }).click();
  await expect(g.locator('.value')).toHaveText(before);
  await expect(hint).toBeVisible();
});
