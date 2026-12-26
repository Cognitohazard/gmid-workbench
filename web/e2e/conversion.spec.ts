import { expect, test } from '@playwright/test';
import { changedStage, earlierStage } from '../../src/sheet/file/earlier.fixtures';
import { N, P, table, valueField, whole } from './circuit';
import { confirmImport, expectInLibrary, open, pickQuantity, sheetList, sheetTab } from './helpers';

// What the panel says about a sheet from an earlier format.

/** An end of the operating range that moves two values. The new format can't have it. */
const END = { operatingRange: [{ name: 'cm_lo', set: { I1: '1e-5', V_out: '0.8' } }] };

/** The params of the OTA with another gm/ID of its input pair. */
const withGmId = (gm_id: number) =>
  whole().params.map((p) => (p.name === 'gm_id_M1' ? { ...p, value: gm_id } : p));

/** Each slot of the storage as text. */
const mapped = (slots: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(slots).map(([key, value]) => [key, JSON.stringify(value)]));

test('conversion: a line says what is missing or differs, and opens the list', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { panel, row } = await open(page, earlierStage('0.5', END));
  const line = panel.locator('[data-conversion="line"]');
  await expect(line).toContainText(
    'The sheet is no longer checked at cm_lo, because that end moved several values together. 1 value differs from the earlier sheet.',
  );
  await line.locator('[data-what-changed]').click();
  const changes = line.locator('[data-changes]');
  await expect(changes).toContainText('The circuit gives another value than the earlier sheet.');
  await expect(changes).toContainText('Node net-1 is now net_1.');
  await expect(changes).not.toContainText('no longer checked');
  await changes.getByRole('button', { name: 'VDS of M1' }).first().click();
  await expect(row('transistors.0')).toBeInViewport();

  // The line stays closed after a reload, and the note stays until it is removed.
  await line.locator('[data-conversion-done]').click();
  await expect(line).toHaveCount(0);
  await sheetTab(panel, 'details');
  const note = panel.locator('[data-conversion="note"]');
  const fold = panel.locator('[data-range-notes] > summary');
  await fold.click();
  await expect(note).toContainText('This sheet is converted from an earlier format.');
  const wholeList = async () => {
    await note.locator('[data-what-changed]').click();
    await expect(note).toContainText('The sheet is no longer checked at cm_lo');
    await expect(note).toContainText('VDS of M1earlier 500\u00a0mVconverted 900\u00a0mV');
  };
  await wholeList();
  await page.reload();
  await sheetTab(panel, 'details');
  await fold.click();
  await wholeList();
  await expect(line).toHaveCount(0);
  await note.locator('[data-conversion-done]').click();
  await expect(note).toHaveCount(0);
});

test('conversion: a sheet that keeps its values has only the note, and its sweeps', async ({
  page,
}) => {
  const { panel } = await open(page, earlierStage('V_out'));
  await expect(panel.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'compliant');
  await expect(panel.locator('[data-sheet-tab="details"]')).toHaveText(/note/);
  await expect(panel.locator('[data-conversion="line"]')).toHaveCount(0);
});

test('conversion: what an earlier version stored opens, with the designs that were kept', async ({
  page,
}) => {
  const axes = { xExpr: '', yExpr: '', family: '', render: 'sheet' };
  const kept = [12, 15].map((gm_id, i) => ({
    at: Date.UTC(2026, 0, 1, 10, i),
    file: { ...whole(), params: withGmId(gm_id) },
  }));
  const file = { ...whole(), params: withGmId(13) };
  const stored = {
    'gmid.dash.v4': {
      tabs: [{ id: 'charts', name: 'Charts', panels: [] }],
      activeTab: 0,
      sheets: [{ id: 'stage', ...axes, sheet: earlierStage('V_out') }],
      activeSheet: 0,
      view: 'sheets',
    },
    'gmid.sheetfiles': [{ at: 1, isShown: true, panel: { id: 'ota', ...axes, file, kept } }],
    'gmid.sheets.v2': [{ name: 'mine', doc: { ...earlierStage('V_out'), title: 'My stage' } }],
  };
  await page.addInitScript((slots) => {
    for (const [key, value] of Object.entries(slots)) localStorage.setItem(key, value);
  }, mapped(stored));
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles([table(N), table(P)]);
  await confirmImport(page);

  const sheet = page.locator('.sheet:visible');
  await expect(sheet.locator('.shead')).toContainText(file.title);
  await expect(sheet.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'compliant');
  await expect(valueField(sheet, 'gm/ID of M1')).toHaveValue('13');
  await sheet.getByRole('button', { name: 'Compare', exact: true }).click();
  await sheet.locator('[data-compare-panel] .qtrigger').click();
  await expect(sheet.getByRole('option', { name: /^kept/ })).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await pickQuantity(sheetList(sheet), 'open:0');
  await expect(sheet.locator('.shead')).toContainText('stage');
  await expect(sheet.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'compliant');
  await expectInLibrary(page, 'mine');
  // The storage of the earlier version stays as it was.
  const after = await page.evaluate(
    (keys) => keys.map((k) => localStorage.getItem(k)),
    [...Object.keys(stored)],
  );
  expect(after).toEqual(Object.values(mapped(stored)));
});

test('conversion: on a narrow screen the line wraps and its row stays together', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 800 });
  const { panel } = await open(page, earlierStage('0.5', END));
  const line = panel.locator('[data-conversion="line"]');
  await expect(line).toContainText('1 value differs');
  const change = line.locator('[data-what-changed]');
  await change.click();
  for (const button of [change, line.locator('[data-conversion-done]')])
    await expect(button).toBeInViewport({ ratio: 1 });
  const row = line.locator('li').first();
  await expect(row).toContainText('converted');
  const { x, width, height } = (await row.boundingBox())!;
  expect(x + width).toBeLessThanOrEqual(400);
  expect(height).toBeLessThan(40);
});

test('conversion: a damaged note stands in the list', async ({ page }) => {
  const { panel } = await open(page, changedStage());
  const line = panel.locator('[data-conversion="line"]');
  await expect(line.locator('p')).toHaveText(/together\. What changed\s*Close$/);
  await line.locator('[data-what-changed]').click();
  await expect(line).toContainText('The tool could not read the note of V_out.');
});
