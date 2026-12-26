import { test, expect, type Page } from '@playwright/test';
import { whole } from './circuit';
import {
  addSheet,
  confirmImport,
  libraryFile,
  loadSheetFile,
  open,
  pickSweep,
  sheetTab,
} from './helpers';

// Drain effects ignored in a sheet that has its circuit: where the setting covers the circuit, the V_DS that
// it holds, and the values of the simplified circuit beside those of the design.

/** The section, with its controls. */
const openCircuit = async (
  page: Parameters<typeof open>[0],
  sheet = whole(),
  verdict = 'Compliant at tt',
) => {
  const opened = await open(page, sheet);
  await expect(opened.line).toContainText(verdict);
  const section = opened.design.getByRole('region', { name: 'Simplified circuit' });
  return {
    ...opened,
    section,
    covers: section.getByLabel('Where drain effects are ignored'),
    held: section.locator('[data-held]'),
    value: (name: string) => section.locator(`[data-value="${name}"] td`),
  };
};

const IGNORED = 'no-channel-length-modulation';
/** The OTA with drain effects ignored in one transistor. */
const ignoredIn = (name: string) => {
  const sheet = whole();
  const transistors = sheet.transistors.map((t) =>
    t.name === name ? { ...t, simplifications: [IGNORED] } : t,
  );
  return { ...sheet, transistors };
};
const inM5 = () => ignoredIn('M5');

test('the setting is one link until it is used, and Undo takes it back', async ({ page }) => {
  const { section, covers, held, design } = await openCircuit(page);
  await expect(section).toHaveText('+ ignore drain effects');
  await section.getByRole('button', { name: '+ ignore drain effects' }).click();
  await expect(covers.locator('option:checked')).toHaveText('the whole sheet');
  await expect(held.locator('option:checked')).toHaveText('V_GS');
  await expect(covers).toBeFocused();
  // M3 and M6 are diode-connected, so the setting changes nothing there.
  await expect(covers.locator('optgroup[label="transistor"] option')).toHaveText([
    ...['M1', 'M2', 'M4', 'M5'],
  ]);

  await design.getByRole('button', { name: 'Undo' }).click();
  await expect(section).toHaveText('+ ignore drain effects');
});

test('the values of the simplified circuit stand beside those of the design', async ({ page }) => {
  const { section, value, line, panel } = await openCircuit(page, inM5());
  await expect(value('V(tail)')).toHaveText(['444.1 mV', '444.1 mV']);
  await expect(value('V(out)')).toHaveText(['1.132 V', '1.132 V']);
  await expect(value('V(out)').first().locator('span')).toHaveCSS('font-style', 'italic');
  await expect(panel.locator('[data-simplified]')).toHaveCount(0);

  const how = section.locator('[data-how-found]');
  await expect(how.locator('p').first()).toBeHidden();
  await how.getByText('how it was found').click();
  await expect(how).toContainText('the tool searched V(tail) and V(out) in turn');
  await expect(how).toContainText('The full circuit meets its equations at these values too.');
  await expect(section).not.toContainText('engine');

  // A second place has a row of its own, and changes the current that M2 takes.
  await section.getByRole('button', { name: '+ another' }).click();
  await expect(section.getByLabel('Where drain effects are ignored')).toHaveCount(2);
  await expect(value('V(out)')).toHaveText(['1.116 V', '1.132 V']);
  await expect(line).toContainText('Compliant at tt');
});

test('a voltage that no current depends on is not determined', async ({ page }) => {
  const { section, value, line } = await openCircuit(page, {
    ...whole(),
    simplifications: [IGNORED],
  });
  await expect(value('V(tail)')).toHaveText(['444.1 mV', '444.1 mV']);
  await expect(value('V(out)')).toHaveText(['not determined', '1.132 V']);
  await expect(section.locator('[data-why]')).toHaveText(
    'With drain effects ignored, no current depends on V(out).',
  );
  await expect(line).toContainText('Compliant at tt');
  await section.screenshot({ path: 'e2e/__screens__/simplified-not-determined.png' });
});

test('where the currents cannot balance, the reason stands in place of the table', async ({
  page,
}) => {
  const sheet = whole();
  const { section } = await openCircuit(page, {
    ...sheet,
    imposed: { ...sheet.imposed, vinn: 'V_vinp - 0.01' },
    simplifications: [IGNORED],
  });
  await expect(section.locator('[data-not-found]')).toContainText(
    "With drain effects ignored, the currents at out can't balance.",
  );
  await expect(section.locator('table')).toHaveCount(0);
});

