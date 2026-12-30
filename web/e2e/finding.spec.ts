import { expect, test, type Page } from '@playwright/test';
import { copyResults, loadDemo, loadDemoNoVsb, loadSheetFile, onDesign, openList } from './helpers';

// A node for which no voltage is found: the miss as values, the change that helps, the range that was searched, the
// same values at the transistor, and the list behind "why".

/** A source follower on an ideal current source. */
const follower = (vdd: number, input = 0.3) => ({
  formatVersion: 3,
  title: 'A source follower',
  ports: ['vdd', 'in'],
  imposed: { vdd, in: input },
  transistors: [{ name: 'M1', type: 'n', d: 'vdd', g: 'in', s: 's', b: 'gnd', L: 5e-7, gm_id: 12 }],
  elements: [{ name: 'ib', kind: 'I', between: ['s', 'gnd'], value: 2e-5 }],
});

async function opened(page: Page, vdd: number, input?: number) {
  await page.goto('/');
  await loadDemo(page);
  await loadSheetFile(page, follower(vdd, input));
  return onDesign(page);
}

test('a node that no voltage fits gives the miss as values, and a hint that removes it', async ({
  page,
}) => {
  const { line, panel, row, type } = await opened(page, 1);
  await expect(line).toContainText('No operating point at tt');
  const values = line.locator('[data-finding-values]');
  await expect(values).toHaveText(
    /^✗\sVGS of M1\s300\smV\s\/\s\d+\smV\s−\d+\smV\sat\sV\(s\) = 0\sV$/,
  );
  await expect(line.locator('[data-finding-hint]')).toHaveText('raise V(in) or gm/ID of M1');

  // The bar stands for the range of the search, with a dashed line on the side of a solution.
  const sentence = 'A higher V(s) leaves less V_GS for M1, and the source ib needs at least 0 V.';
  const bar = panel.locator('[data-searched-bar]');
  await expect(bar.getByRole('img')).toHaveAccessibleName(sentence);
  await expect(bar.locator('[data-beyond]')).toHaveAttribute('data-beyond', 'below');
  await expect(bar).toContainText('below 0 V');

  const mark = row('transistors.0').locator('[data-finding-row]').filter({ hasText: 'VGS' });
  await expect(mark).toHaveText(/VGS\s300\smV\s\/\s\d+\smV\s−\d+\smV\sat\sV\(s\) = 0\sV$/);

  await line.getByRole('button', { name: `why: ${sentence}` }).click();
  const list = openList(page);
  await expect(list).toContainText('no value fits');
  await expect(list).toContainText('V(in)300 mV');
  await page.keyboard.press('Escape');

  // A value stays beside its limit on a phone, and nothing is wider than the screen.
  await page.setViewportSize({ width: 400, height: 900 });
  const lines = await values
    .locator('.numbers')
    .evaluate((el) => new Set([...el.getClientRects()].map(({ bottom }) => bottom)).size);
  expect(lines).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);

  await type('gm/ID of M1', '28');
  await expect(values).toHaveCount(0);
  await expect(mark).toHaveCount(0);
});

