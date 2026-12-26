import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { closeSettings, confirmImport, loadDemoPair, openAddMenu, openSettings } from './helpers';

// A new sheet from the designer's own netlist: it opens at once where the netlist and the loaded tables
// say everything, and else the screen of the import asks for the rest.

const SCREENS = 'e2e/__screens__';
const [N, P] = ['sky130_fd_pr__nfet_01v8', 'sky130_fd_pr__pfet_01v8'];

/** The synthetic device under the name of a device of a process. */
const table = (device: string, type: 'n' | 'p', pdk = 'sky130A') => ({
  name: `${device}.mostab.csv`,
  mimeType: 'text/csv',
  buffer: Buffer.from(
    readFileSync('e2e/fixtures/demo-few-steps.mostab.csv', 'utf8')
      .replace(/^# device: .*$/m, `# device: ${device}\n# pdk: ${pdk}`)
      .replace(/^# polarity: .*$/m, `# polarity: ${type}`),
  ),
});
async function loadProcess(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles([table(N, 'n'), table(P, 'p')]);
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText(N);
}

const screen = (page: Page): Locator => page.locator('[data-netlist-screen]');
const sheet = (page: Page): Locator => page.locator('.sheet:visible');
const model = (page: Page, name: string): Locator =>
  screen(page).locator(`[data-netlist-model="${name}"]`);
const drawing = (page: Page): Locator => screen(page).locator('[data-netlist-drawing]');
const drawn = (page: Page, part: string): Locator => drawing(page).locator(`[data-part="${part}"]`);
/** Show the drawing or the text of the netlist. */
const show = (page: Page, view: 'drawing' | 'text'): Promise<void> =>
  screen(page).locator(`[data-netlist-view="${view}"]`).click();
const make = (page: Page): Locator => screen(page).locator('[data-netlist-make]');
const title = (page: Page): Locator => sheet(page).getByLabel('Title of the sheet');
const addButton = (page: Page): Locator => page.getByRole('button', { name: '+ sheet' });
const undo = (page: Page): Locator => sheet(page).getByRole('button', { name: 'Undo' });
const widthsLink = (page: Page): Locator => sheet(page).locator('[data-take-widths]');

/** Open a netlist with the picker that `From a netlist…` opens. */
async function openNetlist(page: Page, name: string, lines: readonly string[]): Promise<void> {
  const menu = await openAddMenu(page);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    menu.locator('[data-new="netlist"]').click(),
  ]);
  await chooser.setFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(lines.join('\n')),
  });
}

/** An amplifier with its test bench, as a schematic editor writes them: the lengths are in µm, which
 *  only the process says. */
const AMPLIFIER = [
  '** sch_path: /schematics/amp_tb.sch',
  '**.subckt amp_tb',
  'x1 VDD IN OUT IB GND amp',
  'V1 VDD GND 1.8',
  'V2 IN GND 0.7',
  'I0 VDD IB 10u',
  '.lib /models/sky130.lib.spice tt',
  '.control',
  'op',
  '.endc',
  '**.ends',
  '.subckt amp VDD IN OUT IB GND',
  `XM1 OUT IN GND GND ${N} L=0.5 W=4 nf=1 ad='int((nf+1)/2) * W/nf * 0.29' sa=0 sb=0 mult=1 m=1`,
  `XM2 OUT IB VDD VDD ${P} L=1 W=8 nf=1 sa=0 sb=0 mult=1 m=2`,
  `XM3 IB IB VDD VDD ${P} L=1 W=8 nf=1 sa=0 sb=0 mult=1 m=1`,
  '.ends',
  '.GLOBAL GND',
  '.end',
];

test('a netlist that says everything opens as a sheet, and Undo takes it back', async ({
  page,
}) => {
  await loadProcess(page);
  await openNetlist(page, 'amp_tb.spice', AMPLIFIER);
  await expect(sheet(page).locator('.shead')).toContainText('amp');
  await expect(title(page)).toBeFocused();
  await expect(screen(page)).toHaveCount(0);
  await page.screenshot({ path: `${SCREENS}/netlist-import-sheet.png` });

  // The widths of the netlist are one click away, and that click is one step of Undo.
  await widthsLink(page).click();
  await expect(widthsLink(page)).toHaveCount(0);
  await expect(undo(page)).toBeFocused();
  await undo(page).click();
  await expect(widthsLink(page)).toBeVisible();
  await undo(page).click();
  await expect(page.locator('[data-empty="no-sheets"]')).toBeVisible();
  await expect(addButton(page)).toBeFocused();
});

