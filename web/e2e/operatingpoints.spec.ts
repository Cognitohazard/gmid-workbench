import { test, expect } from '@playwright/test';
import { toMostabCsv } from '../../src/demo/index';
import { generateEkvDevice } from '../../src/demo/ekv';
import { slow } from './circuit';
import { open } from './helpers';

// A circuit with fixed sizes that has several operating points. The line under the title says which one the sheet
// shows, names the others, and says where the circuit leaves the one that is shown.

/** A table with low drain voltages, because at two of its points a latch has a transistor in the triode region. */
const tableOf = (
  change: (text: string) => string = (text) => text,
  lowestVgs = 0,
  lengths = [5e-7, 1e-6],
) => ({
  name: 'latch.mostab.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(
    change(
      toMostabCsv(
        generateEkvDevice({
          lengths,
          vds: { min: 0, max: 1.2, step: 0.05 },
          vsb: { min: 0, max: 0.6, step: 0.3 },
          vgs: { min: lowestVgs, max: 1.2, step: 0.02 },
        }),
      ),
    ),
  ),
});

const half = (name: string, d: string, g: string, region?: string) => ({
  ...{ name, type: 'n', d, g, s: 'gnd', b: 'gnd', L: 5e-7, W: 1e-6 },
  ...(region ? { region } : {}),
});
/** Two transistors, each with its gate on the drain of the other, and two resistors. */
const latch = (region?: string, checks: object[] = []) => ({
  formatVersion: 3,
  title: 'Latch',
  imposed: { vdd: 1.2 },
  transistors: [half('M1', 'a', 'b', region), half('M2', 'b', 'a', region)],
  elements: ['a', 'b'].map((node, i) => ({
    ...{ name: `R${i + 1}`, kind: 'R', between: ['vdd', node], value: 5e4 },
  })),
  checks,
});
const LEAVES = 'the circuit leaves this operating point';

test('the line names the other operating points, and says that the circuit leaves the shown one', async ({
  page,
}) => {
  const { line, panel, row } = await open(page, latch(), [tableOf()]);
  await expect(line).toContainText('Compliant at tt');
  await expect(line.locator('[data-leaves-point]')).toHaveText(LEAVES);
  await expect(line.locator('[data-least-headroom]')).toHaveCount(0);
  const others = line.locator('[data-operating-points]');
  await expect(others).toHaveText(/^2 more: V\(a\) = \d+\.\d+\smV or 1\.2\sV$/);
  await expect(row('node.a')).toContainText(/5\d\d\.\d+\smV/);

  // The list opens from the count.
  const list = panel.locator('[data-operating-points-list]');
  await expect(list).toHaveCount(0);
  await others.locator('[aria-expanded]').click();
  await expect(list.locator('p')).toHaveText(
    'KCL holds at each of them. The sheet shows the one with every transistor in its stated region. ' +
      'There, any disturbance grows.',
  );
  await expect(list.getByRole('columnheader')).toHaveText(['node', 'shown', '2nd', '3rd']);
  await expect(list.getByRole('rowheader')).toHaveText(['a', 'b']);
  await others.locator('[aria-expanded]').click();
  await expect(list).toHaveCount(0);
});

test('where nothing chooses a point, the line says what does', async ({ page }) => {
  const { line, panel, row } = await open(page, latch('none'), [tableOf()]);
  await expect(line).toContainText(/Undetermined at tt\s·\s?3 operating points, and each passes/);
  await expect(row('node.a')).not.toContainText('V');
  await expect(panel.locator('[data-warnings]')).toHaveCount(0);
  await expect(line.locator('[data-why]')).toHaveCount(0);
  await line.locator('[data-operating-points] [aria-expanded]').click();
  const list = panel.locator('[data-operating-points-list]');
  await expect(list).toContainText(/Add a requirement on V\([ab]\) to choose one\./);
  await expect(list.getByRole('columnheader')).toHaveText(['node', '1st', '2nd', '3rd']);
});

test('a requirement chooses the point, and the circuit stays there', async ({ page }) => {
  const chosen = [{ id: 'a', label: 'V(a)', kind: 'critical', lhs: 'V(a)', op: '>=', rhs: '1' }];
  const { line } = await open(page, latch('none', chosen), [tableOf()]);
  await expect(line).toContainText('Compliant at tt');
  await expect(line).toContainText('2 more operating points: V(');
  await expect(line).not.toContainText(LEAVES);
});

/** A latch at a length that the table doesn't store. Its low state is 17 mV, with an error of 10 mV, and V(b) has to be
 *  above 22 mV. */
