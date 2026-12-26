import { test, expect } from '@playwright/test';
import { toMostabCsv } from '../../src/demo/index';
import { generateEkvDevice } from '../../src/demo/ekv';
import { slow } from './circuit';
import { open } from './helpers';

// A circuit with fixed sizes that has several operating points. The line under the title says which one the sheet
// shows, names the others, and says where the circuit leaves the one that is shown.

/** A table with low drain voltages, because at two of its points a latch has a transistor in the triode region. */
const tableOf = (change: (text: string) => string = (text) => text) => ({
  name: 'latch.mostab.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(
    change(
      toMostabCsv(
        generateEkvDevice({
          lengths: [5e-7, 1e-6],
          vds: { min: 0, max: 1.2, step: 0.05 },
          vsb: { min: 0, max: 0.6, step: 0.3 },
          vgs: { min: 0, max: 1.2, step: 0.02 },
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
  await expect(line).toContainText(
    /Undetermined at tt\s·\s?3 operating points, and each meets every requirement/,
  );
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
  // The requirement on gm sets the voltage of node bias, so the tool cannot try every voltage of the pair.
  const part = (name: string, d: string, g: string, s: string) => ({
    ...half(name, d, g, 'none'),
    ...{ s, W: 1e-5 },
  });
  const pair = {
    formatVersion: 3,
    title: 'Pair',
    imposed: { vdd: 1.2, in: 0.8, bias: 'find' },
    transistors: [
      part('M1', 'out', 'in', 'tail'),
      part('M2', 'vdd', 'in', 'tail'),
      part('M3', 'tail', 'bias', 'gnd'),
    ],
    elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 2e4 }],
    required: { 'M3.gm': 2e-4 },
    checks: [{ id: 'out', kind: 'critical', lhs: 'V(out)', op: '<=', rhs: '1' }],
  };
  const { line, panel, row } = await open(page, pair, [tableOf()]);
  await expect(line).toContainText('Undetermined at tt · another operating point is possible');
  await panel.locator('[data-why] > summary').first().click();
  await expect(panel.locator('[data-why]').first()).toContainText(
    'Not every value of V(tail) and V(out) was tried.',
  );
  await expect(row('node.out')).toContainText(/1\.1\d*\sV/);
});