test('Undo of a new sheet shows the sheet from before, and a changed one keeps its steps', async ({
  page,
}) => {
  await loadProcess(page);
  const menu = await openAddMenu(page);
  await menu.getByRole('menuitem', { name: '5T OTA' }).click();
  await expect(sheet(page).locator('.shead')).toContainText('5T OTA');
  await openNetlist(page, 'amp_tb.spice', AMPLIFIER);
  await expect(undo(page)).toBeEnabled();
  await undo(page).click();
  await expect(sheet(page).locator('.shead')).toContainText('5T OTA');

  // A sheet that is empty from the start has nothing to take back.
  await (await openAddMenu(page)).locator('[data-new="empty"]').click();
  await expect(undo(page)).toHaveAttribute('aria-disabled', 'true');
});

/** A model that no process and no table names, and one that does not say its type. */
const UNKNOWN = [
  '.subckt buf in out en vdd vss',
  'M1 out in vss vss nch L=1u W=4u',
  'M2 out in vdd vdd pch L=1u W=10u',
  'M3 out en vdd vdd power_sw L=1u W=2u',
  '.ends',
  '.tran 1n 1u',
];

test('a model without a table is asked about, and the next netlist takes the same table', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  await openNetlist(page, 'buf.sp', UNKNOWN);
  await expect(model(page, 'nch').locator('[data-guess]')).toHaveText('type guessed from the name');
  // The model whose type nothing tells stands first, and keeps its place after the answer.
  const names = screen(page).locator('[data-netlist-model] code');
  await expect(names).toHaveText(['power_sw', 'nch', 'pch']);
  await expect(model(page, 'power_sw').locator('select')).toBeFocused();
  await expect(model(page, 'power_sw').locator('option:checked')).toHaveText('NMOS or PMOS?');
  await expect(make(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(make(page)).toHaveAccessibleDescription('power_sw: NMOS or PMOS?');

  // The transistors of the model in hand light up in the netlist, and the unused text is grey.
  await show(page, 'text');
  await model(page, 'power_sw').locator('select').focus();
  await expect(screen(page).locator('[data-netlist-text] .lit')).toHaveText([UNKNOWN[3]]);
  await expect(screen(page).locator('[data-netlist-text] div.grey')).toHaveText(['.tran 1n 1u']);
  await page.screenshot({ path: `${SCREENS}/netlist-import-models.png` });

  const device = (name: string) => ({ label: name });
  await model(page, 'power_sw').locator('select').selectOption(device('pmos_twin'));
  await model(page, 'pch').locator('select').selectOption(device('pmos_twin'));
  await expect(model(page, 'pch').locator('[data-guess]')).toHaveCount(0);
  await expect(names).toHaveText(['power_sw', 'nch', 'pch']);
  await make(page).click();
  await expect(sheet(page).locator('.shead')).toContainText('buf');

  // Only the model without a pick is open the second time.
  await openNetlist(page, 'buf.sp', UNKNOWN);
  await expect(model(page, 'power_sw').locator('option:checked')).toHaveText('pmos_twin');
  await expect(model(page, 'nch').locator('option:checked')).toHaveText('NMOS · no table');
  await screen(page).locator('[data-netlist-cancel]').click();
  await expect(sheet(page).locator('.shead')).toContainText('buf');
  await expect(addButton(page)).toBeFocused();

  // Settings lists each remembered table and forgets it.
  await openSettings(page, 'stored');
  const kept = page.locator('[data-kept-table]');
  await expect(kept).toHaveCount(2);
  await page.locator('[data-kept-table="power_sw"] [data-forget-table]').click();
  await expect(kept).toHaveCount(1);
  await closeSettings(page);
  await openNetlist(page, 'buf.sp', UNKNOWN);
  await expect(model(page, 'power_sw').locator('option:checked')).toHaveText('NMOS or PMOS?');
});

test('the circuit is drawn, with the transistors of the model in hand lit and an open type in blue', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  await openNetlist(page, 'buf.sp', [
    ...UNKNOWN.slice(0, 4),
    'XR1 out vss vss sky130_fd_pr__res_high_po_0p35 L=10',
    ...UNKNOWN.slice(4),
  ]);
  const open = drawing(page).locator('[data-is-open]');
  const lit = drawing(page).locator('[data-is-lit]');
  /** The arrow of a transistor, which stands only where its type is known. */
  const arrow = (part: string): Locator => drawn(page, part).locator('path[fill="currentColor"]');
  await expect(open).toHaveText(['M3']);
  await expect(arrow('M1')).toHaveCount(1);
  await expect(arrow('M3')).toHaveCount(0);
  await model(page, 'pch').hover();
  await expect(lit).toHaveCount(1);
  await expect(lit).toHaveAttribute('data-part', 'M2');
  await page.screenshot({ path: `${SCREENS}/netlist-import-drawing.png` });

  // The answer adds the arrow, and every part stays where it is.
  const places = (): Promise<unknown> =>
    drawing(page)
      .locator('[data-part] > g')
      .evaluateAll((all) => all.map((g) => g.getAttribute('transform')));
  const before = await places();
  await model(page, 'power_sw').locator('select').selectOption({ label: 'pmos_twin' });
  await expect(arrow('M3')).toHaveCount(1);
  expect(await places()).toEqual(before);
  await expect(open).toHaveCount(0);
  await expect(screen(page).locator('[data-drawing-notes]')).toContainText(
    'XR1 has more than two nodes, and only the first two are drawn.',
  );

  // The switch keeps the focus, and a phone has the text alone.
  await show(page, 'text');
  await expect(screen(page).locator('[data-netlist-view="text"]')).toBeFocused();
  await expect(drawing(page)).toHaveCount(0);
  await show(page, 'drawing');
  await expect(drawn(page, 'M1')).toBeVisible();
  await page.setViewportSize({ width: 400, height: 900 });
  await expect(drawing(page)).toHaveCount(0);
  await expect(screen(page).locator('[data-netlist-text]')).toBeVisible();
  await expect(screen(page).locator('[data-netlist-view]')).toHaveCount(0);
});

