import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  addSheet,
  closeSettings,
  confirmImport,
  designateNominal,
  openSettings,
  pickSheet,
} from './helpers';

// The lines of a process that a designer pastes for the netlist export: what the field asks for, the lines
// that the netlist is written by, the simulator that they belong to, and where they are kept.

const SCREENS = 'e2e/__screens__';

const SPECTRE = [
  'M7 (net3 net1 0 0) nmos_lv_ckt l=180n w=2u nf=1 multi=1',
  'M9 (net3 net2 vdd vdd) pmos_lv_ckt l=180n w=4u nf=1 multi=1',
  'include "/pdk/mypdk/models/top.scs" section=tt',
];
const HSPICE = [
  'X1 d g s b nch_mac l=180n w=1u nf=1 multi=1',
  'X2 d g s b pch_mac l=180n w=1u nf=1 multi=1',
  ".lib '/pdk/models/top.l' tt",
];

/** The coarse demo table under another name, as a table of the made-up process `mypdk`. */
const table = (name: string, type: 'n' | 'p', corner = 'tt') => ({
  name: `${name}-${corner}.mostab.csv`,
  mimeType: 'text/csv',
  buffer: Buffer.from(
    readFileSync('e2e/fixtures/demo-few-steps.mostab.csv', 'utf8')
      .replace(/^# device: .*$/m, `# device: ${name}\n# pdk: mypdk`)
      .replace(/^# corner: .*$/m, `# corner: ${corner}`)
      .replace(/^# polarity: .*$/m, `# polarity: ${type}`),
  ),
});
const TABLES = [table('nfet_lv', 'n'), table('pfet_lv', 'p')];

const panelOf = (page: Page): Locator => page.locator('.grid .panel').last();

async function openSheet(page: Page, tables = TABLES): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles(tables);
  await confirmImport(page);
  await addSheet(page);
  await pickSheet(panelOf(page), '5T OTA');
}
async function openExport(page: Page): Promise<Locator> {
  const panel = panelOf(page);
  await expect(panel.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    /^(feasible|non-compliant)$/,
  );
  await panel.locator('.sexpmenu summary').click();
  await panel.locator('[data-spice-open]').click();
  const dlg = page.locator('[data-spice-export="netlist"]');
  await expect(dlg).toBeVisible();
  return dlg;
}
const choose = (dlg: Locator, simulator: string): Promise<void> =>
  dlg.locator(`[data-simulator="${simulator}"]`).click();

/** Pastes a text over what the field has. */
async function paste(dlg: Locator, lines: string | readonly string[]): Promise<void> {
  const page = dlg.page();
  await page.evaluate(
    (text) => navigator.clipboard.writeText(text),
    typeof lines === 'string' ? lines : lines.join('\n'),
  );
  await dlg.locator('[data-lines-field]').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+v');
}
const words = async (at: Locator): Promise<string> =>
  (await at.innerText()).replace(/\s+/g, ' ').trim();
const textOf = (dlg: Locator): Promise<string> => dlg.locator('[data-spice-text]').innerText();

test('process lines: three pasted lines write the netlist, for each simulator its own', async ({
  page,
}) => {
  await openSheet(page);
  let dlg = await openExport(page);
  await expect(dlg.locator('[data-simulator="ngspice"]')).toHaveAttribute('aria-pressed', 'true');

  // With nothing given, the netlist has the names of the tables, loads no models and says so.
  await choose(dlg, 'spectre');
  const field = dlg.locator('[data-lines-field]');
  await expect(field).toHaveAttribute(
    'placeholder',
    'M1 (d g s b) nmos_model l=1u w=1u\nM2 (d g s b) pmos_model l=1u w=1u\ninclude "/path/to/models.scs" section=tt',
  );
  await expect(dlg.locator('[data-lines-left]')).toHaveText(
    '3 left to set: nfet_lv · pfet_lv · models',
  );
  expect((await textOf(dlg)).replace(/\n\/\/ +/g, ' ')).toContain('no models are loaded');
  await expect(dlg.locator('[data-spice-download]')).toBeEnabled();
  await dlg.screenshot({ path: `${SCREENS}/process-lines-empty.png` });

  await paste(dlg, SPECTRE);
  const edit = dlg.locator('[data-lines-edit]');
  await expect(edit).toBeFocused();
  await expect(field).toHaveCount(0);
  const facts = 'nfet_lv is nmos_lv_ckt pfet_lv is pmos_lv_ckt models from top.scs, tt';
  expect(await words(dlg.locator('[data-lines-facts]'))).toBe(`${facts} edit`);
  await expect(dlg.locator('[data-lines-told]')).toHaveText(
    'mypdk: nfet_lv is nmos_lv_ckt, pfet_lv is pmos_lv_ckt, models from top.scs, tt',
  );
  const text = await textOf(dlg);
  expect(text).toContain(`simulator lang=spectre\nglobal 0\n${SPECTRE[2]}\n`);
  expect(text).toMatch(
    /^Mld +\(out mir vdd vdd\) +pmos_lv_ckt l=[\d.]+u w=[\d.]+u +nf=1 multi=\d+$/m,
  );
  expect(text).not.toMatch(/no models|\.control/);
  await dlg.screenshot({ path: `${SCREENS}/process-lines-set.png` });
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    dlg.locator('[data-spice-download]').click(),
  ]);
  expect(file.suggestedFilename()).toBe('5t-ota.scs');

  // Lines of another simulator make the field red. They go to that simulator, and Spectre keeps its own.
  await edit.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(SPECTRE.join('\n'));
  await paste(dlg, HSPICE);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(await words(dlg.locator('[data-lines-left]'))).toBe(
    '✗ .lib is HSPICE or ngspice use HSPICE',
  );
  await dlg.screenshot({ path: `${SCREENS}/process-lines-other.png` });
  await dlg.locator('[data-lines-use]').click();
  await expect(dlg.locator('[data-simulator="hspice"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(edit).toBeFocused();
  expect(await words(dlg.locator('[data-lines-facts]'))).toBe(
    'nfet_lv is nch_mac pfet_lv is pch_mac models from top.l, tt edit',
  );
  await expect(dlg.locator('[data-spice-download]')).toHaveText('Download .sp');
  expect(await textOf(dlg)).toMatch(/^\.lib '\/pdk\/models\/top\.l' tt$/m);
  await choose(dlg, 'spectre');
  expect(await words(dlg.locator('[data-lines-facts]'))).toBe(`${facts} edit`);

  // The browser keeps the lines and the simulator, and Settings deletes each set of lines.
  await page.reload();
  dlg = await openExport(page);
  await expect(dlg.locator('[data-simulator="spectre"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await words(dlg.locator('[data-lines-facts]'))).toBe(`${facts} edit`);
  await page.keyboard.press('Escape');
  const settings = await openSettings(page, 'stored');
  const kept = settings.locator('[data-kept-lines="mypdk"]');
  await expect(kept).toHaveCount(2);
  await expect(kept.first()).toContainText('Spectre · 3 lines · 162 B');
  await settings.screenshot({ path: `${SCREENS}/process-lines-stored.png` });
  await kept.first().locator('[data-forget-lines]').click();
  await expect(kept).toHaveCount(1);
  await expect(kept).toContainText('HSPICE');
  await closeSettings(page);
  dlg = await openExport(page);
  await expect(dlg.locator('[data-lines-field]')).toHaveValue('');

  // Delete everything stored takes the other lines and the simulator too.
  await page.keyboard.press('Escape');
  await openSettings(page, 'stored');
  await settings.locator('[data-delete-everything]').click();
  await settings.locator('[data-confirm-delete]').click();
  await expect(kept).toHaveCount(0);
  await expect(settings.locator('[data-stored-key="gmid.simulator"]')).toHaveCount(0);
});

test('process lines: two models of one type are asked for, and the field folds when the focus leaves', async ({
  page,
}) => {
  await openSheet(page);
  const dlg = await openExport(page);
  await choose(dlg, 'spectre');
  const [nmos, pmos, models] = SPECTRE;
  const other = nmos.replace('M7', 'M8').replace('nmos_lv_ckt', 'nmos_ulv_ckt');
  await paste(dlg, [nmos, other, pmos, models]);
  const pick = dlg.locator('[data-lines-choice="nfet_lv"]');
  await expect(pick).toHaveValue('');
  await expect(pick.locator('option')).toHaveText(['which model?', 'nmos_lv_ckt', 'nmos_ulv_ckt']);
  await expect(dlg.locator('[data-lines-left]')).toHaveText('');
  await expect(dlg.locator('[data-lines-told]')).toHaveText(
    'mypdk: pfet_lv is pmos_lv_ckt, models from top.scs, tt, which model is nfet_lv',
  );
  expect(await textOf(dlg)).toMatch(/^Mtail .* nfet_lv /m);
  await dlg.screenshot({ path: `${SCREENS}/process-lines-choice.png` });
  await pick.selectOption('nmos_ulv_ckt');
  expect(await textOf(dlg)).toMatch(/^Mtail .* nmos_ulv_ckt /m);
  await expect(pick).toBeVisible();

  // A click on a button under the field reaches it, although the field folds.
  await pick.focus();
  await dlg.locator('[data-spice-copy]').click();
  await expect(dlg.locator('[data-spice-copy]')).toHaveText('Copied ✓');
  await expect(dlg.locator('[data-lines-field]')).toHaveCount(0);
  expect(await words(dlg.locator('[data-lines-facts]'))).toMatch(/^nfet_lv is nmos_ulv_ckt /);

  // The field stays open while it is typed in, also with every line in place. A line without a length
  // makes it red.
  await dlg.locator('[data-lines-edit]').click();
  const field = dlg.locator('[data-lines-field]');
  await expect(pick).toHaveValue('nmos_ulv_ckt');
  await field.fill([nmos, pmos.replace('l=180n ', ''), models].join('\n'));
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(await words(dlg.locator('[data-lines-left]'))).toBe('✗ Line 2: M9 has no length l.');
  await dlg.screenshot({ path: `${SCREENS}/process-lines-fault.png` });
  await field.fill([nmos, pmos].join('\n'));
  await field.press('End');
  await expect(dlg.locator('[data-lines-left]')).toHaveText('1 left to set: models');
  await field.press('Enter');
  await field.pressSequentially(models);
  expect(await words(dlg.locator('[data-lines-facts]'))).toBe(
    'nfet_lv is nmos_lv_ckt pfet_lv is pmos_lv_ckt models from top.scs, tt',
  );
  await expect(field).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(field).toHaveCount(0);
  await expect(dlg.locator('[data-lines-told]')).toContainText('nfet_lv is nmos_lv_ckt');

  // A click on another simulator takes the focus from the field too.
  await dlg.locator('[data-lines-edit]').click();
  await expect(field).toBeFocused();
  await choose(dlg, 'hspice');
  await expect(field).toHaveValue('');
  await choose(dlg, 'spectre');
  await expect(field).toHaveCount(0);
  await expect(dlg.locator('[data-lines-facts]')).toContainText('nfet_lv is nmos_lv_ckt');
});

test('process lines: the models follow the corner by its name, and are asked for otherwise', async ({
  page,
}) => {
  await openSheet(page, [...TABLES, table('nfet_lv', 'n', 'ss'), table('pfet_lv', 'p', 'ss')]);
  let dlg = await openExport(page);
  await choose(dlg, 'spectre');
  await paste(dlg, SPECTRE);
  await expect(dlg.locator('[data-lines-edit]')).toBeFocused();
  await page.keyboard.press('Escape');

  await designateNominal(page, 'ss');
  dlg = await openExport(page);
  expect(await words(dlg.locator('[data-lines-facts]'))).toContain('models from top.scs, ss');
  const text = await textOf(dlg);
  expect(text).toMatch(/^include "\/pdk\/mypdk\/models\/top\.scs" section=ss$/m);
  expect(text.replace(/\n\/\/ +/g, ' ')).toContain('have ss in the place of tt');

  // This line names no corner, so it is used at ss as it is and says nothing of tt.
  const SLOW = [...SPECTRE.slice(0, 2), SPECTRE[2].replace('tt', 'slow')];
  await dlg.locator('[data-lines-edit]').click();
  await paste(dlg, SLOW);
  await expect(dlg.locator('[data-lines-edit]')).toBeFocused();
  expect(await words(dlg.locator('[data-lines-facts]'))).toContain(
    'models from top.scs, slow used as given for ss, because no line names a corner',
  );
  expect((await textOf(dlg)).replace(/\n\/\/ +/g, ' ')).toContain(
    'the lines that load the models name no corner, so they are used as given, for ss',
  );
  await dlg.screenshot({ path: `${SCREENS}/process-lines-as-given.png` });
  await page.keyboard.press('Escape');
  await designateNominal(page, 'tt');
  dlg = await openExport(page);
  await expect(dlg.locator('[data-lines-facts]')).toContainText('models from top.scs, tt');
  await dlg.locator('[data-lines-edit]').click();
  await paste(dlg, '');
  await page.keyboard.press('Delete');
  await expect(dlg.locator('[data-lines-left]')).toHaveText(/^3 left to set/);
  await page.keyboard.press('Escape');

  await designateNominal(page, 'ss');
  dlg = await openExport(page);
  await paste(dlg, SLOW);
  await expect(dlg.locator('[data-lines-edit]')).toBeFocused();
  await page.keyboard.press('Escape');
  await designateNominal(page, 'tt');
  dlg = await openExport(page);
  await expect(dlg.locator('[data-lines-field]')).toHaveValue(SPECTRE.slice(0, 2).join('\n'));
  await expect(dlg.locator('[data-lines-left]')).toHaveText('1 left to set: models at tt');
  const without = await textOf(dlg);
  expect(without).not.toMatch(/^include/m);
  expect(without.replace(/\n\/\/ +/g, ' ')).toContain(
    'no models are loaded: the line that loads them is for ss, and it does not show how to load them for tt',
  );
  await dlg.screenshot({ path: `${SCREENS}/process-lines-corner.png` });

  // Lines that name another corner than the design has its corner, and the netlist says so.
  await paste(dlg, [...SPECTRE.slice(0, 2), SPECTRE[2].replace('tt', 'ff')]);
  await expect(dlg.locator('[data-lines-edit]')).toBeFocused();
  await expect(dlg.locator('[data-lines-facts]')).toContainText('models from top.scs, tt');
  const moved = await textOf(dlg);
  expect(moved).toMatch(/^include "\/pdk\/mypdk\/models\/top\.scs" section=tt$/m);
  expect(moved.replace(/\n\/\/ +/g, ' ')).toContain(
    'the lines that load the models are for ff, and here they have tt in the place of ff',
  );
  await dlg.locator('[data-lines-edit]').click();
  await expect(dlg.locator('[data-lines-field]')).toHaveValue(SPECTRE.join('\n'));
});
