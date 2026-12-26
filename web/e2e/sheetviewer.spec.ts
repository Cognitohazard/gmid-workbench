import { test, expect, type Locator, type Page } from '@playwright/test';
import { inPanel, N, OTA, P, table, whole, type Opened } from './circuit';
import {
  confirmImport,
  dashMenu,
  loadSheetFile,
  pointOnCurve,
  showView,
  sizingFields,
  sweepAlong,
  open,
} from './helpers';

// A transistor of an open sheet in the Viewer. Its name in the sheet leads there. The numbers are the
// sheet's, the choices of the designer are fields, and a change goes into the sheet.

const SCREENS = 'e2e/__screens__';
// A feasible range takes some seconds, and more on a machine with other work.
test.describe.configure({ timeout: 90_000 });

const bar = (page: Page): Locator => page.locator('[data-viewbar]');
const list = (page: Page): Locator => page.locator('[data-transistor-select]');
const charts = (page: Page): Locator => page.locator('#pane-viewer .pchart');
/** A quantity of the transistor: its row, its field, or what it shows in place of a field. */
const of = (page: Page, q: string): Locator => sizingFields(page).locator(`[data-of="${q}"]`);
const field = (page: Page, q: string): Locator => of(page, q).locator('input');
const number = (page: Page, q: string): Locator => of(page, q).locator('button.set');
const reach = (page: Page, choice: string): Locator => page.locator(`[data-reach="${choice}"]`);
const range = (page: Page, choice: string): Locator =>
  reach(page, choice).locator(`[data-range="${choice}"]`);
const handle = (page: Page, chart = 0): Locator => charts(page).nth(chart).locator('+ [data-move]');
const undo = (page: Page): Locator => page.locator('[data-viewer-undo]');
const back = (page: Page): Locator => page.locator('[data-back-to-sheet]');

/** The calculated OTA, with one of its transistors in the Viewer. */
async function view(
  page: Page,
  name: string,
  sheet: { title: string } = whole(),
  tables?: ReturnType<typeof table>[],
): Promise<Opened> {
  const opened = await open(page, sheet, tables);
  await expect(opened.line).toContainText(/ at |left to set/);
  await opened.design.locator(`[data-curves="${name}"]`).click();
  await expect(page.getByRole('tab', { name: 'Viewer' })).toHaveAttribute('aria-selected', 'true');
  return opened;
}
/** Types into a field of the Viewer. */
async function type(page: Page, q: string, text: string): Promise<void> {
  await field(page, q).fill(text);
  await field(page, q).press('Enter');
}
/** Waits until the sheet has calculated its last change. */
const settled = (page: Page): Promise<void> =>
  expect(sizingFields(page).locator('.row.pending')).toHaveCount(0, { timeout: 30_000 });

test('the name of a transistor opens its curves at the point that the sheet calculated', async ({
  page,
}) => {
  const { row, line } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  const inRow = (q: string) => row('transistors.0').locator(`.value.${q} .number`).innerText();
  const [W, vds] = [await inRow('W'), await inRow('vds')];
  const name = row('transistors.0').getByRole('button', { name: 'M1', exact: true });
  await expect(name).toHaveAttribute('title', 'Open the curves of M1');
  await name.click();

  // A pair at the same length and gm/ID is one entry. The table is the one that the sheet reads.
  await expect(list(page).locator('option:checked')).toHaveText('M1, M2 · OTA with a circuit');
  await expect(list(page).locator('option')).toHaveText([
    'none',
    'M1, M2 · OTA with a circuit',
    'M3, M4 · OTA with a circuit',
    'M6, M5 · OTA with a circuit',
  ]);
  await expect(page.locator('[data-viewed-device]')).toContainText('nmos_demo');
  await expect(bar(page).locator('[data-verdict-sentence]')).toContainText('Compliant at tt');

  await expect(field(page, 'gm_id')).toHaveValue('12');
  await expect(field(page, 'l')).toHaveValue('500 n');
  // The list has the cursor, so the keyboard goes on from there.
  await expect(list(page)).toBeFocused();
  // The unit stands beside the field here, and behind the prefix in the sheet.
  await expect(number(page, 'W')).toHaveText(W.replace(/m$/, ''));
  await expect(number(page, 'vds')).toHaveText(vds.replace(/V$/, ''));
  await expect(charts(page)).toHaveCount(4);
  for (let i = 0; i < 4; i++) await pointOnCurve(charts(page).nth(i), `chart ${i}`);

  // The table of a p-channel transistor follows from the sheet too.
  await list(page).selectOption({ label: 'M3, M4 · OTA with a circuit' });
  await expect(page.locator('[data-viewed-device]')).toContainText('pmos_demo');
  await expect(field(page, 'gm_id')).toHaveValue('8');
  await expect(number(page, 'vds')).toContainText('−');
  await pointOnCurve(charts(page).first());

  // Without a transistor, the Viewer has the device of the bench and its own fields.
  await list(page).selectOption('');
  await expect(page.locator('[data-device-select]')).toBeVisible();
  await expect(sizingFields(page).locator('[data-of]')).toHaveCount(0);
  await expect(back(page)).toHaveCount(0);
});

