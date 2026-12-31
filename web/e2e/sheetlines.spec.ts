import { test, expect, type Locator, type Page } from '@playwright/test';
import { projectOf } from '../../src/sheet/file';
import { ldoPair } from '../../src/sheet/file/fromnetlist.fixtures';
import { confirmImport, loadSheetFile } from './helpers';

// The requirements and the equations of a sheet file as lines: what a line becomes when it is typed,
// where the cursor goes, the message at a mistake with its button, and the rows with their numbers.

const equations = (page: Page): Locator => page.getByRole('region', { name: 'Equations' });
const requirements = (page: Page): Locator => page.getByRole('region', { name: 'Requirements' });
const field = (page: Page, name: string): Locator =>
  page.getByRole('combobox', { name, exact: true });
const newEquation = (page: Page): Locator => field(page, 'new equation');
const newRequirement = (page: Page): Locator => field(page, 'new requirement');
/** The typeset equation, which a click opens. */
const typeset = (page: Page, name: string): Locator =>
  equations(page).getByTitle(`change ${name}`, { exact: true });
const message = (page: Page): Locator => page.getByRole('alert');

/** The names of the equation rows in their order. The one of an empty line has a `?`. */
const rows = (page: Page): Promise<string[]> =>
  equations(page)
    .locator('[data-row] [data-field]:is(button, [role=combobox])')
    .evaluateAll((all) =>
      all.map((el) => {
        const name = (el.ariaLabel ?? el.title).replace(/^(change|equation of) /, '');
        const text = el instanceof HTMLInputElement ? el.value.split('=')[1].trim() : el.innerHTML;
        return text ? name : `${name}?`;
      }),
    );

/** Opens the LDO from its netlist, without a requirement or an equation. Its finger widths are left out, because
 *  the table has another one, and each would have a message of its own. */
async function openLdo(page: Page): Promise<void> {
  const { sheet, design } = ldoPair();
  const transistors = sheet.transistors!.map(({ Wf: _, ...t }) => t);
  const values = Object.fromEntries(
    Object.entries(design.values ?? {}).filter(([key]) => !key.endsWith('.Wf')),
  );
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  await loadSheetFile(
    page,
    projectOf({ sheet: { ...sheet, transistors }, design: { ...design, values } }),
  );
  await expect(equations(page)).toBeVisible();
}

/** Types lines into the empty line of a list, each with the Enter key. */
async function typeLines(page: Page, line: Locator, texts: readonly string[]): Promise<void> {
  for (const text of texts) {
    await line.fill(text);
    await line.press('Enter');
  }
}

test('a design is written from the top down, and the cursor goes to what is still empty', async ({
  page,
}) => {
  await openLdo(page);
  // A requirement on a name that nothing defines gets an empty line in the equations.
  await newRequirement(page).fill('T0 >= 45 dB');
  await page.keyboard.press('Enter');
  await expect(newRequirement(page)).toBeFocused();
  await page.keyboard.type('err <= 15 mV');
  await page.keyboard.press('Enter');
  expect(await rows(page)).toEqual(['T0?', 'err?']);
  await expect(page.getByRole('textbox', { name: 'T0' })).toHaveValue('45');

  // The line under the title counts the empty lines, and a name there leads to its line.
  await page.locator('[data-more]').click();
  await page.locator('[data-verdict-sentence] [data-to="equations.err"]').click();
  await expect(field(page, 'equation of err')).toBeFocused();

  // An equation opens the names that it reads, under it.
  await newEquation(page).focus();
  await page.keyboard.type('T0 = beta*A_ea');
  await page.keyboard.press('Enter');
  expect(await rows(page)).toEqual(['T0', 'beta?', 'A_ea?', 'err?']);
  await expect(field(page, 'equation of beta')).toBeFocused();
  await page.keyboard.type('R2/(R1 + R2)');
  await page.keyboard.press('Enter');

  // The list opens after a transistor and its dot.
  await page.keyboard.type('2*M1.gm*M8.');
  const list = page.getByRole('listbox', { name: 'names' });
  await expect(list.getByRole('option').first()).toContainText(/M8\.ro\s*output resistance/);
  await page.keyboard.press('Enter');
  await expect(field(page, 'equation of A_ea')).toHaveValue('A_ea = 2*M1.gm*M8.ro');
  await page.keyboard.press('Enter');
  await expect(field(page, 'equation of err')).toBeFocused();
  await page.keyboard.type('V(VOUT) - 1.5');
  await page.keyboard.press('Enter');
  await expect(newEquation(page)).toBeFocused();
  expect(await rows(page)).toEqual(['T0', 'beta', 'A_ea', 'err']);

  // One number is a value, which has its field below the equations.
  await page.keyboard.type('CL = 10 pF');
  await page.keyboard.press('Enter');
  await expect(newEquation(page)).toBeFocused();
  await expect(equations(page).getByRole('heading', { name: 'Other values' })).toBeVisible();
  await expect(equations(page).getByRole('textbox', { name: 'CL' })).toHaveValue('10 p');
  // The number of a component goes into the field of that component.
  await page.keyboard.type('R1 = 120k');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'R1' })).toHaveValue('120 k');
});