test('a current source without enough voltage gives the voltage across it, also at an end of the operating range', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  await loadSheetFile(page, {
    formatVersion: 3,
    title: 'A diode under a current source',
    ports: ['vdd'],
    params: [
      { name: 'VDD', owner: 'spec', value: 1.2, unit: 'V', operatingRange: { min: 0.5, max: 1.2 } },
    ],
    imposed: { vdd: 'VDD' },
    transistors: [
      { name: 'M3', type: 'n', d: 'x', g: 'x', s: 'gnd', b: 'gnd', L: 5e-7, gm_id: 10 },
    ],
    elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'x'], value: 2e-5 }],
  });
  const { line, panel, type } = await onDesign(page);
  const miss = String.raw`oltage across I1\s−\d+\smV\s/\s0\sV, the lowest it can take`;
  await expect(line).toContainText(
    /^Non-compliant at tt\s+✗\s+no operating point at VDD\s=\s500\smV/,
  );
  await expect(line).toContainText(new RegExp(`v${miss}`));
  await expect(line.locator('[data-finding-hint]')).toHaveText('raise gm/ID of M3');
  const chip = panel.locator('.sedge[data-range-end="VDD=lo"]');
  await expect(chip).toContainText(new RegExp(`v${miss}$`));

  // The copied results give the same reason.
  await copyResults(panel);
  const reasonOf = () =>
    page.evaluate(async () => {
      const lines = (await navigator.clipboard.readText()).split('\n');
      return lines.filter((l) => l.startsWith('# reason: ')).join();
    });
  expect(await reasonOf()).toMatch(
    new RegExp(`^# reason: no operating point at VDD = 500 mV · v${miss} · raise gm/ID of M3$`),
  );

  await type('gm/ID of M3', '28');
  await expect(line).toContainText('Compliant at tt');
  await copyResults(panel);
  await expect.poll(reasonOf).toBe('');
});

test('a search that a table ends has no hint about the circuit, and the bar shows the part that is open', async ({
  page,
}) => {
  // The table ends at a V_DS of 1.2 V.
  const { line, panel } = await opened(page, 1.8);
  await expect(line.locator('[data-finding-values]')).toHaveText(
    /^\?\sVGS of M1\s−300\smV\s\/\s\d+\smV\s−\d+\smV\sat\sV\(s\) = 600\smV$/,
  );
  await expect(line.locator('[data-finding-hint]')).toHaveCount(0);
  const bar = panel.locator('[data-searched-bar]');
  await expect(bar.locator('[data-beyond]')).toHaveCount(0);
  await expect(bar.getByRole('img')).toHaveAccessibleName(/^The tool found no V\(s\)/);
  await expect(bar.locator('[data-span="open"]')).not.toHaveCount(0);
});

test('a transistor that a search takes outside its table names the end of the table, and leads to the files', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  // V(s) is about 210 mV, and the table ends at a V_DS of 1.2 V.
  const { line, panel, row } = await opened(page, 1.6, 0.9);
  await expect(line).toContainText('Undetermined at tt');
  const past = String.raw`over 1\.2\sV, the end of its table`;
  await expect(line.locator('[data-finding-values]')).toHaveText(
    new RegExp(`^\\?\\sVDS of M1\\s${past}$`),
  );
  const hint = line.locator('[data-finding-hint]');
  await expect(hint).toHaveText(/^load a table to VDS = 1\.6\sV$/);
  // The bar shows the part that the table does not hold. The row has no bar, so its mark names that part.
  await expect(panel.locator('[data-searched-bar] [data-span="open"]')).not.toHaveCount(0);
  await expect(row('transistors.0').locator('[data-finding-row]')).toHaveText(
    new RegExp(`VDS\\s${past}, with\\sV\\(s\\) below 0\\.4\\sV$`),
  );
  await expect(panel.locator('.banner')).toHaveCount(0);

  await copyResults(panel);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /# reason: V_DS of M1 over 1\.2 V, the end of its table, with V\(s\) below 0\.4 V · load a table to V_DS = 1\.6 V/,
  );

  await hint.getByRole('button', { name: 'load a table' }).click();
  await expect(page.getByRole('menu', { name: 'Load tables' })).toBeVisible();
});

test('a corner that takes a transistor outside its table has its name in the mark, beside the numbers of the design point', async ({
  page,
}) => {
  const { line, row, type } = await opened(page, 1.1, 0.9);
  await expect(line).toContainText('Compliant at tt');
  await row('imposed.vdd').getByRole('button', { name: '+ range' }).click();
  await type('Highest V(vdd)', '1.6');
  await expect(line).toContainText('Undetermined at V(vdd) = 1.6 V');
  await expect(row('transistors.0').locator('[data-finding-row]')).toHaveText(
    /VDS\sover 1\.2\sV, the end of its table, with\sV\(s\) below 0\.4\sV, at\sV\(vdd\)\s=\s1\.6\sV$/,
  );
});

