import { test, expect, type Locator } from '@playwright/test';
import { N, OTA, P, changed, slow, table, whole, withColumn, withoutColumn } from './circuit';
import { confirmImport, open, openList, sheetTab } from './helpers';

// The numbers of a sheet that has its circuit. Each one stands in the row of its part, and the line under
// the title says what stops the ones that are missing.

test('a complete sheet has its verdict and each number in the row of its part', async ({
  page,
}) => {
  const { line, row, design, type } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  await expect(row('transistors.0').locator('.value.W .number')).toHaveText('762.8 nm');
  await expect(row('transistors.0').locator('.value.id .number')).toHaveText('9.466 µA');
  await expect(row('node.tail')).toContainText('444.1 mV');
  await expect(row('checks.1')).toContainText('25.61 dB');
  await expect(row('checks.1')).toContainText('+91 %');
  await expect(row('equations.1')).toContainText('167.9 kΩ');
  await expect(design.getByRole('heading', { name: /^Nodes/ })).toContainText(
    'table error not calculated',
  );

  // A requirement that fails stands in the line with its limit and its margin.
  await type('Av', '36');
  await expect(line).toContainText('Non-compliant at tt');
  await expect(line).toContainText('Av 25.61 dB / 36 dB −70 %');
});

test('without a table, the line names it and each cell says what it waits for', async ({
  page,
}) => {
  const { line, row } = await open(page, whole(), [table(N)]);
  await expect(line).toContainText('Undetermined at tt · no p-channel table');
  await expect(line.locator('[data-load-missing]')).toHaveAttribute('title', /M3 and M4/);
  // The current mirror of the tail needs no p-channel transistor.
  await expect(row('transistors.4').locator('.value.W .number')).toHaveText('515.7 nm');
  // A press on a hatched cell says the same, because a phone has no pointer to rest on it.
  const cell = row('transistors.2').locator('.value.W').getByRole('button');
  await expect(cell).toHaveAccessibleName(
    'W of M3 not calculated, because transistor M3 has no table',
  );
  await cell.click();
  await expect(openList(page)).toContainText('Not calculated, because transistor M3 has no table.');
});

test('a cell names the empty field that it waits for', async ({ page }) => {
  const { line, row, field, type } = await open(page, whole());
  await expect(line).toContainText('Compliant');
  await field('gm/ID of M1').fill('');
  await field('gm/ID of M1').press('Enter');
  await expect(line).toContainText('1 left to set: gm/ID of M1');
  await row('equations.2').locator('[data-number]').click();
  await expect(openList(page)).toContainText('This waits for gm/ID of M1.');
  await type('gm/ID of M1', '12');
  await expect(row('equations.2')).toContainText('19.07');
});

test('a length that is left to the tool is found from the requirements', async ({ page }) => {
  const { line, row, field, type, design } = await open(page, whole({ gain: 17 }));
  const length = field('L of M3');
  const under = row('transistors.2').locator('[data-found]');
  await expect(line).toContainText('Compliant at tt');

  await type('L of M3', '180n');
  await expect(line).toContainText('Non-compliant at tt');
  await type('L of M3', 'find');
  await expect(under).toHaveText('Av sets it');
  await expect(length).toHaveValue('500 n');
  await expect(line).toContainText('Compliant at tt');
  await expect(line).not.toContainText('open');

  // An edit makes the length out of date, and the search runs again.
  await type('Av', '27');
  await expect(length).toHaveValue('1 µ');
  await expect(under).toHaveText('Av sets it');
  await under.getByRole('button', { name: 'Av sets it' }).click();
  await openList(page).getByRole('button', { name: 'Av' }).first().click();
  await expect(row('checks.1')).toHaveClass(/sflash/);

  // Undo takes back what was typed, and not what the search found.
  const undo = design.locator('[data-file-undo]');
  await undo.click();
  await expect(field('Av')).toHaveValue('24.61');
  await expect(length).toHaveValue('500 n');
  await undo.click();
  await expect(length).toHaveValue('180 n');
  await expect(under).toHaveCount(0);

  // A reload keeps a found length, and starts no search.
  await type('L of M3', 'find');
  await expect(length).toHaveValue('500 n');
  await expect(line).toContainText('Compliant at tt');
  await page.reload();
  await expect(length).toHaveValue('500 n');
  await expect(line).toContainText('Compliant at tt');
  await expect(under).toHaveText('found');

  // A typed number takes its place.
  await type('L of M3', '600n');
  await expect(row('checks.1')).toContainText('26.22 dB');
  await expect(under).toHaveCount(0);

  // The search finds only one length.
  await type('L of M3', 'find');
  await type('L of M1', 'find');
  await expect(line).toContainText('Undetermined at tt · 2 choices open: L of M1, M3');
  await line.getByText('why').click();
  await expect(line).toContainText(
    'L of M1 and L of M3 are open, and the tool can find only one of them.',
  );
});

