import { test, expect } from '@playwright/test';
import { toMostabCsv } from '../../src/demo/index';
import { generateEkvDevice } from '../../src/demo/ekv';
import { open } from './helpers';

// Switches whose current turns round: the note with its buttons, the form of a transistor, and the numbers of a
// current against the drawing.

const TABLE = {
  name: 'switch.mostab.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(
    toMostabCsv(
      generateEkvDevice({
        lengths: [1.8e-7, 5e-7],
        vds: { min: 0, max: 1.8, step: 0.05 },
        vsb: { min: 0, max: 1, step: 0.1 },
        vgs: { min: 0, max: 1.8, step: 0.02 },
      }),
    ),
  ),
};

/** Two switches in series between the input and a source of 0.5 V, with a capacitor between them. */
const sampler = (input: number, over: object = {}) => ({
  ...{ formatVersion: 3, title: 'Sampling switches', ports: ['in', 'ck1', 'ck2'] },
  params: [
    {
      ...{ name: 'V_in', owner: 'spec', unit: 'V', value: input },
      operatingRange: { min: 0.4, max: 0.7 },
    },
  ],
  imposed: { in: 'V_in', ref: 0.5, ck1: 1.8, ck2: 1.8 },
  transistors: [
    { name: 'M1', d: 'in', g: 'ck1', s: 'out' },
    { name: 'M2', d: 'out', g: 'ck2', s: 'ref' },
  ].map((t) => ({ ...t, type: 'n', b: 'gnd', L: 5e-7, W: 5e-6, region: 'triode', ...over })),
  elements: [{ name: 'C1', kind: 'C', between: ['out', 'gnd'], value: 1e-12 }],
});

test('a current that turns round inside a range has its note and the mark at the transistor', async ({
  page,
}) => {
  const { design, line, row } = await open(page, sampler(0.6), [TABLE]);
  await expect(line).toHaveText(
    /^\s*Undetermined at V\(in\)\s=\s400\smV\s+the currents of M1 and M2 turn round/,
  );
  const [M1, M2] = ['transistors.0', 'transistors.1'].map(row);
  await expect(M1).toContainText(/Its current turns round at V\(in\)\s=\s500\smV\./);
  await expect(M2).toContainText(/Its current turns round at V\(in\)\s=\s500\smV\./);

  // The schematic shows both of them, and says the same.
  await design.getByRole('button', { name: 'Canvas', exact: true }).click();
  const drawn = design.locator('[data-part="M1"]');
  await expect(drawn).toHaveAttribute('data-is-noted', '');
  await expect(drawn.locator('title')).toHaveText(
    /Its current turns round at V\(in\)\s=\s500\smV\./,
  );
  await expect(design.locator('[data-part="C1"]')).not.toHaveAttribute('data-is-noted');
  await design.getByRole('button', { name: 'Rows', exact: true }).click();

  const mark = { name: 'mark as conducting both ways' };
  await M1.getByRole('button', mark).click();
  await expect(M1.getByRole('button', mark)).toHaveCount(0);
  await expect(line).toContainText('the current of M2 turns round');
  await M2.getByRole('button', mark).click();
  await expect(line).toContainText('Compliant at tt');
  await expect(design).not.toContainText('turns round');

  // Each button is one step back.
  await design.getByRole('button', { name: 'Undo' }).click();
  await expect(line).toContainText('the current of M2 turns round');
  await expect(M2.getByRole('button', mark)).toBeVisible();
  await expect(M1.getByRole('button', mark)).toHaveCount(0);
});

