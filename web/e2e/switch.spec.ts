import { test, expect } from '@playwright/test';
import { toMostabCsv } from '../../src/demo/index';
import { generateEkvDevice } from '../../src/demo/ekv';
import { open } from './helpers';

// A switch in the Design tab: closed without a current, off, and a transistor whose load is forgotten.

const TABLE = {
  name: 'switch.mostab.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(
    toMostabCsv(
      generateEkvDevice({
        lengths: [5e-7, 1e-6],
        vds: { min: 0, max: 1.2, step: 0.05 },
        vsb: { min: 0, max: 0.6, step: 0.3 },
        vgs: { min: 0, max: 1.2, step: 0.02 },
      }),
    ),
  ),
};

/** A transistor from the input to a capacitor, with its gate on the clock. */
const trackAndHold = (region?: string) => ({
  ...{ formatVersion: 3, title: 'Track-and-hold', ports: ['in', 'ck'] },
  params: [{ name: 'tau_max', owner: 'spec', value: 1e-8, unit: 's' }],
  imposed: { in: 0.3, ck: 1.2 },
  transistors: [
    {
      ...{ name: 'M1', type: 'n', d: 'in', g: 'ck', s: 'out', b: 'gnd', L: 5e-7, W: 1e-6 },
      ...(region ? { region } : {}),
    },
  ],
  elements: [{ name: 'CH', kind: 'C', between: ['out', 'gnd'], value: 1e-12 }],
  checks: [{ id: 'tau', label: 'τ', kind: 'advisory', lhs: 'M1.ro*CH', op: '<=', rhs: 'tau_max' }],
});

test('a closed switch gives its output the voltage of its input, and an off switch leaves it to set', async ({
  page,
}) => {
  const { design, line, row, type } = await open(page, trackAndHold('triode'), [TABLE]);
  await expect(line).toContainText('Compliant at tt');
  const out = row('node.out');
  await expect(out).toContainText(/300\smV/);
  await expect(out.locator('.gives')).toHaveText('V(in), no current');
  await expect(out.locator('.gives')).toHaveAttribute(
    'title',
    'No current flows into V(out), so V(out) = V(in).',
  );
  const transistor = row('transistors.0');
  await expect(transistor).toContainText(/0\sA/);
  await expect(transistor).toContainText(/0\sV/);

  // With the clock low, nothing gives the voltage of the capacitor.
  await type('V(ck)', '0');
  await expect(line).toContainText('1 left to set: V(out)');
  await expect(design.locator('[data-held-note]')).toHaveText(
    /^\s*M1 is off.*, so V\(out\) holds its charge\. Type its voltage\.\s*$/,
  );
  await type('V(out)', '100 m');
  await expect(line).not.toContainText('left to set');
  await expect(design.locator('[data-held-note]')).toHaveCount(0);
  await expect(transistor.locator('[data-switch-off]')).toHaveText('off');
  await expect(out.locator('.gives')).not.toContainText('no current');

  await design.getByRole('button', { name: 'Voltages', exact: true }).click();
  await expect(design.locator('[data-box="M1"]').getByRole('cell').nth(4)).toHaveText('off');
});

test('a transistor that has to be saturated asks for its load', async ({ page }) => {
  const { line, row } = await open(page, trackAndHold(), [TABLE]);
  await expect(line).toContainText('Non-compliant at tt');
  await expect(line).toContainText('M1 carries no current');
  await expect(row('transistors.0').locator('[data-miss]')).toHaveText(
    /^\s*M1 carries no current\. Connect a load to V\(out\), or set the region of M1 to triode\.\s*$/,
  );
});
