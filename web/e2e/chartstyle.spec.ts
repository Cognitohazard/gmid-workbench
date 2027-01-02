import { test, expect, type Locator, type Page } from '@playwright/test';
import { segmentHitsBox } from '../src/labelgeom';
import {
  confirmImport,
  curves,
  expressionField,
  loadDemo,
  libraryFile,
  loadSheetFile,
  pickSweep,
  typeExpression,
  overlayTable,
  pickQuantity,
  dashMenu,
  typeLength,
  selectTable,
  addSheet,
  sheetTab,
  chartMenu,
  closeChartMenu,
  lengthSwitches,
  foldButton,
} from './helpers';

/** A label as the chart publishes it (data-end-labels); clear is set for one inside the plot. */
type EndLabel = {
  name: string;
  clip?: string;
  labelY: number;
  exitY: number;
  leader: boolean;
  clear?: boolean;
  noteY?: number;
  route?: number[];
  box?: number[];
  ticked?: boolean;
  noteColor?: string;
};

/** Each line is named once in the chart, inside the plot or in the gutter: no name, its clip
 *  words aside, stands twice. */
function onceInChart(placed: EndLabel[]): void {
  const names = placed.map((p) => p.name.split(',')[0]);
  for (const n of new Set(names))
    expect(
      names.filter((m) => m === n),
      `${n} in the chart`,
    ).toHaveLength(1);
}

/** Every leader to a label inside the plot is a short diagonal from where its line leaves: no
 *  longer than 36 px (37 for rounding), never a line across the data. */
function shortInside(placed: EndLabel[]): void {
  for (const p of placed.filter((p) => p.route && p.route.length === 4 && p.box)) {
    const [x0, y0, x1, y1] = p.route!;
    expect(Math.hypot(x1 - x0, y1 - y0), `${p.name}'s leader`).toBeLessThanOrEqual(37);
  }
}

// The chart style: series take the colour tokens --s1 to --s4 in a fixed order, and the margin
// chart styles each check line by its kind and hatches the span the engine could not calculate.

// The demo pair on its coarse grid, whose drain voltages run from 0.3 V to 1.2 V. The input pair of the
// 5T OTA leaves that range at a low and at a high input common mode, so a sweep of CM_dc from 0.45 V to
// 1.45 V has a span at each end that the engine cannot calculate. The p-channel table is the demo's
// numbers declared p, so the sheet's p-channel blocks bind to it.
async function loadTwinPair(page: Page) {
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo-coarse.gmid', 'e2e/fixtures/pmos-twin-coarse.gmid']);
  await confirmImport(page);
}

test('viewer: the curve of the transistor is the accent one, and the other lengths are thin and named', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await loadDemo(page);
  const p0 = page.locator('.grid .panel').first();
  // Every value is written by the one engineering formatter, with a space before its unit. The curve
  // of the transistor is drawn last, over the others.
  await expect.poll(() => curves(p0)).toMatch(/L = 2\u00a0µm.*L = 180\u00a0nm$/);
  // Each curve is named at its end where the chart has room, so no key repeats the names under it.
  await expect(p0.locator('canvas')).toHaveCount(1);
  await expect(p0.locator('.cell')).toHaveAttribute('data-end-labels', 'shown');
  await expect(p0.locator('[data-chart-key]')).toHaveCount(0);
  // One row of switches serves every chart. The length of the transistor is on, and stays on.
  await expect(p0.locator('[data-slots]')).toHaveCount(0);
  await expect(lengthSwitches(page)).toHaveCount(4);
  const own = page.locator('[data-lengths] .own');
  await expect(own).toHaveText('180\u00a0nm');
  await expect(own).toHaveAttribute('aria-pressed', 'true');
  await expect(own).toHaveAttribute('aria-disabled', 'true');
  await expect(own).toHaveAccessibleDescription(/the length of the transistor/);
  // The heading names what the chart plots and the slice that it is read at.
  await expect(p0.locator('[data-chart-head]')).toContainText('Current density');
  await expect(p0.locator('[data-chart-head]')).toContainText('nmos_demo');
  // The axes carry their units.
  await expect(p0.locator('.axlabel[data-axis="y"]')).toHaveText('A/m, log');
  await expect(p0.locator('.xlabel')).toContainText('S/A');
  expect(errors).toEqual([]);
});

test('viewer: the name of a length touches the end of its own curve, and no other curve ends nearer', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-six-l.gmid');
  await confirmImport(page);
  const charts = page.locator('.grid .pchart');
  await expect(charts).toHaveCount(4);
  type Point = [number, number];
  let named = 0;
  for (let i = 0; i < 4; i++) {
    await charts.nth(i).scrollIntoViewIfNeeded();
    await expect(charts.nth(i)).toHaveAttribute('data-curve-ends', /name/);
    const [names, ends] = await charts.nth(i).evaluate((el) => [
      JSON.parse(el.dataset.endLabels || '[]') as {
        name: string;
        leader: boolean;
        box: number[];
      }[],
      JSON.parse(el.dataset.curveEnds!) as { name: string; left: Point; right: Point }[],
    ]);
    for (const { name, box, leader } of names) {
      if (leader) continue; // a line joins the name to its curve
      named++;
      const from = ([x, y]: Point): number =>
        Math.hypot(Math.max(box[0] - x, 0, x - box[2]), Math.max(box[1] - y, 0, y - box[3]));
      const away = (e: (typeof ends)[number]): number => Math.min(from(e.left), from(e.right));
      const own = away(ends.find((e) => e.name === name)!);
      // The gap is 3 px, and a corner of the name can be the nearest part of it.
      expect(own, `chart ${i}: ${name} touches its curve`).toBeLessThanOrEqual(5);
      for (const e of ends)
        if (e.name !== name)
          expect(away(e), `chart ${i}: ${name} beside ${e.name}`).toBeGreaterThan(own);
    }
  }
  expect(named).toBeGreaterThan(4);
});

test('viewer: a family other than the length takes the four series slots in order, each with its own hue, dash and marker', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-six-l.gmid');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  await chartMenu(p0);
  await p0.locator('select.fam').selectOption('vds');
  await closeChartMenu(p0);
  const chips = p0.locator('[data-slots] .schip');
  const dashes = ['', '6 3', '2 2', '1 3'];
  const marks = ['circle', 'rect', 'path', 'path'];
  for (let i = 0; i < 4; i++) {
    const chip = p0.locator(`[data-slots] .schip[data-slot="${i}"]`);
    const line = chip.locator('.sw line');
    await expect(line).toHaveAttribute('stroke', `var(--s${i + 1})`);
    await expect(line).toHaveAttribute('stroke-dasharray', dashes[i]);
    await expect(chip.locator('.sw').locator(marks[i])).toHaveCount(1);
  }
  expect(await chips.count()).toBeGreaterThanOrEqual(4);
});

test('viewer: the overview draws the four gm/ID design charts, the fourth V_GS', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.gmid');
  await confirmImport(page);
  const titles = page.locator('.grid .panel .ptitle');
  await expect(titles).toHaveText([
    'Current density',
    'Transit frequency',
    'Intrinsic gain',
    'Gate–source voltage',
  ]);
  // Thermal noise and V* (2/(gm/ID), the overview's own x axis) are offered in the add-panel
  // menu, not drawn by default.
  const menu = page.locator('select.tpl option');
  await expect(menu.filter({ hasText: 'noise (v_n,th) vs gm/ID' })).toHaveCount(1);
  await expect(menu.filter({ hasText: 'V* vs gm/ID' })).toHaveCount(1);
});

