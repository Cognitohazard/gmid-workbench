import { test, expect, type Locator, type Page } from '@playwright/test';
import { loadDemoPair, pickSheet, addSheet } from './helpers';

// The comparison of a sheet with a netlist: opened from the list of `Compare`, it lists every place
// where the two circuits differ. The line beside the wiring then carries the result, and opens it again.

const SCREENS = 'e2e/__screens__';

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** The parts of a five-transistor OTA as a schematic editor writes them, with the ports in the order
 *  and with the names that `ports` gives: input, inverting input, output, bias, supply and ground. The
 *  fingers are as wide as those of the demo tables. */
const ota = (
  ports: string,
  { change = (l: string) => l, model = (type: 'n' | 'p') => `sky130_fd_pr__${type}fet_01v8` } = {},
): string => {
  const [inp, inn, out, bias, vdd, vss] = ports.split(' ');
  const [n, p] = [model('n'), model('p')];
  return [
    '* a schematic of the test',
    `.subckt ota_5t ${ports}`,
    `XM1 net1 ${bias} ${vss} ${vss} ${n} L=0.5 W=8 nf=16 mult=1 m=1`,
    `XM2 ${bias} ${bias} ${vss} ${vss} ${n} L=0.5 W=8 nf=16 mult=1 m=1`,
    `XM3 net2 ${inp} net1 ${vss} ${n} L=1 W=12 nf=24 mult=1 m=1`,
    `XM4 ${out} ${inn} net1 ${vss} ${n} L=1 W=12 nf=24 mult=1 m=1`,
    `XM5 net2 net2 ${vdd} ${vdd} ${p} L=0.7 W=6 nf=12 mult=1 m=1`,
    `XM6 ${out} net2 ${vdd} ${vdd} ${p} L=0.7 W=6 nf=12 mult=1 m=1`,
    '.ends',
    '.end',
  ]
    .map(change)
    .join('\n');
};
const NAMED = 'vinp vinn out ib vdd vss';
const OTHER = 'PLUS MINUS VOUT IB VDD VSS';

/** A sheet panel with a library sheet on the demo tables, the 5T OTA unless a test names another. */
async function sheetPanel(page: Page, title = '5T OTA'): Promise<Locator> {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, title);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-wiring]')).toHaveText('wiring clean');
  return sp;
}
const line = (sp: Locator): Locator => sp.locator('[data-netlist-compare]');
const compare = (sp: Locator): Locator => sp.getByRole('button', { name: 'Compare', exact: true });
/** Opens the comparison with a netlist, and gives the picker for its file. */
async function openPicker(page: Page, sp: Locator) {
  await compare(sp).click();
  const panel = sp.locator('[data-compare-panel]');
  await panel.locator('.qtrigger').click();
  const netlist = panel.getByRole('option', { name: 'a netlist…' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), netlist.click()]);
  return chooser;
}
const dialog = (page: Page): Locator => page.locator('[data-netlist-dialog]');

/** Give the comparison a file. */
async function openFile(page: Page, sp: Locator, text: string, name = 'ota.spice') {
  const chooser = await openPicker(page, sp);
  await chooser.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(dialog(page)).not.toHaveAttribute('data-netlist-dialog', 'open');
}
/** Open another file from the dialog. */
async function openAnother(page: Page, text: string, name = 'ota.spice') {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    dialog(page).locator('[data-netlist-another]').click(),
  ]);
  await chooser.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(dialog(page)).not.toHaveAttribute('data-netlist-dialog', 'open');
}
const port = (page: Page, name: string): Locator => dialog(page).locator(`[data-port="${name}"]`);
const question = (page: Page, of: 'device' | 'ports' | 'parts'): Locator =>
  dialog(page).locator(`[data-question="${of}"]`);
/** Say that each demo device is the device of the netlist. A question goes away with its answer. */
async function sameDevices(page: Page) {
  await expect(question(page, 'device')).toHaveCount(2);
  for (const left of [1, 0]) {
    await question(page, 'device').first().locator('[data-same-device="true"]').click();
    await expect(question(page, 'device')).toHaveCount(left);
  }
}
/** A closed line of the result by its key, and the same line open. */
const closed = (page: Page, key: string): Locator => dialog(page).locator(`[data-line="${key}"]`);
async function opened(page: Page, key: string): Promise<Locator> {
  const button = closed(page, key).locator('[data-closed-line]');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  return closed(page, key);
}
/** The cells of the row of a difference. */
const cells = (difference: Locator): Locator =>
  difference.locator('[role="row"]').first().locator('[role="cell"]');
