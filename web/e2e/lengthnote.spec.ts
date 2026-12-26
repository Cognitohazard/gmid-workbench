// A length that the table doesn't store: the note at its field, with the two nearest stored lengths. The
// tables store 180 nm, 500 nm, 1 µm and 2 µm.

import { test, expect, type Locator } from '@playwright/test';
import { N, P, slow, table, whole } from './circuit';
import { open, sheetTab, sizingFields } from './helpers';

const notes = (within: Locator): Locator => within.locator('[data-file-note]');
const SAYS = '300 nm is not in the table, so its values are estimated.';

/** The table without one of its lengths. */
const without = (length: number) => (text: string) => {
  let column = -1;
  return text
    .split('\n')
    .filter((line) => {
      if (!line || line.startsWith('#')) return true;
      const cells = line.split(',');
      if (column >= 0) return Math.abs(Number(cells[column]) - length) > 1e-12;
      column = cells.indexOf('L');
      return true;
    })
    .join('\n');
};

test('a typed length between two stored ones has a note with both, and nothing counts it as wrong', async ({
  page,
}) => {
  const { line, row, type, field, design, panel } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  await expect(notes(design)).toHaveCount(0);

  await type('L of M1', '300n');
  const note = notes(row('transistors.0'));
  await expect(note).toContainText(SAYS);
  await expect(note).toHaveAttribute('role', 'status');
  // M2 takes the length of M1, so the note stands once.
  await expect(notes(design)).toHaveCount(1);
  await expect(line).toContainText('Compliant at tt');
  await expect(line).not.toContainText('to correct');
  await expect(field('L of M1')).not.toHaveAttribute('aria-invalid', 'true');

  await note.getByRole('button', { name: 'use 500 nm' }).click();
  await expect(field('L of M1')).toHaveValue('500 n');
  await expect(notes(design)).toHaveCount(0);
  await panel.getByRole('button', { name: 'Undo' }).click();
  await expect(field('L of M1')).toHaveValue('300 n');
  await expect(note).toContainText(SAYS);

  // The Sensitivity tab has the same note under the row of the choice.
  await sheetTab(panel, 'sensitivity');
  const choices = panel.locator('[data-choices]');
  await expect(notes(choices)).toContainText(SAYS);
  await notes(choices).getByRole('button', { name: 'use 180 nm' }).click();
  await expect(notes(choices)).toHaveCount(0);
  await sheetTab(panel, 'design');
  await expect(field('L of M1')).toHaveValue('180 n');

  // A length outside the table has its red message alone.
  await type('L of M1', '3u');
  await expect(row('transistors.0').locator('[data-file-message]')).toContainText('L is 3 µm.');
  await expect(notes(design)).toHaveCount(0);
});

test('the note is there before the first number', async ({ page }) => {
  // The gm/ID of M1 is left to set, so nothing that needs it is calculated.
  const params = whole().params.filter(({ name }) => name !== 'gm_id_M1');
  const sheet = whole({
    params: params.map((p) => (p.name === 'L_M1' ? { ...p, value: 3e-7 } : p)),
  });
  const { line, row, design } = await open(page, sheet);
  await expect(notes(row('transistors.0'))).toContainText(SAYS);
  await expect(line).not.toContainText('Compliant');
  await expect(design.locator('[data-file-note] button')).toHaveText(['use 180 nm', 'use 500 nm']);
});

test('a length from an equation has a note without buttons, which names the stored lengths', async ({
  page,
}) => {
  const { line, row, type, design } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  await type('L of M3', '1.5*M1.L');
  const note = notes(row('transistors.2'));
  await expect(note).toHaveText(
    '750 nm is not in the table, so its values are estimated. The table has 500 nm and 1 µm.',
  );
  await expect(notes(design)).toHaveCount(1);
  await expect(note.getByRole('button')).toHaveCount(0);
});