test('where no length passes, the line names one to simulate, or two requirements that conflict', async ({
  page,
}) => {
  const sheet = whole({ gain: 17 });
  const narrow = { id: 'w3', label: 'W3', kind: 'critical', lhs: 'M3.W', op: '<=', rhs: '250n' };
  const { line, row, type } = await open(page, { ...sheet, checks: [...sheet.checks, narrow] });
  await type('L of M3', 'find');
  await expect(row('transistors.2').locator('[data-found]')).toHaveText('Av and W3 conflict');
  // M4 reads the same table as M3, so one of them is enough to name it.
  await expect(line).toContainText(
    'no L of M3 in the table meets both Av and W3 · simulate M3 at L = 390 nm to find out',
  );
  await line.getByText('why').click();
  await expect(line).toContainText(
    'Av fails at 180 nm, and W3 fails at 500 nm, the next length in the table.',
  );
  await expect(line).toContainText('Change one of these two requirements, or another choice.');

  // With less width no length between the two can pass.
  await type('W3', '150n');
  await expect(line).toContainText('no L of M3 in the table meets both Av and W3.');
  await expect(line).not.toContainText('simulate');
});

test('an exact gm/gds that no length of the table gives is offered as a limit', async ({
  page,
}) => {
  const { line, row, field, panel, design } = await open(page, {
    ...{ formatVersion: 3, title: 'one transistor' },
    params: [{ name: 'L_M1', owner: 'choice', value: 'find', unit: 'm' }],
    ports: ['in', 'out'],
    imposed: { in: 'find', out: 0.9 },
    transistors: [
      {
        ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        ...{ L: 'L_M1', gm_id: 15, id: 1e-5, gm_gds: 60 },
      },
    ],
  });
  await expect(line).toContainText('1 to correct: gm/gds of M1');
  const message = panel.locator('[data-file-message]');
  await expect(message).toContainText("A found L comes in steps, so gm/gds can't be exactly 60.");
  await expect(field('gm/gds of M1')).toHaveAttribute('aria-invalid', 'true');

  await message.getByRole('button', { name: 'at least 60' }).click();
  await expect(message).toHaveCount(0);
  await expect(field('L of M1')).toHaveValue('1 µ');
  await expect(row('checks.0')).toContainText('gm/gds');
  await expect(line).toContainText('Compliant at tt');

  await design.locator('[data-file-undo]').click();
  await expect(field('gm/gds of M1')).toHaveValue('60');
  await message.getByRole('button', { name: 'at most 60' }).click();
  await expect(message).toHaveCount(0);
  await expect(row('checks.0').getByRole('button', { name: /^sign of / })).toContainText('≤');
  await expect(line).toContainText('Compliant at tt');

  await design.locator('[data-file-undo]').click();
  await expect(message).toBeVisible();
});

