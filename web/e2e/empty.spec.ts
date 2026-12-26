import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import {
  loadDemo,
  openSettings,
  addSheet,
  dashMenu,
  confirmImport,
  designateNominal,
  chartMenu,
} from './helpers';

// An empty screen says what is missing and offers the action that fills it. A control that
// cannot be used keeps its place and its label, stays in the tab order, and says why: in a line
// under it, or, in a dense row, in its tooltip and its description.

const SCREENS = 'e2e/__screens__';

test('empty states: the bench with no tables, and a tab with no panels, each offer their action', async ({
  page,
}) => {
  await page.goto('/');
  const empty = page.locator('[data-empty="no-tables"]');
  await expect(empty).toContainText('No tables loaded');
  await expect(empty).toContainText('Nothing leaves this machine');
  // Load tables opens a menu with a folder or files, as the header's Load does.
  await empty.locator('[data-empty-load]').click();
  await expect(empty.getByRole('menuitem')).toHaveText(['Folder', 'Files']);
  await expect(empty.getByRole('menuitem', { name: 'Folder' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(empty.locator('[data-empty-load]')).toBeFocused();
  await page.screenshot({ path: `${SCREENS}/empty-bench.png` });

  await loadDemo(page);
  // The dashboard's tabs are in the viewer row's Charts menu.
  await (await dashMenu(page)).locator('.tab.add').click();
  const tab = page.locator('[data-empty="no-panels"]');
  await expect(tab).toContainText('This tab is empty');
  await tab.locator('[data-empty-panel]').click();
  await expect(page.locator('.grid .panel')).toHaveCount(1);
  await expect(tab).toHaveCount(0);

  // The Sheets view with no sheet open offers a netlist, and the examples of its menu.
  await page.locator('#view-sheets').click();
  const sheets = page.locator('[data-empty="no-sheets"]');
  await expect(sheets).toContainText('No sheets yet');
  await expect(sheets.locator('[data-empty-netlist]')).toBeVisible();
  await sheets.locator('[data-empty-examples]').click();
  const example = page.getByRole('menuitem', { name: '5T OTA' });
  await expect(example).toBeFocused();
  await example.click();
  await expect(sheets).toHaveCount(0);
  await expect(page.locator('#pane-sheets .shead strong')).toBeVisible();
});

test('disabled controls: one condition keeps the corner choices in place, focusable, with the reason', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  const ctl = sp.locator('[data-corner-conditions]');
  await expect(ctl).toBeVisible();
  const all = ctl.locator('[data-mode="all"]');
  const why = sp.locator('[data-corner-why]');
  await expect(why).toHaveText('nmos_demo has one condition, tt');
  const whyId = await why.getAttribute('id');
  expect(whyId).toMatch(/^corner-why-/);
  for (const m of ['chosen', 'all']) {
    const b = ctl.locator(`[data-mode="${m}"]`);
    await expect(b).toHaveAttribute('aria-disabled', 'true');
    await expect(b).toHaveAttribute('aria-describedby', whyId!);
  }
  // In the tab order: the keyboard reaches it from the choice before it.
  await ctl.locator('[data-mode="chosen"]').focus();
  await page.keyboard.press('Tab');
  await expect(all).toBeFocused();
  // And it does nothing, by mouse or by key (forced: a test runner will not click a control
  // marked disabled on its own).
  await all.click({ force: true });
  await page.keyboard.press('Enter');
  await expect(all).toHaveAttribute('aria-pressed', 'false');
  await expect(ctl.locator('[data-mode="base"]')).toHaveAttribute('aria-pressed', 'true');
  await sp.screenshot({ path: `${SCREENS}/disabled-corners.png` });
});

test('disabled controls: a reset at its default is focusable and says why in its description', async ({
  page,
}) => {
  await page.goto('/');
  const dlg = await openSettings(page, 'solver');
  const reset = dlg.locator('[data-setting="nearMiss"]').getByRole('button', { name: 'Reset' });
  await expect(reset).toHaveAttribute('aria-disabled', 'true');
  await expect(reset).toHaveAttribute('aria-description', 'already at its default');
  await reset.focus();
  await expect(reset).toBeFocused();
  // Once there is something to reset, it can be used, and says nothing more.
  const field = dlg.locator('[data-setting="nearMiss"] input');
  await field.fill('0.1');
  await field.press('Enter');
  await expect(reset).not.toHaveAttribute('aria-disabled', 'true');
  await expect(reset).not.toHaveAttribute('aria-description');
  await reset.click();
  await expect(field).toHaveValue('0.05');
});

test('disabled controls: a second condition frees the corner choices, and their reason goes with it', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  const all = sp.locator('[data-corner-conditions] [data-mode="all"]');
  await expect(all).toHaveAttribute('aria-disabled', 'true');
  // A second panel on the same bench has a reason line of its own, never the first one's id.
  await addSheet(page);
  const ids = await page.locator('[data-corner-why]').evaluateAll((es) => es.map((e) => e.id));
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);

  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-ss.mostab.csv');
  await page.locator('[data-import-screen="new"] [data-import-confirm]').click();
  await expect(sp.locator('[data-corner-why]')).toHaveCount(0);
  await expect(all).not.toHaveAttribute('aria-disabled', 'true');
  await expect(all).not.toHaveAttribute('aria-describedby');
  await all.click();
  await expect(all).toHaveAttribute('aria-pressed', 'true');
});