const between = (more: object[] = []) => {
  const sheet = latch('none', [
    { id: 'b', label: 'V(b)', kind: 'critical', lhs: 'V(b)', op: '>=', rhs: 0.022 },
    { id: 'apart', kind: 'critical', lhs: 'abs(V(a) - V(b))', op: '>=', rhs: 0.4 },
    ...more,
  ]);
  const lengths = [2.5e-7, 5e-7, 1e-6];
  return {
    sheet: { ...sheet, transistors: sheet.transistors.map((part) => ({ ...part, L: 3.3e-7 })) },
    table: (change?: (text: string) => string) => tableOf(change, 0, lengths),
  };
};

test('another point within the table error leaves the verdict borderline', async ({ page }) => {
  const { sheet, table } = between();
  const { line, panel, row } = await open(page, sheet, [table()]);
  await expect(line).toContainText('Borderline at tt');
  await expect(line.locator('[data-missed]')).toHaveText(
    /V\(b\) 17\.\d+\smV ±\s\d+\s% \/ 22\smV −2\d\s% at another operating point, V\(a\) = 1\.2\sV$/,
  );
  await expect(line.locator('[data-near-hint]')).toHaveText(
    /^add a requirement on V\(a\) to choose one$/,
  );
  await expect(line.locator('[data-operating-points]')).toHaveText(/^2 more operating points$/);
  await expect(line.locator('[data-why]')).toHaveCount(0);
  // The row has the numbers of the point that passes.
  await expect(row('node.b')).toContainText(/1\.2\sV/);
  await line.locator('[data-operating-points] [aria-expanded]').click();
  const list = panel.locator('[data-operating-points-list]');
  await expect(list).toContainText('The sheet shows the one that passes.');
});

test('the corner table says that another point has the miss', async ({ page }) => {
  const { sheet, table } = between();
  const { line, design } = await open(page, sheet, [table(), { ...table(slow), name: 'slow.csv' }]);
  await design.getByRole('button', { name: /^all conditions/ }).click();
  await expect(line).toContainText('Borderline at');
  await expect(line.locator('[data-missed]')).toHaveText(
    /at another operating point, V\(a\) = 1\.2\sV, at (tt|ss, −40\s°C)$/,
  );
  const rows = design.locator('[data-corner-row]');
  await expect(rows.first()).toContainText(/V\(b\) −2\d\s% at another of 3 operating points/);
  await expect(rows.first()).not.toContainText('difference');
});

test('a requirement on the voltage that the hint names settles it', async ({ page }) => {
  const chosen = { id: 'chosen', kind: 'critical', lhs: 'V(a)', op: '<=', rhs: 0.6 };
  const { sheet, table } = between([chosen]);
  const { line } = await open(page, sheet, [table()]);
  await expect(line).toContainText('Compliant at tt');
});

/** The latch with the width that a statement gives. */
const free = (gmId?: number, more: object = {}, width = 'M1.W') => ({
  ...latch('none'),
  transistors: [
    { ...half('M1', 'a', 'b', 'none'), W: undefined, ...(gmId ? { gm_id: gmId } : {}) },
    { ...half('M2', 'b', 'a', 'none'), W: width },
  ],
  ...more,
});

test('the line names the other operating points of the sizes that the tool found', async ({
  page,
}) => {
  // Two other widths give the same gm/ID, at a higher and at a lower V(a). The circuit can stay there, so only
  // requirements choose the balanced point.
  const checks = [
    { id: 'c1', kind: 'critical', lhs: 'V(a)', op: '<=', rhs: 0.6 },
    { id: 'c2', kind: 'critical', lhs: 'V(a)', op: '>=', rhs: 0.4 },
  ];
  const { line, panel, row } = await open(page, free(14, { checks }), [tableOf()]);
  await expect(line).toContainText('Compliant at tt');
  await expect(line.locator('[data-leaves-point]')).toHaveText(LEAVES);
  await expect(line.locator('[data-operating-points]')).toHaveText(/^2 more: V\(a\) = /);
  await expect(row('node.a')).toContainText('528 mV');
  await line.locator('[data-operating-points] [aria-expanded]').click();
  const list = panel.locator('[data-operating-points-list]');
  await expect(list.locator('p')).toHaveText(
    'KCL holds at each of them. The sheet shows the one at which the tool found the sizes. ' +
      'There, any disturbance grows.',
  );
  await expect(list.getByRole('columnheader')).toHaveText(['node', 'shown', '2nd', '3rd']);
});