test('where only this circuit is proved impossible, the verdict says so and links here', async ({
  page,
}) => {
  // The pair needs more than its input voltage. Its table ends at a V_DS that no region asks for.
  const sheet = whole();
  const { section, line, panel } = await openCircuit(
    page,
    {
      ...sheet,
      imposed: { vdd: 0.9, vinp: 0.3, vinn: 0.3 },
      transistors: sheet.transistors.map((t) => ({ ...t, region: 'none' })),
      simplifications: [IGNORED],
    } as never,
    'No operating point at tt',
  );
  await expect(line).toContainText('With drain effects ignored, no V(tail) meets');
  const hint = line.locator('[data-simplified-hint]');
  await expect(hint).toHaveText(
    'Drain effects are ignored here. With them, the tool found no design and no proof.',
  );
  await expect(section.locator('[data-not-found]')).toContainText('No V(tail) meets');
  await expect(section).not.toContainText('full circuit');
  await panel.screenshot({ path: 'e2e/__screens__/simplified-no-operating-point.png' });
  await panel.getByRole('tab', { name: 'Sweep' }).click();
  await expect(section).toBeHidden();
  await hint.getByRole('button', { name: 'ignored here' }).click();
  await expect(section).toBeInViewport();

  await page.setViewportSize({ width: 400, height: 900 });
  const lines = await hint.evaluate(
    (p) => p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight),
  );
  expect(lines).toBeGreaterThan(1.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);
});

test('a block has its voltages beside those of the design', async ({ page }) => {
  const { formatVersion, elements, ...inner } = whole();
  const ports = ['vdd', 'vinp', 'vinn'];
  // The parts of a test bench don't belong to a block, so its bias current is one of its own parts.
  const own = elements.map(({ testbench: _, ...part }) => part);
  const { section, value } = await openCircuit(page, {
    ...{ formatVersion, title: 'OTA in a block', params: [], transistors: [], checks: [] },
    imposed: { vdd: 1.8, vinp: 1.1, vinn: 1.1 },
    blocks: [
      {
        ...{ name: 'amp', ref: 'ota', simplifications: [IGNORED] },
        ports: Object.fromEntries(ports.map((name) => [name, name])),
      },
    ],
    sheets: [{ name: 'ota', sheet: { formatVersion, ...inner, ports, elements: own } }],
  } as never);
  await expect(section.locator('[data-value="amp.V(tail)"] th')).toHaveText('V(tail) in amp');
  await expect(value('amp.V(tail)')).toHaveText(['444.1 mV', '444.1 mV']);
  await expect(value('amp.V(out)')).toHaveText(['not determined', '1.132 V']);
});

test('a V_DS typed for a p-channel transistor is a size', async ({ page }) => {
  const { section, value, held, field, type } = await openCircuit(page, ignoredIn('M4'));
  await expect(value('V(out)')).toHaveText(['1.132 V', '1.132 V']);
  await held.selectOption({ label: 'a value' });
  await expect(field('VDS held in M4')).toHaveValue('668 m');
  await type('VDS held in M4', '0.6 V');
  await expect(value('V(out)')).toHaveText(['1.063 V', '1.132 V']);
  await type('VDS held in M4', '2 V');
  await expect(section.locator('[data-not-found]')).toContainText(
    'The table holds drain-source voltages from 0.3 V to 1.2 V.',
  );
});

test('one typed V_DS holds for both types of transistor', async ({ page }) => {
  const { section, value, held, type } = await openCircuit(page, {
    ...whole(),
    simplifications: [IGNORED],
  });
  await held.selectOption({ label: 'a value' });
  // M3 stays at its V_GS, so M4 takes the same current only at that V_DS.
  await expect(section.locator('[data-not-found]')).toContainText(
    "With drain effects ignored, the currents at out can't balance.",
  );
  await type('VDS held in the whole sheet', '668.1 mV');
  await expect(value('V(tail)')).toHaveText(['444.1 mV', '444.1 mV']);
  await section.page().locator('.sheet').first().screenshot({
    path: 'e2e/__screens__/simplified-typed.png',
  });
});

