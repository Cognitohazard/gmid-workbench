import { test, expect, type Page } from '@playwright/test';
import { earlierStage } from '../../src/sheet/file/earlier.fixtures';
import { closeSettings, loadDemo, openSettings, addSheet } from './helpers';
import { OTA, typeValue, valueField } from './circuit';

// The Sheets view: the one home of the bench's design sheets, shown one at a time.

const sheetsTab = (page: Page) => page.locator('[data-view="sheets"]');
const openOptions = (page: Page) =>
  page.locator(
    '#pane-sheets .sheetslot:not([hidden]) [data-sheet-select] optgroup[label="Open sheets"] option',
  );
const shown = (page: Page) => page.locator('#pane-sheets .sheetslot:not([hidden]) .panel');
const titleOf = (page: Page) => shown(page).getByLabel('Title of the sheet');

test('a sheet opens in the sheets view; the viewer holds charts only; one sheet is shown at a time', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  await expect(sheetsTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(titleOf(page)).toHaveValue('Single NMOS gm/ID sizing');
  // The viewer's grid has the charts and no sheet.
  await expect(page.locator('#pane-viewer .panel')).toHaveCount(4);
  await expect(page.locator('#pane-viewer .sheet')).toHaveCount(0);

  // A second sheet is shown in place of the first, and the select brings either back.
  const select = shown(page).locator('[data-sheet-select]');
  await addSheet(page);
  await expect(shown(page)).toHaveCount(1);
  await expect(openOptions(page)).toHaveCount(2);
  await expect(shown(page).locator('[data-sheets-open]')).toHaveText('2 open');
  await expect(select).toHaveValue('open:1');
  await shown(page).locator('[data-sheet-select]').selectOption('open:0');
  await expect(shown(page)).toHaveCount(1);

  // Removing a sheet leaves the other shown.
  await shown(page).locator('button.rm[title="remove panel"]').first().click();
  await expect(openOptions(page)).toHaveCount(1);
  await expect(shown(page)).toHaveCount(1);

  // The view is kept with the layout: a reload opens on the sheets.
  await page.reload();
  await loadDemo(page);
  await expect(sheetsTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(titleOf(page)).toHaveValue('Single NMOS gm/ID sizing');
});

test('a layout of an earlier version, with sheets in its tabs, opens with its sheets converted', async ({
  page,
}) => {
  // Four sheets in the earlier format in two tabs, and one of them is damaged.
  const stage = (title: string) => ({ ...earlierStage('0.5'), title });
  const damaged = { ...stage('Damaged'), equations: 'none' };
  const axes = { xExpr: 'vgs', yExpr: 'id', family: '' };
  const panel = (id: string, sheet: unknown) => ({ id, ...axes, render: 'sheet', sheet });
  const layout = JSON.stringify({
    tabs: [
      { id: 'first', name: 'First', cols: 2, panels: [panel('a', stage('Stage A'))] },
      {
        id: 'second',
        name: 'Second',
        cols: 2,
        panels: [panel('b', stage('Stage B')), panel('c', damaged), panel('d', OTA)],
      },
    ],
    activeTab: 0,
    sweep: 'vgs',
  });
  await page.addInitScript((text) => {
    if (!localStorage.getItem('gmid.dash.v3')) localStorage.setItem('gmid.dash.v3', text);
  }, layout);
  await page.goto('/');
  await loadDemo(page);

  // The sheets are in the sheets view, in the order of the tabs, and nothing is in the viewer.
  await expect(openOptions(page)).toHaveText(['Stage A', 'Stage B', OTA.title]);
  await expect(page.locator('#pane-viewer .sheet')).toHaveCount(0);
  // The line names the sheet that can't be read.
  await expect(page.locator('[data-layout-lost]')).toContainText('Damaged');
  await expect(shown(page).locator('[data-conversion="line"]')).toBeVisible();
  await typeValue(shown(page), 'V(net_1)', '0.8');

  // The edit is stored in the layout of this version, and the earlier one is as it was.
  await page.reload();
  await loadDemo(page);
  await expect(openOptions(page)).toHaveText(['Stage A', 'Stage B', OTA.title]);
  await expect(valueField(shown(page), 'V(net_1)')).toHaveValue('800 m');
  expect(await page.evaluate(() => localStorage.getItem('gmid.dash.v3'))).toBe(layout);

  // The stored data lists the open sheets and the earlier ones, and deletes one of them.
  await openSettings(page, 'stored');
  const rows = page.locator('[data-stored-sheet]');
  await expect(rows).toHaveCount(3);
  await rows.first().getByRole('button').click();
  await expect(rows).toHaveCount(2);
  await closeSettings(page);
  await expect(openOptions(page)).toHaveCount(2);
});