test('viewer: a fifth other length opens a second chart, and the choice is one for every chart', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-six-l.gmid');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  const on = page.locator('[data-lengths] .on');
  const chip = (label: string) =>
    lengthSwitches(page).filter({ hasText: new RegExp(`^${label}\u00a0`) });
  // Six lengths: four of them, spread from the shortest to the longest.
  await expect(on).toHaveText(['180\u00a0nm', '350\u00a0nm', '1\u00a0µm', '2\u00a0µm']);
  await expect(p0.locator('canvas')).toHaveCount(1);
  await expect(chip('250')).toHaveAttribute('aria-pressed', 'false');
  // The shortest is the one of the transistor. A fourth other length joins the chart, and a fifth
  // opens a second one.
  await chip('250').click();
  await expect(p0.locator('canvas')).toHaveCount(1);
  await chip('500').click();
  await expect(p0.locator('canvas')).toHaveCount(2);
  await expect(page.locator('.grid .panel').nth(1).locator('canvas')).toHaveCount(2);
  // The curve of the transistor is on both.
  await expect.poll(async () => (await curves(p0)).split('L = 180\u00a0nm').length - 1).toBe(2);
  // A length that is switched off leaves every chart.
  await chip('350').click();
  await chip('500').click();
  await expect(p0.locator('canvas')).toHaveCount(1);
  await expect.poll(() => curves(p0)).not.toContain('L = 350\u00a0nm');
  // The choice is kept with the tab across a reload.
  await page.reload();
  await expect(on).toHaveText(['180\u00a0nm', '250\u00a0nm', '1\u00a0µm', '2\u00a0µm']);
  // With every other length off, the curve of the transistor stays.
  for (const l of ['250', '1', '2']) await chip(l).click();
  await expect.poll(() => curves(p0)).toBe('L = 180\u00a0nm');
  expect(errors).toEqual([]);
});

test('viewer: thirteen lengths open on four, each other one has a switch, and eight fill the charts', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-many-l.gmid');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  const chips = lengthSwitches(page);
  await expect(chips).toHaveCount(13);
  // Four lengths evenly spaced by logarithm, on stored lengths.
  await expect(page.locator('[data-lengths] .on')).toHaveText([
    '150\u00a0nm',
    '400\u00a0nm',
    '1\u00a0µm',
    '2\u00a0µm',
  ]);
  await expect(p0.locator('canvas')).toHaveCount(1);
  await expect(p0.locator('.cbar')).toHaveCount(0);
  // With eight other lengths on, one line says why the rest cannot be used, and each of them points
  // at it.
  for (const l of ['165\u00a0nm', '180\u00a0nm', '220\u00a0nm', '250\u00a0nm', '1.4\u00a0µm'])
    await chips.filter({ hasText: l }).click();
  await expect(p0.locator('canvas')).toHaveCount(2);
  const why = '8 other lengths are drawn: hide one to show another';
  await expect(page.getByText(why)).toHaveCount(1);
  const off = page.locator('[data-lengths] .schip:not(.on)');
  await expect(off).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    await expect(off.nth(i)).toHaveAttribute('aria-disabled', 'true');
    await expect(off.nth(i)).toHaveAccessibleDescription(why);
    await expect(off.nth(i)).not.toHaveAttribute('title');
  }
});

test('viewer: all lengths at once take a logarithmic colour scale, and the choice is kept', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-many-l.gmid');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  await chartMenu(p0);
  const view = p0.locator('.plegend button');
  await expect(view).toHaveText('all curves');
  await view.click();
  await expect(view).toHaveText('pick curves');
  await expect(p0.locator('.cbar .clabel')).toHaveText('L, log');
  await expect(p0.locator('.pfoot')).toContainText('color = L, log');
  // One stored length is named beside the bar, at its place on the logarithmic scale.
  await expect(p0.locator('.cbar .cmid')).toHaveText('560\u00a0nm');
  const [bar, mid] = await Promise.all(
    ['.cstrip', '.cmid'].map((c) => p0.locator(`.cbar ${c}`).boundingBox()),
  );
  const at = (bar!.y + bar!.height - (mid!.y + mid!.height / 2)) / bar!.height;
  expect(at).toBeCloseTo(Math.log(0.56 / 0.15) / Math.log(2 / 0.15), 1);
  await page.reload();
  await expect(p0.locator('.cbar')).toBeVisible();
  await chartMenu(p0);
  await view.click();
  await expect(p0.locator('.cbar')).toHaveCount(0);
  await expect.poll(async () => (await curves(p0)).split(', ').length).toBe(4);
});

test('viewer: an overlay is drawn for the lengths that are on, and hidden on the colour scale', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo-many-l.gmid', 'e2e/fixtures/demo-many-l-ss.gmid']);
  await confirmImport(page);
  await selectTable(page, 'nmos_many', 'tt');
  await overlayTable(page, 'nmos_many', 'ss@-40');
  await page.keyboard.press('Escape');
  const p0 = page.locator('.grid .panel').first();
  // The view and the four lengths stay; each length now has a line for each condition.
  await expect(page.locator('[data-lengths] .on')).toHaveCount(4);
  await expect(p0.locator('[data-chart-key] > span')).toHaveCount(8);
  await expect(p0.locator('[data-chart-key]')).toContainText('ss');
  await expect(p0.locator('[data-overlay-hidden]')).toHaveCount(0);
  await chartMenu(p0);
  const view = p0.locator('.plegend button');
  await view.click();
  await expect(p0.locator('[data-overlay-hidden]')).toHaveText(
    '! The color scale shows one table, so the overlay is hidden. Pick curves to show it.',
  );
  // The heading, which the exported image repeats, does not claim the overlay either.
  await expect(p0.locator('.pslice')).not.toContainText('overlaid');
  // In the table view, too, the note reads whole.
  await p0.getByRole('button', { name: 'table', exact: true }).click();
  await expect(p0.locator('.ptable')).toBeVisible();
  const cut = await p0
    .locator('[data-overlay-hidden]')
    .evaluate((e) => e.scrollHeight - e.clientHeight);
  expect(cut).toBeLessThanOrEqual(1);
  await p0.getByRole('button', { name: 'chart', exact: true }).click();
  await view.click();
  await expect(p0.locator('[data-chart-key] > span')).toHaveCount(8);
  await expect(p0.locator('.pslice')).toContainText('+ 1 overlaid');
});

test('viewer: with 39 lengths, the row shows the drawn ones, and + length opens the rest', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-dense-l.gmid');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  const chips = lengthSwitches(page);
  const fold = foldButton(page);
  const chip = (l: string) => chips.filter({ hasText: new RegExp(`^${l}$`) });
  // Four lengths evenly spaced by logarithm, on stored lengths, drawn one by one.
  const opening = ['150\u00a0nm', '350\u00a0nm', '850\u00a0nm', '2\u00a0µm'];
  await expect(chips).toHaveText(opening);
  await expect(p0.locator('.cbar')).toHaveCount(0);
  await expect(fold).toHaveText('+ length');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');

  // A length that is hidden in the closed row keeps its place, and a second click brings it back.
  const last = await chip('2\u00a0µm').boundingBox();
  await chip('350\u00a0nm').click();
  await expect(chips).toHaveText(opening);
  await expect(chip('350\u00a0nm')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => curves(p0)).not.toContain('L = 350\u00a0nm');
  expect(await chip('2\u00a0µm').boundingBox()).toEqual(last);
  await chip('350\u00a0nm').click();
  await expect.poll(() => curves(p0)).toContain('L = 350\u00a0nm');
  await chip('350\u00a0nm').click();

  // Open, every length has a switch, and the row stays open while several are chosen. The focus stays
  // on the button.
  await fold.focus();
  await page.keyboard.press('Enter');
  await expect(chips).toHaveCount(39);
  await expect(fold).toHaveText('close');
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await expect(fold).toBeFocused();
  await chip('280\u00a0nm').click();
  await chip('600\u00a0nm').click();
  await chip('850\u00a0nm').click();
  await expect(chips).toHaveCount(39);
  // Closed again, the row holds what is drawn, without the lengths that were hidden before.
  await fold.focus();
  await page.keyboard.press('Enter');
  await expect(fold).toBeFocused();
  const chosen = ['150\u00a0nm', '280\u00a0nm', '600\u00a0nm', '2\u00a0µm'];
  await expect(chips).toHaveText(chosen);

  // The length of the transistor stands in the row, also where no table holds it.
  await typeLength(page, '333n');
  await expect(chips).toHaveText(['150\u00a0nm', '280\u00a0nm', '333\u00a0nm', ...chosen.slice(2)]);
  await expect(page.locator('[data-lengths] .own')).toHaveText('333\u00a0nm');
  await page.reload();
  await expect(chips).toHaveText(['150\u00a0nm', '280\u00a0nm', '333\u00a0nm', ...chosen.slice(2)]);
});

