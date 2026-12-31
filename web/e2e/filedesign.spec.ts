import { test, expect, type Page } from '@playwright/test';
import { inPanel, OTA, type Opened } from './circuit';
import { loadDemo, loadSheetFile, onDesign, openAddMenu, openList, pickQuantity } from './helpers';

// The Design tab of a sheet that has its circuit: each value has a field in the row of its part, and the
// line under the title names what is left to set and what is wrong.

const SCREENS = 'e2e/__screens__';

async function openOta(page: Page, sheet: object = OTA): Promise<Opened> {
  await page.goto('/');
  await loadDemo(page);
  await loadSheetFile(page, sheet);
  return onDesign(page);
}

test('each part has a row, and a typed value goes into the sheet', async ({ page }) => {
  const { panel, design, line, row, field, type } = await openOta(page);
  await expect(panel.locator('.filetitle')).toHaveValue('OTA with a circuit');
  await expect(row('transistors.0')).toContainText('M1');
  await expect(row('transistors.1')).toContainText('as M1');
  await expect(row('transistors.1')).toContainText('W as M1');
  await expect(design.getByRole('region', { name: 'Outside the circuit' })).toContainText(
    'bias current',
  );
  await expect(row('node.vdd')).toContainText('1.8 V');
  // The rows wait for the calculation, so no number stands there.
  await expect(row('transistors.0').locator('.value.W')).not.toContainText(/\d/);

  // A number with its prefix is read in the unit of the field.
  await expect(field('L of M1')).toHaveValue('500 n');
  await type('L of M1', '180n');
  await expect(field('L of M1')).toHaveValue('180 n');
  await type('bias current', '20u');
  await expect(field('bias current')).toHaveValue('20 µ');
  // A text that can't be there stays with its reason, and Escape gives the value back.
  await field('bias current').fill('20 V');
  await field('bias current').press('Enter');
  await expect(field('bias current')).toHaveAttribute('aria-invalid', 'true');
  await field('bias current').press('Escape');
  await expect(field('bias current')).toHaveValue('20 µ');

  const undo = design.locator('[data-file-undo]');
  await undo.click();
  await undo.click();
  await expect(field('L of M1')).toHaveValue('500 n');
  await expect(undo).toHaveAttribute('aria-disabled', 'true');
  await expect(line).toContainText('1 left to set: V(vinn)');
});

test('a value from outside gets the range that the design must work over', async ({ page }) => {
  const { row, field, type } = await openOta(page);
  await row('imposed.vdd').getByRole('button', { name: '+ range' }).click();
  const lowest = field('Lowest V(vdd)');
  await expect(lowest).toHaveAttribute('placeholder', '1.8');
  await type('Lowest V(vdd)', '1.62');
  await expect(lowest).toHaveValue('1.62');
  await expect(field('Highest V(vdd)')).toHaveValue('');
});

test('the field of a found input voltage shows its whole number', async ({ page }) => {
  // Without its last letter, 708.6 m would read as 708.6 V.
  const { design, field } = await openOta(page, {
    formatVersion: 3,
    title: 'Common source with a found input',
    ports: ['in'],
    imposed: { vdd: 1.8, in: 'find' },
    transistors: [
      { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7, W: 4e-6 },
    ],
    elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 2e4 }],
    required: { 'V(out)': 0.9 },
  });
  const input = field('V(in)');
  await expect(input).toHaveValue(/^\d{3}\.\d m$/);
  const outside = design.getByRole('region', { name: 'Outside the circuit' });
  const isWithin = (e: Element): boolean => e.scrollWidth <= e.clientWidth;
  // The rows stand in columns at 1280 px, and below one another in a narrower panel.
  for (const width of [1280, 1120, 400])
    for (const scale of [1, 1.6]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(
        (s) => document.documentElement.style.setProperty('--text-scale', `${s}`),
        scale,
      );
      expect(await input.evaluate(isWithin), `the field at ${width} px, text ${scale}`).toBe(true);
      if (scale !== 1) continue;
      expect(await outside.evaluate(isWithin), `the rows at ${width} px`).toBe(true);
      await outside.screenshot({ path: `${SCREENS}/outside-found-${width}.png` });
    }
});

