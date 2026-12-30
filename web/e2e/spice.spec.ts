import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { stage, typeValue } from './circuit';
import {
  loadDemo,
  loadDemoPair,
  loadSheetFile,
  addSheet,
  confirmImport,
  deviceDetails,
  openAddMenu,
} from './helpers';

// The netlist export: the run on screen written as a netlist with its verdict in the header, offered
// for copying and download; refused, with the engine's reason quoted, for a design not found. The lines
// that a designer pastes for a process are in processlines.spec.ts.

const SCREENS = 'e2e/__screens__';

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

test('netlist export: the 5T OTA is written as a netlist with its verdict, copied and downloaded', async ({
  page,
  context,
}) => {
  const errors = watchErrors(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    /^(compliant|non-compliant)$/,
  );
  const verdict = await sp.locator('[data-feasibility]').getAttribute('data-verdict');

  await sp.locator('.sexpmenu summary').click();
  await sp.locator('[data-spice-open]').click();
  const dlg = page.locator('[data-spice-export="netlist"]');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('[data-spice-verdict]')).toHaveAttribute('data-spice-verdict', verdict!);
  const pre = dlg.locator('[data-spice-text]');
  await expect(pre).toContainText('* 5T OTA, sized on characterization tables');
  await expect(pre).toContainText(`* verdict: ${verdict}`);
  // The header: the title, the condition, the verdict, the tables the blocks are sized on (the
  // p-channel blocks read the one p-channel table loaded, which they are bound to), and why the
  // cards take no process's form (the demo tables declare none).
  const head = (await pre.innerText()).split('\n');
  expect(head.slice(1, 5)).toEqual([
    '* condition tt',
    `* verdict: ${verdict} at tt`,
    '* tables: nmos_demo (bias.ref, tail, in, inr); pmos_twin (ldr, ld)',
    '* process: the tables declare none (no # pdk: header), and no line names these',
  ]);
  // How each width is written, as copies of one finger, and which transistors share one width
  // of copy; the temperature; then the cards.
  const temp = head.indexOf('.temp 27');
  const rules = head.slice(5, temp);
  expect(rules.filter((l) => !l.startsWith('*   '))).toEqual([
    '* widths: each transistor is m copies in parallel (m=), and each copy is one',
    '* matched transistors: those of one model and one L that share a gate node or',
  ]);
  expect(head[temp + 1]).toMatch(/^Mbias_ref .* m=\d+$/);
  // Six transistors on the sheet's wires, ground as node 0, the bias current and the supply.
  const text = await pre.innerText();
  const ms = text.split('\n').filter((l) => /^M\w+ /.test(l));
  // In the sheet's block order.
  expect(ms.map((l) => l.split(' ')[0])).toEqual([
    'Mbias_ref',
    'Mtail',
    'Min',
    'Mldr',
    'Minr',
    'Mld',
  ]);
  expect(ms.find((l) => l.startsWith('Mtail '))).toMatch(
    /^Mtail +tail +vbn +0 +0 +nmos_demo +W=[\d.]+u +L=[\d.]+u +m=\d+$/,
  );
  expect(text).toMatch(/^Iiref +vdd +vbn +\S+$/m);
  expect(text).toMatch(/^Vvdd +vdd +0 +1\.8$/m);
  expect(text).toMatch(/^CCL +out +0 +2p$/m);
  // The output is held by the loop the sheet declares, and the other input is driven at AC.
  expect(text).toMatch(/^Eloop_out +vinn +vinn_dc +out_loop +out_ref +1k$/m);
  expect(text).toMatch(/^Vvinp +vinp +0 +\S+ +AC +1$/m);
  expect(text).toMatch(/^\.op\n\.ac dec 20 1 10G\n\.control\n/m);
  expect(text.trimEnd().endsWith('.end')).toBe(true);
  expect(text).not.toMatch(/operating point/);

  // The operating point as comments, on request; no card is added.
  await dlg.locator('[data-spice-op]').check();
  await expect(pre).toContainText('* Mtail operating point: id=');
  await dlg.screenshot({ path: `${SCREENS}/spice-export.png` });

  await dlg.locator('[data-spice-copy]').click();
  await expect(dlg.locator('[data-spice-copy]')).toHaveText('Copied ✓');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await pre.innerText());

  const [file] = await Promise.all([
    page.waitForEvent('download'),
    dlg.locator('[data-spice-download]').click(),
  ]);
  expect(file.suggestedFilename()).toBe('5t-ota.sp');

  // The p-channel blocks are bound to the one p-channel table loaded and carry its name; no card
  // is written with a generic model name, and the header says of none that it is.
  expect(text).toMatch(/^Mld +out +mir +vdd +vdd +pmos_twin /m);
  expect(text).toMatch(/^Mldr +mir +mir +vdd +vdd +pmos_twin /m);
  expect(text).not.toContain('generic name');

  // Tab stays inside the dialog; Escape closes it and gives focus back to the button.
  for (let k = 0; k < 6; k++) await page.keyboard.press('Tab');
  expect(await dlg.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect(sp.locator('.sexpmenu summary')).toBeFocused();
  expect(errors).toEqual([]);
});