test('viewer: a hidden length leaves the closed row when the tab changes', async ({ page }) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-dense-l.gmid');
  await confirmImport(page);
  const chips = lengthSwitches(page);
  await chips.filter({ hasText: '350\u00a0nm' }).click();
  await expect(chips).toHaveCount(4);
  await (await dashMenu(page)).locator('.tab.add').click();
  await expect(chips).toHaveCount(0);
  await (await dashMenu(page)).locator('.tab').first().click();
  await expect(chips).toHaveText(['150\u00a0nm', '850\u00a0nm', '2\u00a0µm']);
});

test('viewer: with 39 lengths, a corner is drawn over the picked ones', async ({ page }) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo-dense-l.gmid', 'e2e/fixtures/demo-dense-l-ss.gmid']);
  await confirmImport(page);
  await selectTable(page, 'nmos_dense', 'tt');
  await overlayTable(page, 'nmos_dense', 'ss@-40');
  await page.keyboard.press('Escape');
  const p0 = page.locator('.grid .panel').first();
  await expect(lengthSwitches(page)).toHaveCount(4);
  await expect(p0.locator('[data-chart-key] > span')).toHaveCount(8);
  await chartMenu(p0);
  await p0.locator('.plegend button').click();
  await expect(p0.locator('[data-overlay-hidden]')).toHaveText(
    '! The color scale shows one table, so the overlay is hidden. Pick curves to show it.',
  );
});

test('viewer: one curve for each V_DS leaves out 0 V, where gm/ID has no value, and its row folds', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-off-at-0.gmid');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  await chartMenu(p0);
  await p0.locator('select.fam').selectOption('vds');
  await closeChartMenu(p0);
  const row = p0.locator('[data-slots]');
  const chips = row.locator('.schip');
  const chip = (v: string) => chips.filter({ hasText: new RegExp(`^${v}$`) });
  // The chart opens on four of the voltages that have a curve, and says nothing about the points at 0 V.
  const opening = ['50\u00a0mV', '450\u00a0mV', '800\u00a0mV', '1.2\u00a0V'];
  await expect(chips).toHaveText(opening);
  await expect(p0.locator('canvas')).toHaveCount(1);
  await expect(p0.locator('.perr, .pwarn')).toHaveCount(0);
  await expect(foldButton(row)).toHaveText('+ VDS');

  // A value that is hidden in the closed row holds its place and its room, and comes back in its look.
  const last = await chip('1.2\u00a0V').boundingBox();
  await chip('450\u00a0mV').click();
  await chip('50\u00a0mV').click();
  await expect(chips).toHaveText(opening);
  expect(await chip('1.2\u00a0V').boundingBox()).toEqual(last);
  await chip('450\u00a0mV').click();
  await expect(chip('450\u00a0mV')).toHaveAttribute('data-slot', '1');
  await chip('50\u00a0mV').click();

  // Open, every value has a switch, and the one at 0 V says why it cannot be used.
  await foldButton(row).click();
  await expect(chips).toHaveCount(25);
  const zero = chip('0\u00a0V');
  await expect(zero).toHaveAttribute('aria-disabled', 'true');
  await expect(zero).toHaveAccessibleDescription('At VDS = 0\u00a0V, gm/ID has no value.');
  await expect(zero).toHaveAttribute('title', 'At VDS = 0\u00a0V, gm/ID has no value.');
  // A fifth value opens a second chart. The values that are off stand apart while the row is open.
  await chip('600\u00a0mV').click();
  await expect(p0.locator('canvas')).toHaveCount(2);
  await expect(row.locator('[data-chip-section]')).toHaveCount(3);
  await foldButton(row).click();
  await expect(row.locator('[data-chip-section]')).toHaveCount(2);
  await expect(chips).toHaveCount(5);
  // Hidden, the only value of the second chart keeps its place there.
  await chip('600\u00a0mV').click();
  await expect(p0.locator('canvas')).toHaveCount(1);
  await expect(row.locator('[data-chip-section="chart 2"] .schip')).toHaveText('600\u00a0mV');

  // On the color scale there are no switches, so a note says it.
  await chartMenu(p0);
  await p0.locator('.plegend button').click();
  await expect(p0.locator('[data-no-curve]')).toHaveText(
    '! At VDS = 0\u00a0V, gm/ID has no value.',
  );
});

test('viewer: a ticked table with no curve at the lengths that are on is named', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo-many-l.gmid', 'e2e/fixtures/demo-coarse.gmid']);
  await confirmImport(page);
  await selectTable(page, 'nmos_many');
  await overlayTable(page, 'nmos_demo');
  await page.keyboard.press('Escape');
  const p0 = page.locator('.grid .panel').first();
  const note = p0.locator('[data-overlay-undrawn]');
  // The demo device shares 1 µm and 2 µm with the four lengths the charts open on.
  await expect(p0.locator('[data-chart-key] > span')).toHaveCount(6);
  await expect(note).toHaveCount(0);
  for (const l of ['1\u00a0µm', '2\u00a0µm'])
    await page.locator('[data-lengths] .on', { hasText: l }).click();
  await expect(note).toHaveText('! nmos_demo has no curve at the L values that are on.');
});

/** The marks on a margin chart as they are drawn: the pattern, and its box in CSS pixels as left, top, right
 *  and bottom. */
const drawnMarks = async (
  chart: Locator,
): Promise<{ mark: string; box: [number, number, number, number] }[]> =>
  JSON.parse((await chart.getAttribute('data-spans')) ?? '[]');