test('a value that is not a choice names what sets it, and leads there', async ({ page }) => {
  const { design } = await view(page, 'M1');
  await expect(number(page, 'vds')).toHaveAttribute('title', 'V(net1) and V(tail) set it.');
  await expect(number(page, 'W')).toHaveAttribute('title', 'L, gm/ID and ID set it.');
  await expect(field(page, 'id')).toHaveCount(0);
  await number(page, 'id').click();
  await expect(page.getByRole('tab', { name: 'Sheets' })).toHaveAttribute('aria-selected', 'true');
  await expect(design).toBeInViewport();

  // The transistor with the scaled width stands with the one that it follows.
  await design.locator('[data-curves="M5"]').click();
  await expect(list(page).locator('option:checked')).toHaveText('M6, M5 · OTA with a circuit');
  await expect(page.locator('[data-scaled]')).toHaveText(/^W of M5 is [\d.]+\u00a0.m\.$/);
  // The way back leads to the name that was clicked.
  await back(page).click();
  await expect(design.locator('[data-curves="M5"]')).toBeFocused();
});

test('the way back opens the row of the transistor on the canvas, and beside the voltages', async ({
  page,
}) => {
  const { design, row } = await open(page, whole());
  const switchTo = (name: string) => design.getByRole('button', { name, exact: true }).click();
  await switchTo('Canvas');
  await design.locator('[data-part="M1"]').click();
  await design.locator('[data-curves="M1"]').click();
  await list(page).selectOption({ label: 'M3, M4 · OTA with a circuit' });
  await back(page).click();
  await expect(design.locator('[data-part="M3"]')).toBeVisible();
  await expect(design.locator('[data-curves="M3"]')).toBeFocused();
  await expect(row('transistors.0')).toBeHidden();

  await switchTo('Voltages');
  await showView(page, 'viewer');
  await back(page).click();
  await expect(design.locator('[data-curves="M3"]')).toBeFocused();
});

/** A number as the screen writes it, such as `−1.11 V`, `461.6 M` or `959 mA/m`. */
function numberIn(text: string): number {
  const [, sign, digits, prefix] = /([−-]?)([\d.]+)\s*([afpnµmkMGT]?)/.exec(text)!;
  const exponent = { a: -18, f: -15, p: -12, n: -9, µ: -6, m: -3, k: 3, M: 6, G: 9, T: 12 }[prefix];
  return Number(`${sign ? '-' : ''}${digits}e${exponent ?? 0}`);
}

for (const { name, channel, others } of [
  { name: 'M3', channel: 'p', others: 'M3, M4' },
  { name: 'M6', channel: 'n', others: 'M6, M5' },
]) {
  test(`the charts read a diode-connected ${channel}-channel transistor where the sheet does`, async ({
    page,
  }) => {
    // Its drain is at its gate voltage, and not at the V_DS in the middle of the table.
    await view(page, name);
    await expect(list(page).locator('option:checked')).toHaveText(`${others} · OTA with a circuit`);
    await expect(number(page, 'vds')).toHaveText(await number(page, 'vgs').innerText());
    for (const [chart, q] of ['id_w', 'ft', 'gm_gds', 'vgs'].entries()) {
      const { label } = await pointOnCurve(charts(page).nth(chart), q);
      const inSheet = numberIn(await number(page, q).innerText());
      expect(Math.abs(numberIn(label) / inSheet - 1), `${q}: ${label}`).toBeLessThan(0.005);
    }
  });
}