test('netlist export: an undetermined design is refused, with the engine’s reason quoted', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await loadDemo(page);
  const past = stage('Drain at twice a typed voltage', 3);
  await loadSheetFile(page, past);
  await addSheet(page, past.title);
  const sp = page.locator('.grid .panel').last();
  // A drain voltage the demo table does not hold: the design is undetermined.
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  const values = sp.locator('[data-finding-values]');
  await expect(values).toHaveText(/VDS of M1 [\d.]+\sV\s\/\s1\.2\sV, the end of its table/);
  // The panel gives the values and the hint in one line, and the dialog gives each as a sentence.
  const [found, hint] = await Promise.all(
    [values, sp.locator('[data-finding-hint]')].map(async (part) =>
      (await part.innerText()).replace(/^\?\s*/, '').trim(),
    ),
  );
  const reason = `${found}. ${hint[0].toUpperCase()}${hint.slice(1)}.`;

  await sp.locator('.sexpmenu summary').click();
  await sp.locator('[data-spice-open]').click();
  const dlg = page.locator('[data-spice-export="refused"]');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('[data-spice-refusal]')).toContainText('No netlist for this result.');
  await expect(dlg.locator('[data-spice-refusal]')).toContainText('The design is undetermined.');
  // The quote is the panel's own reason, line for line.
  const quoted = await dlg.locator('[data-spice-reason]').innerText();
  expect(quoted.replace(/\s+/g, ' ').trim()).toBe(reason.replace(/\s+/g, ' ').trim());
  // A name from the sheet is set apart in the quote, as on the panel.
  await expect(
    dlg.locator('[data-spice-reason] code.name', { hasText: /^M1$/ }).first(),
  ).toBeVisible();
  await expect(dlg.locator('[data-spice-text]')).toHaveCount(0);
  // Copy and Download keep their place, disabled, with the reason they are.
  for (const b of ['[data-spice-copy]', '[data-spice-download]']) {
    await expect(dlg.locator(b)).toHaveAttribute('aria-disabled', 'true');
    await expect(dlg.locator(b)).toHaveAttribute('aria-describedby', 'spice-why');
  }
  // As drawn: no option and no line under the buttons; the banner is their reason.
  await expect(dlg.locator('[data-spice-op]')).toHaveCount(0);
  await dlg.screenshot({ path: `${SCREENS}/spice-refused.png` });
  await dlg.locator('[data-dialog-close]').click();
  await expect(dlg).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('netlist export: for a value to correct, the refusal quotes the message at its field', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page, 'SC settling to OTA spec');
  const sp = page.locator('.grid .panel').last();
  await typeValue(sp, 'L of in', '5u');
  const message = await sp.locator('[data-file-message]').innerText();
  expect(message).toContain('5\u00a0µm');
  // The verdict line names the field by the same words.
  await expect(sp.locator('[data-to-correct]')).toContainText('1 to correct: L of in');

  await sp.locator('.sexpmenu summary').click();
  await sp.locator('[data-spice-open]').click();
  const dlg = page.locator('[data-spice-export="refused"]');
  await expect(dlg.locator('[data-spice-refusal]')).toContainText('as the sheet panel shows it:');
  expect(await dlg.locator('[data-spice-reason]').innerText()).toBe(`L of in: ${message}`);
  await dlg.screenshot({ path: `${SCREENS}/spice-refused-value.png` });
});

