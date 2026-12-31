import { test, expect, type Page } from '@playwright/test';
import { says, type Opened } from './circuit';
import { open, openList } from './helpers';

// The voltages from outside a circuit that the tool finds. Each has to be within the supplies that the sheet names,
// or in the range that is typed for it.

const SCREENS = 'e2e/__screens__';

const transistor = (name: string, type: 'n' | 'p', nodes: string, W: number) => {
  const [d, g, s, b] = nodes.split(' ');
  return { name, type, d, g, s, b, L: 5e-7, W };
};
/** A cascode stage. The gate of M2 needs about 1 V. */
const cascode = (over: object = {}) => ({
  formatVersion: 3,
  title: 'Cascode stage',
  supplies: ['vdd'],
  ports: ['in', 'cas', 'bp'],
  imposed: { vdd: 0.9, in: 'find', cas: 'find', bp: 'find' },
  transistors: [
    transistor('M1', 'n', 'x in gnd gnd', 1e-5),
    transistor('M2', 'n', 'out cas x gnd', 1e-6),
    transistor('M3', 'p', 'out bp vdd vdd', 2e-5),
  ],
  required: { 'V(x)': 0.3, 'V(out)': 0.6, 'M1.id': 2e-5 },
  ...over,
});

const openCascode = (page: Page, over?: object): Promise<Opened> => open(page, cascode(over));

test('an input above the supply is shown with its sum, and the design is non-compliant', async ({
  page,
}) => {
  const { design, line, row, field } = await openCascode(page);
  // The table ends below V(x), so no lower V(x) is named.
  await says(
    line,
    /^at tt: Non-compliant \| V\(cas\): ✗ 0\.98\d V \| limit, vdd: 0\.9 V \| passes with W of M2: 2\.\d+ µm \| why$/,
  );
  const hint = line.locator('[data-do="type"]');

  const input = row('imposed.cas');
  await expect(input.locator('[data-range-miss]')).toHaveText('✗');
  await expect(input.locator('[data-limit]')).toContainText('limit 0 to vdd');
  await expect(row('imposed.in').locator('[data-range-miss]')).toHaveCount(0);
  const outside = design.getByRole('region', { name: 'Outside the circuit' });
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 900 });
    await outside.screenshot({ path: `${SCREENS}/input-limit-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // The sum opens the list of its parts, which says where each one is from.
  await input.getByRole('button', { name: 'how V(cas) was calculated' }).click();
  const list = openList(page);
  await expect(list).toContainText('table at');
  await expect(list).toContainText('typed');
  await page.keyboard.press('Escape');

  // A press on the number of the hint types it, which brings the gate below the supply. One step takes it back.
  const width = await hint.textContent();
  await hint.click();
  await says(line, 'at tt: Compliant');
  // The field has the letter of the unit after a space of another width.
  const [number] = width!.split(/\s/);
  await expect(field('W of M2')).toHaveValue(new RegExp(`^${number}\\sµ$`));
  await expect(input.locator('[data-range-miss]')).toHaveCount(0);
  await expect(hint).toHaveCount(0);
  await design.locator('[data-file-undo]').click();
  await says(line, `passes with W of M2: ${width!.replace(/\s/g, ' ')}`);
});

test('a range that is typed for an input takes the place of the supply', async ({ page }) => {
  const { line, row, field, type } = await openCascode(page);
  const input = row('imposed.cas');
  const limit = input.getByRole('button', { name: '0 to vdd' });
  await limit.click();
  await expect(field('Lowest V(cas)')).toBeFocused();
  await expect(field('Lowest V(cas)')).toHaveAttribute('placeholder', '0');
  await expect(field('Highest V(cas)')).toHaveAttribute('placeholder', 'vdd');
  await type('Highest V(cas)', '1.1');
  await expect(line).toContainText('Compliant');
  await type('Highest V(cas)', '0.95');
  await says(
    line,
    /at tt: Non-compliant \| V\(cas\): ✗ 0\.98\d V \| end of its range: 0\.95 V \| passes with W of M2: /,
  );
  await expect(input.locator('[data-range] [data-range-miss]')).toHaveText('✗');
  // Without an end the limit is that of the supply again.
  await field('Highest V(cas)').fill('');
  await field('Highest V(cas)').press('Enter');
  await expect(limit).toBeFocused();
  await says(line, 'limit, vdd: 0.9 V');
});

test('a sheet that names no supply asks at the first voltage above every typed one', async ({
  page,
}) => {
  const { design, line, row } = await openCascode(page, { supplies: undefined });
  const question = design.locator('[data-supply-question]');
  await expect(line).toContainText('Compliant');
  await expect(question).toHaveCount(1);
  await expect(row('imposed.cas')).toContainText(/mV is above every typed voltage\./);
  await expect(row('imposed.in').locator('[data-limit]')).toHaveText('no limit');

  await question.getByRole('button', { name: 'vdd is the supply' }).click();
  await expect(line).toContainText('Non-compliant');
  await expect(question).toHaveCount(0);
  await expect(row('imposed.in').locator('[data-limit]')).toContainText('limit 0 to vdd');
  // One step takes the answer back.
  await design.locator('[data-file-undo]').click();
  await expect(question).toHaveCount(1);

  await question.getByRole('button', { name: 'no supply' }).click();
  await expect(question).toHaveCount(0);
  await expect(line).toContainText('Compliant');
  await expect(row('imposed.cas').locator('[data-limit]')).toHaveText('no limit');
});

test('a typed voltage above the supply says so, and its form names the supplies', async ({
  page,
}) => {
  const { line, row } = await openCascode(page, {
    imposed: { vdd: 1, in: 'find', cas: 1.05, bp: 'find' },
    required: { 'V(out)': 0.7, 'M1.id': 2e-5 },
  });
  await expect(line).toContainText('Compliant');
  await expect(row('imposed.cas').locator('[data-note]')).toHaveText('above the supply vdd');

  const supply = row('imposed.vdd');
  await supply.locator('.what').getByRole('button').first().click();
  const choice = supply.getByRole('combobox', { name: 'supply', exact: true });
  await expect(choice).toHaveValue('yes');
  await choice.selectOption('no');
  await expect(row('imposed.cas').locator('[data-note]')).toHaveCount(0);
  await expect(row('imposed.in').locator('[data-limit]')).toHaveText('no limit');
});