test('disabled controls: the table the bench reads cannot be ticked off the overlay, by mouse or key', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  // A chart's overlay menu lists the table the bench reads, ticked, because it is always drawn.
  // The entry keeps its place and the tab order, says why it cannot change, and does not.
  const menu = await chartMenu(page.locator('.grid .panel').first());
  const box = menu.locator('[data-overlay-fixed] input');
  await expect(box).toBeChecked();
  await expect(box).toHaveAttribute('aria-disabled', 'true');
  await expect(box).toHaveAttribute('aria-description', /always drawn/);
  await expect(menu.locator('[data-overlay-fixed]')).toHaveAttribute('title', /always drawn/);
  await box.click({ force: true });
  await expect(box).toBeChecked();
  await expect(page.locator('.why-disabled-note')).toHaveText(
    'the table the bench reads is always drawn; overlays are the others',
  );
  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).toBeChecked();
});

test('disabled controls: a reason given as a description opens when the control is clicked or pressed', async ({
  page,
}) => {
  await page.goto('/');
  const dlg = await openSettings(page, 'solver');
  const reset = dlg.locator('[data-setting="nearMiss"]').getByRole('button', { name: 'Reset' });
  const note = page.locator('.why-disabled-note');
  await expect(note).toHaveCount(0);

  // By click: the note opens under the control, and a click elsewhere closes it.
  await reset.click({ force: true });
  await expect(note).toBeVisible();
  await expect(note).toHaveText('already at its default');
  await page.screenshot({ path: `${SCREENS}/disabled-note.png` });
  await dlg.locator('[data-solver-summary]').click();
  await expect(note).toHaveCount(0);

  // By key: Enter opens it, Escape closes it; it also closes when focus moves on.
  await reset.focus();
  await page.keyboard.press('Enter');
  await expect(note).toHaveText('already at its default');
  await page.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  await reset.focus();
  await page.keyboard.press('Space');
  await expect(note).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(note).toHaveCount(0);
});

test('the picker without a nominal names where to designate one, and that is where it is done', async ({
  page,
}) => {
  // Two tables and no typical one: nothing designates a nominal.
  const ss = readFileSync('e2e/fixtures/demo-ss-coarse.mostab.csv', 'utf8');
  const ff = ss.replace('# corner: ss', '# corner: ff');
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles([
    { name: 'demo-ss.mostab.csv', mimeType: 'text/csv', buffer: Buffer.from(ss) },
    { name: 'demo-ff.mostab.csv', mimeType: 'text/csv', buffer: Buffer.from(ff) },
  ]);
  await confirmImport(page);
  await page.locator('[data-view="picker"]').click();
  const pk = page.locator('aside.picker');
  const blocked = pk.locator('[data-blocked="nominal"]');
  await expect(blocked).toContainText("the header's Conditions chips");
  const go = pk.locator('.go .pbtn');
  await expect(go).toHaveAttribute('aria-disabled', 'true');
  const why = await go.getAttribute('aria-describedby');
  await expect(page.locator(`[id="${why}"]`)).toContainText('Conditions chips in the header');

  // Following the message: the chip, then its menu.
  await designateNominal(page, 'ss@-40');
  await expect(blocked).toHaveCount(0);
  await expect(go).not.toHaveAttribute('aria-disabled', 'true');
  await expect(go).toContainText('at ss · −40 °C');
});

test('picker: where two tables claim the nominal condition, the blocked search says so', async ({
  page,
}) => {
  // Two tables of one device at one condition: nothing chooses between them.
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['demo-coarse', 'demo-tt-alt'].map((f) => `e2e/fixtures/${f}.mostab.csv`));
  await confirmImport(page);
  await page.locator('[data-view="picker"]').click();
  const pk = page.locator('aside.picker');
  const twice =
    'More than one table of the device nmos_demo claims tt · 27 °C. Remove all but one of them.';
  await expect(pk.locator('[data-blocked="nominal"]')).toContainText(twice);
  const go = pk.locator('.go .pbtn');
  await expect(go).toHaveAttribute('aria-disabled', 'true');
  // The panel gives the device, the condition and the fix, so the button gives only the reason.
  const why = await go.getAttribute('aria-describedby');
  await expect(page.locator(`[id="${why}"]`)).toHaveText(
    'more than one table claims the nominal condition',
  );
});