test('each transistor outside its table has a mark at its row, except where its field tells it', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const at = (name: string, d: string, more: object = {}) => ({
    ...{ name, type: 'n', d, g: `g${name}`, s: 'gnd', b: 'gnd' },
    ...{ L: 5e-7, gm_id: 12, id: 2e-5, ...more },
  });
  const names = ['M1', 'M2', 'M3'];
  await loadSheetFile(page, {
    formatVersion: 3,
    title: 'Three transistors at typed voltages',
    ports: ['a', 'b', ...names.map((x) => `g${x}`)],
    imposed: { a: 1.6, b: 2, ...Object.fromEntries(names.map((x) => [`g${x}`, 'find'])) },
    transistors: [at('M1', 'a'), at('M2', 'b'), at('M3', 'b', { gm_id: 40 })],
  });
  const { line, panel, row, type } = await onDesign(page);
  await expect(line).toContainText('1 to correct: gm/ID of M3');
  const marks = panel.locator('[data-finding-row]');
  await expect(marks).toHaveText([
    /VDS\s1\.6\sV\s\/\s1\.2\sV, the end of its table$/,
    /VDS\s2\sV\s\/\s1\.2\sV, the end of its table$/,
  ]);
  await expect(row('transistors.2').locator('[data-finding-row]')).toHaveCount(0);
  await expect(panel.locator('.banner')).toHaveCount(0);

  await type('gm/ID of M3', '12');
  await expect(line.locator('[data-finding-values]')).toHaveText(/VDS of M1\s1\.6\sV/);
  await expect(marks).toHaveCount(3);
});

test('a table without a body voltage says so where it stops the search of a source, and leads to the files', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemoNoVsb(page);
  await loadSheetFile(page, follower(1.2, 1.2));
  const { line, panel } = await onDesign(page);
  await expect(line).toContainText('no value found for V(s)');
  await expect(line.locator('[data-finding-because]')).toHaveText(
    /^the table of M1 holds only VSB = 0\sV$/,
  );
  const hint = line.locator('[data-finding-hint]');
  await expect(hint).toHaveText('load a table with VSB');
  await copyResults(panel);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    'the table of M1 holds only V_SB = 0 V · load a table with V_SB',
  );
  await hint.getByRole('button', { name: 'load a table' }).click();
  await expect(page.getByRole('menu', { name: 'Load tables' })).toBeVisible();
});

test('the list of the warnings has a typed value outside its range, and the link of a requirement in its sentence', async ({
  page,
}) => {
  const sheet = follower(1.2, 1.2);
  const range = { min: 3e-5, max: 1e-4 };
  await page.goto('/');
  await loadDemo(page);
  await loadSheetFile(page, {
    ...sheet,
    params: [{ name: 'I_b', owner: 'choice', value: 2e-5, unit: 'A', range }],
    elements: [{ ...sheet.elements[0], value: 'I_b' }],
    // Its why names the equation, so the list has the requirement.
    equations: [{ name: 'twice', expr: '2*Av' }],
    checks: [{ id: 'c1', label: 'gain', lhs: 'Av', op: '>=', rhs: '0.5', kind: 'critical' }],
  });
  const { line } = await onDesign(page);
  await line.locator('[data-warnings]').click();
  const list = openList(page);
  await expect(list).toContainText(/I_b\sthe start of its range\s*20\sµA\s\/\s30\sµA/);
  await expect(list).not.toContainText('c1');
  const link = list.getByRole('button', { name: 'gain', exact: true });
  await expect(link).toHaveCount(1);
  await link.click();
  await expect(list).toHaveCount(0);
});