/** Each mistake of a line: what is typed, the message, and the button with the line that it gives. */
const MISTAKES: readonly {
  line: string;
  says: string;
  button?: string;
  gives?: string;
}[] = [
  {
    line: 'a = 2*M1_gm',
    says: 'M1_gm is not defined.',
    button: 'use M1.gm',
    gives: 'a = 2*M1.gm',
  },
  { line: 'a = 2 M1.gm', says: 'A * is missing.', button: 'add it', gives: 'a = 2*M1.gm' },
  {
    line: 'a = C1 || M2.cgg',
    says: 'Capacitors in parallel add.',
    button: 'use C1 + M2.cgg',
    gives: 'a = C1 + M2.cgg',
  },
  {
    line: 'a = M1.gm*M5.ro || M8.ro',
    says: 'Put the parallel part in brackets.',
    button: 'use M1.gm*(M5.ro || M8.ro)',
    gives: 'a = M1.gm*(M5.ro || M8.ro)',
  },
  {
    line: 'a = log(Rout)',
    says: 'log has two meanings.',
    button: 'use log10',
    gives: 'a = log10(Rout)',
  },
  { line: 'a = log(Rout)', says: 'log has two meanings.', button: 'use ln', gives: 'a = ln(Rout)' },
  {
    line: 'a = VIN/2',
    says: 'VIN is not defined.',
    button: 'use V(VIN)',
    gives: 'a = V(VIN)/2',
  },
  { line: 'a = 4kT', says: 'A * is missing.', button: 'add it', gives: 'a = 4*k*T' },
  { line: 'a = 2,5*R1', says: 'A decimal has a point.', button: 'use 2.5', gives: 'a = 2.5*R1' },
  { line: 'a = R1**2', says: 'A power is written ^.', button: 'use R1^2', gives: 'a = R1^2' },
  { line: 'a = 3 % 2', says: "% can't be used here." },
  { line: 'a = 10 mega', says: '10 mega is not a number.' },
  { line: 'a = 2*a', says: 'a reads itself.' },
  {
    line: 'a = 2*10 pF',
    says: 'A unit stands only beside a single number.',
    button: 'use 2*10p',
    gives: 'a = 2*10p',
  },
  { line: 'a = M1*2', says: 'M1 needs a quantity, such as M1.ro.' },
  { line: 'Rout = MP.ro/2', says: 'Rout is defined already.' },
  { line: 'M8 = 3', says: 'M8 is a transistor.' },
  { line: 'M1.gm = 3', says: 'Type it in the row of M1.' },
  { line: 'V(VOUT) = 1.5', says: 'Type the voltage at the node.' },
  { line: 'C(VOUT) = 1p', says: 'The tool adds up the capacitance of a node.' },
  { line: 'CL = 10 pF', says: 'CL is 4.7 µF already.', button: 'use 10 pF' },
];