test('a range without a length of the table names the two nearest ones', async ({ page }) => {
  const params = whole({ gain: 17 }).params.map((p) =>
    p.name === 'L_M3' ? { ...p, value: 'find', range: { min: 2e-7, max: 4e-7 } } : p,
  );
  const { line, row } = await open(page, whole({ params }));
  await expect(row('transistors.2').locator('[data-found]')).toHaveText('no length in your range');
  await line.getByText('why').click();
  await expect(line).toContainText(
    'The table has no length between 200 and 400 nm. The nearest ones are 180 nm and 500 nm.',
  );
});

test('while a length is searched, the numbers have no verdict, and the search can be stopped', async ({
  page,
}) => {
  const params = whole({ gain: 11.6 }).params.map((p) =>
    p.name === 'V_vinp' ? { ...p, operatingRange: { min: 1, max: 1.2 } } : p,
  );
  const { line, row, field, type, panel } = await open(page, whole({ params }), [
    table(N),
    table(P),
    { ...table(N, slow), name: 'slow-n.csv' },
    { ...table(P, slow), name: 'slow-p.csv' },
  ]);
  await panel.getByRole('button', { name: /all conditions/ }).click();
  await expect(line).toContainText('Compliant at 2 of 2 conditions');
  const under = row('transistors.2').locator('[data-found]');

  await type('L of M3', 'find');
  await expect(line).toHaveText(
    'Finding the shortest L of M3. The numbers below are at 500 nm, the length you typed.',
  );
  await expect(field('L of M3')).toHaveValue('500 n');
  await expect(row('checks.1').locator('.g')).toBeHidden();
  await under.getByRole('button', { name: 'stop' }).click();
  await expect(under).toHaveText('out of date · find again');
  await expect(line).toContainText('was not found, because the search stopped.');
  await expect(row('checks.1').locator('.g')).toBeVisible();
  await under.getByRole('button', { name: 'find again' }).click();
  // Each trial is calculated at six corners.
  await expect(under).toHaveText('Av sets it');
  await expect(line).toContainText('Compliant at 2 of 2 conditions');
});

test('an equation that adds volts and amperes keeps its number and the verdict', async ({
  page,
}) => {
  const { line, design, row } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  const empty = design.getByRole('region', { name: 'Equations' }).getByRole('combobox').last();
  await empty.fill('a1 = V(out) + M1.id');
  await empty.press('Enter');
  await expect(row('equations.3')).toContainText('1.132');
  await expect(row('equations.3').locator('[data-unit-note]')).toHaveText('V plus A.');
  await expect(line).toContainText('Compliant at tt');
  await expect(line).not.toContainText('to correct');
  // The row says it, and the line under the title counts it, beside two transistors with a narrow finger.
  await expect(line.locator('[data-warnings]')).toHaveText('! 3 warnings');
  await line.locator('[data-warnings]').click();
  await expect(openList(page)).toContainText('a1');
});

test('a line that is refused keeps its message when the numbers come', async ({ page }) => {
  const { line, design, row } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  const empty = design.getByRole('region', { name: 'Equations' }).getByRole('combobox').last();
  await empty.fill('R2 = 2*Rout');
  await empty.press('Enter');
  await empty.fill('Rout = M2.ro');
  await empty.press('Enter');
  await expect(row('equations.3')).toContainText('335.7 kΩ');
  await expect(design.getByRole('alert')).toHaveText('Rout is defined already.');
  await expect(empty).toHaveValue('Rout = M2.ro');
});

test('an equation reads a column that only the table of its transistor has', async ({ page }) => {
  const sheet = whole({
    equations: [...whole().equations, { name: 'x', expr: 'M1.rg*2', unit: 'ohm' }],
  });
  const { line, design, row, panel } = await open(page, sheet, [table(P)]);
  await expect(line).toContainText('no n-channel table');
  await expect(line).not.toContainText('to correct');
  await expect(row('equations.3').locator('[data-number]')).toHaveAccessibleName(/ waits for /);

  await page.locator('.load input[type=file]').setInputFiles([table(N, withColumn('RG', 120))]);
  await confirmImport(page);
  await expect(row('equations.3')).toContainText('240 Ω');
  await expect(line).toContainText('Compliant at tt');
  const empty = design.getByRole('region', { name: 'Equations' }).getByRole('combobox').last();
  await empty.fill('');
  await empty.pressSequentially('y = M1.r');
  await expect(panel.getByRole('option', { name: /M1\.rg/ })).toBeVisible();

  // With its table, a name that M1 does not have is a mistake.
  await empty.fill('y = 2*M1.gmm');
  await empty.press('Enter');
  await expect(design.getByRole('alert')).toContainText('M1 has no gmm.');
  await design.getByRole('button', { name: 'use M1.gm', exact: true }).click();
  await expect(row('equations.4')).toContainText('227.2 µS');
});