test('a range that can not be right is to correct, and an empty one goes', async ({ page }) => {
  const { line, row, field, type } = await openOta(page);
  const supply = row('imposed.vdd');
  const message = supply.locator('[data-file-message]');
  const [lowest, highest] = [field('Lowest V(vdd)'), field('Highest V(vdd)')];
  await supply.getByRole('button', { name: '+ range' }).click();
  await type('Lowest V(vdd)', '2.2');
  await type('Highest V(vdd)', '1');
  await expect(lowest).toHaveClass(/wrong/);
  await expect(message).toHaveText('The lowest value is above the highest.');
  await type('Lowest V(vdd)', '0.9');
  await expect(highest).toHaveClass(/wrong/);
  await expect(message).toHaveText(/1\.8.V is outside this range\./);
  await expect(line).toContainText('1 to correct: Highest V(vdd)');
  await type('Highest V(vdd)', '');
  await expect(line).not.toContainText('to correct');
  await lowest.fill('');
  await lowest.press('Enter');
  await expect(supply.getByRole('button', { name: '+ range' })).toBeFocused();
});

test('Enter goes on to the next field that is left to set', async ({ page }) => {
  const { line, row, field } = await openOta(page);
  // The other side of a pair follows a length that is empty.
  await field('L of M1').fill('');
  await field('L of M1').press('Enter');
  await expect(line).toContainText('2 left to set: L of M1');
  await expect(row('transistors.1')).toContainText('as M1');
  await page.keyboard.type('180n');
  await page.keyboard.press('Enter');
  await expect(field('V(vinn)')).toBeFocused();
  // A field that had a value keeps the cursor.
  await field('L of M1').fill('200n');
  await field('L of M1').press('Enter');
  await expect(field('L of M1')).toBeFocused();
});

test('a bias current can be left to the tool, unless it must work over a range', async ({
  page,
}) => {
  const { design, line, row, field, type } = await openOta(page);
  const bias = row('elements.0');
  await type('bias current', '');
  await line.getByRole('button', { name: 'bias current' }).click();
  await design.getByRole('option', { name: /^find/ }).click();
  await expect(field('bias current')).toHaveValue('find');
  await line.getByRole('button', { name: 'range of bias current' }).click();
  await expect(field('Lowest bias current')).toBeFocused();

  await type('bias current', '10u');
  await bias.getByRole('button', { name: '+ range' }).click();
  await type('Highest bias current', '12u');
  await field('bias current').fill('');
  await field('bias current').press('Enter');
  await field('bias current').click();
  await expect(design.getByRole('listbox')).toHaveText('It must work over a range, so type it.');
  // The list has no entry, so the keys leave the field as it is.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(field('bias current')).toHaveValue('');
  await expect(field('Highest bias current')).toHaveValue('12 µ');
});

test('the list at a bias port without a source brings a current to it', async ({ page }) => {
  const elements = OTA.elements.filter(({ name }) => name !== 'IB');
  const { design, line, row, field } = await openOta(page, { ...OTA, elements });
  await field('V(ibias)').click();
  await design.getByRole('option', { name: 'a current into ibias' }).click();
  await expect(field('bias current')).toBeFocused();
  await expect(row('elements.1')).toContainText('GND to ibias');
  await expect(line).toContainText('bias current');
  await page.keyboard.type('10u');
  await page.keyboard.press('Enter');
  await expect(line).toContainText('1 left to set: V(vinn)');
});

test('the name of an empty field opens the list of what else can set it', async ({ page }) => {
  const { design, line, field, row } = await openOta(page);
  const list = design.getByRole('listbox');
  const chosen = list.getByRole('option', { selected: true });
  await line.getByRole('button', { name: 'V(vinn)' }).click();
  await expect(field('V(vinn)')).toBeFocused();
  await expect(list).toContainText('Nothing sets V(vinn). Type it, or one of these:');
  await expect(list.getByRole('option')).toHaveText([/^V\(out\)/, /^ID of M1/, /^find/]);
  await page.screenshot({ path: `${SCREENS}/file-list.png` });

  // The keys move through the list, and Escape closes it.
  await expect(chosen).toContainText('V(out)');
  await page.keyboard.press('ArrowUp');
  await expect(chosen).toContainText('find');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);

  // An entry leaves the value to the tool, and the cursor goes to the field that sets it instead.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(field('V(out)')).toBeFocused();
  await expect(field('V(vinn)')).toHaveValue('find');
  // Escape takes both back.
  await page.keyboard.press('Escape');
  await expect(field('V(vinn)')).toBeFocused();
  await expect(field('V(vinn)')).toHaveValue('');
  await expect(row('node.out').getByRole('textbox')).toHaveCount(0);

  // A digit closes the list, and the typed number is the value.
  await field('V(vinn)').click();
  await expect(list).toBeVisible();
  await page.keyboard.type('1');
  await expect(list).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(line).not.toContainText('left to set');
});