for (const by of ['keyboard', 'mouse'] as const)
  test(`each mistake of an equation has its message, and a button corrects it by ${by}`, async ({
    page,
  }) => {
    await openLdo(page);
    await typeLines(page, newEquation(page), ['Rout = MP.ro', 'CL = 4.7 µF']);
    const undo = page.getByRole('button', { name: 'Undo' });
    for (const { line, says, button, gives } of MISTAKES) {
      const name = line.split(' ')[0];
      const steps = await rows(page);
      await newEquation(page).fill(line);
      await newEquation(page).press('Enter');
      await expect(message(page)).toContainText(says);
      if (!button) {
        // A line that the file can't have stays in the empty line, and the other one is removed.
        const wrong = page.locator('[role=combobox][aria-invalid=true]');
        await expect(wrong).toBeFocused();
        await wrong.fill('');
        await page.keyboard.press('Enter');
        await expect(message(page)).toHaveCount(0);
        expect(await rows(page)).toEqual(steps);
        continue;
      }
      const fix = page.getByRole('button', { name: button, exact: true });
      if (by === 'mouse') await fix.click();
      else {
        const buttons = await message(page).getByRole('button').allTextContents();
        for (let i = 0; i <= buttons.indexOf(button); i++) await page.keyboard.press('Tab');
        await expect(fix).toBeFocused();
        await page.keyboard.press('Enter');
      }
      await expect(message(page)).toHaveCount(0);
      await expect(newEquation(page)).toHaveValue('');
      if (!gives) {
        await expect(page.getByRole('textbox', { name })).toHaveValue('10 p');
        continue;
      }
      await typeset(page, name).click();
      await expect(field(page, `equation of ${name}`)).toHaveValue(gives);
      await page.keyboard.press('Escape');
      await field(page, `equation of ${name}`).waitFor({ state: 'detached' });
      while ((await rows(page)).length > steps.length) await undo.click();
    }
  });

test('equations that read each other have one message, at the first one', async ({ page }) => {
  await openLdo(page);
  await typeLines(page, newEquation(page), ['a1 = b1 + 1', 'b1 = 2*a1', 'c1 = 3*a1']);
  await expect(message(page)).toHaveText('a1 and b1 read each other.');
  for (const name of ['a1', 'b1'])
    await expect(field(page, `equation of ${name}`)).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('[data-verdict-sentence] [data-to]')).toHaveText(['a1']);
  // An equation that only reads them waits.
  await expect(typeset(page, 'c1')).toBeVisible();
  await expect(equations(page).getByRole('button', { name: 'c1 waits for a1' })).toBeVisible();
  await field(page, 'equation of b1').fill('b1 = 2*R1');
  await page.keyboard.press('Enter');
  await expect(message(page)).toHaveCount(0);
  await expect(typeset(page, 'a1')).toBeVisible();
});

test('an expression in a field has its message under the row', async ({ page }) => {
  await openLdo(page);
  const supply = page.getByRole('textbox', { name: 'V(VIN)', exact: true });
  await supply.fill('2*VOUT');
  await supply.press('Enter');
  await expect(message(page)).toContainText('VOUT is not defined.');
  await expect(supply).toHaveClass(/wrong/);
  const nodes = page.getByRole('region', { name: 'Nodes' });
  await expect(nodes.getByRole('button', { name: 'V(VIN) not calculated' })).toBeVisible();
  await page.getByRole('button', { name: 'use V(VOUT)' }).click();
  await expect(message(page)).toHaveCount(0);
  await expect(supply).toHaveValue('2*V(VOUT)');
  // A new name gets its empty line in the equations.
  await supply.fill('V_sup');
  await supply.press('Enter');
  expect(await rows(page)).toEqual(['V_sup?']);
  // The ratio of a mirror is a field like the others.
  await typeLines(page, newEquation(page), ['N_out = M9.gm/M0.gm']);
  const ratio = page.getByRole('textbox', { name: 'width ratio of M5 to M3', exact: true });
  await ratio.fill('n_out');
  await ratio.press('Enter');
  await page.getByRole('button', { name: 'use N_out' }).click();
  await expect(ratio).toHaveValue('N_out');
});

test('a limit has its prefix, and its unit when an equation gives one', async ({ page }) => {
  await openLdo(page);
  await typeLines(page, newRequirement(page), ['GBW => 10M']);
  const limit = requirements(page).getByRole('textbox', { name: 'GBW' });
  await expect(limit).toHaveValue('10 M');
  const row = requirements(page).locator('.requirement');
  const unit = row.filter({ hasText: 'GBW' }).locator('.unit');
  await expect(unit).toHaveCount(0);
  await typeLines(page, newEquation(page), ['GBW = M1.gm/(2*pi*C1)']);
  await expect(limit).toHaveValue('10 M');
  await expect(unit).toHaveText('Hz');
});