test('a value that the tool finds shows its number in its field', async ({ page }) => {
  const params = whole().params.map((p) =>
    p.name === 'gm_id_M3' ? { ...p, value: 'find', range: { min: 4, max: 25 } } : p,
  );
  const { line, field, row } = await open(page, whole({ params, required: { 'V(out)': 1.1 } }));
  await expect(line).toContainText('Compliant at tt');
  await expect(field('gm/ID of M3')).toHaveValue('7.162');
  await expect(row('node.net1')).toContainText('1.1 V');
});

test('a number typed in a transistor that its table does not reach is to correct', async ({
  page,
}) => {
  const [M1, ...others] = whole().transistors;
  const sheet = whole({ transistors: [{ ...M1, gm_id: 45, L: 0.5 }, ...others] });
  const { panel, design, line, field, type } = await open(page, sheet);
  // At a length without a table, gm/ID has no range either.
  await expect(line).toContainText('Undetermined at tt · 1 to correct: L of M1');
  await design.getByRole('button', { name: 'use 0.5\u00a0µm' }).click();

  await expect(line).toContainText('Undetermined at tt · 1 to correct: gm/ID of M1');
  await expect(design).toContainText(/ is 45.*\. At this L the table has 2\.\d+.* to 29\.\d+/);
  await expect(field('gm/ID of M1')).toHaveClass(/wrong/);
  // The field gives the reason, so nothing else repeats it.
  await expect(panel.locator('.banner')).toHaveCount(0);
  await expect(panel.locator('[data-check-sub]', { hasText: 'outside its table' })).toHaveCount(0);
  await type('gm/ID of M1', '12');
  await expect(line).toContainText('Compliant at tt');
});

test('a text that is being typed stays when the numbers come', async ({ page }) => {
  const params = whole().params.map((p) =>
    p.name === 'gm_id_M3' ? { ...p, value: 'find', range: { min: 4, max: 25 } } : p,
  );
  const sheet = whole({ params, required: { 'V(out)': 1.1 } });
  const { line, design, field, row, type } = await open(page, sheet);
  await expect(line).toContainText('Compliant at tt');
  const found = field('gm/ID of M3');
  await expect(found).toHaveValue('7.162');

  await type('V(out)', '1.15');
  await found.fill('9');
  await expect(row('node.net1')).toContainText('1.15 V');
  await expect(found).toHaveValue('9');
  await found.press('Escape');
  await expect(found).toHaveValue(/^8\.\d+$/);

  const gain = design.getByRole('combobox', { name: 'equation of Av' });
  await type('V(out)', '1.1');
  await row('equations.2').getByTitle('change Av').click();
  await gain.fill('Av = 2*M1.gm');
  await expect(row('node.net1')).toContainText('1.1 V');
  await expect(gain).toHaveValue('Av = 2*M1.gm');
});

test('a value to find that nothing sets is an open choice', async ({ page }) => {
  const params = whole().params.map((p) => (p.name === 'gm_id_M3' ? { ...p, value: 'find' } : p));
  const { line, panel, design } = await open(page, whole({ params }));
  await expect(line).toContainText('Undetermined at tt · 1 choice open: gm/ID of M3');
  await panel.getByText('why', { exact: true }).first().click();
  await expect(panel).toContainText('No statement gives gm/ID of M3');
  await expect(design.locator('[data-range-end]')).toHaveCount(0);
  await line.getByRole('button', { name: 'M3' }).click();
  await expect(design.locator('[data-field="transistors.2.gm_id"]')).toBeFocused();
});