/** A chain of `n` inverters, the last one with a model that does not say its type. */
const inverters = (name: string, n: number): string[] => [
  `.subckt ${name} n0 n${n} vdd vss`,
  ...Array.from({ length: n }, (_, i) => [
    `MN${i} n${i + 1} n${i} vss vss ${i === n - 1 ? 'power_sw' : 'nch'} L=1u W=1u`,
    `MP${i} n${i + 1} n${i} vdd vdd pch L=1u W=2u`,
  ]).flat(),
  '.ends',
];

test('a circuit inside a large netlist is a box that opens, and the path leads back', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  await openNetlist(page, 'driver.sp', [
    ...inverters('chain', 8),
    '.subckt driver a y vdd vss',
    'X1 a m vdd vss chain',
    'X2 m y vdd vss chain',
    'M1 y a vss vss nch L=1u W=1u',
    '.ends',
  ]);
  const path = screen(page).locator('[data-drawing-path]');
  const box = drawing(page).getByRole('button', { name: 'open X2, circuit chain' });
  await expect(path).toContainText('driver');
  // A box is blue and lights up for a transistor inside it.
  await expect(drawing(page).locator('[data-is-open]')).toHaveCount(2);
  await model(page, 'power_sw').hover();
  await expect(drawing(page).locator('[data-is-lit]')).toHaveCount(2);
  await page.screenshot({ path: `${SCREENS}/netlist-import-boxes.png` });

  // The smallest letters are 9 px high.
  const letters = await drawing(page)
    .locator('text')
    .evaluateAll((all) =>
      all.map((t) => {
        const { a } = (t as SVGTextElement).getScreenCTM()!;
        return a * Number(t.getAttribute('font-size'));
      }),
    );
  expect(Math.min(...letters)).toBeGreaterThanOrEqual(8.99);

  await box.click();
  await expect(drawn(page, 'MN7')).toHaveAttribute('data-is-open', '');
  await expect(path).toHaveText(/driver\s*›\s*X2 chain/);
  await expect(path.getByRole('button', { name: 'driver' })).toBeFocused();
  await model(page, 'power_sw').hover();
  await expect(drawing(page).locator('[data-is-lit]')).toHaveAttribute('data-part', 'MN7');

  // The same from the keyboard.
  await path.getByRole('button', { name: 'driver' }).press('Enter');
  await expect(box).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(drawn(page, 'MN7')).toBeVisible();

  // Another circuit of the file starts at its own drawing.
  await screen(page).locator('[data-netlist-circuit]').selectOption('chain');
  await expect(path).toHaveCount(0);
  await expect(drawn(page, 'MN7')).toBeVisible();
});