test('a value to find names what sets it', async ({ page }) => {
  const { field, row, type } = await openOta(page);
  await field('V(vinn)').click();
  await page.keyboard.press('Enter');
  await page.keyboard.type('0.9');
  await page.keyboard.press('Enter');
  await expect(field('V(out)')).toHaveValue('900 m');
  // A voltage waits for its number, and has the sum that gives it then.
  await expect(row('imposed.vinn').locator('[data-note]')).toHaveCount(0);
  // It can have no range that it must work over.
  await expect(row('imposed.vinn').getByRole('button', { name: '+ range' })).toHaveCount(0);

  // One statement sets one value, so another one sets the current. The tool searches for that current,
  // so it has a range to look in.
  await pickQuantity(row('transistors.0').locator('.qpick'), 'id');
  await type('ID of M1', 'find');
  await expect(row('transistors.0').locator('[data-note]')).toHaveText('gm/ID of M3 sets it');
  await expect(row('transistors.0').locator('[data-range]')).toBeVisible();
});

/** A transistor with a load resistor of 50 kΩ. The power in it is highest at 12 µA, where the output is at
 *  half the supply, so two currents give 5 µW. */
const LOADED = {
  formatVersion: 3,
  title: 'transistor with a load resistor',
  params: [
    {
      ...{ name: 'I1', owner: 'choice', value: 'find', unit: 'A' },
      range: { min: 2e-6, max: 2.3e-5 },
    },
  ],
  ports: ['in'],
  imposed: { vdd: 1.2, in: 'find' },
  transistors: [
    {
      ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
      ...{ L: 5e-7, id: 'I1', gm_id: 10 },
    },
  ],
  elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 5e4 }],
  equations: [{ name: 'P1', expr: 'V(out)*M1.id', unit: 'W' }],
  required: { P1: 5e-6 },
};

test('a current that the tool has to search for needs a range to look in', async ({ page }) => {
  const [{ range: _, ...current }] = LOADED.params;
  const { line, field, row, type } = await openOta(page, { ...LOADED, params: [current] });
  await expect(row('transistors.0').locator('[data-range]')).toContainText('between');
  await line.getByRole('button', { name: 'range of ID of M1' }).click();
  await expect(field('Lowest ID of M1')).toBeFocused();
  await type('Lowest ID of M1', '2u');
  await type('Highest ID of M1', '23u');
  await expect(line).toContainText('Compliant');
  // A number takes the place of the word, and its range goes.
  await type('ID of M1', '10u');
  await expect(row('transistors.0').locator('[data-range]')).toHaveCount(0);
});

test('another value that meets the same target stands under the row, until the range leaves it out', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { panel, design, line, field, type } = await openOta(page, LOADED);
  const hint = design.locator('[data-found-hint]');
  await expect(hint).toHaveText('18.6\u00a0µA meets P1 too. Narrow the range to take it.');
  await expect(field('ID of M1')).toHaveValue('5.367 µ');
  await expect(line).toContainText('Compliant');
  // It stands in the row and not in the list of notes too.
  await expect(panel.getByText('meets P1 too')).toHaveCount(1);
  await panel.screenshot({ path: `${SCREENS}/file-other-value.png` });
  // A copied result has no row beside the note, so the note names the value.
  await panel.locator('.sexpmenu summary').click();
  await panel.locator('[data-copy-results]').click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('# note: I1: 18.6\u00a0µA meets P1 too.');

  await type('Lowest ID of M1', '10u');
  await expect(field('ID of M1')).toHaveValue('18.63 µ');
  await expect(hint).toHaveCount(0);
});

test('of two values that meet the same target, the one that passes the requirements is taken', async ({
  page,
}) => {
  // V(out) is 0.93 V at the lower current and 0.27 V at the higher one.
  const limit = { id: 'swing', kind: 'critical', lhs: 'V(out)', op: '<=', rhs: 0.5 };
  const { panel, design, line, field } = await openOta(page, { ...LOADED, checks: [limit] });
  await expect(line).toContainText('Compliant');
  await expect(field('ID of M1')).toHaveValue('18.63 µ');
  await expect(design.locator('[data-found-hint]')).toHaveText(
    '5.37\u00a0µA meets P1 too, but V(out) is 0.932\u00a0V there, and its limit is 0.5\u00a0V.',
  );
  await panel.screenshot({ path: `${SCREENS}/file-passed-over.png` });
});