test('a search that a table keeps from every value names the transistor, and leads to the node', async ({
  page,
}) => {
  const { line, row, type } = await open(page, whole());
  await type('V(vdd)', '0.9');
  const values = line.locator('[data-finding-values]');
  await expect(values).toHaveText(
    /^\?\sVDS of M1\s2\d\d\smV\s\/\s300\smV, the start of its table\sat\sV\(tail\) = 0\sV$/,
  );
  await expect(line.locator('[data-finding-hint]')).toHaveText(/^load a table to VDS = 0\sV$/);
  await values.getByRole('button', { name: 'V(tail)' }).click();
  await expect(row('node.tail')).toBeInViewport();
});

/** Two transistors in series at a current, with typed sizes. */
const stack = (I: number, L = 5e-7) => {
  const [M1, M2] = OTA.transistors.map((t) => ({ ...t, L, W: 1e-6, gm_id: undefined }));
  return {
    ...{ formatVersion: 3, title: 'Two in series', params: [] },
    ports: ['vdd', 'vin', 'vb', 'out'],
    imposed: { vdd: 1.8, vin: 0.7, vb: 1.2 },
    transistors: [
      { ...M1, d: 'x', g: 'vin', s: 'gnd' },
      { ...M2, d: 'out', g: 'vb', s: 'x' },
    ],
    elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: I }],
  };
};

test('a circuit without an operating point says so, and names its voltages', async ({ page }) => {
  // These two cannot carry 1 mA at any voltage.
  const { line, design } = await open(page, stack(1e-3), [table(N), table(N, slow)]);
  const reason = 'KCL has no solution for V(x) and V(out) together.';
  await expect(line).toContainText(`No operating point at tt ${reason.slice(0, -1)}`);
  await line.getByRole('button', { name: `why: ${reason}` }).click();
  const list = openList(page);
  await expect(list).toContainText('V(x) searched0 V to 1.8 V');
  await expect(list).toContainText('V(out) searched0 V to 1.8 V');
  await page.keyboard.press('Escape');

  await design.getByRole('button', { name: /^all conditions/ }).click();
  await expect(design.locator('table').getByRole('row').nth(1)).toContainText(reason);
});

test('a circuit that only the table error gives an operating point is borderline', async ({
  page,
}) => {
  // At a length between two stored ones, the error of the table is larger.
  const { line, panel, design } = await open(page, stack(4e-5, 7e-7), [table(N), table(N, slow)]);
  const reason = 'no operating point found, but the table error allows one';
  await expect(line).toContainText('Borderline at tt');
  await expect(line).toContainText(`${reason} simulate the design to find out`);
  await panel.getByText('why', { exact: true }).first().click();
  await expect(panel).toContainText('The error of the tables allows a solution.');

  // The other condition is not calculated then, and the line names it with its own reason.
  await design.getByRole('button', { name: /^all conditions/ }).click();
  await expect(design.locator('table').getByRole('row').nth(1)).toContainText(reason);
  await expect(line).toContainText('Undetermined at ss, −40 °C The design point is borderline.');
});

test('a design without an operating point at a corner is non-compliant there', async ({ page }) => {
  // The transistors carry less there.
  const weak = (text: string): string => changed('ID', (id) => 0.7 * id)(slow(text));
  const { line, design } = await open(page, stack(3.9e-5), [table(N), table(N, weak)]);
  await expect(line).toContainText('Compliant at tt');
  await design.getByRole('button', { name: /^all conditions/ }).click();
  await expect(line).toContainText('Non-compliant at 1 of 2 conditions');
  await expect(line).toContainText('✗ no operating point at ss, −40 °C');
});