test('margin chart: lines styled by check kind, and each part without a design is marked with its reason', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await loadTwinPair(page);
  const title = 'OTA over a wide input range';
  const ota = libraryFile('otas/five-transistor-ota', title, ({ design }) => {
    design.metadata = { sweeps: { CM_dc: { min: 0.45, max: 1.75 } } };
  });
  await loadSheetFile(page, ota);
  await addSheet(page, title);
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'CM_dc');
  // Check each design at the ends of the operating range too, so the range ends' curves join.
  await sp.locator('[data-sweep-range]').check();
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  const key = sp.locator('.skey');
  await expect(key).toContainText('worst margin at CM_dc\u00a0=\u00a01.35\u00a0V');

  // A check's line by its id; a range end's by the words of its curve.
  const item = (id: string) =>
    id.startsWith('worst margin')
      ? key.locator('.kitem', { hasText: id }).first()
      : key.locator(`.kitem[data-check="${id}"]`);
  const color = (id: string) => item(id).getAttribute('data-line-color');
  // Requirements take s1–s4 in the order the sheet lists them (the range ends' curves are
  // requirements too, after the authored ones); a fifth is ink.
  expect(await color('gain-spec')).toBe('var(--s1)');
  // The key names each check in the sheet's words, a block's by its own sheet's label, even where
  // the block is a reference to a library sheet; no line is named by its internal id.
  await expect(item('gain-spec')).toHaveText('gain · above 100\u00a0%');
  // The key groups its lines by kind and says how each kind is drawn, so the lines the chart does
  // not label at their ends are named too.
  await expect(key.locator('[data-key-zero]')).toContainText('on its limit');
  await expect(key.locator('[data-key-group="advisory"] .klabel')).toContainText('dashed');
  // The physical limits are one line, and one entry in the key, after the requirements and the
  // advisory checks: "physical limits (N)".
  await expect(key.locator('[data-key-group="physical"] .kitem')).toHaveCount(1);
  await expect(key.locator('[data-key-group="physical"] .kitem')).toHaveText(
    /^physical limits \(\d+\)/,
  );
  await expect(key.locator('[data-line-kind="physical"][data-check]')).toHaveCount(0);
  const groups = await key
    .locator('[data-key-group]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-key-group')));
  expect(groups).toEqual(['spec', 'advisory', 'physical']);
  for (const entry of await key.locator('.kitem[data-check]').all())
    expect(await entry.innerText(), 'a key entry named by its id').not.toContain(
      (await entry.getAttribute('data-check'))!,
    );
  expect(await color('gbw-spec')).toBe('var(--s2)');
  expect(await color('pm-spec')).toBe('var(--s3)');
  expect(await color('sr-spec')).toBe('var(--s4)');
  expect(await color('offset-spec')).toBe('var(--ink)');
  expect(await color('worst margin at CM_dc\u00a0=\u00a01\u00a0V')).toBe('var(--ink)');
  expect(await color('worst margin at CM_dc\u00a0=\u00a01.35\u00a0V')).toBe('var(--ink)');
  // Every advisory check is the same muted ink; the physical limits' line is ink.
  for (const id of ['noise-spec', 'input-sat-margin']) expect(await color(id)).toBe('var(--muted)');
  const limits = key.locator('[data-key-group="physical"] .kitem');
  await expect(limits).toHaveAttribute('data-line-color', 'var(--ink)');
  // The key draws each line's own width and dash: requirements 2 px in colour, advisory checks and
  // the limits 1.5 px.
  await expect(item('gain-spec').locator('i')).toHaveAttribute(
    'style',
    /border-top: 2px solid var\(--s1\)/,
  );
  await expect(item('noise-spec').locator('i')).toHaveAttribute(
    'style',
    /border-top: 1\.5px dashed var\(--muted\)/,
  );
  await expect(limits.locator('i')).toHaveAttribute(
    'style',
    /border-top: 1\.5px solid var\(--ink\)/,
  );

  // On the coarse demo pair, no V(tail) puts every transistor in its region at a low and at a high input, so
  // these parts are non-compliant. No line shows it, so dots mark them. Beside them the tool found no value,
  // which proves nothing, so these parts have the hatch.
  const chart = sp.locator('.pchart');
  await expect(chart).toHaveAttribute(
    'data-marks',
    /^dots 450m–\S+, hatch \S+, hatch \S+, dots \S+–1\.75$/,
  );
  await expect(sp.locator('[data-sweep-range-of="CM_dc"] [role="img"]')).toHaveAccessibleName(
    'input CM, none found, offset',
  );
  // The dots fill the part below the pass line, and the hatch the whole height.
  const boxes = await drawnMarks(chart);
  const heights = (mark: string) =>
    boxes.filter((m) => m.mark === mark).map(({ box }) => box[3] - box[1]);
  expect(Math.max(...heights('dots'))).toBeLessThan(0.6 * Math.min(...heights('hatch')));

  // Each marked part has a row in the order of the axis, or one for each reason.
  const rows = sp.locator('[data-marked-parts] [data-part]');
  const marks = await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-part')));
  expect(marks.filter((m, i) => m !== marks[i - 1])).toEqual(['dots', 'hatch', 'dots']);
  await expect(rows.first()).toContainText('non-compliant');
  await expect(rows.first()).toContainText(/450 to \S+\smV/);
  await expect(rows.first()).toContainText(/tail is out of saturation at every V\(tail\)/);
  const open = sp.locator('[data-part="hatch"]').first();
  await expect(open).toContainText('not calculated');
  await expect(open).toContainText('No value was found for V(tail).');
  // "why" opens the numbers at the value beside the nearest design, with the table that ends the search.
  await open.locator('[data-stop-why] summary').click();
  await expect(open).toContainText(/At 840\smV: VDS of in below 0\.3\sV, the start of its table\./);
  await expect(open).toContainText('there is no solution for V(tail).');

  // One named result plotted instead of the margins: a single requirement-style line in s1,
  // and the same parts marked.
  const plot = sp.locator('[data-plot]');
  const name = await plot.locator('option').nth(1).getAttribute('value');
  await plot.selectOption(name!);
  await expect(sp.locator('[data-plot-curve]')).toHaveAttribute('data-plot-curve', name!);
  await expect(key.locator('.kitem')).toHaveCount(1);
  await expect(key.locator('.kitem i')).toHaveAttribute('style', /2px solid var\(--s1\)/);
  await expect(chart).toHaveAttribute(
    'data-marks',
    /^dots 450m–\S+, hatch \S+, hatch \S+, dots \S+–1\.75$/,
  );
  // The dots then have the whole height, as the hatch has.
  await expect
    .poll(async () => new Set((await drawnMarks(chart)).map(({ box }) => box[3] - box[1])).size)
    .toBe(1);
  expect(errors).toEqual([]);
});

test('margin chart: a sweep the engine calculates throughout has no marked part', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.gmid');
  await confirmImport(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'gm_id');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await expect(sp.locator('[data-sweep-range-of] [data-range]')).toHaveText(/^[\d.]+ to [\d.]+$/);
  await expect(sp.locator('.pchart')).toHaveAttribute('data-marks', '');
  await expect(sp.locator('[data-marked-parts]')).toHaveCount(0);
});

test('margin chart: two parts whose rows start at the same value both show', async ({ page }) => {
  await page.goto('/');
  await loadTwinPair(page);
  const title = 'OTA from the last value that fails';
  const ota = libraryFile('otas/five-transistor-ota', title, ({ design }) => {
    design.metadata = { sweeps: { CM_dc: { min: 0.665, max: 1.2 } } };
  });
  await loadSheetFile(page, ota);
  await addSheet(page, title);
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'CM_dc');
  // Only the first value is non-compliant. The next one is not calculated, and its hatch starts at the first one.
  await expect(sp.locator('.pchart')).toHaveAttribute(
    'data-marks',
    /^dots 665m–665m, hatch 665m–\S+$/,
  );
  await expect(sp.locator('[data-marked-parts] [data-part]')).toHaveCount(2);
});