test('a typed value within the table error at another point leaves the verdict borderline', async ({
  page,
}) => {
  // M6 shares a supply resistor with the latch, so its gm/ID is a little different at each point.
  const { table } = between();
  const sheet = {
    ...latch('none'),
    transistors: [
      { ...half('M1', 'a', 'b', 'none'), W: 'M6.W' },
      { ...half('M2', 'b', 'a', 'none'), W: 'M6.W' },
      { ...half('M6', 'c', 'c', 'none'), W: undefined, gm_id: 12 },
    ].map((part) => ({ ...part, L: 6e-7 })),
    elements: [
      { name: 'RS', kind: 'R', between: ['vdd', 'x'], value: 1e3 },
      ...['a', 'b', 'c'].map((node) => ({
        ...{ name: `R${node}`, kind: 'R', between: ['x', node], value: 5e4 },
      })),
    ],
  };
  const { line, design } = await open(page, sheet, [table(), { ...table(slow), name: 'slow.csv' }]);
  await expect(line).toContainText('Borderline at tt');
  await expect(line.locator('[data-missed]')).toHaveText(
    /gm\/ID of M6 11\.99 ±\s\d+(\.\d+)?\s% \/ typed 12 at another operating point, V\([ab]\) = 1\.17\sV$/,
  );
  await expect(line.locator('[data-near-hint]')).toHaveText(
    /^add a requirement on V\([ab]\) to choose one$/,
  );
  await design.getByRole('button', { name: /^all conditions/ }).click();
  const rows = design.locator('[data-corner-row]');
  await expect(rows.first()).toContainText(
    /gm\/ID of M6 11\.99\s\/\styped 12 at another of 3 operating points/,
  );
});

test('where several points of found sizes pass, the sheet keeps its numbers', async ({ page }) => {
  // The width follows from the gm of a transistor outside the latch, so no statement is about the latch.
  const sheet = free(undefined, {
    imposed: { vdd: 1.2, y: 0.8 },
    transistors: [
      half('M1', 'a', 'b', 'none'),
      half('M2', 'b', 'a', 'none'),
      { ...half('M3', 'vdd', 'y', 'none'), s: 's' },
    ].map((part, i) => ({ ...part, W: ['M3.W/2', 'M1.W', undefined][i] })),
    elements: [...latch().elements, { name: 'R3', kind: 'R', between: ['s', 'gnd'], value: 5e3 }],
    required: { 'M3.gm': 1e-4 },
  });
  const { line, panel, row } = await open(page, sheet, [tableOf()]);
  await expect(line).toContainText(/Undetermined at tt\s·\s?3 operating points, and each passes/);
  await expect(row('node.a')).toContainText('V');
  await line.locator('[data-operating-points] [aria-expanded]').click();
  const list = panel.locator('[data-operating-points-list]');
  await expect(list.locator('p')).toHaveText(
    'KCL holds at each of them. The sheet shows the one at which the tool found the sizes. ' +
      'Add a requirement on V(a) to choose one.',
  );
  await expect(list.getByRole('columnheader')).toHaveText(['node', 'shown', '2nd', '3rd']);
});

test('each condition has its own points', async ({ page }) => {
  const { line, panel, design } = await open(page, latch(), [tableOf(), tableOf(slow)]);
  await design.getByRole('button', { name: /^all conditions/ }).click();
  await expect(line).toContainText('Compliant at 2 of 2 conditions');
  await expect(line).toContainText(/2 more: V\(a\) = .* at tt/);
  await line.locator('[data-operating-points] [aria-expanded]').click();
  await expect(panel.locator('[data-operating-points-list]')).toContainText('At tt, KCL holds');
  for (const condition of ['tt', 'ss'])
    await expect(design.locator('tr', { hasText: condition }).last()).toContainText(
      '3 operating points',
    );
});

test('where another point is possible, the sheet keeps the numbers of the one that it found', async ({
  page,
}) => {
  // At its two outer points, one transistor of the latch is off, below the first V_GS of this table.
  const low = [{ id: 'a', label: 'V(a)', kind: 'critical', lhs: 'V(a)', op: '<=', rhs: '0.5' }];
  const table = tableOf(undefined, 0.4);
  const { line, panel, row } = await open(page, latch('none', low), [table]);
  await expect(line).toContainText('Undetermined at tt · another operating point is possible');
  await panel.locator('[data-why] > summary').first().click();
  await expect(panel.locator('[data-why]').first()).toContainText(
    /possible where V.?GS of M\d is below 0\.4\sV, outside its table\./,
  );
  await expect(row('node.a')).toContainText(/5\d\d\.\d+\smV/);
});