test('a netlist of more than 100 transistors shows its text first', async ({ page }) => {
  await page.goto('/');
  await loadDemoPair(page);
  await openNetlist(page, 'long.sp', inverters('long', 51));
  await expect(screen(page).locator('[data-netlist-text]')).toBeVisible();
  await show(page, 'drawing');
  await expect(drawing(page)).toHaveText('Drawing the circuit…');
  // The page answers while the circuit is drawn.
  await model(page, 'power_sw').locator('select').selectOption({ label: 'nmos_demo' });
  await expect(drawn(page, 'MN50')).toBeVisible({ timeout: 30_000 });
  const pane = await drawing(page)
    .locator('[data-schematic]')
    .evaluate((e) => e.scrollWidth - e.clientWidth);
  expect(pane, 'the drawing scrolls inside its pane').toBeGreaterThan(0);
  const over = await screen(page).evaluate((e) => e.scrollWidth - e.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
});

test('the circuit, the unit and the finger width are asked where nothing decides them', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  await openNetlist(page, 'two.sp', [
    '.subckt amp in out vb vdd vss',
    'XM1 out in vss vss my_nmos L=0.5 W=4 nf=2',
    'XM2 out vb vdd vdd my_pmos L=0.5 W=8 nf=4',
    '.ends',
    '.subckt bias vb vdd vss',
    'XM3 vb vb vdd vdd my_pmos L=0.5 W=8 nf=4',
    '.ends',
  ]);
  const circuit = screen(page).locator('[data-netlist-circuit]');
  await expect(circuit.locator('option')).toHaveText(['amp', 'bias']);
  await circuit.selectOption('amp');
  const question = (key: string) => screen(page).locator(`[data-netlist-question="${key}"]`);
  await expect(question('unit')).toContainText('In what unit are L and W? The file writes 0.5.');
  await expect(make(page)).toHaveAccessibleDescription('2 questions have no answer yet');

  // The range of a table says the unit, because no table reaches a length of 0.5 m.
  for (const [name, device] of [
    ['my_nmos', 'nmos_demo'],
    ['my_pmos', 'pmos_twin'],
  ])
    await model(page, name).locator('select').selectOption({ label: device });
  await expect(question('unit')).toHaveCount(0);
  await question('width').getByRole('button', { name: 'one finger' }).click();
  await make(page).click();
  await widthsLink(page).click();
  await expect(sheet(page).locator('input.num').filter({ visible: true })).not.toHaveCount(0);
  const values = await sheet(page)
    .locator('input.num')
    .evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value));
  expect(values).toEqual(expect.arrayContaining(['500 n', '8 µ', '32 µ']));
});

test('a table that is loaded after the import is the one of the transistors that name it', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  await openNetlist(page, 'inv.sp', [
    '.subckt inv in out vdd vss',
    'M1 out in vss vss nch L=1u W=4u',
    '.ends',
  ]);
  await expect(model(page, 'nch').locator('option:checked')).toHaveText('NMOS · no table');
  await make(page).click();
  const form = async (): Promise<Locator> => {
    const row = sheet(page).locator('[data-row="transistors.0"]');
    await row.getByRole('button', { name: 'form of M1' }).click();
    return row.getByLabel('table');
  };
  await expect((await form()).locator('option:checked')).toHaveText('nch (not loaded)');
  await page.keyboard.press('Escape');
  await page.locator('.load input[type=file]').setInputFiles([table('nch', 'n', 'fab28')]);
  await confirmImport(page);
  await expect((await form()).locator('option:checked')).toHaveText('nch · fab28');
});