test('the line names the voltage that can no longer hold the output at a corner', async ({
  page,
}) => {
  // The first transistor carries the current there only with more V_DS than this output voltage leaves.
  const weak = (text: string): string => changed('ID', (id) => 0.9 * id)(slow(text));
  const { imposed, transistors, ...rest } = stack(4e-5);
  const held = {
    imposed: { vdd: imposed.vdd, vin: imposed.vin },
    transistors: transistors.map((t) => ({ ...t, region: 'none' })),
    ...{ required: { 'V(out)': 0.8 }, feedback: { out: 'vb' } },
  };
  const { line, panel, design } = await open(page, { ...rest, ...held }, [
    table(N),
    table(N, weak),
  ]);
  await expect(line).toContainText('Compliant at tt');
  await design.getByRole('button', { name: /^all conditions/ }).click();
  await expect(line).toContainText('✗ no V(vb) gives V(out) = 0.8 V at ss, −40 °C');
  // The circuit has an operating point there, but not with this output voltage.
  const row = design.locator('table').getByRole('row').nth(2);
  await expect(row).toContainText(/sized at tt.*non-compliant/);
  await expect(panel.locator('[data-may-give-one]')).toHaveText(
    /^\s*Another supply or input voltage may give one\.\s+Find how far each can go looks for it\.\s*$/,
  );
});

test('the corners of a range stand below the equations, with the voltages found there', async ({
  page,
}) => {
  const params = whole().params.map((p) =>
    p.name === 'V_vinp' ? { ...p, operatingRange: { min: 1, max: 1.2 } } : p,
  );
  const { line, design } = await open(page, whole({ params }));
  await expect(line).toContainText('Compliant at tt');
  const low = design.locator('[data-range-end]').filter({ hasText: 'V_vinp = 1 V' });
  await expect(low).toContainText(/V\(tail\) \d+(\.\d+)?\smV/);
  const top = async (at: Locator) => (await at.boundingBox())!.y;
  const equations = design.getByRole('heading', { name: 'Equations' });
  expect(await top(low)).toBeGreaterThan(await top(equations));
});

test('a requirement that fails at another condition shows its value there', async ({ page }) => {
  const tables = [table(N), table(N, slow), table(P), table(P, slow)];
  const { line, row, design, panel } = await open(page, whole({ gain: 15 }), tables);
  await expect(line).toContainText('Compliant at tt');
  await design.getByRole('button', { name: /^all conditions/ }).click();
  await expect(line).toContainText('Non-compliant at 1 of 2 conditions');
  await expect(row('checks.1')).toContainText('at ss');
  await expect(row('checks.1')).toContainText('25.61 dB at the design point');
  await expect(design.locator('table').getByRole('row')).toHaveCount(3);

  // The Sweep tab names the choice as the designer does, and takes the range that the search looks in.
  await sheetTab(panel, 'sweep');
  const sweep = panel.locator('[data-pane="sweep"]');
  await sweep.getByRole('combobox').first().selectOption({ label: 'gm/ID of M1' });
  await expect(sweep.locator('[data-axis-title="x"]')).toContainText('gm/ID of M1');
  const range = sweep.locator('[data-sweep-range-of]');
  await expect(range.locator('b')).toHaveText('Feasible range at 2 conditions');
  await expect(range.locator('[data-range]')).toHaveText(/^[\d.]+ to [\d.]+$/);
});

/** The OTA with an equation that reads the capacitance of its mirror node, and a requirement on it. */
const withPole = (min = 1e9) =>
  whole({
    equations: [...whole().equations, { name: 'p_mir', expr: 'M3.gm/(2*pi*C(net1))', unit: 'Hz' }],
    checks: [
      ...whole().checks,
      { id: 'pole', label: 'p_mir', kind: 'critical', lhs: 'p_mir', op: '>=', rhs: min },
    ],
  });
/** The two tables without one of their columns. */
const without = (column: string) => [N, P].map((name) => table(name, withoutColumn(column)));
/** The name of the capacitance in the equation, and the list that it opens. */
const capacitance = (page: Page, { row }: Opened) => ({
  name: row('equations.3').getByRole('button', { name: 'C(net1)' }),
  list: page.getByRole('group', { name: 'parts of C(net1)' }),
});

