import { test, expect, type Page } from '@playwright/test';
import { closeSettings, loadDemo, openSettings } from './helpers';

// The Sheets view: the one home of the bench's design sheets, shown one at a time.

const sheetsTab = (page: Page) => page.locator('[data-view="sheets"]');
const shown = (page: Page) => page.locator('#pane-sheets .sheetslot:not([hidden]) .panel');

test('a sheet opens in the sheets view; the viewer holds charts only; one sheet is shown at a time', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await page.getByRole('button', { name: '+ sheet' }).click();
  await expect(sheetsTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(shown(page).locator('.shead strong')).toHaveText('Single NMOS gm/ID sizing');
  // The viewer's grid has the charts and no sheet.
  await expect(page.locator('#pane-viewer .panel')).toHaveCount(5);
  await expect(page.locator('#pane-viewer .sheet')).toHaveCount(0);

  // A second sheet is shown in place of the first, and the select brings either back.
  const select = page.locator('[data-sheet-select]');
  await page.getByRole('button', { name: '+ sheet' }).click();
  await expect(shown(page)).toHaveCount(1);
  await expect(select.locator('option')).toHaveCount(2);
  await expect(page.locator('#pane-sheets .sheetbar')).toContainText('2 open');
  await expect(select).toHaveValue('1');
  await select.selectOption('0');
  await expect(shown(page)).toHaveCount(1);

  // Removing a sheet leaves the other shown.
  await shown(page).locator('button.rm[title="remove panel"]').first().click();
  await expect(select.locator('option')).toHaveCount(1);
  await expect(shown(page)).toHaveCount(1);

  // The view is kept with the layout: a reload opens on the sheets.
  await page.reload();
  await loadDemo(page);
  await expect(sheetsTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(shown(page).locator('.shead strong')).toHaveText('Single NMOS gm/ID sizing');
});

test('a layout stored with sheets in its tabs moves them to the sheets view, losing nothing', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await page.getByRole('button', { name: '+ sheet' }).click();
  // An edit, so the stored sheet is the designer's own document, not the example's.
  const vdd = shown(page).locator('.svar').first().locator('input.num');
  await vdd.fill('1.5');
  await vdd.press('Enter');
  const edited = await vdd.inputValue();

  // Rewrite the stored layout as an earlier build kept it: the sheet a panel of the first tab, no
  // list of sheets and no view.
  const moved = await page.evaluate(() => {
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v3')!);
    const sheets = dash.sheets as Record<string, unknown>[];
    dash.tabs[0].panels.push(...sheets);
    delete dash.sheets;
    delete dash.activeSheet;
    delete dash.view;
    localStorage.setItem('gmid.dash.v3', JSON.stringify(dash));
    return sheets.length;
  });
  expect(moved).toBe(1);

  await page.reload();
  await loadDemo(page);
  // It opens on the sheets, where the sheet now lives, with the edit intact.
  await expect(sheetsTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(shown(page).locator('.shead strong')).toHaveText('Single NMOS gm/ID sizing');
  await expect(shown(page).locator('.svar').first().locator('input.num')).toHaveValue(edited);
  await expect(page.locator('#pane-viewer .sheet')).toHaveCount(0);
  await expect(page.locator('[data-layout-lost]')).toHaveCount(0);

  // The layout is stored in the new shape: the sheet in the list, none in a tab.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const dash = JSON.parse(localStorage.getItem('gmid.dash.v3')!);
        const inTabs = (dash.tabs as { panels: { render: string }[] }[])
          .flatMap((t) => t.panels)
          .filter((p) => p.render === 'sheet').length;
        return { inTabs, sheets: (dash.sheets ?? []).length };
      }),
    )
    .toEqual({ inTabs: 0, sheets: 1 });

  // Settings > Stored data still lists it, and deletes it.
  await openSettings(page, 'stored');
  const row = page.locator('[data-stored-sheet]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Single NMOS gm/ID sizing');
  await row.getByRole('button').click();
  await expect(row).toHaveCount(0);
  await closeSettings(page);
  await expect(page.locator('[data-sheet-select]')).toHaveCount(0);
  await expect(page.locator('#pane-sheets')).toContainText('No sheets yet');
});
