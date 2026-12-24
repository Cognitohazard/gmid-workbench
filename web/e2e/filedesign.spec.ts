import { test, expect, type Locator, type Page } from '@playwright/test';
import { addSheet, loadDemo, loadSheetFile, pickQuantity, pickSheet } from './helpers';

// The Design tab of a sheet that has its circuit: each value has a field in the row of its part, and the
// line under the title names what is left to set and what is wrong.

const SCREENS = 'e2e/__screens__';

const spec = (name: string, value: number, unit: string, displayUnit?: string) => ({
  name,
  owner: 'spec',
  value,
  unit,
  displayUnit,
});
const choice = (name: string, value: number, unit: string) => ({
  name,
  owner: 'choice',
  value,
  unit,
});
const transistor = (name: string, type: 'n' | 'p', nodes: string, sizes: object) => {
  const [d, g, s, b] = nodes.split(' ');
  return { name, type, d, g, s, b, ...sizes };
};

/** A five-transistor OTA with its test bench. The voltage of its second input is not stated. */
const OTA = {
  formatVersion: 3,
  title: 'OTA with a circuit',
  params: [
    spec('VDD', 1.8, 'V'),
    spec('V_vinp', 1.1, 'V'),
    spec('IB', 1e-5, 'A'),
    spec('CL', 2e-12, 'F'),
    choice('L_M1', 5e-7, 'm'),
    choice('L_M3', 5e-7, 'm'),
    choice('L_M6', 5e-7, 'm'),
    choice('gm_id_M1', 12, '1/V'),
    choice('gm_id_M3', 8, '1/V'),
    choice('gm_id_M6', 10, '1/V'),
    spec('SR_min', 5e6, 'V/s', 'V/µs'),
  ],
  ports: ['vdd', 'out', 'vinp', 'vinn', 'ibias'],
  imposed: { vdd: 'VDD', vinp: 'V_vinp' },
  transistors: [
    transistor('M1', 'n', 'net1 vinp tail gnd', { L: 'L_M1', gm_id: 'gm_id_M1' }),
    transistor('M2', 'n', 'out vinn tail gnd', { L: 'L_M1', W: 'M1.W' }),
    transistor('M3', 'p', 'net1 net1 vdd vdd', { L: 'L_M3', gm_id: 'gm_id_M3' }),
    transistor('M4', 'p', 'out net1 vdd vdd', { L: 'L_M3', W: 'M3.W' }),
    transistor('M6', 'n', 'ibias ibias gnd gnd', { L: 'L_M6', gm_id: 'gm_id_M6' }),
    transistor('M5', 'n', 'tail ibias gnd gnd', { L: 'L_M6', W: '2*M6.W' }),
  ],
  elements: [
    { name: 'IB', kind: 'I', between: ['vdd', 'ibias'], value: 'IB', testbench: true },
    { name: 'CL', kind: 'C', between: ['out', 'gnd'], value: 'CL', testbench: true },
  ],
  equations: [{ name: 'SR', expr: 'M5.id/CL', unit: 'V/s' }],
  checks: [{ id: 'sr', label: 'SR', kind: 'critical', lhs: 'SR', op: '>=', rhs: 'SR_min' }],
};

interface Opened {
  panel: Locator;
  design: Locator;
  line: Locator;
  row: (id: string) => Locator;
  field: (name: string) => Locator;
  /** Types a text into a field and leaves the field. */
  type: (name: string, text: string) => Promise<void>;
}

const inPanel = (page: Page): Opened => {
  const panel = page.locator('.sheet').first();
  const design = panel.locator('[data-file-design]');
  const field = (name: string): Locator => design.getByLabel(name, { exact: true });
  return {
    panel,
    design,
    line: panel.locator('[data-verdict-sentence]'),
    row: (id) => design.locator(`[data-row="${id}"]`),
    field,
    async type(name, text) {
      await field(name).fill(text);
      await field(name).press('Enter');
      await field(name).blur();
    },
  };
};

async function openOta(page: Page, sheet: object = OTA): Promise<Opened> {
  await page.goto('/');
  await loadDemo(page);
  await loadSheetFile(page, sheet);
  const opened = inPanel(page);
  await expect(opened.design).toBeVisible();
  return opened;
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

test('a value to find names what sets it, or asks where to look', async ({ page }) => {
  const { line, field, row, type } = await openOta(page);
  await field('V(vinn)').click();
  await page.keyboard.press('Enter');
  await page.keyboard.type('0.9');
  await page.keyboard.press('Enter');
  await expect(field('V(out)')).toHaveValue('900 m');
  const note = row('imposed.vinn').locator('[data-note]');
  await expect(note).toHaveText('V(out) sets it');
  await note.getByRole('button').click();
  await expect(field('V(out)')).toBeFocused();
  // It can have no range that it must work over.
  await expect(row('imposed.vinn').getByRole('button', { name: '+ range' })).toHaveCount(0);

  // A current needs a range to look in.
  await pickQuantity(row('transistors.0').locator('.qpick'), 'id');
  await type('ID of M1', 'find');
  await expect(row('transistors.0').locator('[data-range]')).toContainText('between');
  await line.getByRole('button', { name: 'range of ID of M1' }).click();
  await expect(field('Lowest ID of M1')).toBeFocused();
  await type('Lowest ID of M1', '1u');
  await type('Highest ID of M1', '100u');
  await expect(line).not.toContainText('range of');
  // A number takes the place of the word, and its range goes.
  await type('ID of M1', '10u');
  await expect(row('transistors.0').locator('[data-range]')).toHaveCount(0);
});

test('a statement that is one too many has its corrections beside it', async ({ page }) => {
  const { line, field, row, type } = await openOta(page);
  await type('V(vinn)', '1.1');
  await row('node.out').getByRole('button').nth(1).click();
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
    'KCL at ibias already gives ID.',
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
  await addSheet(page);
  const { panel, design, line, row } = inPanel(page);
  await pickSheet(panel, 'Empty sheet');
  await design.getByRole('button', { name: '+ transistor' }).click();
  const form = design.getByRole('form', { name: 'New transistor' });
  await form.getByLabel('drain').fill('d');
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