test('margin chart: a plotted result has a mark and a row for each gap, also where a line of the margins shows the miss', async ({
  page,
}) => {
  await page.goto('/');
  await loadTwinPair(page);
  const title = 'OTA with a lowest input';
  const ota = libraryFile('otas/five-transistor-ota', title, ({ sheet, design }) => {
    sheet.params!.push({ name: 'CM_least', owner: 'spec', unit: 'V' });
    sheet.checks!.push({
      id: 'cm-spec',
      label: 'lowest input CM',
      kind: 'critical',
      lhs: 'CM_dc',
      op: '>=',
      rhs: 'CM_least',
    });
    design.values!.CM_least = 0.7;
    design.metadata = { sweeps: { CM_dc: { min: 0.45, max: 1.1 } } };
  });
  await loadSheetFile(page, ota);
  await addSheet(page, title);
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'CM_dc');
  // The line of the new requirement is below 0 up to 0.7 V, so the part with the proof has no mark and no row.
  await expect(sp.locator('.pchart')).toHaveAttribute('data-marks', /^hatch \S+$/);
  await sp.locator('[data-plot]').selectOption('Av');
  // The plotted gain has no line that shows the miss. So the proof has dots, and the values without an answer join
  // the hatch beside them.
  await expect(sp.locator('.pchart')).toHaveAttribute(
    'data-marks',
    /^dots 450m–(\S+), hatch \1–\S+$/,
  );
  const rows = sp.locator('[data-marked-parts] [data-part]');
  await expect(rows.first()).toContainText(/non-compliant\s*450 to \S+\smV/);
  await expect(rows.first()).toContainText(
    'tail is out of saturation at every V(tail) that balances the currents of in, inr, ld and ldr.',
  );
  await expect(rows.last()).toContainText('not calculated');
  await expect(rows.last()).toContainText('No value was found for V(tail).');
  await expect(sp.locator('[data-sweep-caption]')).not.toContainText('gap');
});

/** A source follower with an ideal current source at its output, and a diode apart from it that has its own
 *  requirement. An input below the V_GS of M1 leaves the source less than 0 V, so no operating point exists. */
const follower = (sweeps: object, input: object = {}, more: object[] = []) => ({
  formatVersion: 3,
  title: 'follower',
  metadata: { sweeps },
  params: [
    { name: 'VDD', owner: 'spec', value: 1.2, unit: 'V' },
    { name: 'VG', label: 'input', owner: 'spec', value: 0.8, unit: 'V', ...input },
    { name: 'IB', owner: 'spec', value: 1e-5, unit: 'A' },
    { name: 'gm_id_M1', owner: 'choice', value: 12, unit: '1/V', range: { min: 5, max: 20 } },
    ...more,
  ],
  ports: ['vdd', 'g'],
  imposed: { vdd: 'VDD', g: 'VG' },
  transistors: [
    { name: 'M1', type: 'n', d: 'vdd', g: 'g', s: 'x', b: 'gnd', L: 5e-7, gm_id: 'gm_id_M1' },
    { name: 'M2', type: 'n', d: 'y', g: 'y', s: 'gnd', b: 'gnd', L: 5e-7, gm_id: 10 },
  ],
  elements: [
    { name: 'IB', kind: 'I', between: ['x', 'gnd'], value: 'IB' },
    { name: 'IB2', kind: 'I', between: ['vdd', 'y'], value: 'IB' },
  ],
  equations: [
    { name: 'gain', expr: 'M1.gm/(M1.gm + M1.gds)' },
    { name: 'own', expr: 'M2.gm/M2.gds' },
  ],
  checks: [
    { id: 'gain-spec', label: 'gain', kind: 'critical', lhs: 'gain', op: '>=', rhs: 0.8 },
    { id: 'own-spec', label: 'gain of M2', kind: 'critical', lhs: 'own', op: '>=', rhs: 20 },
  ],
});

test('margin chart: a proof at one value of the sweep has a mark that shows, and a line that goes on runs across it', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.gmid');
  await confirmImport(page);
  // V_GS of M1 is 567 mV, so of the 41 values from 0.56 V to 0.96 V only the first one has no operating point.
  await loadSheetFile(page, follower({ VG: { min: 0.56, max: 0.96 } }));
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'VG');
  const chart = sp.locator('.pchart');
  await expect(chart).toHaveAttribute('data-marks', 'cross 560m–560m');
  const [mark, ...others] = await drawnMarks(chart);
  expect(others).toEqual([]);
  expect(mark.mark).toBe('cross');
  expect(mark.box[2] - mark.box[0]).toBe(6);
  const row = sp.locator('[data-part="cross"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('no operating point');
  await expect(row).toContainText(/560\smV/);
  await expect(row).toContainText(
    'No V(x) gives M1 the VGS that it needs with at least 0 V across IB.',
  );
  await row.locator('summary').click();
  await expect(row).toContainText(/VGS of M1 560\smV\s\/\s567\smV/);

  // M2 has its own bias, so its requirement has a margin there too, and its line starts at the first value.
  await expect(sp.locator('.kitem[data-check="own-spec"]')).toBeVisible();
  const colored = await chart.locator('canvas').evaluate((c: HTMLCanvasElement, x) => {
    const probe = document.createElement('i');
    probe.style.color = 'var(--s2)';
    document.body.append(probe);
    const want = getComputedStyle(probe).color.match(/\d+/g)!.slice(0, 3).map(Number);
    probe.remove();
    const scale = c.width / c.clientWidth;
    const { data } = c.getContext('2d')!.getImageData(Math.round(x * scale), 0, 1, c.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4)
      if (want.every((v, k) => Math.abs(data[i + k] - v) < 12)) n++;
    return n;
  }, mark.box[0] + 4);
  expect(colored).toBeGreaterThan(0);
});

test('margin chart: a design that fails only at a corner has dots, and its row names the corner', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.gmid');
  await confirmImport(page);
  await loadSheetFile(
    page,
    follower({}, { value: 1.1, operatingRange: { min: 'VG_lo', max: 'VG_hi' } }, [
      { name: 'VG_lo', owner: 'spec', value: 0.6, unit: 'V' },
      { name: 'VG_hi', owner: 'spec', value: 1.2, unit: 'V' },
    ]),
  );
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'M1.gm_id');
  await sp.locator('[data-sweep-range]').check();
  await expect(sp.locator('.pchart')).toHaveAttribute('data-marks', /^dots 5–\S+$/);
  const row = sp.locator('[data-marked-parts] [data-part]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('non-compliant');
  await expect(row).toContainText(/No operating point at VG\s=\s600\smV\./);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`viewer colormap (${scheme}): both ends of a many-valued family hold 3:1 against the ground`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.gmid');
    await confirmImport(page);
    const p0 = page.locator('.grid .panel').first();
    // vds holds 19 values: too many for series, so the panel colours them by the colormap.
    await chartMenu(p0);
    await p0.locator('select.fam').selectOption('vds');
    await p0.locator('.plegend button').click();
    const strip = p0.locator('.cstrip');
    await expect(strip).toBeVisible();
    const { ends, bg } = await strip.evaluate((el) => {
      const g = getComputedStyle(el).backgroundImage;
      const cols = [...g.matchAll(/rgb\(\d+, \d+, \d+\)/g)].map((m) => m[0]);
      return {
        ends: [cols[0], cols[cols.length - 1]],
        bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
      };
    });
    const rgb = (c: string): number[] =>
      c.startsWith('#')
        ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
        : (c.match(/\d+/g) ?? []).slice(0, 3).map(Number);
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: number[], b: number[]) =>
      (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    expect(ends).toHaveLength(2);
    for (const end of ends) expect(ratio(rgb(end), rgb(bg))).toBeGreaterThanOrEqual(3);
  });
}