test('another transistor that meets the target has a row, and its button takes it with a limit', async ({
  page,
}) => {
  const { panel, design, line, field, row } = await openOta(page, {
    ...{ formatVersion: 3, title: 'A stage with two solutions' },
    imposed: { vdd: 1.2, out: 0.9, in: 'find' },
    transistors: [
      { ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' }, L: 1e-6, id: 1e-5 },
    ],
    equations: [{ name: 'GBW', expr: 'M1.gm/(2*pi*(20f + M1.cgg))', unit: 'Hz' }],
    required: { GBW: 4e8 },
  });
  await expect(line).toContainText('Compliant');
  const other = design.locator('[data-also-fits-of="M1"]');
  await expect(other).toHaveCount(1);
  const wide = await other.locator('.value.W .number').innerText();
  const own = row('transistors.0').locator('.value.W');
  await expect(own).not.toContainText(wide);
  // The row takes the place of the line about another voltage of the gate.
  await expect(design.locator('[data-found-hint]')).toHaveCount(0);

  await other.getByRole('button', { name: 'also fits' }).click();
  const list = other.locator('[data-also-fits]');
  await expect(list).toContainText('Two transistors have a GBW of 400 MHz.');
  await expect(list).toContainText('Between them, the GBW is higher');
  await expect(list.locator('tbody tr')).toHaveCount(2);
  await panel.screenshot({ path: `${SCREENS}/file-also-fits.png` });
  await page.keyboard.press('Escape');

  await other.getByRole('button', { name: 'use this one' }).click();
  await expect(own).toContainText(wide);
  await expect(other).toHaveCount(0);
  const limit = row('transistors.0').locator('[data-range]');
  await expect(limit).toHaveText(/^\s*gm\/ID\s+at least\s*$/);
  await expect(line).toContainText('Compliant');
  // Without the limit, the smaller one is used again.
  await field('Lowest gm/ID of M1').fill('');
  await field('Lowest gm/ID of M1').press('Enter');
  await expect(other).toHaveCount(1);
  await expect(own).not.toContainText(wide);
  await expect(field('Lowest gm/ID of M1')).toHaveCount(0);
});

test('any quantity of the table can set a transistor, and the list says which ones the sheet gives', async ({
  page,
}) => {
  const { line, field, row, type } = await openOta(page, {
    ...{ formatVersion: 3, title: 'One transistor' },
    imposed: { vdd: 1.2, in: 'find' },
    transistors: [
      {
        ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        ...{ L: 1e-6, gm_id: 12 },
      },
    ],
    elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: 1e-5 }],
    required: { 'V(out)': 0.6 },
  });
  const trigger = row('transistors.0').locator('.by').getByRole('button').first();
  await trigger.click();
  const options = page.getByRole('listbox', { name: 'What sets M1, beside L' }).getByRole('option');
  await expect(options.first()).toContainText('gm/ID');
  await expect(options.and(page.locator('[data-value="id"]'))).toContainText(
    'KCL at node out already gives ID.',
  );
  // Letters that are typed go into the field that shortens the list.
  await page.keyboard.type('transit');
  await expect(options).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(field('fT of M1')).toBeFocused();
  await type('fT of M1', '1G');
  await expect(line).toContainText('Compliant');
});

test('the line about another voltage stands in the row of its node', async ({ page }) => {
  const { panel, row, line } = await openOta(page, {
    ...LOADED,
    params: [
      { name: 'V_b', owner: 'choice', value: 'find', unit: 'V', range: { min: 0.9, max: 1.1 } },
    ],
    ports: ['in'],
    imposed: { vdd: 1.2, in: 'V_b' },
    transistors: [
      {
        ...{ name: 'M1', type: 'n', d: 'vdd', g: 'in', s: 'out', b: 'gnd' },
        ...{ L: 5e-7, gm_id: 14 },
      },
    ],
    elements: [{ name: 'IS', kind: 'I', between: ['out', 'gnd'], value: 1e-5 }],
    equations: [],
    required: { '(V(out) - 0.2)*(V(out) - 0.4)': 0 },
  });
  await expect(line).toContainText('Compliant');
  // The row of the input shows no name `V_b`, so the line has the name that the row shows.
  await expect(row('node.out').locator('[data-found-hint]')).toHaveText(
    /^\s*With other sizes, 0\.2\sV meets .* too, but V\(in\) is 0\.\d+\sV there, and its range starts at 0\.9\sV\.\s*$/,
  );
  await expect(panel.getByText('0.2\u00a0V meets')).toHaveCount(1);
  await panel.screenshot({ path: `${SCREENS}/file-passed-over-node.png` });
});