test('the curves are those of the finger width that the sheet names', async ({ page }) => {
  const wide = (text: string): string => text.replace(/^# W: .*$/m, '# W: 2e-6');
  const { params } = whole();
  const finger = { name: 'W_finger', owner: 'choice', value: 2e-6, unit: 'm' };
  const sheet = whole({ Wf: 'W_finger', params: [...params, finger] });
  await view(page, 'M1', sheet, [table(N), table(N, wide), table(P, wide)]);
  await expect(page.locator('[data-viewed-device]')).toHaveText(
    /^nmos_demo\s· 2\sµm\sfinger · tt$/,
  );
  await expect(bar(page).locator('[data-verdict-sentence]')).toContainText(' at tt');
  for (let i = 0; i < 4; i++) await pointOnCurve(charts(page).nth(i), `chart ${i}`);
});

test('a wrong text stays in its field with its message, and an equation takes the field away', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await view(page, 'M1');
  await type(page, 'gm_id', 'abc +');
  await expect(field(page, 'gm_id')).toHaveValue('abc +');
  await expect(field(page, 'gm_id')).toHaveClass(/wrong/);
  await expect(sizingFields(page)).toContainText('Expected expression after +.');
  await page.screenshot({ path: `${SCREENS}/sheet-viewer-wrong.png` });
  await undo(page).click();
  await expect(field(page, 'gm_id')).toHaveValue('12');

  await type(page, 'gm_id', 'M3.gm_id');
  await expect(number(page, 'gm_id')).toHaveText('8');
  await expect(number(page, 'gm_id')).toHaveAttribute('title', 'The equation M3.gm_id sets it.');
  await expect(number(page, 'gm_id')).toBeFocused();
  await settled(page);
  await pointOnCurve(charts(page).first());
  expect(errors).toEqual([]);
});

test('the Viewer names the one condition of the curves, where the bench has several', async ({
  page,
}) => {
  const ss = (text: string): string => text.replace('# corner: tt', '# corner: ss');
  const tables = [N, P].flatMap((name) => [table(name), table(name, ss)]);
  await view(page, 'M1', whole(), tables);
  await expect(page.locator('[data-viewed-device]')).toHaveText(/^nmos_demo\s· tt$/);
});

test('a click on the bar calculates the feasible range of a choice, on the curves too', async ({
  page,
}) => {
  const { panel } = await view(page, 'M1');
  const key = page.locator('[data-reach-key]');
  await expect(key).toHaveCount(0);
  await reach(page, 'M1.gm_id')
    .getByRole('button', { name: /find the range/ })
    .click();
  await expect(range(page, 'M1.gm_id')).toHaveText(/^[\d.]+ to [\d.]+/, {
    timeout: 60_000,
  });
  await expect(reach(page, 'M1.gm_id').locator('[data-limit]')).not.toHaveCount(0);
  await expect(key).toHaveText('feasible gm/ID');
  await expect(charts(page).first()).toHaveAttribute('data-span', '');

  await reach(page, 'L_M1')
    .getByRole('button', { name: /find the range/ })
    .click();
  await expect(key).toHaveText(/feasible gm\/ID\s+feasible L/, { timeout: 60_000 });
  // The upright mark goes through the point.
  const at = await pointOnCurve(charts(page).first());
  const span = JSON.parse((await charts(page).first().getAttribute('data-span'))!) as number[];
  expect(Math.min(...span)).toBeLessThanOrEqual(at.y + 1);
  expect(Math.max(...span)).toBeGreaterThanOrEqual(at.y - 1);
  await page.screenshot({ path: `${SCREENS}/sheet-viewer.png` });

  // The Sensitivity tab has the same ranges. A new value makes them wrong, so they go.
  const text = await range(page, 'M1.gm_id').innerText();
  await back(page).click();
  await panel.locator('[data-sheet-tab="sensitivity"]').click();
  await expect(panel.locator('[data-range="M1.gm_id"]')).toHaveText(text);
  await showView(page, 'viewer');
  await type(page, 'gm_id', '13');
  await expect(key).toHaveCount(0);
  await expect(range(page, 'M1.gm_id')).toHaveText('');
});

