import { test, expect, type Locator, type Page } from '@playwright/test';
import { requirement, typeValue, valueField } from './circuit';
import {
  addSheet,
  drawMap,
  libraryFile,
  loadDemo,
  loadDemoPair,
  open,
  pickSweep,
  reloadDemo,
  sheetTab,
} from './helpers';

// The map of two choices in the Sweep tab: the part where every critical requirement passes, the
// requirement at each edge of it, and the designs that it names.

const SCREENS = 'e2e/__screens__';

async function panelOf(page: Page): Promise<Locator> {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  return page.locator('.grid .panel').last();
}
const design = (map: Locator, kind: string): Locator => map.locator(`[data-map-design="${kind}"]`);

/** A place of the plot, from its left and top edge as parts of its size. */
async function at(map: Locator, x: number, y: number) {
  const box = (await map.locator('[data-map-plot]').boundingBox())!;
  return { position: { x: x * box.width, y: y * box.height } };
}

test('the map names the requirement at each edge, and three designs', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const sp = await panelOf(page);

  // One choice gives the margin chart. A second one gives its place to the map, which waits for you.
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'gm_id');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await sp.locator('.swsel2 select').selectOption('L');
  await expect(sp.locator('.pchart')).toHaveCount(0);
  await expect(sp.locator('[data-draw-map]')).toHaveText('Draw map');
  await expect(sp.locator('[data-map-plot]')).toHaveCount(0);

  const map = await drawMap(sp, 'gm_id', 'L');
  await expect(map.locator('[data-map-clear]')).toHaveCount(1);
  await expect(map.locator('[data-map-open]')).toHaveCount(0);
  await expect(map.locator('[data-axis-title="y"]')).toHaveText('length, µm');
  await expect(map.locator('[data-axis-title="x"]')).toHaveText('gm/ID');
  await expect(map.locator('[data-map-label="headroom"]')).toHaveText('Headroom below 200\u00a0mV');
  // The clear part has a name for a reader who does not see it.
  await expect(map.locator('[data-map-plot]')).toHaveAccessibleName(
    /^gm\/ID [\d.]+ to [\d.]+, length 180\u00a0nm to 2\u00a0µm, limited by .*headroom/,
  );

  // The design on the sheet misses its headroom, so that stands in the place of its room.
  await expect(design(map, 'yours')).toContainText('500\u00a0nm');
  await expect(design(map, 'yours')).toContainText('✗\u00a0headroom');
  await expect(design(map, 'best')).toContainText('smallest current × area');
  await expect(design(map, 'best')).toContainText('180\u00a0nm');
  await expect(design(map, 'roomiest')).toContainText(/±\d+\u00a0%/);
  await sp.screenshot({ path: `${SCREENS}/choice-map.png` });

  // The number that the goal makes small opens a list of what it multiplies.
  await design(map, 'best').locator('[data-number]').click();
  const list = page.getByRole('group', {
    name: 'how current × area, smallest current × area was calculated',
  });
  await expect(list).toContainText(/supply current\s*[\d.]+\u00a0µA\s*gate area\s*[\d.]+\u00a0µm²/);
  await page.keyboard.press('Escape');

  // The two choices stay after a reload, and the map is drawn again when you ask for it.
  await reloadDemo(page);
  const again = page.locator('.grid .panel').last();
  await sheetTab(again, 'sweep');
  await expect(again.locator('.swsel2 select')).toHaveValue('L');
  await expect(again.locator('[data-draw-map]')).toHaveText('Draw map');
  expect(errors).toEqual([]);
});