test('a requirement says which way its limit goes, and headroom has only a lower one', async ({
  page,
}) => {
  await openLdo(page);
  const line = newRequirement(page);
  // Each way to write one is read, and headroom has a row of its own already.
  await typeLines(page, line, ['40 dB <= gain', 'PM', 'headroom >= 80 mV', 'M0.headroom >= 0.1']);
  const limit = (name: string): Locator =>
    requirements(page).getByRole('textbox', { name, exact: true });
  await expect(limit('gain')).toHaveValue('40');
  await expect(limit('PM')).toHaveValue('');
  await expect(limit('headroom')).toHaveValue('80 m');
  await expect(limit('headroom of M0')).toHaveValue('100 m');
  expect(await rows(page)).toEqual(['gain?', 'PM?']);

  await line.fill('M0.headroom <= 50 mV');
  await line.press('Enter');
  await expect(message(page)).toContainText('Headroom needs a lower limit.');
  await page.getByRole('button', { name: 'use M0.headroom >= 50 mV' }).click();
  await expect(line).toHaveValue('');
  await expect(limit('headroom of M0')).toHaveValue('50 m');

  // The list of the sign opens the text, with the cursor in it.
  const editLine = page.getByRole('option', { name: 'edit the line' });
  await page.getByRole('button', { name: 'sign of gain: at least' }).click();
  await editLine.click();
  const text = field(page, 'requirement on gain');
  await expect(text).toBeFocused();
  await expect(text).toHaveValue('gain >= 40 dB');
  await text.fill('gain <= 60 dB');
  await text.press('Enter');
  const sign = page.getByRole('button', { name: 'sign of gain: at most' });
  await expect(sign).toBeFocused();
  await expect(sign).toContainText('≤');
  await expect(limit('gain')).toHaveValue('60');

  // Its name leads to the line that gives it, and an empty text removes it.
  await requirements(page).getByRole('button', { name: 'gain', exact: true }).click();
  await expect(field(page, 'equation of gain')).toBeFocused();
  await sign.click();
  await editLine.click();
  await text.fill('');
  await text.press('Enter');
  await expect(limit('gain')).toHaveCount(0);
  expect(await rows(page)).toEqual(['PM?']);
});

test('a line can be left, removed and renamed, and Undo brings it back', async ({ page }) => {
  await openLdo(page);
  await typeLines(page, newEquation(page), ['T0 = beta*A_ea', 'A_ea = 2*M1.gm']);
  expect(await rows(page)).toEqual(['T0', 'beta?', 'A_ea']);
  const text = field(page, 'equation of A_ea');

  // Escape gives the old text back, and so does an empty field that is left without the Enter key.
  await typeset(page, 'A_ea').click();
  await text.fill('A_ea = 7*M1.gm + 1');
  await text.press('Escape');
  await expect(text).toHaveCount(0);
  await typeset(page, 'A_ea').click();
  await expect(text).toHaveValue('A_ea = 2*M1.gm');
  await text.fill('');
  await newRequirement(page).click();
  await typeset(page, 'A_ea').click();
  await expect(text).toHaveValue('A_ea = 2*M1.gm');

  // With only another name, the equation is renamed everywhere.
  await text.fill('A_1 = 2*M1.gm');
  await text.press('Enter');
  expect(await rows(page)).toEqual(['T0', 'beta?', 'A_1']);
  // With another expression too, T0 still reads the old name.
  await typeset(page, 'A_1').click();
  await field(page, 'equation of A_1').fill('G = 3*M1.gm');
  await page.keyboard.press('Enter');
  expect(await rows(page)).toEqual(['T0', 'beta?', 'A_1?', 'G']);

  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await rows(page)).toEqual(['T0', 'beta?', 'A_1']);

  // An empty text removes the line, and its name stays open while something reads it.
  await typeset(page, 'A_1').click();
  await field(page, 'equation of A_1').fill('');
  await page.keyboard.press('Enter');
  expect(await rows(page)).toEqual(['T0', 'beta?', 'A_1?']);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await rows(page)).toEqual(['T0', 'beta?', 'A_1']);
});