test('a typed V_DS starts at that of the design', async ({ page }) => {
  const { section, covers, held, field, type, line } = await openCircuit(page, inM5());
  await held.selectOption({ label: 'a value' });
  const typed = field('VDS held in M5');
  await expect(typed).toHaveValue('444 m');
  await expect(typed).toBeFocused();
  await type('VDS held in M5', '-0.3 V');
  await expect(typed).toHaveValue('300 m');

  await type('VDS held in M5', 'V(tail)');
  await expect(line).toContainText('1 to correct: VDS held in M5');
  await expect(section.getByRole('alert')).toHaveText(
    'The tool calculates V(tail), so only a typed value can stand here.',
  );
  // An empty field goes back to V_GS, and the cursor stays in the row.
  await typed.fill('');
  await typed.press('Enter');
  await expect(typed).toHaveCount(0);
  await expect(held.locator('option:checked')).toHaveText('V_GS');
  await expect(held).toBeFocused();
  await expect(line).toContainText('Compliant at tt');

  await section.getByRole('button', { name: /^remove/ }).click();
  await expect(covers).toHaveCount(0);
  await expect(section.getByRole('button', { name: '+ ignore drain effects' })).toBeFocused();
});

test('at the width of a phone the section stays inside the page', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 900 });
  const { section, held } = await openCircuit(page, inM5());
  await held.selectOption({ label: 'a value' });
  await section.getByText('how it was found').click();
  const [inside, wide] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(inside).toBeLessThanOrEqual(wide);
});

/** The folded cascode OTA of the library with a resistor from a cascode node to ground. The current of the
 *  resistor is no fixed part of the tail current, so three voltages depend on each other. The tool searches
 *  each of them once, and they need more. */
async function unsettled(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem('gmid.solver', JSON.stringify({ solveSweeps: 1 })),
  );
  const title = 'Loaded folded cascode';
  const ota = libraryFile('otas/folded-cascode-ota', title, ({ sheet, design }) => {
    const load = { name: 'R_node', kind: 'R' as const, between: ['c', 'gnd'] as [string, string] };
    sheet.elements = [...(sheet.elements ?? []), load];
    design.values = { ...design.values, 'R_node.value': 1e8 };
  });
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/pmos-twin.mostab.csv']);
  await confirmImport(page);
  await loadSheetFile(page, ota);
  await addSheet(page, title);
  const sp = page.locator('.grid .panel').last();
  const reason = sp.locator('[data-verdict-reason]');
  await expect(reason.locator('.slead')).toContainText('Undetermined at tt', { timeout: 60_000 });
  const why = reason.locator('[data-why]');
  return { sp, reason, why, offer: why.locator('[data-separate]') };
}

test('where voltages do not settle, the reason offers to ignore drain effects, and Undo takes it back', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { sp, why, offer } = await unsettled(page);
  await why.locator('summary').click();
  await expect(offer).toHaveText(
    /^\s*With drain effects ignored, they no longer depend on each other\.\s+Ignore drain effects\s*$/,
  );
  // The line before it names them.
  await expect(why).toContainText('depend on');
  await offer.getByRole('button').click();
  const section = sp.locator('[data-simplified-circuit]');
  await expect(section).toBeInViewport();
  await expect(section.getByLabel('Where drain effects are ignored')).toBeVisible();
  // The line is gone, and the rest of the reason stays.
  await expect(section).toContainText('On the simplified circuit', { timeout: 60_000 });
  await expect(offer).toHaveCount(0);
  await expect(why).toContainText('depend on');

  await sp.getByRole('button', { name: 'Undo' }).click();
  await expect(section).toHaveText('+ ignore drain effects');
  await expect(offer).toHaveCount(1, { timeout: 60_000 });
});

test('voltages that do not settle say why in the verdict line, and there is no map', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { sp, reason, why } = await unsettled(page);
  await expect(reason.locator('.slead')).toHaveText(
    /^Undetermined at tt · no value found for V\(tail\) · V\(foldr\) · V\(cr\)\s*$/,
  );
  // The group, the passes and the last move are the detail, behind "why".
  await expect(why).toContainText(
    'V(tail), V(foldr) and V(cr) depend on one another, and the tool could not settle them.',
  );
  await expect(why).toContainText('After one pass they still move.');

  // A map says where the verdict changes, so it waits for one.
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'in.gm_id', 'L_in');
  await expect(sp.locator('[data-no-map]')).toBeVisible();
  await expect(sp.locator('[data-map-plot]')).toHaveCount(0);
});