test('a click on a place writes its two values, and undo takes them back', async ({ page }) => {
  const sp = await panelOf(page);
  const map = await drawMap(sp, 'gm_id', 'L');
  const [gm, len] = [valueField(sp, 'gm/ID of M1'), valueField(sp, 'L of M1')];
  const before = [await gm.inputValue(), await len.inputValue()];
  const plot = map.locator('[data-map-plot]');
  const tip = map.locator('[data-map-tip="place"]');

  // Under the pointer are the two values, and then the design that they give.
  await plot.hover(await at(map, 0.15, 0.4));
  await expect(tip).toContainText(/^gm\/ID [\d.]+ length [\d.]+\u00a0(nm|µm)/);
  await expect(tip.locator('.outcome')).toHaveText(/^\S.* · [\d.]+\u00a0µm²$/);

  await plot.click(await at(map, 0.15, 0.4));
  const set = sp.locator('[data-map-set]');
  await expect(set).toContainText(
    /^\s*Set from the map: gm\/ID\u00a0=\u00a0[\d.]+, length\u00a0=\u00a0/,
  );
  await expect(gm).not.toHaveValue(before[0]);
  await expect(len).not.toHaveValue(before[1]);
  // The map holds for each value of its two choices, so it stays. The design now passes.
  await expect(map.locator('[data-map-clear]')).toHaveCount(1);
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'compliant');
  await expect(design(map, 'yours')).toContainText(/±\d+\u00a0%/);

  await set.getByRole('button', { name: 'undo' }).click();
  await expect(gm).toHaveValue(before[0]);
  await expect(len).toHaveValue(before[1]);
  await expect(set).toHaveCount(0);

  // `use` writes a design of the table in the same way.
  await design(map, 'roomiest').getByRole('button', { name: /^use/ }).click();
  await expect(set).toBeVisible();
  await expect(design(map, 'yours')).toContainText(
    await design(map, 'roomiest').locator('td').nth(0).innerText(),
  );

  // An edit of another value clears the map, because it belongs to the sheet as it was.
  await sheetTab(sp, 'design');
  await typeValue(sp, 'CL', '3p');
  await sheetTab(sp, 'sweep');
  await expect(sp.locator('[data-draw-map]')).toHaveText('Draw map');
  await expect(sp.locator('[data-map-plot]')).toHaveCount(0);
});

test('a click is written when the pointer moves on before its place is calculated', async ({
  page,
}) => {
  // The worker gets the calculation of a place 1 s later, as if the circuit were a large one.
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: unknown, ...rest: never[]) {
      const isPlace = (msg as { job?: { kind: string } }).job?.kind === 'place';
      setTimeout(() => post.call(this, msg, ...rest), isPlace ? 1000 : 0);
    } as typeof Worker.prototype.postMessage;
  });
  const sp = await panelOf(page);
  const map = await drawMap(sp, 'gm_id', 'L');
  const plot = map.locator('[data-map-plot]');
  const tip = map.locator('[data-map-tip="place"]');

  await plot.hover(await at(map, 0.15, 0.4));
  const clicked = await tip.locator('b').allInnerTexts();
  await plot.click(await at(map, 0.15, 0.4));
  await plot.hover(await at(map, 0.6, 0.6));
  await expect(tip.locator('b')).not.toHaveText(clicked);
  const set = sp.locator('[data-map-set]');
  await expect(set).toBeVisible();
  await expect(set).toContainText(`length\u00a0=\u00a0${clicked[1]}`);
  // The two pointer positions can differ by a part of a pixel.
  const gmId = Number(await valueField(sp, 'gm/ID of M1').inputValue());
  expect(Math.abs(gmId - Number(clicked[0]))).toBeLessThan(0.1);
});

/** The 5T OTA at an offset target that one requirement of the two lengths can meet. */
async function otaMap(page: Page, across: string, up: string, L_ld?: string) {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = page.locator('.grid .panel').last();
  await typeValue(sp, 'offset', '30m');
  if (L_ld) await typeValue(sp, 'L of ldr', L_ld);
  return { sp, map: await drawMap(sp, across, up) };
}
const LENGTHS = ['180\u00a0nm', '500\u00a0nm', '1\u00a0µm', '2\u00a0µm'];