test('viewer: a value switch names the chart it is drawn in, or would open', async ({ page }) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-few-steps.gmid');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  await chartMenu(p0);
  await p0.locator('select.fam').selectOption('vds');
  await closeChartMenu(p0);
  const chips = p0.locator('[data-slots] .schip');
  await expect(p0.locator('[data-slots] .on').first()).toHaveAttribute('title', /drawn in chart 1/);
  // With four on, a fifth would open the second chart.
  const off = p0.locator('[data-slots] .schip:not(.on)').first();
  await expect(off).toHaveAttribute('title', /click to draw it in chart 2/);
  const label = (await off.textContent())!.trim();
  await off.click();
  const fifth = chips.filter({ hasText: label });
  await expect(fifth).toHaveAttribute('title', /drawn in chart 2/);
  await expect(p0.locator('canvas')).toHaveCount(2);
  // With the values of the first chart all off, the one chart shown is chart 1.
  for (const k of [0, 1, 2, 3]) await p0.locator(`[data-slots] .schip[data-slot="${k}"]`).click();
  await expect(p0.locator('canvas')).toHaveCount(1);
  await expect(fifth).toHaveAttribute('title', /drawn in chart 1/);
});

test('viewer: the png export carries a header band, the axis titles and the charts together', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-six-l.gmid');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  // Every length on: one of the transistor and five others, in two charts.
  for (const l of ['250\u00a0nm', '500\u00a0nm'])
    await lengthSwitches(page).filter({ hasText: l }).click();
  await expect(p0.locator('canvas')).toHaveCount(2);
  await chartMenu(p0);
  const charts = (await p0.locator('.charts').boundingBox())!;
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    p0.locator('button.png').click(),
  ]);
  const path = await download.path();
  const { readFileSync } = await import('node:fs');
  const png = readFileSync(path!);
  // PNG header: width and height, big-endian, at bytes 16 and 20.
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);
  const dpr = await page.evaluate(() => devicePixelRatio);
  // Wider than the charts by the y-title margin, taller by the header and x-title bands.
  expect(w / dpr).toBeGreaterThan(charts.width + 15);
  expect(h / dpr).toBeGreaterThan(charts.height + 40);
});

test('margin chart: the physical limits are one line, the tightest of them, with one key entry', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.gmid', 'e2e/fixtures/pmos-twin.gmid']);
  await confirmImport(page);
  await addSheet(page, '5T OTA');
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'I_tail');
  const key = sp.locator('.skey');
  const entry = key.locator('[data-key-group="physical"] .kitem');
  await expect(entry).toBeVisible();
  // One entry for every physical limit, and one line drawn for them.
  await expect(entry).toHaveCount(1);
  const n = Number(await entry.getAttribute('data-limits'));
  expect(n).toBeGreaterThan(2);
  await expect(entry).toContainText(`physical limits (${n})`);
  const chart = sp.locator('.pchart');
  await expect(chart).toHaveAttribute('data-strips', /physical limits/);
  const strips = JSON.parse((await chart.getAttribute('data-strips')) ?? '{}') as {
    lines: { name: string }[];
  };
  expect(strips.lines.filter((l) => l.name === 'physical limits')).toHaveLength(1);
  // Slew rate runs well past 100 % against the tail current: its values in the strip are drawn at
  // heights as different as the values, never clamped to one.
  const slewLine = (strips.lines as { name: string; beyond: number; ties: number }[]).find(
    (l) => l.name === 'slew rate',
  )!;
  expect(slewLine.beyond).toBeGreaterThan(1);
  expect(slewLine.ties).toBe(0);
  // The envelope is drawn first, under the advisory checks, and the requirements last.
  const requirements = ['gain', 'GBW', 'phase margin', 'slew rate', 'offset'];
  const kinds = strips.lines.map((l) =>
    l.name === 'physical limits' ? 0 : requirements.includes(l.name) ? 2 : 1,
  );
  expect(kinds).toEqual([...kinds].sort((a, b) => a - b));
  // Hovering the entry draws every limit faintly and names the binding one with its value.
  await expect(chart).toHaveAttribute('data-limits', '');
  await entry.hover();
  await expect(chart).toHaveAttribute('data-limits', /"binding"/);
  const shown = JSON.parse((await chart.getAttribute('data-limits'))!) as {
    shown: number;
    binding: string;
    value: number;
  };
  expect(shown.shown).toBe(n);
  expect((await entry.getAttribute('title'))!.split(', ')).toContain(shown.binding);
  expect(Number.isFinite(shown.value)).toBe(true);
  const tip = chart.locator('.u-limits-tip');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText(shown.binding);
  await page.mouse.move(0, 0);
  await expect(chart).toHaveAttribute('data-limits', '');
  await expect(tip).toBeHidden();

  // Every drawn line is named where it leaves the plot: each label within a few pixels of its
  // line's exit, or joined to it by a leader, and no label inside the plot crossed by a line.
  // Slew rate leaves through the top, and is named there.
  await expect(sp.locator('.pchart')).toHaveAttribute('data-end-labels', /slew rate/);
  const placed = JSON.parse(
    (await sp.locator('.pchart').getAttribute('data-end-labels')) ?? '[]',
  ) as EndLabel[];
  shortInside(placed);
  onceInChart(placed);
  expect(placed.length).toBeGreaterThanOrEqual(8);
  for (const p of placed.filter((p) => p.clear !== undefined))
    expect(p.clear, `${p.name} clears every line`).toBe(true);
  for (const p of placed)
    expect(
      p.leader || p.ticked || Math.abs(p.labelY - p.exitY) <= 8,
      `${p.name} sits at its exit`,
    ).toBe(true);
  // Slew rate runs on past 100 % into the strip above, and its name says so.
  const slew = placed.find((p) => p.name.startsWith('slew rate'))!;
  // Wherever slew rate is named, inside the plot or in the gutter (which the fonts decide), its clip
  // is said with it: folded into the name inside the plot, or on the row under it in the gutter.
  expect(slew.clip).toBe('above 100\u00a0%');
  if (slew.box) expect(slew.name).toBe('slew rate, above 100\u00a0%');
  else expect(slew.noteY, 'slew rate says its clip under its name').toBeDefined();
  // A clip is on its own row under its name, as in the gutter: every label inside the plot that
  // clips takes two rows.
  for (const p of placed.filter((p) => p.box && p.clip))
    expect(p.box![3] - p.box![1], `${p.name} takes two rows`).toBeGreaterThan(20);
  // Noise and offset come up from below −100 % and end at the right edge: each is named once, at
  // its end in the gutter, its clip on the row under its name.
  for (const n of ['noise', 'offset']) {
    const at = placed.filter((p) => p.name.split(',')[0] === n);
    expect(at, n).toHaveLength(1);
    expect(at[0].box, `${n} is named in the gutter`).toBeUndefined();
    expect(at[0].clip).toBe('below −100\u00a0%');
    expect(at[0].noteY).toBeDefined();
  }
  // A gutter label keeps its bare name, and its clip is said on the row under it.
  const gutterClipped = placed.filter((p) => p.clip && !p.name.endsWith(p.clip));
  expect(gutterClipped.length).toBeGreaterThan(0);
  for (const p of gutterClipped)
    expect(
      Math.abs(p.noteY! - p.labelY - 13),
      `${p.name}'s clip sits under its name`,
    ).toBeLessThanOrEqual(1);
});