test('netlist export: a table of any process states its cards and its models, and the netlist opens again', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const [device, models] = ['netlist-device: X1 d g s b', "netlist-models: .lib '/pdk/top.l' tt"];
  const table = (name: string, type: 'n' | 'p') => ({
    name: `${name}.mostab.csv`,
    mimeType: 'text/csv',
    buffer: Buffer.from(
      readFileSync('e2e/fixtures/demo-few-steps.mostab.csv', 'utf8')
        .replace(
          /^# device: .*$/m,
          `# device: ${name}\n# ${device} ${name}_mac l=130n w=1u nf=1 multi=1 sa=0\n# ${models}`,
        )
        .replace(/^# polarity: .*$/m, `# polarity: ${type}`),
    ),
  });
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles([table('nch_lvt', 'n'), table('pch_lvt', 'p')]);
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText('nch_lvt');
  await addSheet(page, '5T OTA');
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    /^(compliant|non-compliant)$/,
  );

  await sp.locator('.sexpmenu summary').click();
  await sp.locator('[data-spice-open]').click();
  const dlg = page.locator('[data-spice-export="netlist"]');
  // The row of a process whose tables have the lines asks for nothing. These name no process, so each
  // has a row of its own.
  await expect(dlg.locator('[data-lines-row="nch_lvt"]')).toHaveText(
    /^nch_lvt\s+nch_lvt is nch_lvt_mac\s+models from top\.l, tt\s+from the tables$/,
  );
  await expect(dlg.locator('[data-lines-field], [data-lines-edit]')).toHaveCount(0);
  const text = await dlg.locator('[data-spice-text]').innerText();
  const size = String.raw`[\d.]+u`;
  const card = (nodes: string, model: string): RegExp =>
    new RegExp(`^XM\\w+ +${nodes} +${model} +l=${size} +w=${size} +nf=1 +multi=\\d+$`, 'm');
  expect(text).toMatch(card('tail +vbn +0 +0', 'nch_lvt_mac'));
  expect(text).toMatch(card('out +mir +vdd +vdd', 'pch_lvt_mac'));
  expect(text.match(/^\.lib .*$/gm)).toEqual([".lib '/pdk/top.l' tt"]);
  await dlg.screenshot({ path: `${SCREENS}/spice-export-own-lines.png` });
  await page.keyboard.press('Escape');

  // The table says the model and the unit of its netlist, so the sheet opens without the screen that
  // asks for them.
  const menu = await openAddMenu(page);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    menu.locator('[data-new="netlist"]').click(),
  ]);
  await chooser.setFiles({ name: '5t.sp', mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(page.locator('.sheet:visible [data-left-to-set]')).toBeVisible();
  await expect(page.locator('[data-netlist-screen]')).toHaveCount(0);
  const values = await page
    .locator('.sheet:visible input')
    .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  expect(values).toEqual(expect.arrayContaining(['500 n', '1 µ', '700 n']));

  // Both lines stand in the details of the table.
  await expect(await deviceDetails(page)).toContainText(".lib '/pdk/top.l' tt");
  expect(errors).toEqual([]);
});