test('a map of two lengths has a dot at each crossing that passes, and writes only lengths of the table', async ({
  page,
}) => {
  const { sp, map } = await otaMap(page, 'L_in', 'L_ld');
  await expect(map.locator('[data-map-clear]')).toHaveCount(1);
  await expect(map.locator('[data-map-key="stored"]')).toHaveText('at lengths in the table');
  await expect(map.locator('[data-map-line]')).toHaveCount(0);
  await expect(map.locator('[data-tick="x"]')).toHaveText(['0.18', '0.5', '1', '2']);

  // The arrow keys go from length to length, so four steps on each side reach every crossing.
  const plot = map.locator('[data-map-plot]');
  const tip = map.locator('[data-map-tip="place"]');
  await plot.focus();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowDown');
  }
  let passing = 0;
  for (const [i, across] of LENGTHS.entries()) {
    for (const up of i % 2 ? LENGTHS.toReversed() : LENGTHS) {
      await expect(tip.locator('b')).toHaveText([across, up]);
      if (!(await tip.locator('.outcome').innerText()).includes('\u2212')) passing++;
      if (up !== (i % 2 ? LENGTHS[0] : LENGTHS[3]))
        await page.keyboard.press(i % 2 ? 'ArrowDown' : 'ArrowUp');
    }
    await page.keyboard.press('ArrowRight');
  }
  expect(passing).toBeGreaterThan(2);
  expect(passing).toBeLessThan(16);
  await expect(map.locator('[data-map-dot]')).toHaveCount(passing);
  await sp.screenshot({ path: `${SCREENS}/choice-map-lengths.png` });

  // A click between two lengths writes the nearest one.
  await plot.click(await at(map, 0.85, 0.35));
  await expect(sp.locator('[data-map-set]')).toContainText(
    'L of in\u00a0=\u00a01\u00a0µm, L of ld\u00a0=\u00a01\u00a0µm',
  );
});

test('a typed length between two of the table has its place on the map, and no dot', async ({
  page,
}) => {
  const { map } = await otaMap(page, 'L_in', 'L_ld', '700n');
  const yours = map.locator('[data-map-mark="yours"]');
  await expect(yours).toHaveCount(1);
  await expect(design(map, 'yours')).toContainText('700\u00a0nm');
  await expect(map.locator('[data-map-estimated]')).toHaveText(
    '700\u00a0nm is not in the table, so your design is estimated.',
  );
  // The other two designs have lengths of the table.
  for (const kind of ['best', 'roomiest'])
    for (const k of [0, 1])
      expect(LENGTHS).toContain(await design(map, kind).locator('td').nth(k).innerText());
  const places = await map
    .locator('[data-map-dot]')
    .evaluateAll((dots) => dots.map((d) => Number(d.getAttribute('cy'))));
  const own = Number((await yours.getAttribute('transform'))!.match(/ ([\d.]+)\)/)![1]);
  for (const y of places) expect(Math.abs(y - own)).toBeGreaterThan(5);
});

test('a map with one length has a line along each, and names the same designs with its sides swapped', async ({
  page,
}) => {
  const { sp, map } = await otaMap(page, 'in.gm_id', 'L_ld');
  const cells = async (kind: string) =>
    (await design(map, kind).locator('td').allInnerTexts()).slice(0, 4);
  await expect(map.locator('[data-map-key="stored"]')).toHaveText('at a length in the table');
  await expect(map.locator('[data-map-dot]')).toHaveCount(0);
  const lines = await map.locator('[data-map-line]').count();
  expect(lines).toBeGreaterThan(1);
  const up = [await cells('best'), await cells('roomiest')];

  await drawMap(sp, 'L_ld', 'in.gm_id');
  await expect(map.locator('[data-map-line]')).toHaveCount(lines);
  const across = [await cells('best'), await cells('roomiest')];
  expect(across).toEqual(up.map(([gmId, length, ...rest]) => [length, gmId, ...rest]));
});