test('margin chart: a narrow plot still carries two or more x ticks', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.gmid', 'e2e/fixtures/pmos-twin.gmid']);
  await confirmImport(page);
  await addSheet(page, '5T OTA');
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'I_tail');
  // The tail-current sweep is drawn: its key is up.
  await expect(sp.locator('.skey .kitem').first()).toBeVisible();
  const chart = sp.locator('.pchart');
  await expect(chart).toHaveAttribute('data-x-ticks', /^\d+$/);
  expect(Number(await chart.getAttribute('data-x-ticks'))).toBeGreaterThanOrEqual(2);
  // Narrow, the chart keeps its labels, with room to spare for a wider font than this machine's:
  // the names could be set a quarter wider and the plot would still keep its least width.
  await expect(chart).toHaveAttribute('data-end-labels', /slew rate/);
  const spare = Number(await chart.getAttribute('data-gutter-spare'));
  const names = Number(await chart.getAttribute('data-gutter-names'));
  expect(spare).toBeGreaterThanOrEqual(0.25 * names);
  const placed = JSON.parse((await chart.getAttribute('data-end-labels')) ?? '[]') as EndLabel[];
  shortInside(placed);
  onceInChart(placed);
  for (const p of placed.filter((p) => p.clear !== undefined))
    expect(p.clear, `${p.name} clears every line`).toBe(true);
  // No leader runs along a value inside the plot, where it would read as a line: a leader may
  // cross the plot only as a short diagonal from where its line leaves, so no part of one that
  // lies wholly inside the plot is longer than 40 px.
  const [pl, pt, pr, pb] = JSON.parse(
    (await chart.getAttribute('data-plot-box')) ?? '[]',
  ) as number[];
  const within = (x: number, y: number): boolean => x >= pl && x <= pr && y > pt + 2 && y < pb - 2;
  const routed = placed.filter((p) => p.route);
  expect(routed.length).toBeGreaterThan(0);
  for (const r of routed) {
    const ps = r.route!;
    for (let k = 0; k + 3 < ps.length; k += 2)
      if (within(ps[k], ps[k + 1]) && within(ps[k + 2], ps[k + 3]))
        expect(
          Math.hypot(ps[k + 2] - ps[k], ps[k + 3] - ps[k + 1]),
          `${r.name}'s leader runs inside the plot`,
        ).toBeLessThanOrEqual(40);
  }
  // No leader to the gutter crosses a label inside the plot.
  for (const r of routed)
    for (const p of placed.filter((p) => p.box)) {
      const [x0, y0, x1, y1] = p.box!;
      const ps = r.route!;
      for (let k = 0; k + 3 < ps.length; k += 2)
        expect(
          segmentHitsBox(ps[k], ps[k + 1], ps[k + 2], ps[k + 3], { x0, y0, x1, y1 }),
          `${r.name}'s leader crosses ${p.name}`,
        ).toBe(false);
    }
  // Narrow, the plot keeps its least height.
  const [, top, , bottom] = JSON.parse((await chart.getAttribute('data-plot-box'))!) as number[];
  expect(bottom - top).toBeGreaterThanOrEqual(319);
});

test('chart: an axis whose unit is a pure number reads plain numbers, never a prefix', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const p0 = page.locator('.grid .panel').first();
  // gmb/gm is a ratio of like quantities: its ticks read 0.1, 0.2, as its value reads everywhere.
  await pickQuantity(p0.locator('.qpick').first(), 'gmb_gm');
  const chart = p0.locator('.pchart').first();
  await expect(chart).toHaveAttribute('data-y-ticks', /\d/);
  const ticks = JSON.parse((await chart.getAttribute('data-y-ticks')) ?? '[]') as string[];
  expect(ticks.length).toBeGreaterThan(1);
  for (const t of ticks) expect(t).toMatch(/^−?(\d+(\.\d+)?|\d(\.\d+)?e−?\d+)$/);
  expect(ticks.some((t) => t.startsWith('0.'))).toBe(true);
});

test('chart: a custom expression, its unit undeclared, reads plain ticks as its readout does', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const p0 = page.locator('.grid .panel').first();
  await pickQuantity(p0.locator('.qpick').first(), '__custom__');
  await typeExpression(expressionField(p0, 'Y'), 'gmb/gm');
  const chart = p0.locator('.pchart').first();
  await expect(chart).toHaveAttribute('data-y-ticks', /\d/);
  const ticks = JSON.parse((await chart.getAttribute('data-y-ticks')) ?? '[]') as string[];
  expect(ticks.length).toBeGreaterThan(1);
  for (const t of ticks) expect(t).toMatch(/^−?(\d+(\.\d+)?|\d(\.\d+)?e−?\d+)$/);
});

interface Limit {
  readonly n: string;
  readonly kind: 'critical' | 'advisory';
  readonly label: string;
  /** The value that the requirement asks for at least. */
  readonly g: number;
}
const requirements = (checks: readonly Limit[], lhs: string) =>
  checks.map(({ n, kind, label, g }) => ({
    ...{ id: `chk_${n}`, label, kind },
    ...{ lhs, op: '>=', rhs: g },
  }));

/** A sheet of one transistor whose requirements all read its gm against the current Ib. */
function gmSheet(title: string, checks: readonly Limit[]) {
  return {
    formatVersion: 3,
    title,
    params: [
      { name: 'Ib', owner: 'choice', value: 1e-5, unit: 'A', range: { min: 2e-6, max: 5e-5 } },
    ],
    imposed: { out: 0.9, in: 'find' },
    transistors: [
      {
        ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        // No region requirement, so the chart draws the checks below and no other.
        ...{ L: 5e-7, id: 'Ib', gm_id: 12, region: 'none' },
      },
    ],
    checks: requirements(checks, 'M1.gm'),
  };
}

/** Two transistors, one above the other, whose requirements all read the voltage of the node between
 *  them. The lower one leaves saturation at a low voltage there, and the upper one at a high voltage. */
const stackSheet = (title: string, checks: readonly Limit[]) => ({
  formatVersion: 3,
  title,
  params: [
    { name: 'V_x', owner: 'choice', value: 0.4, unit: 'V', range: { min: 0.05, max: 0.85 } },
  ],
  imposed: { out: 0.9, in: 'find', casc: 'find' },
  required: { 'V(x)': 'V_x' },
  transistors: [
    {
      ...{ name: 'M1', type: 'n', d: 'x', g: 'in', s: 'gnd', b: 'gnd' },
      ...{ L: 5e-7, id: 1e-5, gm_id: 12 },
    },
    { ...{ name: 'M2', type: 'n', d: 'out', g: 'casc', s: 'x', b: 'gnd' }, L: 5e-7, gm_id: 12 },
  ],
  checks: requirements(checks, 'V(x)'),
});

type Strips = {
  cuts: number[];
  px: number;
  lines: { name: string; beyond: number; flat: number; ties: number; crossings: number }[];
};