test('the point moves along its curve, and the sheet is calculated where it stops', async ({
  page,
}) => {
  const { field: inSheet } = await view(page, 'M1');
  const before = await number(page, 'W').innerText();
  const box = (await handle(page).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];

  // Escape during a move puts the point back, and the sheet has seen nothing.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 60, { steps: 4 });
  await expect(field(page, 'gm_id')).not.toHaveValue('12');
  await pointOnCurve(charts(page).first());
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(field(page, 'gm_id')).toHaveValue('12');
  await expect(undo(page)).toHaveAttribute('aria-disabled', 'true');

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 60, { steps: 4 });
  await page.mouse.up();
  const moved = await field(page, 'gm_id').inputValue();
  expect(Number(moved)).toBeGreaterThan(12.5);
  await settled(page);
  await expect(number(page, 'W')).not.toHaveText(before);
  await pointOnCurve(charts(page).nth(1));

  // The keyboard moves it by 0.1 S/A, and with Shift by 1 S/A.
  await handle(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(field(page, 'gm_id')).toHaveValue(String(+(Number(moved) + 0.1).toFixed(1)));
  await page.keyboard.press('Shift+ArrowLeft');
  const last = String(+(Number(moved) - 0.9).toFixed(1));
  await expect(field(page, 'gm_id')).toHaveValue(last);
  await expect(handle(page)).toHaveAttribute('aria-valuenow', last);

  // Each move is one change of the sheet.
  for (let i = 0; i < 3; i++) await undo(page).click();
  await expect(field(page, 'gm_id')).toHaveValue('12');
  await expect(undo(page)).toHaveAttribute('aria-disabled', 'true');
  await settled(page);
  await expect(number(page, 'W')).toHaveText(before);
  await back(page).click();
  await expect(inSheet('gm/ID of M1')).toHaveValue('12');
});

test('a click on another curve takes its length', async ({ page }) => {
  await view(page, 'M1');
  const gain = charts(page).nth(2);
  await expect(gain).toHaveAttribute('data-curve-ends', /1.µm/);
  const ends = JSON.parse((await gain.getAttribute('data-curve-ends'))!) as {
    name: string;
    right: [number, number];
  }[];
  const [x, y] = ends.find((e) => /^1.µm$/.test(e.name))!.right;
  // The curves hold still while the pointer reads them.
  const box = await gain.boundingBox();
  await gain.hover({ position: { x: x - 1, y } });
  await expect(page.locator('[data-take-length]')).toBeVisible();
  expect(await gain.boundingBox()).toEqual(box);
  const cursor = () => gain.locator('.u-over').evaluate((e) => getComputedStyle(e).cursor);
  expect(await cursor()).toBe('pointer');
  await gain.click({ position: { x: x - 1, y } });
  await expect(field(page, 'l')).toHaveValue('1 µ');
  await settled(page);
  await pointOnCurve(gain);
});