test('a length that the tool finds is one of the table, and the next one that could pass has a hint', async ({
  page,
}) => {
  const { row, type, design, field } = await open(page, whole({ gain: 17 }));
  await type('L of M3', 'find');
  await expect(field('L of M3')).toHaveValue('500 n');
  await expect(notes(design)).toHaveCount(0);
  const hint = row('transistors.2').locator('[data-found-hint]');
  await expect(hint).toHaveText('A length near 370 nm could pass too. Simulate it to find out.');
  await expect(design.locator('[data-found-hint]')).toHaveCount(1);

  // A length that follows from the found one is in the table too.
  await type('L of M6', '2*M3.L');
  await expect(row('transistors.4')).toContainText('1 µm');
  await expect(field('L of M3')).toHaveValue('500 n');
  await expect(notes(design)).toHaveCount(0);
  // One that does not follow from it keeps its value, and has the note.
  await type('L of M6', '1.5*M1.L');
  await expect(notes(row('transistors.4'))).toContainText(
    '750 nm is not in the table, so its values are estimated.',
  );
  await expect(field('L of M3')).toHaveValue('500 n');
  await type('L of M6', '500n');

  // Where the shortest length of the table passes, there is no shorter one to simulate.
  await type('Av', '10');
  await expect(field('L of M3')).toHaveValue('180 n');
  await expect(design.locator('[data-found-hint]')).toHaveCount(0);
});

test('a transistor that was opened from the sheet has the note of the sheet in the Viewer', async ({
  page,
}) => {
  const { type, design, line } = await open(page, whole());
  await type('L of M1', '300n');
  await type('L of M3', '1.5*M1.L');
  await expect(line).toContainText('Compliant at tt');
  const fields = sizingFields(page);
  await design.locator('[data-curves="M3"]').click();
  await expect(notes(fields)).toHaveText(
    '450 nm is not in the table, so its values are estimated. The table has 180 nm and 500 nm.',
  );
  await page
    .locator('[data-transistor-select]')
    .selectOption({ label: 'M1, M2 · OTA with a circuit' });
  await expect(notes(fields)).toContainText(SAYS);
  await notes(fields).getByRole('button', { name: 'use 500 nm' }).click();
  await expect(fields.locator('[data-of="l"] input')).toHaveValue('500 n');
  await expect(notes(fields)).toHaveCount(0);
});

test('the note names the condition whose table lacks the length, while it is checked', async ({
  page,
}) => {
  const lacking = (text: string): string => without(5e-7)(slow(text));
  const { row, design, panel } = await open(page, whole(), [
    table(N),
    table(P),
    { ...table(N, lacking), name: 'n-ss.csv' },
    { ...table(P, slow), name: 'p-ss.csv' },
  ]);
  await expect(notes(design)).toHaveCount(0);
  const checkAt = panel.getByRole('group', { name: 'Check at' });
  await checkAt.getByRole('button', { name: 'all conditions' }).click();
  const note = notes(row('transistors.0'));
  await expect(note).toContainText(
    '500 nm is not in the table at ss · −40 °C, so its values are estimated there.',
  );
  await expect(note.getByRole('button')).toHaveText(['use 180 nm', 'use 1 µm']);
  await expect(notes(row('transistors.2'))).toHaveCount(0);
  await checkAt.getByRole('button', { name: 'sizing condition' }).click();
  await expect(notes(design)).toHaveCount(0);
});

test('at 400 px the note and its buttons stay inside the panel', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  const { row, type, panel } = await open(page, whole());
  await type('L of M1', '300n');
  const isInside = async (note: Locator): Promise<void> => {
    await expect(note).toContainText(SAYS);
    const { x, width } = (await note.boundingBox())!;
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      400,
    );
  };
  await isInside(notes(row('transistors.0')));
  await sheetTab(panel, 'sensitivity');
  const choices = panel.locator('[data-choices]');
  await isInside(notes(choices));
  // The note has the width of the table, so its two buttons stand side by side.
  const tops = await notes(choices)
    .getByRole('button')
    .evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top));
  expect(tops[0]).toBe(tops[1]);
});
