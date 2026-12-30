import { test, expect, type Locator, type Page } from '@playwright/test';
import { generateDemoDevice, toMostabCsv } from '../../src/demo/index';
import { inPanel, valueField, whole } from './circuit';
import {
  addSheet,
  chartMenu,
  closeChartMenu,
  conditionChip,
  conditionChips,
  confirmImport,
  deviceOption,
  deviceOptions,
  deviceSelect,
  libraryFile,
  open,
  overlayMenu,
  qaList,
  removeTable,
  selectTable,
  showView,
  sizingFields,
  storedTables,
  typeSizing,
  openList,
} from './helpers';

// A device with tables of two finger widths. The app shows one finger width at a time, and names it
// only where the device has several.

const SCREENS = 'e2e/__screens__';

const NARROW = 'nmos_demo · 1\u00a0µm\u00a0finger';
const WIDE = 'nmos_demo · 4\u00a0µm\u00a0finger';

/** A device at two corners, characterized with one finger of `W` [m]. */
const tables = (W: number, device = 'nmos_demo', process = '') =>
  ['tt', 'ss'].map((corner) => {
    const demo = generateDemoDevice({
      W,
      vds: { min: 0, max: 1.2, step: 0.3 },
      vsb: { min: 0, max: 0.9, step: 0.45 },
    });
    const id = { device, condition: { corner, temp: 27 } };
    const pdk = process ? `# pdk: ${process}\n` : '';
    const csv = pdk + toMostabCsv({ ...demo, id });
    return { name: `${device}-${W}-${corner}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) };
  });

/** The import screen of the tables of one finger width. */
async function openImport(
  page: Page,
  W: number,
  device?: string,
  process?: string,
): Promise<Locator> {
  await page.locator('.load input[type=file]').setInputFiles(tables(W, device, process));
  const screen = page.locator('[data-import-screen="new"]');
  await expect(screen).toBeVisible();
  return screen;
}

async function load(page: Page, W: number, device?: string, process?: string): Promise<void> {
  await openImport(page, W, device, process);
  await confirmImport(page);
}

test('finger widths: a device has an entry for each one, and only then is the width in its name', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await load(page, 1e-6);
  await expect(deviceOptions(page)).toHaveText(['nmos_demo · 2 conditions']);
  // The import shows the finger width where it tells the new tables from the loaded ones.
  const screen = await openImport(page, 4e-6);
  await expect(screen.locator('[data-finger]')).toHaveText(['4\u00a0µm', '4\u00a0µm']);
  await page.screenshot({ path: `${SCREENS}/finger-widths-import.png` });
  await screen.locator('[data-cell="device"]').first().fill('nmos_demo_hv');
  await screen.locator('[data-cell="device"]').last().fill('nmos_demo_hv');
  await expect(screen.locator('[data-finger]')).toHaveCount(0);
  await screen.locator('[data-cell="device"]').first().fill('nmos_demo');
  await screen.locator('[data-cell="device"]').last().fill('nmos_demo');
  await confirmImport(page);
  const both = [`${NARROW} · 2 conditions`, `${WIDE} · 2 conditions`];
  await expect(deviceOptions(page)).toHaveText(both);

  await selectTable(page, WIDE, 'ss');
  await expect(conditionChips(page)).toHaveCount(2);
  // The same current for each micrometre in both, so the same width, in fingers of another width.
  await typeSizing(page, { gm_id: '10', id: '20m' });
  const copies = sizingFields(page).locator('[data-copies]');
  const count = async (): Promise<number> => parseInt((await copies.textContent())!, 10);
  await expect(copies).toContainText(/\d+ × (3\.9|4\.0)\d*\u00a0µm/);
  const wide = await count();
  await page.screenshot({ path: `${SCREENS}/finger-widths-header.png` });
  // Each of the four tables is alone at its condition.
  await expect(
    (await qaList(page)).locator('[data-rule="device-duplicate-condition"]'),
  ).toHaveCount(0);

  await selectTable(page, NARROW);
  // The other finger width has a table at the condition on screen too.
  await expect(conditionChip(page, 'ss')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Math.round((await count()) / wide)).toBe(4);

  // Each table can be drawn beside the one on screen, by its finger width.
  const panel = page.locator('.grid .panel').first();
  await chartMenu(panel);
  await expect(overlayMenu(page).locator('.ovdev')).toHaveText(both);
  await closeChartMenu(panel);

  await storedTables(page, 4);
  await page.reload();
  await expect(deviceSelect(page)).toHaveValue(
    (await deviceOption(page, NARROW).getAttribute('value'))!,
  );
  expect(errors).toEqual([]);
});

test('finger widths: a library sheet and the picker ask for one, until one is left', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, 1e-6);
  await load(page, 4e-6);
  await addSheet(page, 'Simple current mirror');
  const { line, field, panel } = inPanel(page);
  const opened = page.locator('.sheet').last();
  // The example states no finger width, so its numbers leave the finger width to set.
  await expect(line).toHaveText(/^\s*Undetermined at tt\s·\s1 left to set: finger width\s*$/);
  await expect(field('finger width')).toHaveValue('');
  await expect(panel.locator('[data-warnings]')).toHaveCount(0);

  // The picker searches none of its sheets without a finger width, and gives it to each sheet that it opens.
  await showView(page, 'picker');
  const search = page.locator('.picker .go .btn.primary');
  await search.click();
  await expect(page.locator('[data-unsearched]')).toHaveText(
    /^\s*No circuit is searched\.\s+The library sheets have no finger width, and nmos_demo has tables for 1\sµm and 4\sµm\. Type one above\.\s*$/,
  );
  const own = page.locator('[data-spec-finger] input');
  await own.click();
  await expect(page.getByRole('option')).toHaveText([
    /^\s*1\sµm\s*NMOS\s*$/,
    /^\s*4\sµm\s*NMOS\s*$/,
  ]);
  await own.press('ArrowDown');
  await own.press('Enter');
  await expect(own).toHaveValue('4 µ');
  await page.screenshot({ path: `${SCREENS}/finger-widths-picker.png` });
  await search.click();
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await expect(valueField(opened, 'finger width')).toHaveValue('4 µ');

  await showView(page, 'viewer');
  for (let i = 0; i < 2; i++) await removeTable(page, WIDE);
  await expect(deviceOptions(page)).toHaveText(['nmos_demo · 2 conditions']);
  await showView(page, 'sheets');
  await expect(line).toContainText('Non-compliant at tt');
  await expect(field('finger width')).toHaveCount(0);
});

/** A table of an n-channel or a p-channel transistor with one finger of `W` [m]. */
const tableOf = (type: 'n' | 'p', W: number) => {
  const demo = generateDemoDevice({
    W,
    lengths: [5e-7, 1e-6],
    vds: { min: 0, max: 1.8, step: 0.3 },
    vsb: { min: 0, max: 0.9, step: 0.45 },
  });
  const device = `${type}mos_demo`;
  const id = { device, condition: { corner: 'tt', temp: 27 } };
  const meta = { ...demo.meta, polarity: { device: type, signedInput: false } };
  const buffer = Buffer.from(toMostabCsv({ ...demo, id, meta }));
  return { name: `${device}-${W}.csv`, mimeType: 'text/csv', buffer };
};
const [N, N_WIDE] = [5e-7, 2e-6].map((W) => tableOf('n', W));
const [P, P_WIDE] = [5e-7, 2e-6].map((W) => tableOf('p', W));

test('finger widths: a sheet has one, and a transistor that differs has its own', async ({
  page,
}) => {
  const { panel, design, line, field, row } = await open(page, whole(), [N, N_WIDE, P]);
  const own = design.getByRole('button', { name: /^finger width of M1, / });
  const count = (i: number) => row(`transistors.${i}`).locator('[data-fingers]');
  await expect(line).toContainText('1 left to set: finger width');
  await expect(row('transistors.0').locator('.hatch').first()).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/finger-widths-left.png` });

  // The name in the line leads to the field from each view of the design. The list takes Enter.
  await design.getByRole('button', { name: 'Voltages' }).click();
  await line.getByRole('button', { name: 'finger width' }).click();
  await expect(field('finger width')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(field('finger width')).toHaveValue('500 n');
  await expect(line).toContainText('Compliant at tt');
  await expect(count(0)).toHaveText(/ × 500\snm\s*$/);

  // By the keyboard: the finger width that M1 follows opens as a field, and Escape closes it again.
  await own.focus();
  await page.keyboard.press('Enter');
  await expect(field('finger width of M1')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(own).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('2u');
  await page.keyboard.press('Enter');
  await expect(field('finger width of M1')).toHaveValue('2 µ');
  // M2 takes the finger width of M1, because it takes its W. The other transistors follow the sheet.
  for (const [i, width] of ['2\\sµm', '2\\sµm', '500\\snm'].entries())
    await expect(count(i)).toHaveText(new RegExp(` × ${width}`));
  await expect(design.locator('[data-finger-of="M2"]')).toHaveText('');

  // The Viewer has the same field.
  await design.locator('[data-curves="M1"]').click();
  const inViewer = sizingFields(page).locator('[data-of="finger"] input');
  await expect(inViewer).toHaveValue('2 µ');
  await inViewer.fill('0.5u');
  await inViewer.press('Enter');
  await expect(page.locator('[data-viewed-device]')).toContainText(/500\snm\sfinger/);
  await showView(page, 'sheets');
  await expect(count(1)).toHaveText(/ × 500\snm\s*$/);

  // An emptied field goes, and the transistor follows the sheet again.
  await field('finger width of M1').fill('');
  await field('finger width of M1').press('Enter');
  await expect(own).toBeFocused();
  await expect(own).toHaveText('500 n');
  // One step of Undo takes back one change.
  await panel.getByRole('button', { name: 'Undo' }).click();
  await expect(field('finger width of M1')).toHaveValue('500 n');
});

test('finger widths: a problem with one stands at its place', async ({ page }) => {
  const { design, line, field, type } = await open(page, whole(), [N, N_WIDE, P]);
  // The p-channel table has fingers of 500 nm alone.
  await type('finger width', '2u');
  await expect(line).toContainText('1 to correct: finger width');
  const message =
    /M3 and M4 have a finger width of 2\sµm, and pmos_demo has tables for 500\snm\. Load tables of pmos_demo for 2\sµm, or type a finger width that is loaded\./;
  await expect(design).toContainText(message);
  // The one warning is about another transistor, so the message stands only here.
  await line.locator('[data-warnings]').click();
  await expect(openList(page)).toContainText(/1 warning\s*M6\sW, one finger of its table/);
  await page.keyboard.press('Escape');
  await design.getByRole('button', { name: 'Canvas' }).click();
  await expect(design).toContainText(message);
  // Neither device has a table for this one, and the line under the title repeats nothing of the message.
  await type('finger width', '3u');
  await expect(design).toContainText(/M1, M2, M6 and M5 have a finger width of 3\sµm/);
  await expect(line).toContainText('1 to correct: finger width');
  await expect(line.locator('[data-why]')).toHaveCount(0);
  // A refused text leaves nothing at the field once a right one takes its place.
  for (const [text, reason] of [
    ['abc', /abc/],
    ['-1u', 'The finger width of the sheet must be above 0.'],
  ] as const) {
    await type('finger width', text);
    await expect(page.locator('.field-reason')).toContainText(reason);
  }
  await type('finger width', '500n');
  await expect(line).toContainText('Compliant at tt');
  await expect(field('finger width')).not.toHaveAttribute('aria-invalid');
  await expect(field('finger width')).not.toHaveAttribute('aria-describedby');
  await design.getByRole('button', { name: 'Rows' }).click();
});

test('finger widths: a pair with two of them, and a W below one finger, have a mark', async ({
  page,
}) => {
  const sheet = whole({ Wf: 'W_finger' });
  const other = { owner: 'choice', unit: 'm' };
  sheet.params.push({ ...other, name: 'W_finger', value: 5e-7 });
  sheet.params.push({ ...other, name: 'W_finger_M2', value: 2e-6 });
  const transistors = sheet.transistors.map((t) =>
    t.name === 'M2' ? { ...t, Wf: 'W_finger_M2' } : t,
  );
  const { line, design, field } = await open(page, { ...sheet, transistors }, [N, N_WIDE, P]);
  await expect(field('finger width of M2')).toHaveValue('2 µ');
  const marks = (of: string) => design.locator(`[data-finding-row="${of}"]`);
  const unequal =
    /^!\sM1 and M2 are drawn to match, and their finger widths are 500\snm and 2\sµm\./;
  await expect(marks('M1')).toHaveText([unequal]);
  await expect(marks('M2')).toHaveText([
    unequal,
    /^!\sW \d+\snm\s\/\s2\sµm, one finger of its table\s· why$/,
  ]);
  await marks('M2').getByRole('button', { name: /^why/ }).last().click();
  await expect(openList(page)).toContainText('Type a narrower finger, or load a table for one.');
  await page.keyboard.press('Escape');

  // The line under the title counts them, and each name in the list leads to its row.
  const count = line.locator('[data-warnings]');
  await expect(count).toHaveText('! 4 warnings');
  await count.click();
  const list = openList(page);
  await expect(list.getByRole('button')).toHaveText(['M1', 'M2', 'M2', 'M3', 'M4']);
  await page.screenshot({ path: `${SCREENS}/finger-widths-marks.png` });
  await list.getByRole('button', { name: 'M4' }).click();
  await expect(
    design.locator('[data-row]').filter({ has: page.locator('[data-finding-row="M4"]') }),
  ).toHaveClass(/sflash/);

  await page.setViewportSize({ width: 400, height: 800 });
  await marks('M2').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SCREENS}/finger-widths-marks-400.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);
});