test('the point moves on a chart along any quantity, while the charts run along V_GS', async ({
  page,
}) => {
  await view(page, 'M1');
  await (await dashMenu(page)).locator('select.tpl').selectOption({ label: 'f_T vs I_D' });
  await expect(charts(page)).toHaveCount(5);
  await pointOnCurve(charts(page).nth(4));
  const box = (await handle(page, 4).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Less current at the width of the table is a greater gm/ID.
  const at = x - 40;
  await page.mouse.move(at, y, { steps: 4 });
  await expect
    .poll(async () => {
      const { x, width } = (await handle(page, 4).boundingBox())!;
      return Math.abs(x + width / 2 - at);
    })
    .toBeLessThan(4);
  await page.mouse.up();
  expect(Number(await field(page, 'gm_id').inputValue())).toBeGreaterThan(12);
  await settled(page);
  await pointOnCurve(charts(page).nth(4));

  // Along V_DS each place of the curve is another design point, so the point stays.
  await sweepAlong(page, 'vds');
  await expect(page.locator('[data-move]')).toHaveCount(0);
});

test('a transistor without a size has its fields, and curves without a point', async ({ page }) => {
  // The voltage of the second input is not stated, so the pair has no source voltage.
  await view(page, 'M1', OTA);
  await expect(field(page, 'gm_id')).toHaveValue('12');
  await expect(page.locator('[data-default-bias]')).toHaveText(
    /^M1 has no size yet, so the curves are at VDS = .+ and VSB = .+\.$/,
  );
  await expect(number(page, 'W').locator('.hatch')).toBeVisible();
  await expect(charts(page).first()).toHaveAttribute('data-point', '');
  await expect(page.locator('[data-move]')).toHaveCount(0);
  await expect(bar(page).locator('[data-verdict-sentence]')).toContainText('V(vinn)');
  // The line leads to the open voltage in the sheet.
  await bar(page).getByRole('button', { name: 'V(vinn)' }).click();
  await expect(inPanel(page).field('V(vinn)')).toBeFocused();
});

test('a transistor without a table says so, and leads to its form', async ({ page }) => {
  const { design } = await view(page, 'M3', whole(), [table(N)]);
  const empty = page.locator('[data-empty="no-table"]');
  await expect(empty).toContainText('M3 has no table');
  await empty.getByRole('button', { name: 'Pick a table in the sheet' }).click();
  await expect(
    design.locator('[data-row="transistors.2"]').locator('select[name="device"]'),
  ).toBeVisible();
  // With the table loaded, the same entry has its curves.
  await page.locator('.load input[type=file]').setInputFiles([table(P)]);
  await confirmImport(page);
  await showView(page, 'viewer');
  await expect(empty).toHaveCount(0);
  await expect(page.locator('[data-viewed-device]')).toContainText('pmos_demo');
});

test('the name, the form and the fields of a transistor follow one another with Tab', async ({
  page,
}) => {
  const { row, field: inSheet } = await open(page, whole());
  const form = row('transistors.0').getByRole('button', { name: 'form of M1' });
  const size = (await form.boundingBox())!;
  expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(24);
  await row('transistors.0').getByRole('button', { name: 'M1', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(form).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(inSheet('L of M1')).toBeFocused();
  await form.click();
  await expect(row('transistors.0').locator('select[name="device"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(form).toBeFocused();
});

test('two open sheets share the list, and a closed sheet leaves it', async ({ page }) => {
  await view(page, 'M1');
  await showView(page, 'sheets');
  await loadSheetFile(page, whole({ title: 'second OTA' }));
  await showView(page, 'viewer');
  await expect(list(page).locator('option', { hasText: 'second OTA' })).toHaveCount(3);
  await expect(list(page).locator('option:checked')).toHaveText('M1, M2 · OTA with a circuit');
  await list(page).selectOption({ label: 'M1, M2 · second OTA' });
  await back(page).click();
  await expect(page.locator('.sheetslot:not([hidden]) .shead')).toContainText('second OTA');
});

test('on a phone the fields come first, and the links stay in one row', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 860 });
  await view(page, 'M1');
  await pointOnCurve(charts(page).first());
  const top = async (l: Locator) => (await l.boundingBox())!;
  const [u, b] = [await top(undo(page)), await top(back(page))];
  expect(Math.abs(u.y - b.y)).toBeLessThan(2);
  expect(b.x + b.width).toBeLessThanOrEqual(400);
  const [fields, first, second] = [
    await top(sizingFields(page)),
    await top(charts(page).first()),
    await top(charts(page).nth(1)),
  ];
  expect(fields.y + fields.height).toBeLessThanOrEqual(first.y);
  expect(first.y + first.height).toBeLessThanOrEqual(second.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);
  await page.screenshot({ path: `${SCREENS}/sheet-viewer-phone.png`, fullPage: true });
});
