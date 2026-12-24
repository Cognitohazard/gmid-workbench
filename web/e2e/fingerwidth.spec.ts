import { test, expect, type Locator, type Page } from '@playwright/test';
import { generateDemoDevice, toMostabCsv } from '../../src/demo/index';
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
  overlayMenu,
  pickSheet,
  qaList,
  removeTable,
  selectTable,
  showView,
  sizingFields,
  storedTables,
  typeSizing,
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

test('finger widths: a sheet that states none is calculated once one is left', async ({ page }) => {
  await page.goto('/');
  await load(page, 1e-6);
  await load(page, 4e-6);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Simple current mirror');
  const verdict = sp.locator('[data-verdict-sentence]');
  await expect(verdict).toContainText(
    /^\s*Undetermined at tt: this sheet and block ref have no finger width, and nmos_demo has tables for 1\u00a0µm and 4\u00a0µm\./,
  );
  // The app has no field for a finger width, so the message asks for none.
  await expect(verdict).toContainText('Remove the tables of the other widths.');
  await expect(verdict).not.toContainText('Type');

  // The picker says once why it searches none of its sheets.
  await showView(page, 'picker');
  await page.locator('.picker .go .btn.primary').click();
  await expect(page.locator('[data-unsearched]')).toHaveText(
    /^\s*No circuit is searched\.\s+The library sheets have no finger width, and nmos_demo has tables for 1\sµm and 4\sµm\. Remove the tables of one of them\.\s*$/,
  );

  await showView(page, 'viewer');
  for (let i = 0; i < 2; i++) await removeTable(page, WIDE);
  await expect(deviceOptions(page)).toHaveText(['nmos_demo · 2 conditions']);
  await showView(page, 'sheets');
  await expect(verdict).toContainText('Non-compliant at tt');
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
