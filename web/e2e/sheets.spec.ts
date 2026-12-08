import { test, expect, type Page } from '@playwright/test';
import { closeSettings, loadDemo, openSettings } from './helpers';

// The Sheets view: the one home of the bench's design sheets, shown one at a time.

const sheetsTab = (page: Page) => page.locator('[data-view="sheets"]');
const openOptions = (page: Page) =>
  page.locator(
    '#pane-sheets .sheetslot:not([hidden]) [data-sheet-select] optgroup[label="Open sheets"] option',
  );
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
  const select = shown(page).locator('[data-sheet-select]');
  await page.getByRole('button', { name: '+ sheet' }).click();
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
  await expect(shown(page).locator('.shead strong')).toHaveText('Single NMOS gm/ID sizing');
});

test('a layout stored with sheets in its tabs moves them to the sheets view, losing nothing', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  // Two sheets, the second edited so it is the designer's own document.
  await page.getByRole('button', { name: '+ sheet' }).click();
  await page.getByRole('button', { name: '+ sheet' }).click();
  const vdd = shown(page).locator('.svar').first().locator('input.num');
  await vdd.fill('1.5');
  await vdd.press('Enter');
  const edited = await vdd.inputValue();
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem('gmid.dash.v4')!).sheets.length),
    )
    .toBe(2);

  // Rewrite the bench as an earlier build stored it, in its own slot: the first sheet a panel of
  // the first tab, the second and a third one this build cannot read whole on a second tab, no
  // list of sheets and no view.
  const old = await page.evaluate(() => {
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v4')!);
    const [a, b] = dash.sheets as { sheet: { checks: { kind: string }[] } }[];
    const lossy = JSON.parse(JSON.stringify(a));
    lossy.id = 'lossy';
    lossy.sheet.checks[0].kind = 'contract';
    dash.tabs[0].panels.push(a);
    dash.tabs.push({ id: 'second', name: 'Second', cols: 2, panels: [b, lossy] });
    delete dash.sheets;
    delete dash.activeSheet;
    delete dash.view;
    localStorage.setItem('gmid.dash.v3', JSON.stringify(dash));
    localStorage.removeItem('gmid.dash.v4');
    return { text: JSON.stringify(dash), docs: [a.sheet, b.sheet, lossy.sheet] };
  });

  await page.reload();
  await loadDemo(page);
  // It opens on the sheets, in tab order, the edit intact, and nothing in the viewer.
  await expect(sheetsTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(openOptions(page)).toHaveCount(3);
  await expect(page.locator('#pane-viewer .sheet')).toHaveCount(0);
  await expect(page.locator('[data-layout-lost]')).toHaveCount(0);
  await shown(page).locator('[data-sheet-select]').selectOption('open:1');
  await expect(shown(page).locator('.svar').first().locator('input.num')).toHaveValue(edited);
  // The third is refused with what it lost, as a lossy sheet always is, not dropped.
  await shown(page).locator('[data-sheet-select]').selectOption('open:2');
  await expect(shown(page).locator('[data-refused]')).toBeVisible();

  // Stored in the new slot and shape: every sheet document as it was stored, in order, the lossy
  // one written back as stored; no sheet in a tab; the earlier slot left as it was.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{"tabs":[]}');
        const inTabs = (dash.tabs as { panels: { render: string }[] }[])
          .flatMap((t) => t.panels)
          .filter((p) => p.render === 'sheet').length;
        return {
          inTabs,
          docs: ((dash.sheets ?? []) as { sheet: unknown }[]).map((p) => p.sheet),
          before: localStorage.getItem('gmid.dash.v3'),
        };
      }),
    )
    .toEqual({ inTabs: 0, docs: old.docs, before: old.text });

  // Settings > Stored data still lists them, and deletes one; the one shown stays shown.
  await shown(page).locator('[data-sheet-select]').selectOption('open:1');
  await openSettings(page, 'stored');
  const rows = page.locator('[data-stored-sheet]');
  await expect(rows).toHaveCount(3);
  await rows.first().getByRole('button').click();
  await expect(rows).toHaveCount(2);
  await closeSettings(page);
  await expect(openOptions(page)).toHaveCount(2);
  await expect(shown(page).locator('.svar').first().locator('input.num')).toHaveValue(edited);
});