test('a line that is not read is shown, and it stays in Details of the sheet', async ({ page }) => {
  await loadProcess(page);
  await openNetlist(page, 'amp.sp', [
    ...AMPLIFIER.slice(0, -3),
    'R9 OUT q 1k',
    'C9 q GND 1p',
    'Y7 OUT GND weird',
    ...AMPLIFIER.slice(-3),
  ]);
  await expect(screen(page).locator('[data-not-read]')).toContainText('Y7 OUT GND weird');
  await expect(make(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(make(page)).toBeFocused();
  await make(page).click();
  await expect(sheet(page).locator('.shead')).toContainText('amp');
  const details = sheet(page).getByRole('tab', { name: /^Details/ });
  await expect(details).toHaveText('Details · 1 not read, 1 note');
  await details.click();
  await expect(sheet(page).locator('[data-netlist-unread]')).toContainText('Y7 OUT GND weird');
  await expect(sheet(page).locator('[data-netlist-notes]')).toContainText(
    'Node q is q_2 in the sheet, because q means the elementary charge in an equation.',
  );
  await page.screenshot({ path: `${SCREENS}/netlist-import-details.png` });
});

test('a port with a bias diode has its current to set', async ({ page }) => {
  await loadProcess(page);
  await openNetlist(page, 'mirror.sp', [
    '.subckt mirror ib out vss',
    `XM1 ib ib vss vss ${N} L=1 W=4 nf=1`,
    `XM2 out ib vss vss ${N} L=1 W=8 nf=1`,
    '.ends',
  ]);
  const outside = sheet(page).getByRole('region', { name: 'Outside the circuit' });
  await expect(outside).toContainText(/bias current\s*GND to ib/);
  await expect(outside.getByLabel('bias current', { exact: true })).toHaveValue('');
});

test('the notes on a netlist are in Details, and a new sheet in the panel drops them', async ({
  page,
}) => {
  await loadProcess(page);
  await openNetlist(page, 'amp.sp', [
    '.subckt amp vdd in out ib vss',
    `XM1 out in vss vss ${N} L=0.5 W=4 nf=1`,
    `XM2 out ib vdd vdd ${P} L=1 W=8 nf=1`,
    '.ends',
  ]);
  const details = sheet(page).getByRole('tab', { name: /^Details/ });
  await expect(details).toHaveText('Details · 1 note');
  await details.click();
  const notes = sheet(page).locator('[data-netlist-notes]');
  await expect(notes).toContainText('amp.sp');
  await expect(notes).toContainText('No node is at ground, so the sheet takes vss as 0 V.');
});

test('a netlist with other fingers than the tables says so over the transistors', async ({
  page,
}) => {
  await loadProcess(page);
  const line = sheet(page).locator('[data-other-fingers]');
  const amplifier = (nf: number): string[] => [
    '.subckt amp in out vdd',
    `XM1 out in 0 0 ${N} L=0.5 W=20 nf=${nf}`,
    'R1 vdd out 10k',
    '.ends',
  ];
  await openNetlist(page, 'wide.sp', amplifier(1));
  await line.locator('summary').click();
  await expect(line).toHaveText(
    new RegExp(
      `^\\s*! Fingers differ from the netlist: ${N}\\s+20\\sµm in the netlist, 500\\snm in its tables\\. ` +
        'Load tables for fingers of 20\\sµm, or draw fingers of about 500\\snm\\.\\s*$',
    ),
  );
  await page.screenshot({ path: `${SCREENS}/netlist-import-fingers.png` });
  await page.setViewportSize({ width: 400, height: 800 });
  await line.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SCREENS}/netlist-import-fingers-400.png` });
  await page.setViewportSize({ width: 1280, height: 720 });
  // The canvas hides the rows, and its numbers come from the same tables.
  await sheet(page).getByRole('button', { name: 'Canvas' }).click();
  await expect(sheet(page).locator('[data-part="M1"]')).toBeVisible();
  await expect(line).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/netlist-import-fingers-canvas.png` });
  await sheet(page).getByRole('button', { name: 'Rows' }).click();

  await openNetlist(page, 'same.sp', amplifier(40));
  await expect(sheet(page).locator('.shead')).toContainText('amp');
  await expect(line).toHaveCount(0);
});

test('text can be pasted, and a file without a circuit says why', async ({ page }) => {
  await loadProcess(page);
  await openNetlist(page, 'notes.txt', ['simulator lang=spectre', 'M0 (a b c d) nch w=1u']);
  await expect(screen(page).locator('[data-netlist-refused]')).toBeVisible();
  await expect(make(page)).toHaveAttribute('aria-disabled', 'true');
  await screen(page).locator('[data-netlist-another="paste"]').click();
  await expect(screen(page).locator('[data-netlist-paste]')).toBeFocused();
  await screen(page).locator('[data-netlist-paste]').fill(AMPLIFIER.join('\n'));
  await screen(page).locator('[data-netlist-take]').click();
  await expect(sheet(page).locator('.shead')).toContainText('amp');
});

test('the menu of a new sheet works from the keyboard', async ({ page }) => {
  await loadProcess(page);
  const menu = await openAddMenu(page);
  const item = (name: string) => menu.getByRole('menuitem', { name, exact: true });
  await expect(item('From a netlist…')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item('Empty')).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: /^all \d+$/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(item('NMOS cascode (gain-boosted output)')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(addButton(page)).toBeFocused();
});

for (const scheme of ['light', 'dark'] as const)
  test(`the import fits a phone and a desktop window, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    await loadDemoPair(page);
    await openNetlist(page, 'buf.sp', UNKNOWN);
    for (const width of [1280, 400]) {
      await page.setViewportSize({ width, height: 900 });
      const over = await screen(page).evaluate((e) => e.scrollWidth - e.clientWidth);
      expect(over, `${width} px`).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${SCREENS}/netlist-import-${scheme}-${width}.png` });
    }
    // On a phone the questions stand below the text.
    const [text, asked] = [
      await screen(page).locator('[data-netlist-text]').boundingBox(),
      await model(page, 'nch').boundingBox(),
    ];
    expect(asked!.y).toBeGreaterThan(text!.y + text!.height);
  });