test('a statement that is one too many has its corrections beside it', async ({ page }) => {
  const { line, field, row, type } = await openOta(page);
  await type('V(vinn)', '1.1');
  await row('node.out').getByRole('button').last().click();
  await openList(page).getByRole('button', { name: 'type a value' }).click();
  await type('V(out)', '0.9');
  await expect(line).toContainText('1 to correct: V(out)');
  const message = row('node.out').locator('[data-file-message]');
  await expect(message).toContainText('KCL already gives V(out).');
  await expect(message.getByRole('button').first()).toHaveText('clear');
  await message.getByRole('button', { name: /^find V\(vin/ }).click();
  await expect(line).not.toContainText('to correct');
  await expect(field('V(out)')).toHaveValue('900 m');
});

test('what sets a transistor is picked in its row, and a tie goes with one click', async ({
  page,
}) => {
  const { design, line, field, row, type } = await openOta(page);
  const m6 = row('transistors.4');
  await m6.locator('.qtrigger').click();
  // The bias current already sets the current of M6.
  await expect(m6.locator('.qopt[data-value="id"]')).toHaveAttribute('aria-disabled', 'true');
  await expect(m6.locator('.qopt[data-value="id"]')).toContainText(
    'KCL at node ibias already gives ID.',
  );
  await m6.locator('.qopt[data-value="W"]').click();
  await expect(line).toContainText('W of M6');
  await expect(field('W of M6')).toBeFocused();
  await type('W of M6', '2u');
  await expect(field('W of M6')).toHaveValue('2 µ');

  // The ratio of the mirror is a value like any other, so the tool can find it.
  const ratio = field('width ratio of M5 to M6');
  await type('width ratio of M5 to M6', 'find');
  await expect(ratio).toHaveValue('find');
  await line.getByRole('button', { name: 'range of width ratio of M5 to M6' }).click();
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  await expect(field('Highest width ratio of M5 to M6')).toBeFocused();
  await page.keyboard.type('8');
  await page.keyboard.press('Enter');
  await expect(line).not.toContainText('range of');
  await type('width ratio of M5 to M6', '4');
  await expect(ratio).toHaveValue('4');
  const mirrors = design.getByRole('region', { name: 'Transistors' });
  await mirrors.getByRole('button', { name: 'untie' }).last().click();
  await expect(row('transistors.5')).not.toContainText('as M6');
  await expect(field('L of M5')).toBeFocused();
  await expect(field('L of M5')).toHaveValue('500 n');
});

test('a name opens the connections of its part', async ({ page }) => {
  const { design, line, row } = await openOta(page);
  await row('node.net1').getByRole('button', { name: 'net1', exact: true }).click();
  const node = design.getByRole('form', { name: 'net1' });
  await node.getByLabel('name').fill('GND');
  await page.keyboard.press('Enter');
  await expect(node).toContainText('gnd is the node at 0 V');
  await node.getByLabel('name').fill('mir');
  await page.keyboard.press('Enter');
  await expect(row('node.mir')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row('node.mir').getByRole('button', { name: 'mir', exact: true })).toBeFocused();

  await design.getByRole('button', { name: '+ component' }).click();
  const form = design.getByRole('form', { name: 'New component' });
  await form.getByLabel('from').fill('out');
  await form.getByRole('button', { name: 'Add' }).click();
  await expect(form).toHaveCount(0);
  await expect(row('elements.2')).toContainText('out to GND');
  await expect(line).toContainText('R1');
  await row('elements.2').getByRole('button', { name: 'R1' }).click();
  await design.getByRole('button', { name: 'remove' }).click();
  await expect(row('elements.2')).toHaveCount(0);
});

test('what the author wrote about a row and its values stands where the row is open', async ({
  page,
}) => {
  const noted = (list: readonly { name?: string; id?: string }[], name: string, note: string) =>
    list.map((e) => ((e.name ?? e.id) === name ? { ...e, note } : e));
  const { design, row } = await openOta(page, {
    ...OTA,
    params: [
      ...noted(noted(OTA.params, 'L_M1', 'longer lowers $V_{os}$'), 'SR_min', 'for a step'),
      { name: 'n_sigma', owner: 'choice', value: 3, note: 'the yield' },
    ],
    transistors: noted(OTA.transistors, 'M1', 'the input pair'),
    equations: noted([...OTA.equations, { name: 'x', expr: 'n_sigma*SR' }], 'SR', 'both edges'),
    checks: noted(OTA.checks, 'sr', 'into the load'),
  });
  const notes = design.locator('[data-author-note]');
  await expect(notes).toHaveCount(0);

  const form = design.getByRole('button', { name: 'form of M1' });
  await form.click();
  await expect(notes).toHaveText(['the input pair', 'L: longer lowers Vos']);
  await form.click();
  // A tooltip has the note of a requirement and of a value, also while the row is closed.
  const requirement = row('checks.0');
  await expect(requirement.locator('.name')).toHaveAttribute('title', 'into the load\nfor a step');
  await requirement.getByRole('button', { name: 'sign of SR: at least' }).click();
  await requirement.getByRole('option', { name: 'edit the line' }).click();
  await expect(notes).toHaveText(['into the load', 'for a step']);
  await page.keyboard.press('Escape');
  await row('equations.0').getByRole('button', { name: 'change SR' }).click();
  await expect(notes).toHaveText(['both edges']);
  await page.keyboard.press('Escape');

  const value = design.getByRole('button', { name: 'nsigma' });
  await expect(value).toHaveAttribute('title', 'the yield');
  await value.click();
  await expect(value.locator('xpath=..')).toContainText('n_sigma');
  await expect(notes).toHaveText(['the yield']);
});

test('the name of a block opens the tables of the transistors in it', async ({ page }) => {
  const { design } = await openOta(page, {
    ...{ formatVersion: 3, title: 'an OTA as a block' },
    blocks: [{ name: 'X1', ref: 'ota', ports: {} }],
    sheets: [{ name: 'ota', sheet: OTA }],
  });
  const name = design.getByRole('button', { name: 'X1', exact: true });
  await name.click();
  const form = design.getByRole('form', { name: 'X1' });
  await expect(form.getByRole('combobox')).toHaveCount(6);
  const table = form.getByLabel('table of M1');
  await expect(table).toBeFocused();
  await table.selectOption({ label: 'nmos_demo' });
  await expect(table).not.toHaveValue('');
  await design.locator('[data-file-undo]').click();
  await expect(table).toHaveValue('');
  await design.getByRole('button', { name: 'close' }).click();
  await expect(name).toBeFocused();
});

test('a sheet with a circuit is there again after a reload', async ({ page }) => {
  const { type } = await openOta(page);
  await type('V(vinn)', '1.1');
  await page.reload();
  const { field } = inPanel(page);
  await expect(field('V(vinn)')).toHaveValue('1.1');
});

test('an empty sheet starts a circuit part by part', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await (await openAddMenu(page)).locator('[data-new="empty"]').click();
  const { design, line, row } = inPanel(page);
  await design.getByRole('button', { name: '+ transistor' }).click();
  const form = design.getByRole('form', { name: 'New transistor' });
  await form.getByLabel('drain', { exact: true }).fill('d');
  await form.getByLabel('gate').fill('g');
  await form.getByRole('button', { name: 'Add' }).click();
  await expect(row('transistors.0')).toContainText('M1');
  await expect(line).toContainText('left to set');
});

for (const colorScheme of ['light', 'dark'] as const)
  test(`the sheet fits a phone in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 1280, height: 1100 });
    const { panel, field } = await openOta(page);
    await page.screenshot({ path: `${SCREENS}/file-${colorScheme}.png` });
    await page.setViewportSize({ width: 400, height: 900 });
    await field('V(vinn)').click();
    const list = panel.getByRole('listbox');
    await expect(list).toBeVisible();
    const right = await list.evaluate((e) => e.getBoundingClientRect().right);
    expect(right).toBeLessThanOrEqual(400);
    // Nothing is wider than the sheet, and the list did not move it.
    const [width, room, moved] = await panel.evaluate((e) => [
      e.scrollWidth,
      e.clientWidth,
      e.scrollLeft,
    ]);
    expect(width).toBeLessThanOrEqual(room + 1);
    expect(moved).toBe(0);
    await page.screenshot({ path: `${SCREENS}/file-${colorScheme}-400.png`, fullPage: true });
  });
