import { test, expect, type Locator, type Page } from '@playwright/test';
import { addSheet, drawMap, loadDemo, loadDemoPair, pickSheet, sheetTab } from './helpers';

// The map of two choices in the Sweep tab: the part where every critical requirement passes, the
// requirement at each edge of it, and the designs that it names.

const SCREENS = 'e2e/__screens__';

async function panelOf(page: Page): Promise<Locator> {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  return page.locator('.grid .panel').last();
}
const field = (sp: Locator, name: string): Locator =>
  sp.locator(`.svar[data-param="${name}"] .num`);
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
  await sp.locator('.swsel select').selectOption('gm_id');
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
  await expect(design(map, 'smallest')).toContainText('180\u00a0nm');
  await expect(design(map, 'roomiest')).toContainText(/±\d+\u00a0%/);
  await sp.screenshot({ path: `${SCREENS}/choice-map.png` });

  // The two choices stay after a reload, and the map is drawn again when you ask for it.
  await page.reload();
  await loadDemo(page);
  const again = page.locator('.grid .panel').last();
  await sheetTab(again, 'sweep');
  await expect(again.locator('.swsel2 select')).toHaveValue('L');
  await expect(again.locator('[data-draw-map]')).toHaveText('Draw map');
  expect(errors).toEqual([]);
});

test('a click on a place writes its two values, and undo takes them back', async ({ page }) => {
  const sp = await panelOf(page);
  const map = await drawMap(sp, 'gm_id', 'L');
  const [gm, len] = [field(sp, 'gm_id'), field(sp, 'L')];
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
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');
  await expect(design(map, 'yours')).toContainText(/±\d+\u00a0%/);

  await set.getByRole('button', { name: 'undo' }).click();
  await expect(gm).toHaveValue(before[0]);
  await expect(len).toHaveValue(before[1]);
  await expect(set).toHaveCount(0);

  // `use` writes a design of the table in the same way.
  await design(map, 'roomiest').getByRole('button').click();
  await expect(set).toBeVisible();
  await expect(design(map, 'yours')).toContainText(
    await design(map, 'roomiest').locator('td').nth(0).innerText(),
  );

  // An edit of another value clears the map, because it belongs to the sheet as it was.
  await sheetTab(sp, 'design');
  await field(sp, 'CL').fill('3p');
  await field(sp, 'CL').blur();
  await sheetTab(sp, 'sweep');
  await expect(sp.locator('[data-draw-map]')).toHaveText('Draw map');
  await expect(sp.locator('[data-map-plot]')).toHaveCount(0);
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
  await expect(sp.locator('[data-check="headroom"]')).toHaveClass(/hl/);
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
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('L_in');
  await sp.locator('.swsel2 select').selectOption('L_ld');
  const button = sp.locator('[data-draw-map]');
  await button.click();
  await expect(button).toHaveText('Stop');
  await expect(sp.locator('[data-sheet-tab="sweep"]')).toContainText('running');
  await expect(sp.locator('[data-map-rows]')).toHaveText(/^[1-9]\d* of \d+ rows$/, {
    timeout: 60_000,
  });
  await button.click();
  await expect(button).toHaveText('Draw map');
  // What is not calculated is hatched, and no design is named before each row is known.
  await expect(sp.locator('[data-map-open]').first()).toBeAttached();
  await expect(sp.locator('[data-map-design]')).toHaveCount(1);
});

test('where no pair passes, the map says what fails everywhere', async ({ page }) => {
  const sp = await panelOf(page);
  await field(sp, 'vstar_floor').fill('900m');
  await page.keyboard.press('Enter');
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
  await sp.locator('.swsel select').selectOption('gm_id');
  await sp.locator('.swsel2 select').selectOption('L');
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
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await sp.screenshot({ path: `${SCREENS}/choice-map-narrow.png` });
});