test('a transistor conducts both ways only in triode or with no required region', async ({
  page,
}) => {
  const { design, row } = await open(page, sampler(0.6, { region: undefined }), [TABLE]);
  const opener = row('transistors.0').getByTitle(
    /^M1: .*Change the name, the connections, the region/,
  );
  await opener.click();
  const form = design.getByRole('form', { name: 'M1' });
  const [region, conducts] = ['region', 'conducts'].map((label) => form.getByLabel(label));
  await expect(region).toHaveValue('saturation');
  await conducts.selectOption('both ways');
  await expect(form.getByRole('alert')).toHaveText(
    'A current turns round only in triode. Set the region of M1 to triode or none first.',
  );
  await expect(conducts.locator('option:checked')).toHaveText('drain to source');

  await region.selectOption('none');
  await conducts.selectOption('both ways');
  await expect(form.getByRole('alert')).toHaveCount(0);
  await expect(conducts.locator('option:checked')).toHaveText('both ways');
  await region.selectOption('saturation');
  await expect(form.getByRole('alert')).toContainText('M1 conducts both ways');
  await expect(region).toHaveValue('none');
  await region.selectOption('triode');
  await expect(form.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await expect(opener).toHaveAttribute('title', /, conducts both ways\./);

  // A new switch gets both in the same form.
  await design.getByRole('button', { name: '+ transistor' }).click();
  const added = design.getByRole('form', { name: 'New transistor' });
  await added.getByLabel('conducts').selectOption('both ways');
  await added.getByRole('button', { name: 'Add' }).click();
  await expect(added.getByRole('alert')).toContainText('to triode or none first');
  await added.getByLabel('region').selectOption('triode');
  for (const [end, node] of Object.entries({ drain: 'out', gate: 'ck2', source: 'x', body: 'gnd' }))
    await added.getByLabel(end, { exact: true }).fill(node);
  await added.getByRole('button', { name: 'Add' }).click();
  await expect(added).toHaveCount(0);
  await expect(row('transistors.2')).toBeVisible();
});

test('a current against the drawing has a minus sign, and each view names its nodes', async ({
  page,
}) => {
  const { design, line, row } = await open(page, sampler(0.45, { bidirectional: true }), [TABLE]);
  await expect(line).toContainText('Compliant at tt');
  const M1 = row('transistors.0');
  await expect(M1.locator('.value.id .number')).toHaveText(/^−[\d.]+\sµA$/);

  await design.getByRole('button', { name: 'Canvas', exact: true }).click();
  await expect(design.locator('[data-part="M1"] title')).toHaveText(/flows from out to in/);

  await design.getByRole('button', { name: 'Voltages', exact: true }).click();
  const box = design.locator('[data-box="M1"]');
  await expect(box).toHaveAttribute('title', /^V_DS −[\d.]+\smV\nflows from out to in\n/);
  await expect(box).toContainText(/triode, [\d.]+\smV inside/);

  await design.getByRole('button', { name: 'Rows', exact: true }).click();
  await M1.locator('[data-curves="M1"]').click();
  await expect(page.locator('[data-exchanged]')).toHaveText(
    /^\s*The current flows from out to in, so the drain and the source are exchanged here\.\s*$/,
  );
});

test('the note says why a transistor has no size, and the warnings leave it out', async ({
  page,
}) => {
  const against = sampler(0.45);
  const { design, row } = await open(
    page,
    {
      ...against,
      imposed: { ...against.imposed, out: 0.5 },
      transistors: against.transistors.slice(0, 1),
    },
    [TABLE],
  );
  await expect(row('transistors.0')).toContainText(
    'Its current flows from out to in, and the sheet draws it the other way.',
  );
  await expect(design.locator('[data-warnings]')).toHaveCount(0);
});

test('a transistor in a block has the same name in its note and in the line under the title', async ({
  page,
}) => {
  const switches = sampler(0.6);
  const [M1, M2] = switches.transistors;
  const inBlock = {
    ...switches,
    transistors: [M2],
    blocks: [{ name: 'sw', ref: 'switch', ports: { a: 'in', ck: 'ck1', y: 'out' } }],
    sheets: [
      {
        name: 'switch',
        sheet: {
          ...{ formatVersion: 3, title: 'switch', ports: ['a', 'ck', 'y'] },
          transistors: [{ ...M1, d: 'a', g: 'ck', s: 'y' }],
        },
      },
    ],
  };
  const { line, row } = await open(page, inBlock, [TABLE]);
  await expect(line).toContainText('the currents of M2 and sw.M1 turn round');
  await expect(row('blocks.0')).toContainText('The current of sw.M1 turns round');
});