test('margin chart: a line past 100 % runs on in its strip, never along the cut, and is named once with its clip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto('/');
  await loadDemo(page);
  // Eight checks on gm against the current, each crossing 100 % in turn near the left.
  const kinds = [
    ...(['critical', 'advisory', 'advisory', 'critical'] as const),
    ...(['advisory', 'critical', 'advisory', 'critical'] as const),
  ];
  const checks = kinds.map((kind, k) => ({
    n: String.fromCharCode(97 + k),
    kind,
    label: `${kind === 'critical' ? 'req' : 'adv'} ${String.fromCharCode(65 + k)}`,
    g: (30 + (60 / 8) * k) * 1e-6,
  }));
  await loadSheetFile(page, gmSheet('Margin full', checks));
  await addSheet(page, 'Margin full');
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'Ib');
  const chart = sp.locator('.pchart');
  await expect(chart).toHaveAttribute('data-strips', /req A/);
  const strips = JSON.parse((await chart.getAttribute('data-strips'))!) as Strips;
  // Each line crosses the cut and runs on inside its strip: past it, never flat along it.
  expect(strips.px).toBe(20);
  expect(strips.lines).toHaveLength(checks.length);
  for (const l of strips.lines) {
    expect(l.beyond, `${l.name} runs past the cut`).toBeGreaterThan(0);
    expect(l.flat, `${l.name} runs flat along the cut`).toBe(0);
    // Values past the cut that differ are drawn at different heights in the strip: not clamped.
    expect(l.ties, `${l.name} is clamped in its strip`).toBe(0);
  }
  // The strip lies inside the plot, 20 px beyond the cut, set apart from the linear range.
  const [, top, , bottom] = JSON.parse((await chart.getAttribute('data-plot-box'))!) as number[];
  expect(Math.abs(strips.cuts[0] - top - 20)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(bottom - strips.cuts[1] - 20)).toBeLessThanOrEqual(1.5);
  // The y axis is ticked only across the linear range: from −100 to 100.
  const ticks = JSON.parse((await chart.getAttribute('data-y-ticks'))!) as string[];
  expect(ticks[0]).toBe('−100');
  expect(ticks[ticks.length - 1]).toBe('100');
  // Wherever the names go (inside, in the gutter or to the key), each line is named once, and
  // says its clip.
  const placed = JSON.parse((await chart.getAttribute('data-end-labels')) || '[]') as EndLabel[];
  if (placed.length) {
    onceInChart(placed);
    shortInside(placed);
    for (const p of placed) expect(p.clip, `${p.name} says its clip`).toBe('above 100\u00a0%');
  }
  for (const item of await sp.locator('.skey .kitem[data-check^="chk_"]').all())
    expect(await item.innerText()).toContain('above 100');
});

test('margin chart: a line wholly past the cut is drawn in its strip with its bound; the limits are one envelope, dotted below 0', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto('/');
  await loadDemo(page);
  // V(x) runs from 50 mV to 850 mV: "far" passes by at least 400 % throughout, and "rising" crosses
  // 100 % on the way up. The lower transistor gives the limit at a low V(x), the upper one at a high.
  await loadSheetFile(
    page,
    stackSheet('Margin strips', [
      { n: 'a', kind: 'critical', label: 'far', g: 0.01 },
      { n: 'b', kind: 'critical', label: 'rising', g: 0.2 },
      { n: 'c', kind: 'advisory', label: 'adv', g: 0.1 },
    ]),
  );
  await addSheet(page, 'Margin strips');
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'V_x');
  const chart = sp.locator('.pchart');
  await expect(chart).toHaveAttribute('data-bounds', /far/);
  // "far" lies wholly in the strip above, at full weight, with its smallest margin printed.
  const strips = JSON.parse((await chart.getAttribute('data-strips'))!) as Strips;
  const far = strips.lines.find((l) => l.name === 'far')!;
  expect(far.flat).toBe(0);
  const bounds = JSON.parse((await chart.getAttribute('data-bounds'))!) as {
    name: string;
    text: string;
    box: number[];
  }[];
  expect(bounds).toHaveLength(1);
  expect(bounds[0].name).toBe('far');
  expect(bounds[0].text).toMatch(/^≥\u00a0\+\d{3}\u00a0%$/);
  const [left, top, right, bottom] = JSON.parse(
    (await chart.getAttribute('data-plot-box'))!,
  ) as number[];
  const [x0, y0, x1, y1] = bounds[0].box;
  expect(x0 >= left - 1 && x1 <= right + 1 && y0 >= top - 1 && y1 <= bottom + 1).toBe(true);
  // Its key entry still says where it lies.
  await expect(sp.locator('.skey .kitem[data-check="chk_a"]')).toContainText('above 100');
  // The plot is a third of its width high, between 320 and 480 px.
  expect(
    Math.abs(bottom - top - Math.min(480, Math.max(320, (right - left) / 3))),
  ).toBeLessThanOrEqual(2);
  // The two limits are one envelope: one key entry, one line, ticked where the binding one changes,
  // each segment named once.
  await expect(sp.locator('.skey [data-key-group="physical"] .kitem')).toHaveText(
    /^physical limits \(2\)/,
  );
  expect(strips.lines.map((l) => l.name)).toEqual(['physical limits', 'adv', 'far', 'rising']);
  await expect(chart).toHaveAttribute('data-segment-ticks', '1');
  // The lower transistor binds below 0 at a low V(x): the band down to 0 is dotted there.
  expect(Number(await chart.getAttribute('data-below'))).toBeGreaterThan(0);
  const segs = JSON.parse((await chart.getAttribute('data-envelope')) || '[]') as {
    name: string;
    where: string;
  }[];
  const ends = JSON.parse((await chart.getAttribute('data-end-labels')) || '[]') as EndLabel[];
  if (ends.length) {
    // The first segment is named by its start, the last at the line's end.
    expect(segs.map((s) => s.name)).toEqual(['saturation of M1']);
    expect(ends.map((e) => e.name)).toContain('saturation of M2');
    onceInChart(ends);
    shortInside(ends);
  }
  // Hovering the envelope itself draws the limits and names the binding one.
  const plot = sp.locator('.pchart .u-over');
  await plot.scrollIntoViewIfNeeded();
  const ob = (await plot.boundingBox())!;
  await expect(chart).toHaveAttribute('data-limits', '');
  // Find the envelope under the pointer along its first tenth, where the lower transistor binds.
  let found = false;
  for (let y = 0; y < ob.height && !found; y += 3) {
    await page.mouse.move(ob.x + ob.width * 0.05, ob.y + y);
    found = /"binding":"saturation of M1"/.test((await chart.getAttribute('data-limits')) ?? '');
  }
  expect(found, 'hovering the envelope names its binding limit').toBe(true);
  await expect(chart.locator('.u-limits-tip')).toContainText('saturation of M1');
});

test('margin chart: where the names fall back to the key, the key says each clip and the ticks stay', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto('/');
  await loadDemo(page);
  // Fourteen checks that cross 100 % in turn: more names, each with its clip under it, than the
  // gutter holds beside the plot, so they fall back to the key, all of them.
  const kinds = [
    'critical',
    'advisory',
    'critical',
    'advisory',
    'critical',
    'advisory',
    'critical',
    'advisory',
    'critical',
    'advisory',
    'critical',
    'advisory',
    'critical',
    'advisory',
  ] as const;
  const checks = kinds.map((kind, k) => ({
    n: String.fromCharCode(97 + k),
    kind,
    label: `check ${String.fromCharCode(65 + k)}`,
    g: (30 + 6 * k) * 1e-6,
  }));
  await loadSheetFile(page, gmSheet('Margin crowded', checks));
  await addSheet(page, 'Margin crowded');
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'Ib');
  const chart = sp.locator('.pchart');
  // The names fall back to the key, and each clip is still marked where it happens.
  await expect(chart).toHaveAttribute('data-clip-ticks', /^[1-9]\d*$/);
  await expect(chart).toHaveAttribute('data-end-labels', '');
  // One tick wherever a line crosses the cut into its strip or back.
  const strips = JSON.parse((await chart.getAttribute('data-strips'))!) as Strips;
  const crossings = strips.lines.reduce((n, l) => n + l.crossings, 0);
  expect(crossings).toBeGreaterThan(0);
  expect(Number(await chart.getAttribute('data-clip-ticks'))).toBe(crossings);
  // Every check's key entry says its clip.
  const items = sp.locator('.skey .kitem[data-check^="chk_"]');
  await expect(items).toHaveCount(checks.length);
  // One space before the dot, one after: "check A · above 100 %".
  for (const item of await items.all())
    expect((await item.innerText()).replace(/\u00a0/g, ' ')).toMatch(/^check [A-N] · above 100 %$/);
});
