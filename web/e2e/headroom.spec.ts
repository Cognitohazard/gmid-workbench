import { test, expect, type Locator, type Page } from '@playwright/test';
import { transistorRow, typeValue } from './circuit';
import { addSheet, confirmImport, selectCondition } from './helpers';

// The line under the title: the verdict, the tightest requirement and the transistor that is closest to
// leaving saturation, or the first requirement that fails.

const TT = ['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/pmos-twin.mostab.csv'];
const SS = ['e2e/fixtures/demo-ss.mostab.csv', 'e2e/fixtures/pmos-twin-ss.mostab.csv'];
/** These tables have many points, so a result can take some seconds. */
const slow = { timeout: 20_000 };

async function set(sp: Locator, values: Record<string, string>) {
  for (const [name, text] of Object.entries(values)) await typeValue(sp, name, text);
}

async function open(page: Page, files = TT, title = '5T OTA') {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles(files);
  await confirmImport(page);
  await selectCondition(page, 'tt');
  await addSheet(page, title);
  return page.locator('.grid .panel').last();
}
/** Targets that the five-transistor OTA meets across its input common-mode range. */
const MEETS = { offset: '100m', noise: '60', 'Lowest V(vinp)': '0.9', 'Highest V(vinp)': '1.2' };

const lineOf = (sp: Locator) => sp.locator('[data-verdict-sentence]');

test('the line under the title gives the least headroom, and its name leads to the transistor', async ({
  page,
}) => {
  const sp = await open(page);
  await set(sp, MEETS);
  await expect(lineOf(sp)).toContainText(
    /^\s*Compliant at tt\s+tightest phase margin \+\d+\u00a0%\s+least headroom tail\s+\d+\u00a0mV\s*$/,
    slow,
  );
  const least = lineOf(sp).locator('[data-least-headroom]');
  await expect(least).toHaveAttribute('title', /CM_dc\s=\s900\u00a0mV/);
  await least.getByRole('button', { name: 'tail' }).click();
  await expect(transistorRow(sp, 'tail')).toHaveClass(/sflash/);
  await expect(transistorRow(sp, 'tail')).toBeInViewport();
});

test('a transistor out of saturation at an end of the range takes the line under the title', async ({
  page,
}) => {
  const sp = await open(page);
  await set(sp, { ...MEETS, 'Lowest V(vinp)': '0.7' });
  await expect(lineOf(sp)).toContainText(
    /^\s*Non-compliant at tt\s+✗ saturation of tail [\d.]+\u00a0mV \/ [\d.]+\u00a0mV −\d+\u00a0mV at CM_dc\s=\s700\u00a0mV\s/,
    slow,
  );
  await expect(sp.locator('[data-feasibility]')).toHaveText('✗ non-compliant');
  await expect(sp.locator('[data-compliance]')).toHaveText('Complies at 2 of 3 corners');
  // The chip of that corner gives the same values.
  await expect(sp.locator('.sedge[data-range-end="CM_dc=lo"]')).toContainText(
    /non-compliant\s+·\s+CM_dc\s=\s700\u00a0mV\s+·\s+saturation of tail\s+[\d.]+\u00a0mV \/ [\d.]+\u00a0mV −\d+\u00a0mV/,
  );
  // Its own row says so too, and no other row does.
  await expect(sp.locator('[data-miss]')).toHaveCount(1);
  await expect(transistorRow(sp, 'tail').locator('[data-miss]')).toHaveText(
    /^\s*✗\s*saturation\s+−\d+\u00a0mV at CM_dc\s=\s700\u00a0mV\s*$/,
  );
  // A headroom beside a miss would hide which of the two decides.
  await expect(sp.locator('[data-least-headroom]')).toHaveCount(0);
});

test('the line under the title counts the other misses, and "why" does not repeat them', async ({
  page,
}) => {
  const sp = await open(page);
  await set(sp, { ...MEETS, gain: '1000', 'slew rate': '50' });
  await expect(lineOf(sp)).toContainText(
    /^\s*Non-compliant at tt\s+✗ gain .+ −\d+\u00a0%\s+1 more/,
    slow,
  );
  // Each of the two misses has its row, so neither is told again as a sentence.
  await expect(lineOf(sp)).not.toContainText('against');
  await expect(sp.locator('.sedge[data-design-point]')).toContainText(/ \/ .+ −\d+\u00a0%/);
});

test('a sheet with no transistor in saturation has no headroom in its line', async ({ page }) => {
  const sp = await open(page, TT, 'Sampling switch');
  await expect(lineOf(sp)).toContainText('charge injection', slow);
  await expect(sp.locator('[data-least-headroom]')).toHaveCount(0);
});

test('the line under the title counts the conditions where all complies, and places each value', async ({
  page,
}) => {
  const sp = await open(page, [...TT, ...SS]);
  await set(sp, { ...MEETS, gain: '10', GBW: '5M', 'slew rate': '3' });
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  await expect(lineOf(sp)).toContainText(
    /^\s*Compliant at 2 of 2 conditions\s+tightest [\w ]+ \+\d+\u00a0% at \S.*\s+least headroom \w+\s+\d+\u00a0mV at (tt|ss, −40\u00a0°C)/,
    slow,
  );
});

test('at 400 px the line under the title breaks at a dot', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 900 });
  const sp = await open(page);
  await set(sp, MEETS);
  const parts = lineOf(sp).locator('.lv');
  await expect(parts).toHaveCount(3, slow);
  // Each part is on one line of its own height.
  const heights = await parts.evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)),
  );
  for (const h of heights) expect(h).toBeLessThan(1.5);
  const wide = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(wide[0]).toBeLessThanOrEqual(wide[1]);
});