const SAME = 'The sheet and the netlist are the same circuit.';

test('a sheet is the circuit of the netlist that the app writes from it', async ({ page }) => {
  const errors = watchErrors(page);
  const sp = await sheetPanel(page);
  await expect(line(sp)).toHaveCount(0);
  await sp.locator('.sexpmenu summary').click();
  await sp.locator('[data-spice-open]').click();
  const text = await page.locator('[data-spice-text]').innerText();
  await page.locator('[data-dialog-close]').click();

  await openFile(page, sp, text, '5t-ota.sp');
  const dlg = dialog(page);
  await expect(dlg).toHaveAttribute('data-netlist-dialog', 'compared');
  await expect(dlg.locator('[data-difference]')).toHaveCount(0);
  await expect(dlg.locator('[data-no-difference]')).toHaveText(SAME);
  // Nothing is asked, and each closed line says what was found.
  await expect(dlg.locator('[data-question]')).toHaveCount(0);
  await expect(closed(page, 'transistors')).toContainText('all 6 found, W and L equal in all 6');
  await expect(closed(page, 'ports')).toContainText('all 5 found');
  await expect(closed(page, 'ports')).not.toContainText('not checked');
  await expect(dlg.locator('[data-port]')).toHaveCount(0);
  await opened(page, 'ports');
  await expect(dlg.locator('[data-port-by="names"]')).toHaveCount(5);
  await expect(closed(page, 'notes')).toHaveCount(0);

  // A part that does nothing is no difference, and a note names it.
  const idle = ['Roff out vdd 1k m=0', 'Rshort out out 1k'];
  await openAnother(page, text.replace(/^\.end$/m, [...idle, '.end'].join('\n')), '5t-ota.sp');
  await expect(dlg.locator('[data-no-difference]')).toHaveText(SAME);
  await expect(closed(page, 'notes')).toContainText('2');
  await opened(page, 'notes');
  await expect(closed(page, 'notes')).toContainText('Roff has zero copies, so it is left out.');
  await expect(closed(page, 'notes')).toContainText(
    'Rshort has both ends on one node, so it is left out.',
  );
  await dlg.screenshot({ path: `${SCREENS}/netlist-notes.png` });

  // Escape closes it and gives focus back to the button. The line now carries the result.
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect(line(sp)).toHaveText('✓ same circuit as 5t-ota.sp');
  await expect(line(sp)).toHaveAttribute('data-netlist-compare', 'same');
  await expect(compare(sp)).toBeFocused();
  // The line opens the result again, with no question for a file.
  await line(sp).click();
  await expect(dlg).toHaveAttribute('data-netlist-dialog', 'compared');
  await page.keyboard.press('Escape');

  // Another sheet has not been compared yet.
  await pickSheet(sp, 'Two-stage Miller OTA');
  await expect(line(sp)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('each difference is a row that opens, and names what to look at again', async ({ page }) => {
  const errors = watchErrors(page);
  const sp = await sheetPanel(page);
  await openFile(
    page,
    sp,
    ota(NAMED, {
      change: (l) =>
        l.startsWith('XM1 ')
          ? l.replace('W=8 nf=16', 'W=16 nf=32')
          : l === '.ends'
            ? 'XM9 out en vss vss sky130_fd_pr__nfet_01v8 L=0.15 W=1 nf=1 mult=1 m=1\nM8 out en\n.ends'
            : l,
    }),
  );
  const dlg = dialog(page);
  const differences = dlg.locator('[data-difference]');
  await expect(differences).toHaveCount(2);
  await expect(dlg.locator('[role="columnheader"]')).toHaveText([
    '2 differences',
    'sheet',
    'netlist',
  ]);
  const [part, width] = [differences.nth(0), differences.nth(1)];
  await expect(cells(part)).toHaveText([
    /XM9$/,
    'no such part',
    'n-channel transistor',
    /^look at .* and \d+ more results$/,
  ]);
  await expect(cells(width)).toHaveText([/W of tail$/, /^1\s× bias\.ref$/, /^2\s× bias\.ref$/]);

  // A click anywhere on the row lands on its button, so the test has to force it on a cell. In the
  // open row the full sentence takes the place of the short line.
  const more = part.locator('[data-difference-more]');
  await expect(more).toHaveCount(0);
  await part.locator('[data-look]').click({ force: true });
  await expect(more).toContainText('XM9 out en vss vss sky130_fd_pr__nfet_01v8');
  await expect(more).toContainText('It adds a drain at out.');
  await expect(more).toContainText(/Look at .*Rout.* again, because they read a part there\./);
  await expect(part.locator('[data-look]')).toHaveCount(0);
  // The keys open and close a row too.
  const opener = width.locator('button');
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(opener).toHaveAttribute('aria-expanded', 'true');
  await expect(width).toContainText(/tail has [\d.]+\sµm and bias\.ref has [\d.]+\sµm/);
  await page.keyboard.press('Space');
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await cells(width).nth(2).click({ force: true });
  await expect(opener).toHaveAttribute('aria-expanded', 'true');

  // The load of the sheet is listed, and it does not count.
  await expect(closed(page, 'extra')).toContainText('CL and iref of bias only in the sheet');
  await expect((await opened(page, 'extra')).locator('[data-only-in="sheet"]')).toContainText('CL');
  // A line that can hold a part and is not read stands in the open, with its reason.
  await expect(dlg.locator('[data-not-read]')).toContainText('M8 out en');
  await expect(closed(page, 'unread')).toContainText(/1 can hold a part, \d+ describes? no part/);
  // The table of the pairs opens in place.
  await opened(page, 'transistors');
  await expect(dlg.locator('[data-pairs] tbody')).toHaveCount(6);
  await expect(dlg.locator('[data-pairs]')).toContainText('sky130_fd_pr__pfet_01v8');
  await expect(dlg.locator('[data-pairs]')).toContainText('nmos_demo');
  await dlg.screenshot({ path: `${SCREENS}/netlist-compare.png` });

  await dlg.locator('[data-dialog-close]').click();
  await expect(line(sp)).toHaveText('differs from ota.spice in 2 places');
  await expect(line(sp)).toHaveAttribute('data-netlist-compare', 'open');
  // A difference is not a fault of the design: the verdict stays.
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    /^(compliant|non-compliant)$/,
  );
  expect(errors).toEqual([]);
});

test('fingers of another width than those of the tables are a row', async ({ page }) => {
  const sp = await sheetPanel(page);
  const wide = (l: string): string => l.replace('W=12 nf=24', 'W=12 nf=4');
  await openFile(page, sp, ota(NAMED, { change: wide }));
  const row = dialog(page).locator('[data-difference]');
  await expect(cells(row)).toHaveText([/finger width of in and inr$/, /^500\snm$/, /^3\sµm$/]);
  await row.locator('button').click();
  await expect(row).toContainText(/XM4 is 4\s×\s3\sµm/);
  await expect(row).toContainText(/Draw fingers of about 500\snm in the schematic, or load tables/);
  await dialog(page).screenshot({ path: `${SCREENS}/netlist-compare-fingers.png` });
});

test('the ports that only the circuit pairs are asked about once', async ({ page }) => {
  const errors = watchErrors(page);
  const sp = await sheetPanel(page);
  await openFile(page, sp, ota('PLUS MINUS VOUT IB VDD VSS'));
  const dlg = dialog(page);
  // The names of the netlist are its own, so the circuit alone pairs the ports.
  await expect(dlg.locator('[data-difference]')).toHaveCount(0);
  const asked = question(page, 'ports');
  await expect(asked).toContainText(/Is \w+ the node \w+, \w+ the node \w+ and \w+ the node \w+\?/);
  await expect(asked).toContainText(/vin[pn] the node (PLUS|MINUS)/);
  await expect(closed(page, 'ports')).toContainText('all 5 found, 3 not checked');
  await asked.locator('[data-ports-why]').click();
  await expect(asked).toContainText('Only the connections pair these ports.');
  // "no" opens the list of ports, with the focus on the first that is asked about.
  await asked.locator('[data-ports-right="false"]').click();
  await expect(dlg.locator('[data-port]')).toHaveCount(5);
  await expect(
    dlg.locator('[data-port-by="circuit"] select').filter({ has: page.locator(':scope:focus') }),
  ).toHaveCount(1);
  for (const p of ['vinp', 'vinn']) {
    await expect(port(page, p)).toHaveAttribute('data-port-by', 'circuit');
    await expect(port(page, p)).toContainText('from the circuit, not checked');
  }
  const found = await port(page, 'vinp').locator('select').inputValue();
  const other = await port(page, 'vinn').locator('select').inputValue();
  expect([found, other].sort()).toEqual(['minus', 'plus']);

  // The designer says that vinp is the other one.
  await port(page, 'vinp').locator('select').selectOption(other);
  await expect(dlg.locator('[data-difference]')).toHaveCount(1);
  await expect(cells(dlg.locator('[data-difference]'))).toHaveText([
    /vinp and vinn$/,
    /^gates of inr? and inr?$/,
    /^gates of inr? and inr?$/,
  ]);
  await expect(port(page, 'vinp')).toContainText('your choice');
  // One choice settles both: vinn gets the node that vinp leaves.
  await expect(port(page, 'vinn')).toContainText('exchanged with vinp');
  await expect(port(page, 'vinn').locator('select')).toHaveValue(found);
  await expect(asked).toContainText('Is out the node VOUT?');
  await expect(asked).toContainText(
    'Only the connections pair this port, so a wrong name does not show.',
  );
  // Taken back, the circuit pairs it again.
  await port(page, 'vinp').locator('select').selectOption('');
  await expect(dlg.locator('[data-difference]')).toHaveCount(0);

  // After an answer the focus moves to the next question, and after the last one to the first line.
  const same = (k: number): Locator =>
    question(page, 'device').nth(k).locator('[data-same-device="true"]');
  await same(0).click();
  await expect(question(page, 'device')).toHaveCount(1);
  await expect(same(0)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(asked.locator('[data-ports-right="true"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(asked).toHaveCount(0);
  await expect(closed(page, 'transistors').locator('[data-closed-line]')).toBeFocused();
  await expect(dlg.locator('[data-port-by="choice"]')).toHaveCount(3);
  await expect(closed(page, 'ports')).not.toContainText('not checked');
  await expect(dlg.locator('[data-no-difference]')).toHaveText(SAME);
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect(line(sp)).toHaveText('✓ same circuit as ota.spice');
  expect(errors).toEqual([]);
});

test('a device that the names do not tell apart is asked about', async ({ page }) => {
  const errors = watchErrors(page);
  const sp = await sheetPanel(page);
  await openFile(page, sp, ota(NAMED));
  const dlg = dialog(page);
  // One question for each pair of names, with no answer in advance.
  const asked = question(page, 'device');
  await expect(asked).toHaveCount(2);
  await expect(asked.first()).toContainText(
    'Is nmos_demo the same device as sky130_fd_pr__nfet_01v8?',
  );
  await expect(asked.locator('[aria-pressed="true"]')).toHaveCount(0);
  await expect(dlg.locator('[data-difference]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(line(sp)).toHaveText('same circuit as ota.spice, 2 device types not checked');

  await line(sp).click();
  await sameDevices(page);
  await expect(dlg.locator('[data-no-difference]')).toHaveText(SAME);
  // The answers are a closed line, where each can be changed.
  const answers = closed(page, 'answers');
  await expect(answers).toContainText(
    'nmos_demo is sky130_fd_pr__nfet_01v8, pmos_twin is sky130_fd_pr__pfet_01v8',
  );
  await opened(page, 'answers');
  const nmos = answers.locator('[data-device-type="sky130_fd_pr__nfet_01v8"]');
  await expect(nmos.locator('[data-same-device="true"]')).toHaveAttribute('aria-pressed', 'true');
  await nmos.locator('[data-same-device="false"]').click();
  await expect(nmos.locator('[data-same-device="false"]')).toBeFocused();
  await expect(answers).toContainText('nmos_demo is not sky130_fd_pr__nfet_01v8');
  await expect(cells(dlg.locator('[data-difference]'))).toHaveText([
    /device of bias\.ref and 3 more$/,
    'nmos_demo',
    'sky130_fd_pr__nfet_01v8',
  ]);
  await dlg.screenshot({ path: `${SCREENS}/netlist-device-types.png` });
  // The answer holds for the next file of the same schematic.
  await openAnother(page, ota(NAMED), 'again.spice');
  await expect(dlg.locator('[data-difference]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(line(sp)).toHaveText('differs from again.spice in 1 place');
  expect(errors).toEqual([]);
});

test('parts that fit in two ways are asked about, and many ports are asked about together', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const sp = await sheetPanel(page, 'Differential pair + tail');
  // No name of the netlist is one of the sheet, so each input device can be either of the two.
  const pair = `* a pair
.subckt pair a b c d supply ground
XA c a t ground sky130_fd_pr__nfet_01v8 L=0.5 W=12 nf=4 mult=1 m=1
XB d b t ground sky130_fd_pr__nfet_01v8 L=0.5 W=12 nf=4 mult=1 m=1
XT t r ground ground sky130_fd_pr__nfet_01v8 L=0.5 W=8 nf=16 mult=1 m=1
XR r r ground ground sky130_fd_pr__nfet_01v8 L=0.5 W=8 nf=16 mult=1 m=1
M1 c
M2 c
M3 c
M4 c
.ends
.end`;
  await openFile(page, sp, pair, 'pair.spice');
  const dlg = dialog(page);
  const parts = question(page, 'parts');
  await expect(parts).toContainText('in and in_b can each be XA or XB.');
  // Three of the lines that were not read stand in the open, and the closed line has all of them.
  await expect(dlg.locator('[data-not-read] .remark')).toHaveCount(3);
  await expect(dlg.locator('[data-not-read]')).toContainText(
    '1 more is listed under Lines not read.',
  );
  await expect((await opened(page, 'unread')).locator('.remark')).toHaveCount(4);

  await parts.locator('[data-decide]').first().selectOption('XB');
  await expect(parts).toHaveCount(0);
  // The next question has the focus. The four ports are counted, and their list is open.
  await expect(question(page, 'device').locator('[data-same-device="true"]')).toBeFocused();
  const ports = question(page, 'ports');
  await expect(ports).toContainText('Are these 4 ports paired correctly?');
  await expect(dlg.locator('[data-port-by="circuit"] select')).not.toHaveCount(0);
  // The list stays open when a choice leaves fewer ports to ask about.
  const first = dlg.locator('[data-port="vinp"] select');
  await first.selectOption('a');
  await expect(first).toBeVisible();
  await expect(ports).not.toContainText('Are these 4 ports');
  expect(errors).toEqual([]);
});

test('a model that nothing tells about is asked about, and pasted text is read', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const sp = await sheetPanel(page);
  // The picker is cancelled, and the text is pasted.
  await openPicker(page, sp);
  const dlg = dialog(page);
  await expect(dlg).toHaveAttribute('data-netlist-dialog', 'open');
  await expect(dlg.locator('[data-netlist-take]')).toHaveAttribute('aria-disabled', 'true');
  await dlg
    .locator('[data-netlist-paste]')
    .fill(ota(NAMED, { model: (type) => (type === 'n' ? 'nch_lvt' : 'x33') }));
  await dlg.locator('[data-netlist-take]').click();

  await expect(dlg).toHaveAttribute('data-netlist-dialog', 'questions');
  // One question for each model, then the unit and the finger width once for both.
  await expect(dlg.locator('[data-netlist-question]')).toHaveCount(4);
  const nch = dlg.locator('[data-netlist-question="nch_lvt"]');
  await expect(nch).toContainText('Is nch_lvt n-channel or p-channel?');
  await expect(nch).toContainText('from the name');
  await expect(nch.locator('[data-answer="n"]')).toHaveAttribute('aria-pressed', 'true');
  const x33 = dlg.locator('[data-netlist-question="x33"]');
  await expect(x33.locator('[aria-pressed="true"]')).toHaveCount(0);
  await dlg.screenshot({ path: `${SCREENS}/netlist-questions.png` });
  await expect(dlg.locator('[data-netlist-answer]')).toHaveAttribute('aria-disabled', 'true');
  await x33.locator('[data-answer="p"]').click();
  await dlg.locator('[data-netlist-question="unit"] [data-answer="um"]').click();
  await dlg.locator('[data-netlist-question="width"] [data-answer="one"]').click();
  await dlg.locator('[data-netlist-answer]').click();

  await expect(dlg).toHaveAttribute('data-netlist-dialog', 'compared');
  await opened(page, 'transistors');
  await expect(dlg.locator('[data-pairs]')).toContainText(/288\sµm/);

  // The answers are a closed line of the result, and one of them is changed.
  const answers = closed(page, 'answers');
  await expect(answers).toContainText('nch_lvt is n-channel, x33 is p-channel and 2 more');
  await opened(page, 'answers');
  await expect(answers).toContainText(
    'nch_lvt is n-channel, x33 is p-channel, L and W are in µm, W is the width of one finger',
  );
  await dlg.locator('[data-change-answers]').click();
  await expect(dlg).toHaveAttribute('data-netlist-dialog', 'questions');
  await expect(dlg.locator('[aria-pressed="true"]')).toHaveCount(4);
  await expect(x33.locator('[data-answer="p"]')).toHaveAttribute('aria-pressed', 'true');
  await dlg.locator('[data-netlist-question="width"] [data-answer="all"]').click();
  await dlg.locator('[data-netlist-answer]').click();
  await expect(answers).toContainText('W is the width of all fingers');
  await expect(dlg.locator('[data-pairs]')).toContainText(/12\sµm/);
  await expect(dlg.locator('[data-difference]')).toHaveCount(0);
  await sameDevices(page);
  await page.keyboard.press('Escape');
  await expect(line(sp)).toHaveText('✓ same circuit as the pasted netlist');
  expect(errors).toEqual([]);
});

test('another circuit is said to be one, and the pairs that you make stay', async ({ page }) => {
  const errors = watchErrors(page);
  const sp = await sheetPanel(page);
  // The same OTA upside down: PMOS inputs, and NMOS loads.
  const flipped = ota('PLUS MINUS VOUT IB VSS VDD', {
    model: (type) => `sky130_fd_pr__${type === 'n' ? 'p' : 'n'}fet_01v8`,
  });
  await openFile(page, sp, flipped);
  const dlg = dialog(page);
  await expect(dlg).toHaveAttribute('data-netlist-dialog', 'another-circuit');
  await expect(dlg.locator('[data-difference]')).toHaveCount(0);
  await expect(dlg.locator('[data-another-circuit]')).toContainText(
    'This netlist is another circuit, or too much differs to compare it.',
  );
  await expect(dlg.locator('[data-pair-part]')).toHaveCount(6);
  // Each list holds the transistors of the same type.
  const tail = dlg.locator('[data-pair-part="tail"] select');
  await expect(tail.locator('option')).toHaveText(['no partner', 'XM5', 'XM6']);
  await tail.selectOption('XM5');
  await expect(dlg).toHaveAttribute('data-netlist-dialog', 'another-circuit');
  await expect(tail).toHaveValue('XM5');
  await expect(dlg.locator('[data-no-partner]')).not.toContainText('XM5');
  await dlg.screenshot({ path: `${SCREENS}/netlist-another-circuit.png` });
  await page.keyboard.press('Escape');
  await expect(line(sp)).toHaveText('too different from ota.spice to compare');

  // A file without a transistor says so, and another file can be opened from there.
  await line(sp).click();
  await openAnother(page, '* a filter\nR1 in out 1k\nC1 out 0 1p\n.end\n', 'filter.spice');
  await expect(dlg.locator('[data-no-transistor]')).toHaveText(
    'This file has no transistor that can be read. Open a SPICE netlist.',
  );
  // One that is refused as a whole says why instead.
  await openAnother(page, 'simulator lang=spectre\nM1 (a b 0 0) nmos w=1u l=1u\n', 'ota.scs');
  await expect(dlg.locator('[data-no-transistor]')).toContainText('This is a Spectre netlist');
  await openAnother(page, ota(NAMED), 'right.spice');
  await expect(dlg).toHaveAttribute('data-netlist-dialog', 'compared');
  await expect(dlg.locator('[data-netlist-file]')).toHaveText('right.spice');
  expect(errors).toEqual([]);
});

test('a size that is missing on either side is not compared, and the line says so', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const sp = await sheetPanel(page);
  const transistors = closed(page, 'transistors');
  // The netlist takes its sizes from a file that the app doesn't open.
  const named = ota(NAMED, {
    change: (l) =>
      l.startsWith('XM')
        ? l.replace(/W=\S+/, `W={w_${l.split(' ')[0]}}`)
        : l === '.end'
          ? '.lib /pdk/sky130.lib.spice tt\n.include ../sizes.spice\n.end'
          : l,
  });
  await openFile(page, sp, named);
  const dlg = dialog(page);
  await expect(transistors).toContainText('all 6 found, sizes not compared');
  const unknown = closed(page, 'unknown');
  await expect(unknown).toContainText('w_xm1, w_xm2 and 4 more');
  await opened(page, 'unknown');
  await expect(unknown).toContainText(
    'The file gives no value for w_xm1, w_xm2 and 4 other names. Paste the lines that set them.',
  );
  // The library of the process sets no size, so it is not named.
  await expect(unknown).toContainText(
    "The netlist also reads sizes.spice, which the app doesn't open.",
  );
  await expect(closed(page, 'notes')).toHaveCount(0);
  await sameDevices(page);
  await page.keyboard.press('Escape');
  await expect(line(sp)).toHaveText('same circuit as ota.spice, not all sizes compared');

  // A supply that is too low leaves transistors of the sheet without a width.
  await sp.getByLabel(/^V\(vdd\)/).fill('0.5');
  await page.keyboard.press('Enter');
  await expect(sp.locator('[data-feasibility]')).not.toHaveAttribute(
    'data-verdict',
    /^(compliant|non-compliant)$/,
  );
  // The connections are what they were, so the result stays. The file is read again with its sizes.
  await expect(line(sp)).toContainText('ota.spice');
  await line(sp).click();
  await openAnother(page, ota(NAMED));
  await expect(dlg.locator('[data-difference]')).toHaveCount(0);
  await expect(transistors).toContainText(/all 6 found, .*sizes of \d not compared/);
  await opened(page, 'transistors');
  await expect(transistors).toContainText(
    /\d of 6 transistors have no W( or L)? yet, so their sizes are not compared\./,
  );
  await page.keyboard.press('Escape');
  await expect(line(sp)).toHaveAttribute('data-netlist-compare', 'open');
  await expect(line(sp)).toHaveText('same circuit as ota.spice, not all sizes compared');
  expect(errors).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const)
  test(`the comparison fits a phone and a desktop window, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const sp = await sheetPanel(page);
    await openFile(
      page,
      sp,
      ota(OTHER, {
        change: (l) => (l.startsWith('XM1 ') ? l.replace('W=8 nf=16', 'W=16 nf=32') : l),
      }),
      'a_long_name_of_a_netlist_that_wraps_on_a_phone.spice',
    );
    const dlg = dialog(page);
    // Everything that opens is open, so each part of the screen is measured.
    for (const b of await dlg.locator('[aria-expanded]').all()) await b.click();
    for (const width of [1280, 400]) {
      await page.setViewportSize({ width, height: 800 });
      // The three columns stand side by side at both widths.
      const row = cells(dlg.locator('[data-difference]'));
      const [what, sheet, netlist] = await Promise.all(
        [0, 1, 2].map(async (k) => (await row.nth(k).boundingBox())!),
      );
      expect(sheet.x).toBeGreaterThanOrEqual(what.x + what.width);
      expect(netlist.x).toBeGreaterThanOrEqual(sheet.x + sheet.width);
      // Neither the page nor the dialog scrolls sideways.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const wide = await dlg.evaluate(
        (d) =>
          [d, ...d.querySelectorAll('*')].filter(
            (e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible',
          ).length,
      );
      expect(wide).toBe(0);
      await page.screenshot({ path: `${SCREENS}/netlist-compare-${width}-${scheme}.png` });
    }
  });