test('a new name that is nearly one of the sheet can be that one', async ({ page }) => {
  await openLdo(page);
  await typeLines(page, newEquation(page), ['Rout = MP.ro', 'A_pass = MP.gm*Rotu', 'p_out = x']);
  // p_out is another quantity than Rout, and x is near no name.
  expect(await rows(page)).toEqual(['Rout', 'A_pass', 'Rotu?', 'p_out', 'x?']);
  await expect(equations(page).getByRole('button', { name: /^use/ })).toHaveCount(1);
  await equations(page).getByRole('button', { name: 'use Rout' }).click();
  expect(await rows(page)).toEqual(['Rout', 'A_pass', 'p_out', 'x?']);
});

test('a click on a transistor, a node or a component puts its name into the line', async ({
  page,
}) => {
  await openLdo(page);
  const line = newEquation(page);
  await line.fill('x = 2*');
  const transistors = page.getByRole('region', { name: 'Transistors' });
  await transistors.getByRole('button', { name: 'M8', exact: true }).click();
  await expect(line).toBeFocused();
  await expect(line).toHaveValue('x = 2*M8.');
  await page.getByRole('option', { name: /^M8\.ro/ }).click();
  await line.pressSequentially('*');
  const components = page.getByRole('region', { name: 'Components' });
  await components.getByRole('button', { name: 'R1', exact: true }).click();
  await line.pressSequentially(' + ');
  const nodes = page.getByRole('region', { name: 'Nodes' });
  await nodes.getByRole('button', { name: 'VOUT', exact: true }).click();
  await expect(line).toHaveValue('x = 2*M8.ro*R1 + V(VOUT)');
});

// The numbers of this page are fixed, so it shows the rows of a design that is calculated.
for (const width of [1280, 400])
  test(`a finished design has its numbers, its margins and its worst points at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/e2e/example/');
    const row = (name: string): Locator =>
      requirements(page).locator('.requirement', {
        has: page.getByTitle(`change ${name}`, { exact: true }),
      });
    // T0 holds at the design point and fails elsewhere, so the row shows the point where it fails.
    await expect(row('T0').getByRole('img', { name: 'not met' })).toBeVisible();
    await expect(row('T0').locator('.value')).toHaveText('36.72 dB');
    await expect(row('T0').locator('[data-worst]')).toContainText(
      'at supply 1.62 V, load current 10 mA',
    );
    await expect(row('T0').locator('[data-worst]')).toContainText('50.61 dB at the design point');
    await expect(row('err').locator('.value')).toHaveText('3.125 mV');
    await expect(row('err').locator('[data-worst]')).toHaveText(
      'worst +31 % at load current 100 µA',
    );
    await expect(row('PM').locator('[data-worst]')).toHaveCount(0);
    // Nothing says that I_q holds where it has no number.
    await expect(row('Iq').getByRole('img', { name: 'not known at every corner' })).toHaveText('?');
    await expect(row('Iq').locator('[data-without]')).toHaveText(
      'not calculated at supply 1.62 V and 2 more',
    );
    await expect(requirements(page).locator('[data-part]')).toHaveText('M9 has the least');

    // A line stays inside the window, with its list and its message.
    const inWindow = async (part: Locator): Promise<void> => {
      const box = (await part.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    };
    await typeset(page, 'I_q').click();
    const line = field(page, 'equation of I_q');
    await line.pressSequentially(' + M8.');
    const list = page.getByRole('listbox', { name: 'names' });
    // The list has the value of each name.
    await expect(list.getByRole('option', { name: /^M8\.gds/ })).toContainText('1.764 µS');
    await inWindow(list);
    await line.press('Escape');
    await line.fill('I_q = M0.id*M5.ro || M8.ro');
    await line.press('Enter');
    await expect(message(page)).toContainText('Put the parallel part in brackets.');
    for (const part of [line, message(page), page.getByRole('button', { name: /^use M0/ })])
      await inWindow(part);
    // Only what reads the line has no number now.
    await expect(
      row('Iq').getByRole('button', { name: 'Iq waits for its equation' }),
    ).toBeVisible();
    await expect(row('PM').locator('.value')).toHaveText('57.47 °');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