test('finger widths: the message of a transistor in a block leads to the field of the sheet', async ({
  page,
}) => {
  const title = 'OTA with a block';
  const sheet = libraryFile('otas/five-transistor-ota', title, ({ design }) => {
    design.Wf = 2e-6;
  });
  const { line, field, row } = await open(page, sheet as { title: string }, [N, P, P_WIDE]);
  // One number corrects the transistors of the sheet and the one in the block.
  await expect(line).toContainText(/1 to correct: finger width\s*$/);
  await expect(field('finger width')).toHaveClass(/wrong/);
  const message = row('blocks.0').locator('[data-file-message]');
  await expect(message).toContainText(/bias\.ref has a finger width of 2\sµm/);
  await message.getByRole('button', { name: 'finger width' }).click();
  await expect(field('finger width')).toBeFocused();
});

test('finger widths: two devices with two finger widths each fit the header', async ({ page }) => {
  await page.goto('/');
  await load(page, 1e-6);
  await load(page, 4e-6);
  await load(page, 10e-6, 'nmos_demo_hv');
  await load(page, 2e-6, 'nmos_demo_hv');
  await expect(page.locator('[data-device-chip]')).toHaveText([
    'nmos_demo · 1, 4\u00a0µm\u00a0finger',
    'nmos_demo_hv · 2, 10\u00a0µm\u00a0finger',
  ]);
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    const over = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await expect.poll(over).toBeLessThanOrEqual(0);
    for (const chip of await page.locator('[data-device-chip]').all()) {
      const box = (await chip.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await page.screenshot({ path: `${SCREENS}/finger-widths-header-${width}.png` });
  }
});

test('finger widths: a phone shows the finger width of a device with a long name', async ({
  page,
}) => {
  const device = 'sky130_fd_pr__nfet_01v8';
  await page.setViewportSize({ width: 400, height: 800 });
  await page.goto('/');
  await load(page, 1e-6, device, 'sky130');
  await load(page, 4e-6, device, 'sky130');
  await selectTable(page, `${device} · 4\u00a0µm\u00a0finger`);
  const line = page.locator('[data-qa] .drest');
  await expect(line).toHaveText(/·\s4\sµm\sfinger.*·\stt/);
  // Nothing of it is cut.
  expect(await line.evaluate((e) => e.scrollWidth <= e.clientWidth || !e.clientWidth)).toBe(true);
  // The header shows the process, so the line leaves it out and keeps the end of the device name.
  await expect(line.locator('.process')).toBeHidden();
  await expect(page.locator('header').first()).toContainText('sky130');
  const name = page.locator('[data-qa] .dname');
  expect((await name.boundingBox())!.width).toBeGreaterThan(60);
  const shown = await name.evaluate((e) => {
    const box = e.getBoundingClientRect();
    const text = e.firstElementChild!.getBoundingClientRect();
    return { endInside: text.right <= box.right + 1, startCut: text.left < box.left };
  });
  expect(shown).toEqual({ endInside: true, startCut: true });
  await page.screenshot({ path: `${SCREENS}/finger-widths-long-400.png` });
});