test('the capacitance of a node opens the list of its parts, the largest first', async ({
  page,
}) => {
  const opened = await open(page, withPole(), without('CDG'));
  const { row } = opened;
  const { name, list } = capacitance(page, opened);
  await expect(row('equations.3').locator('.number')).toHaveText(/^≈ [\d.]+\sGHz$/);
  await expect(row('equations.1').locator('.number')).not.toContainText('≈');

  // The pointer opens the list, can go onto it, and closes it when it leaves.
  await name.hover();
  await expect(name).toHaveAttribute('aria-expanded', 'true');
  await expect(list.getByRole('row')).toHaveText([
    /^C\(net1\) other nodes at AC ground\s*≈ 3\.759\sfF$/,
    /^M3\s*gate, drain.*≈ 1\.569\sfF$/,
    /^M4\s*gate\s*Cgg\s*1\.427\sfF$/,
    /^M1\s*drain\s*Cdd\s*0\.7628\sfF$/,
  ]);
  await expect(list).toContainText('≈ The table has no Cdg. Cgd stands in its place.');
  await list.getByText('gate, drain').hover();
  await page.waitForTimeout(300);
  await expect(list).toBeVisible();
  await row('equations.0').locator('.number').hover();
  await expect(list).toBeHidden();

  // A click keeps it open. A press on the list leaves it, and a press elsewhere closes it.
  await name.click();
  await row('equations.0').locator('.number').hover();
  await page.waitForTimeout(300);
  await list.getByText('gate, drain').click();
  await expect(list).toBeVisible();
  await row('equations.0').locator('.number').click();
  await expect(list).toBeHidden();
  await expect(row('equations.3').getByRole('combobox')).toHaveCount(0);

  // The keyboard: the focus opens it, and Escape closes it.
  await row('equations.3').getByRole('button', { name: 'change p_mir' }).focus();
  await page.keyboard.press('Tab');
  await expect(name).toBeFocused();
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(list).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(list).toBeHidden();

  // A click elsewhere on the equation opens its text.
  await row('equations.3').getByText('π').click();
  await expect(row('equations.3').getByRole('combobox')).toHaveValue(
    'p_mir = M3.gm/(2*pi*C(net1))',
  );
});

test('a value that rests on a lesser form has its mark wherever it shows', async ({ page }) => {
  const { line, row } = await open(page, withPole(5e9), without('CDG'));
  await expect(line).toContainText(/p_mir ≈ 3\.207\sGHz \/ 5\sGHz/);
  await expect(row('checks.2')).toContainText(/≈ 3\.207\sGHz/);
  // The mark tells it, so it is no warning beside the one about a narrow transistor.
  await line.locator('[data-warnings]').click();
  await expect(openList(page)).toContainText('one finger of its table');
  await expect(openList(page)).not.toContainText(/c_?gd/i);
});

test('a capacitance without a number opens no list, and the value says which column lacks', async ({
  page,
}) => {
  const opened = await open(page, withPole(), without('CDD'));
  const { row } = opened;
  await expect(row('equations.3').locator('[data-number]')).toHaveAccessibleName(
    /no column for cdd/,
  );
  await expect(row('equations.3')).toContainText('C(net1)');
  await expect(capacitance(page, opened).name).toHaveCount(0);
});