test('the colour fades out beyond an edge, as far as the table cannot tell a miss from a pass', async ({
  page,
}) => {
  // The length of the load lies between two stored ones, so the gain has a table error of some percent.
  const path = 'stages/cs-amp-current-source-load';
  const sheet = await open(
    page,
    libraryFile(path, 'Stage', () => {}),
  );
  const { panel: sp } = sheet;
  await sheet.type('L of load', '300n');
  await sheet.type('gain', '25.34');
  const map = await drawMap(sp, 'L', 'gm_id');
  await expect(map.locator('[data-map-fade]')).toHaveCount(1);
  await expect(map.locator('[data-map-key="near"]')).toHaveText('borderline');
  await expect(map.locator('[data-map-key="stored"]')).toHaveText('at a length in the table');
  await expect(map.locator('[data-map-near]')).toHaveCount(0);

  // The design on the sheet stands there: 500 nm and a gm/ID of 12.
  await expect(design(map, 'yours')).toContainText('◐\u00a0gain');
  const plot = (await map.locator('[data-map-plot]').boundingBox())!;
  const mark = (await map.locator('[data-map-mark="yours"]').boundingBox())!;
  const x = mark.x + mark.width / 2 - plot.x;
  const outcome = map.locator('[data-map-tip="place"] .outcome');
  await map
    .locator('[data-map-plot]')
    .hover({ position: { x, y: mark.y + mark.height / 2 - plot.y } });
  await expect(outcome).toHaveText(/^◐\u00a0gain −\d+\u00a0% · /);
  await map.locator('[data-map-plot]').hover({ position: { x, y: 0.95 * plot.height } });
  await expect(outcome).toHaveText(/^✗\u00a0gain −\d+\u00a0% · /);
});

test('a map without a length has no marks, because every value there is calculated', async ({
  page,
}) => {
  const { map } = await otaMap(page, 'in.gm_id', 'I_tail');
  await expect(map.locator('[data-map-clear]')).toHaveCount(1);
  await expect(map.locator('[data-map-line], [data-map-dot], [data-map-key="stored"]')).toHaveCount(
    0,
  );
});

test('an edge names its requirement under the pointer, and its label opens it', async ({
  page,
}) => {
  const sp = await panelOf(page);
  const map = await drawMap(sp, 'gm_id', 'L');
  const plot = map.locator('[data-map-plot]');
  const box = (await plot.boundingBox())!;
  const label = map.locator('[data-map-label="headroom"]');
  // The label stands beside its edge, on the side that fails.
  const edge = await map
    .locator('[data-map-edge="headroom"]')
    .first()
    .evaluate((e: SVGPathElement) => {
      const { x, y } = e.getPointAtLength(e.getTotalLength() / 3);
      return { x, y };
    });
  await plot.hover({ position: edge });
  await expect(map.locator('[data-map-tip="edge"]')).toHaveText('headroom ≥ 200\u00a0mV');
  // A click on the edge calculates the design one step beyond it.
  await plot.click({ position: edge });
  await expect(label).toContainText('nothing else fails here');
  await expect(sp.locator('[data-map-set]')).toHaveCount(0);
  expect(box.width).toBeGreaterThan(0);

  await label.click();
  await expect(sp.locator('[data-sheet-tab="design"]')).toHaveAttribute('aria-selected', 'true');
  await expect(requirement(sp, 'headroom')).toBeInViewport();
});

test('the arrow keys move the place, Enter writes it and Escape leaves it', async ({ page }) => {
  const sp = await panelOf(page);
  const map = await drawMap(sp, 'gm_id', 'L');
  const plot = map.locator('[data-map-plot]');
  const tip = map.locator('[data-map-tip="place"]');
  await plot.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tip).toBeVisible();
  const first = await tip.locator('b').first().innerText();
  await page.keyboard.press('ArrowLeft');
  await expect(tip.locator('b').first()).not.toHaveText(first);
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(sp.locator('[data-map-set]')).toBeVisible();
});

