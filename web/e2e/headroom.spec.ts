import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  addSheet,
  confirmImport,
  loadDemo,
  pickSheet,
  selectCondition,
  sheetSide,
  showView,
} from './helpers';

const SCREENS = 'e2e/__screens__';

const TT = ['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/pmos-twin.mostab.csv'];
const SS = ['e2e/fixtures/demo-ss.mostab.csv', 'e2e/fixtures/pmos-twin-ss.mostab.csv'];

async function set(sp: Locator, params: Record<string, string>) {
  for (const [name, v] of Object.entries(params)) {
    const f = sp.locator(`.svar[data-param="${name}"] .num`);
    await f.fill(v);
    await f.press('Enter');
  }
}

/** The five-transistor OTA with targets that it meets across its input common-mode range. */
async function ota(page: Page, files = TT, title = '5T OTA') {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles(files);
  await confirmImport(page);
  await selectCondition(page, 'tt');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, title);
  return sp;
}
const MEETS = { vos_target: '100m', vn_target: '60', CM_lo: '0.9', CM_hi: '1.2' };

test('headroom: one row gives the transistor closest to its limit in mV, and opens the list', async ({
  page,
}) => {
  const sp = await ota(page);
  await set(sp, MEETS);

  // The first of the physical limits, and the only row about saturation.
  const row = sp.locator('.srules [data-check$=".region"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('saturation of tail');
  await expect(row).toContainText(/[\d.]+\u00a0mV \/ [\d.]+\u00a0mV\s*\+\d+\u00a0mV/);
  await expect(sp.locator('[data-check-sub="tail.region"]')).toContainText(
    /worst \+\d+\u00a0mV at tt, CM_dc\s=\s900\u00a0mV/,
  );

  // The line under the title gives the same number, and its name opens the row.
  const line = sp.locator('[data-verdict-sentence]');
  await expect(line).toContainText(
    /^\s*Feasible at tt\s+tightest phase margin \+\d+\u00a0%\s+least headroom tail\s+\d+\u00a0mV\s*$/,
  );
  const least = line.locator('[data-least-headroom]');
  await expect(least).toHaveAttribute('title', /CM_dc\s=\s900\u00a0mV/);
  await least.getByRole('button', { name: 'tail' }).click();
  await expect(row).toBeInViewport();

  await row.getByRole('button', { name: 'saturation of tail' }).click();
  const list = sp.locator('[data-headrooms]');
  await expect(list).toBeVisible();
  const worst = await list
    .locator('[data-headroom]')
    .evaluateAll((rows) =>
      rows.map((r) => [
        r.getAttribute('data-headroom'),
        parseFloat((r as HTMLTableRowElement).cells[2].innerText),
      ]),
    );
  // The mirror's diode-connected transistor has no headroom, so it is not in the list.
  expect(worst.map(([d]) => d)).toEqual(['tail.region', 'in.region', 'inr.region', 'ld.region']);
  const mv = worst.map(([, v]) => v as number);
  expect(mv).toEqual([...mv].sort((a, b) => a - b));
  await expect(least).toContainText(`${mv[0]}\u00a0mV`);
  await sp.screenshot({ path: `${SCREENS}/headroom-list.png` });
});

test('headroom: a transistor out of saturation at an end of the range takes the row and the line', async ({
  page,
}) => {
  const sp = await ota(page);
  await set(sp, { ...MEETS, CM_lo: '0.7' });
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    /^\s*Non-compliant at tt\s+✗ saturation of tail [\d.]+\u00a0mV \/ [\d.]+\u00a0mV −\d+\u00a0mV at CM_dc\s=\s700\u00a0mV\s*$/,
  );
  await expect(sp.locator('[data-feasibility]')).toHaveText('✗ non-compliant');
  await expect(sp.locator('[data-compliance]')).toHaveText('Complies at 2 of 3 corners');
  await expect(sp.locator('[data-check-sub="tail.region"] [data-worst-at]')).toHaveClass(/neg/);
  // The card of the tail shows the failure of its own block, and the card of the pair has none.
  await expect(sp.locator('.suse[data-block="tail"]')).toHaveAttribute(
    'data-verdict',
    'non-compliant',
  );
  await expect(sp.locator('.suse[data-block="in"]')).toHaveAttribute('data-verdict', 'feasible');
  // The chip of that corner gives the same values.
  await expect(sp.locator('.sedge[data-range-end="CM_dc=lo"]')).toContainText(
    /non-compliant\s+·\s+CM_dc\s=\s700\u00a0mV\s+·\s+saturation of tail\s+[\d.]+\u00a0mV \/ [\d.]+\u00a0mV −\d+\u00a0mV/,
  );
  // A headroom beside a miss would hide which of the two decides.
  await expect(sp.locator('[data-least-headroom]')).toHaveCount(0);
});

test('the line under the title counts the other misses, and "why" does not repeat them', async ({
  page,
}) => {
  const sp = await ota(page);
  await set(sp, { ...MEETS, Av_target: '1000', SR_target: '50' });
  const line = sp.locator('[data-verdict-sentence]');
  await expect(line).toContainText(/^\s*Non-compliant at tt\s+✗ gain .+ −\d+\u00a0%\s+1 more/);
  // Each of the two misses has its row, so neither is told again as a sentence.
  await expect(line).not.toContainText('against');
  await expect(sp.locator('.sedge[data-design-point]')).toContainText(/ \/ .+ −\d+\u00a0%/);
});

test('headroom: a sheet with no transistor in saturation has no row and no headroom in its line', async ({
  page,
}) => {
  const sp = await ota(page, TT, 'Sampling switch');
  await expect(sp.locator('.srules')).toBeVisible();
  await expect(sp.locator('[data-check$="region"]', { hasText: 'saturation' })).toHaveCount(0);
  await expect(sp.locator('[data-least-headroom]')).toHaveCount(0);
});

test('the line under the title counts the conditions where all complies, and places each value', async ({
  page,
}) => {
  const sp = await ota(page, [...TT, ...SS]);
  await set(sp, { ...MEETS, Av_target: '10', GBW_target: '5M', SR_target: '3' });
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    /^\s*Feasible at 2 of 2 conditions\s+tightest [\w ]+ \+\d+\u00a0% at \S.*\s+least headroom \w+\s+\d+\u00a0mV at (tt|ss, −40\u00a0°C)/,
  );
});

test('at 400 px the line under the title breaks at a dot, and the list of transistors fits', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  const sp = await ota(page);
  await sheetSide(sp, 'design');
  // The heading of a group stands above its fields.
  for (const g of await sp.locator('[data-param-group]').all()) {
    const head = (await g.locator('.gh').boundingBox())!;
    const field = (await g.locator('.svar').first().boundingBox())!;
    expect(head.y + head.height).toBeLessThanOrEqual(field.y + 1);
  }
  await set(sp, MEETS);
  const parts = sp.locator('[data-verdict-sentence] .lv');
  await expect(parts).toHaveCount(3);
  // Each part is on one line of its own height.
  const heights = await parts.evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)),
  );
  for (const h of heights) expect(h).toBeLessThan(1.5);
  await sheetSide(sp, 'result');
  await sp.getByRole('button', { name: 'saturation of tail' }).click();
  await expect(sp.locator('[data-headrooms]')).toBeVisible();
  const wide = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(wide[0]).toBeLessThanOrEqual(wide[1]);
});

test('sizer: the operating point is headed as the choice and the size as set by a target', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await showView(page, 'sizer');
  const sizer = page.locator('aside.sizer');
  await expect(sizer).toContainText('Operating point · your choice');
  await expect(sizer).toContainText('Size · set by your target');
});