test('a requirement without a number at a condition has no ✓, and another one shows its miss there', async ({
  page,
}) => {
  const lacking = (text: string): string => withoutColumn('CDD')(slow(text));
  const tables = [table(N), table(N, lacking), table(P), table(P, lacking)];
  const file = { ...withPole(), params: whole({ gain: 15 }).params };
  const { line, row, design } = await open(page, file, tables);
  await expect(line).toContainText('Compliant at tt');
  await design.getByRole('button', { name: /^all conditions/ }).click();
  await expect(line).toContainText('Non-compliant at 1 of 2 conditions');
  const mark = (id: string): Locator => row(id).locator('.g');
  await expect(mark('checks.0')).toHaveText('✓');
  await expect(mark('checks.1')).toHaveText('✗');
  await expect(row('checks.1')).toContainText('25.61 dB at the design point');
  await expect(mark('checks.2')).toHaveText('?');
  await expect(row('checks.2').locator('.value')).toHaveText(/^[\d.]+\sGHz$/);
  await expect(row('checks.2').locator('[data-without]')).toHaveText(
    /^not calculated at ss\s·\s−40\s°C$/,
  );
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 400, height: 800 }, hasTouch: true });

  test('a tap opens the list of a capacitance inside the screen', async ({ page }) => {
    const opened = await open(page, withPole(), without('CDG'));
    const { name, list } = capacitance(page, opened);
    await name.tap();
    await expect(list).toBeVisible();
    const { x, width } = (await list.boundingBox())!;
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(400);
    expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await name.tap();
    await expect(list).toBeHidden();
  });
});

/** The OTA with the current of M1 typed at 20 µA, and the tail current `I_tail` for M5. */
const withTail = (I_tail: object, M2: object = OTA.transistors[1]) => {
  const [M1, , M3, M4, , M5] = OTA.transistors;
  const { id: _id, W: _W, ...tail } = M5 as Record<string, unknown>;
  return {
    ...whole(),
    params: [
      ...whole().params.filter((p) => p.name !== 'IB'),
      { name: 'I_tail', owner: 'choice', unit: 'A', ...I_tail },
    ],
    ports: ['vdd', 'out', 'vinp', 'vinn', 'vb'],
    imposed: { vdd: 'VDD', vinp: 'V_vinp', vinn: 'V_vinp', vb: 'find' },
    transistors: [{ ...M1, id: 2e-5 }, M2, M3, M4, { ...tail, g: 'vb', gm_id: 10, id: 'I_tail' }],
    elements: OTA.elements.filter((e) => e.name !== 'IB'),
  } as { title: string };
};

test('a range that a typed current contradicts is named with both statements', async ({ page }) => {
  const range = { min: 1e-6, max: 1e-5 };
  const { line, row } = await open(page, withTail({ value: 'find', range }));
  await expect(line).toHaveText(
    /^\s*Non-compliant at tt ✗\s*ID of M5\s*40\sµA\s\/\s10\sµA, the end of its range\s*widen its range/,
  );
  await expect(row('transistors.4').locator('.value.id .number')).toHaveText(/^40\sµA$/);
});

test('two typed currents that contradict each other are named with the transistor', async ({
  page,
}) => {
  const { W: _, ...M2 } = OTA.transistors[1] as Record<string, unknown>;
  const { line, row } = await open(page, withTail({ value: 1e-5 }, M2));
  await expect(line).toHaveText(
    /^\s*No operating point at tt: ID of M1 = 20\sµA and ID of M5 = 10\sµA contradict each other, because M2 would need −10\sµA\./,
  );
  // The search of V(out) fails too, and what it says to change would not help.
  await expect(page.locator('.sheet [data-warnings]')).toHaveCount(0);
  await expect(row('transistors.1').locator('.value.id .number')).toHaveCount(0);
  await line.getByText('why', { exact: true }).click();
  await expect(line).toContainText(
    'Change one of the two, or swap the drain and the source of M2.',
  );
});

test('a value found outside its range keeps its number, and the line gives both', async ({
  page,
}) => {
  const params = whole().params.map((p) =>
    p.name === 'V_vinp' ? { ...p, owner: 'choice', value: 'find', range: { min: 1.2 } } : p,
  );
  const sheet = whole({ params, required: { 'V(tail)': 0.44 } });
  const { line, design } = await open(page, sheet);
  await expect(line).toHaveText(
    /^\s*Non-compliant at tt ✗\s*V\(vinp\)\s*1\.\d+\sV\s\/\s1\.2\sV, the start of its range/,
  );
  await expect(design.locator('[data-field="imposed.vinp"]')).toHaveValue(/^1\.\d+$/);
});