test('a result colours the clear part, and a scale gives its values', async ({ page }) => {
  const sp = await panelOf(page);
  const map = await drawMap(sp, 'gm_id', 'L');
  const colour = sp.locator('[data-map-colour]');
  await expect(colour).toHaveValue('');
  await colour.selectOption('gate area');
  await expect(map.locator('[data-map-scale="gate area"]')).toContainText(
    /^\s*[\d.]+\u00a0µm²\s+[\d.]+\u00a0µm²\s+gate area, log\s*$/,
  );
  await colour.selectOption('GBW');
  await expect(map.locator('[data-map-scale="GBW"]')).toContainText(/Hz\s+[\d.]+\u00a0\S*Hz\s+GBW/);
  await sp.screenshot({ path: `${SCREENS}/choice-map-colour.png` });
  // The colour is read between designs, and the label at a place gives the calculated value.
  await map.locator('[data-map-plot]').hover(await at(map, 0.15, 0.4));
  await expect(map.locator('[data-map-tip="place"] .outcome')).toHaveText(
    /µm² · GBW [\d.]+\u00a0\S*Hz$/,
  );
  await colour.selectOption('');
  await expect(map.locator('[data-map-scale]')).toHaveCount(0);
});

test('Stop keeps the rows that are finished', async ({ page }) => {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'L_in', 'L_ld');
  const button = sp.locator('[data-draw-map]');
  await button.click();
  await expect(button).toHaveText('Stop');
  await expect(sp.locator('[data-sheet-tab="sweep"]')).toContainText('running');
  await expect(sp.locator('[data-map-rows]')).toHaveText(/^[1-9]\d* of \d+ rows$/);
  await button.click();
  await expect(button).toHaveText('Draw map');
  // What is not calculated is hatched, and no design is named before each row is known.
  await expect(sp.locator('[data-map-open]').first()).toBeAttached();
  await expect(sp.locator('[data-map-design]')).toHaveCount(1);
});

test('where no pair passes, the map says what fails everywhere', async ({ page }) => {
  const sp = await panelOf(page);
  await typeValue(sp, 'headroom', '900m');
  const map = await drawMap(sp, 'gm_id', 'L');
  await expect(map.locator('[data-map-none]')).toHaveText(
    /^none found · .*headroom.* fails everywhere$/,
  );
  await expect(map.locator('[data-map-clear]')).toHaveCount(0);
  await expect(map.locator('[data-map-design]')).toHaveCount(1);
});

test('the map checks the conditions of the sheet, and a phone has room for it', async ({
  page,
}) => {
  const sp = await panelOf(page);
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'gm_id', 'L');
  // The conditions are a link to the control that chooses them. The map has none of its own.
  await expect(sp.locator('[data-map-at]')).toHaveText('at tt · 27\u00a0°C');
  await expect(sp.locator('[data-sweep-range]')).toHaveCount(0);
  await sp.locator('[data-map-at]').click();
  await expect(sp.locator('[data-corner-conditions]')).toBeInViewport();

  await page.setViewportSize({ width: 400, height: 900 });
  const map = await drawMap(sp, 'gm_id', 'L');
  const plot = (await map.locator('[data-map-plot]').boundingBox())!;
  expect(plot.x + plot.width).toBeLessThanOrEqual(400);
  const table = (await map.locator('table').boundingBox())!;
  expect(table.y).toBeGreaterThan(plot.y + plot.height);
  const use = (await design(map, 'best').getByRole('button', { name: /^use/ }).boundingBox())!;
  const room = (await map.boundingBox())!;
  expect(use.x + use.width).toBeLessThanOrEqual(room.x + room.width + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await sp.screenshot({ path: `${SCREENS}/choice-map-narrow.png` });
});
