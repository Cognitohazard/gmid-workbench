import { test, expect, type Page, type Locator } from '@playwright/test';
import { inPanel, OTA } from './circuit';
import {
  closeSettings,
  confirmImport,
  loadSheetFile,
  openSettings,
  pickSheet,
  addSheet,
  selectTable,
  setPickerBound,
  withoutFolders,
} from './helpers';

// The process switch in the header. Every table here is the synthetic demo device, declared under
// three process namespaces by global-setup: demo_a (nmos_demo at tt and ss, a signed pmos_demo),
// demo_b (nmos_demo and pmos_demo at half the current, and a second NMOS, nmos_demo_hv), and
// demo_c (one NMOS, nmos_c, characterized only from 1 µm to 4 µm, and no PMOS). demo_d holds
// nmos_demo at typical and slow and pmos_demo at typical: its corners have other names.

const FIX = 'e2e/fixtures';
const A = ['proc-a-nmos', 'proc-a-nmos-ss', 'proc-a-pmos'];

async function load(page: Page, ...names: string[]): Promise<void> {
  await page
    .locator('.load input[type=file]')
    .setInputFiles(names.map((n) => `${FIX}/${n}.mostab.csv`));
  await confirmImport(page);
}

const process = (page: Page, name: string) => page.locator(`[data-process="${name}"]`);
const banner = (page: Page) => page.locator('[data-switch-banner]');
const pop = (page: Page) => page.locator('[data-switch-pop]');
const block = (sp: Locator, name: string) => sp.locator(`.suse[data-block="${name}"]`);

/** Open the 5T OTA with its two load devices bound to demo_a's PMOS by their own entries. */
async function otaOnPmos(page: Page): Promise<Locator> {
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  for (const name of ['ldr', 'ld']) {
    const sel = block(sp, name).locator('.dsel');
    const value = await sel
      .locator('option')
      .evaluateAll((os) =>
        os
          .map((o) => (o as HTMLOptionElement).value)
          .find((v) => v.includes('"demo_a","pmos_demo"')),
      );
    expect(value).toBeTruthy();
    await sel.selectOption(value!);
  }
  // A length that one of the processes does not hold.
  const length = sp.locator('[data-param="L_in"] input.num');
  await length.fill('500n');
  await length.press('Enter');
  return sp;
}

test('the header names the process and conditions of the active device', async ({ page }) => {
  await page.goto('/');
  await load(page, ...A, 'proc-b-nmos', 'proc-b-pmos');
  // One 40 px row at a laptop width.
  await page.setViewportSize({ width: 1280, height: 720 });
  expect((await page.locator('header').boundingBox())?.height).toBe(40);
  await expect(process(page, 'demo_a')).toHaveAttribute('aria-pressed', 'true');
  await expect(process(page, 'demo_b')).toHaveAttribute('aria-pressed', 'false');
  // The conditions' chips, the nominal starred; the "…" chip after them is the menu.
  const conds = page.locator('[data-header-conditions] [data-condition]');
  await expect(conds).toHaveText(['★tt · 27 °C', 'ss · −40 °C']);
  await expect(page.locator('[data-header-conditions] .chip.on')).toHaveText('★tt · 27 °C');
  // The devices loaded for that process, one chip each; the other process's are not named. A
  // chip names a device and is no control: a click leaves the bench where it was.
  const devs = page.locator('[data-header-devices] [data-device-chip]');
  await expect(devs).toHaveText(['nmos_demo', 'pmos_demo']);
  const before = await page.locator('[data-device-select]').inputValue();
  await devs.last().click();
  await expect(page.locator('[data-device-select]')).toHaveValue(before);
  await expect(devs.last()).not.toHaveAttribute('role');
  await expect(devs.last()).not.toHaveAttribute('tabindex');
});

test('one device of each polarity: the switch maps by polarity and switches back', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-b-nmos', 'proc-b-pmos');
  const sp = await otaOnPmos(page);

  await process(page, 'demo_b').click();
  // Nothing to choose, so nothing is asked: the bench moves at once and the banner says how.
  await expect(pop(page)).toHaveCount(0);
  await expect(process(page, 'demo_b')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
  await expect(banner(page)).toContainText('NMOS nmos_demo → nmos_demo (the only NMOS');
  await expect(banner(page)).toContainText('PMOS pmos_demo → pmos_demo (the only PMOS; 2 blocks)');
  await expect(banner(page)).toContainText("Typed lengths and bias voltages fit demo_b's tables.");
  // demo_b holds one condition, so the corner set falls to it, and the banner says so.
  await expect(banner(page)).toContainText('demo_b holds nmos_demo at tt only');
  await expect(page.locator('[data-header-conditions] [data-condition]')).toHaveText([
    '★tt · 27 °C',
  ]);
  for (const name of ['ldr', 'ld'])
    await expect(block(sp, name).locator('.dsel option:checked')).toHaveText('pmos_demo · demo_b');
  // Typed values are never changed by a switch.
  await expect(sp.locator('[data-param="L_in"] input.num')).toHaveValue('500 n');

  await page.locator('[data-switch-back]').click();
  await expect(banner(page)).toHaveCount(0);
  await expect(process(page, 'demo_a')).toHaveAttribute('aria-pressed', 'true');
  for (const name of ['ldr', 'ld'])
    await expect(block(sp, name).locator('.dsel option:checked')).toHaveText('pmos_demo · demo_a');
});

test('a sheet that names no device follows the active device each time that it changes', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, 'proc-a-nmos', 'proc-b-nmos');
  await addSheet(page);
  const sized = page.locator('.grid .panel').last().locator('[data-sized]').first();
  // demo_b carries half the current, so the same current takes twice the width there.
  const width = { demo_a: 'W 1.085\u00a0µm', demo_b: 'W 2.17\u00a0µm' };
  await expect(sized).toContainText(width.demo_a);
  for (const name of ['demo_b', 'demo_a', 'demo_b'] as const) {
    await process(page, name).click();
    await expect(process(page, name)).toHaveAttribute('aria-pressed', 'true');
    await expect(sized).toContainText(width[name]);
  }
});

test('the results of the Picker say so when the active device has changed', async ({ page }) => {
  // The first sheet is searched on the page and needs about 5 s here.
  test.setTimeout(120_000);
  await page.goto('/');
  await load(page, 'proc-a-nmos', 'proc-b-nmos');
  await page.locator('[data-view="picker"]').click();
  const pk = page.locator('aside.picker');
  await setPickerBound(page, 'evalBudget', '1');
  await pk.locator('.pbtn').click();
  await expect(pk.locator('tr.row').first()).toBeVisible({ timeout: 60_000 });
  await pk.locator('.pbtn').click(); // stop
  await expect(pk.locator('[data-progress]')).toContainText('stopped');
  await expect(pk.locator('[data-stale]')).toHaveCount(0);

  await process(page, 'demo_b').click();
  await expect(pk.locator('[data-stale]')).toContainText('the devices have changed');
});

test('several candidates: asked once, remembered, listed in Settings and deletable', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-b-nmos', 'proc-b-nmos-hv', 'proc-b-pmos');
  await otaOnPmos(page);

  // demo_b holds two NMOS, so the switch asks, defaulting to the device of the same name.
  await process(page, 'demo_b').click();
  await expect(pop(page)).toBeVisible();
  const nmos = pop(page).locator('[data-switch-row="nmos_demo"]');
  await expect(nmos).toContainText('pick one');
  await expect(nmos.locator('[data-switch-option="nmos_demo"]')).toBeChecked();
  await expect(pop(page).locator('[data-switch-row="pmos_demo"]')).toContainText(
    'the only PMOS in demo_b',
  );
  await expect(pop(page).locator('[data-switch-values]')).toContainText(
    "Typed lengths and bias voltages fit demo_b's tables.",
  );
  // Escape cancels: nothing moved.
  await page.keyboard.press('Escape');
  await expect(pop(page)).toHaveCount(0);
  await expect(process(page, 'demo_a')).toHaveAttribute('aria-pressed', 'true');

  await process(page, 'demo_b').click();
  await nmos.locator('[data-switch-option="nmos_demo_hv"]').check();
  await expect(pop(page).locator('[data-switch-remember]')).toBeChecked();
  await pop(page).locator('[data-switch-confirm]').click();
  await expect(banner(page)).toContainText('NMOS nmos_demo → nmos_demo_hv (your pick of 2');
  await expect(banner(page)).toContainText('Remembered for demo_a → demo_b');
  await expect(page.locator('[data-device]')).toContainText('nmos_demo_hv');
  // The header's device chips follow the process: demo_b's three devices, not demo_a's two.
  await expect(page.locator('[data-header-devices] [data-device-chip]')).toHaveText([
    'nmos_demo',
    'nmos_demo_hv',
    'pmos_demo',
  ]);

  // The remembered pick is stored data: it is listed in Settings, and survives a reload.
  const listed = page.locator('[data-remembered-pair="demo_a → demo_b"]');
  await openSettings(page, 'stored');
  await expect(listed).toContainText('nmos_demo → nmos_demo_hv');
  await closeSettings(page);

  // Asked once: back to demo_a and over again, and the pick is taken without a question.
  await page.locator('[data-switch-back]').click();
  await process(page, 'demo_b').click();
  await expect(pop(page)).toHaveCount(0);
  await expect(banner(page)).toContainText('nmos_demo → nmos_demo_hv (remembered pick of 2');

  // Change mapping asks again, and moves nothing until confirmed: cancelling keeps the switch.
  await page.locator('[data-switch-change]').click();
  await expect(pop(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pop(page)).toHaveCount(0);
  await expect(process(page, 'demo_b')).toHaveAttribute('aria-pressed', 'true');
  await expect(banner(page)).toContainText('nmos_demo → nmos_demo_hv');
  await expect(page.locator('[data-device]')).toContainText('nmos_demo_hv');

  // Change mapping asks again, with the pick in force selected.
  await page.locator('[data-switch-change]').click();
  await expect(pop(page)).toBeVisible();
  await expect(nmos.locator('[data-switch-option="nmos_demo_hv"]')).toBeChecked();
  await nmos.locator('[data-switch-option="nmos_demo"]').check();
  await pop(page).locator('[data-switch-confirm]').click();
  await expect(banner(page)).toContainText('nmos_demo → nmos_demo (your pick of 2');

  await page.reload();
  await openSettings(page, 'stored');
  await expect(listed).toContainText('nmos_demo → nmos_demo');
  // Deleting it from Settings removes the stored entry: the next switch asks again.
  await listed.locator('[data-forget-pair]').click();
  await expect(listed).toHaveCount(0);
  await expect(page.locator('[data-remembered-picks]')).toContainText(
    'No device pick is remembered',
  );
  expect(await page.evaluate(() => localStorage.getItem('gmid.processPicks'))).toBeNull();
  await closeSettings(page);
  await process(page, 'demo_a').click();
  await expect(pop(page)).toHaveCount(0); // demo_a holds one NMOS of each name: nothing to ask
  await process(page, 'demo_b').click();
  await expect(pop(page)).toBeVisible();

  // Unticked, the pick is used once and not kept.
  await pop(page).locator('[data-switch-remember]').uncheck();
  await pop(page).locator('[data-switch-confirm]').click();
  await expect(banner(page)).not.toContainText('Remembered');
  expect(await page.evaluate(() => localStorage.getItem('gmid.processPicks'))).toBeNull();
});

test('a value outside the new tables is one to correct; a missing polarity leaves blocks without a table', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-c-nmos');
  const sp = await otaOnPmos(page);
  await expect(sp.locator('[data-outside]')).toHaveCount(0);

  await process(page, 'demo_c').click();
  await expect(pop(page)).toHaveCount(0);
  await expect(banner(page)).toContainText(
    'PMOS pmos_demo → nothing (demo_c has no PMOS, so ldr and ld have no table)',
  );
  // The lengths typed for demo_a's 500 nm devices lie below demo_c's 1 µm: kept and named.
  await expect(banner(page)).toContainText('2 typed values lie outside demo_c');
  await expect(banner(page)).toContainText('L_in 500\u00a0nm');
  for (const p of ['L_in', 'L_tail']) {
    const row = sp.locator(`[data-param="${p}"]`);
    await expect(row.locator('input.num')).toHaveAttribute('aria-invalid', 'true');
    await expect(row.locator('input.num')).toHaveValue('500 n');
    await expect(sp.locator(`[data-outside="${p}"]`)).toHaveText(
      'L is 500\u00a0nm. The table has 1 to 4\u00a0µm.',
    );
  }
  // The two blocks name the counterpart that is not loaded, and the sheet cannot be decided.
  await expect(block(sp, 'ld').locator('.dsel option:checked')).toContainText('not loaded');
  // The engine's message names that device the way the app names a device, never by its stored
  // key.
  await expect(
    sp.getByText('Load pmos_demo · demo_c: blocks ldr and ld are sized on it.').first(),
  ).toBeVisible();
  expect(await sp.innerText()).not.toContain('family:');
  // A block's device label is read whole: the box is at least as wide as the name it shows, at
  // the desktop width and at 400 px, where the blocks stand in one column.
  for (const [name, width] of [
    ['ldr', 1280],
    ['ld', 1280],
    ['ldr', 400],
    ['ld', 400],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    const sel = block(sp, name).locator('.dsel');
    const fits = await sel.evaluate((el: HTMLSelectElement) => {
      const probe = document.createElement('span');
      const cs = getComputedStyle(el);
      probe.style.font = cs.font;
      probe.style.letterSpacing = cs.letterSpacing;
      probe.style.whiteSpace = 'pre';
      probe.style.position = 'absolute';
      probe.textContent = el.selectedOptions[0]?.textContent ?? '';
      document.body.append(probe);
      const text = probe.getBoundingClientRect().width;
      probe.remove();
      // The box holds the text, its padding and borders, and the native arrow, which sits inside
      // the box and takes about 1.25 em: a box only as wide as the text would hide its end.
      const chrome =
        parseFloat(cs.paddingLeft) +
        parseFloat(cs.paddingRight) +
        parseFloat(cs.borderLeftWidth) +
        parseFloat(cs.borderRightWidth) +
        1.25 * parseFloat(cs.fontSize);
      return el.getBoundingClientRect().width >= text + chrome;
    });
    expect(fits, `the device label of block ${name} is shown whole at ${width} px`).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(sp.locator('[data-feasibility]').first()).not.toHaveAttribute(
    'data-verdict',
    /^(feasible|non-compliant|infeasible)$/,
  );

  // Typing a length the tables hold clears the mark on that field.
  const lin = sp.locator('[data-param="L_in"] input.num');
  await lin.fill('2u');
  await lin.press('Enter');
  await expect(sp.locator('[data-outside="L_in"]')).toHaveCount(0);
  await expect(sp.locator('[data-outside="L_tail"]')).toBeVisible();
});

test('a block whose device is not loaded: the sheet asks for it, and runs again once it is loaded', async ({
  page,
}) => {
  await withoutFolders(page);
  await page.goto('/');
  await load(page, ...A, 'proc-c-nmos');
  const sp = await otaOnPmos(page);
  await process(page, 'demo_c').click();
  await expect(banner(page)).toContainText('so ldr and ld have no table');

  // The design is sized around the two blocks and is undetermined, as a script reads it; the
  // badge, the verdict line and the design point say which device to load, and the engine's
  // reason follows the action.
  const badge = sp.locator('[data-feasibility]').first();
  await expect(badge).toHaveAttribute('data-verdict', 'undetermined');
  await expect(badge).toContainText('Undetermined: load pmos_demo · demo_c');
  const prompt = sp.locator('[data-load-prompt]');
  await expect(prompt).toContainText('Load pmos_demo · demo_c: blocks ldr and ld are sized on it.');
  await expect(sp.locator('[data-verdict-sentence]')).toContainText('Undetermined at tt');
  // The verdict line names the load once, in the prompt: no block's own "cannot read" sentence,
  // and no fix of a consequence ("Define …"). The lengths that demo_c does not hold stay.
  await expect(sp.locator('[data-verdict-sentence]')).not.toContainText('cannot read block');
  await expect(sp.locator('[data-verdict-sentence]')).not.toContainText('Define');
  await expect(sp.locator('[data-to-correct]')).toHaveText(' · 2 to correct: L of tail · L of in');
  const centre = sp.locator('[data-design-point]').first();
  await expect(centre).toHaveAttribute('data-verdict', 'undetermined');
  await expect(centre).toContainText('Undetermined: load pmos_demo · demo_c');
  await expect(centre.locator('[data-load-short]')).toHaveText('· blocks ldr and ld');
  // A range end waiting on it says the design point is undetermined, not that it has no design.
  await expect(sp.locator('[data-range-end]').first()).toContainText(
    'because the design point is undetermined',
  );
  expect(await sp.innerText()).not.toContain('family:');

  // Its Load tables is the header's: it opens the same menu. Loaded, the sheet runs again.
  const chooser = page.waitForEvent('filechooser');
  await prompt.locator('[data-load-missing]').click();
  await page.getByRole('menuitem', { name: 'Files' }).click();
  await (await chooser).setFiles(`${FIX}/proc-c-pmos.mostab.csv`);
  await confirmImport(page);
  await expect(prompt).toHaveCount(0);
  await expect(badge).not.toContainText('load');
  await expect(sp.locator('[data-verdict-sentence]')).not.toContainText('cannot read block ldr');
});

test('a block whose device is not loaded, beside a requirement that fails: non-compliant, and the prompt stays', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, 'proc-a-nmos', 'proc-a-nmos-ss');
  // A sheet whose own requirement fails whatever its load block would give, and whose load block
  // names a device that is not loaded.
  const doc = {
    title: 'Gain with a missing load',
    formatVersion: 2,
    nodes: 'none',
    polarity: 'n',
    params: [
      { name: 'L', value: 5e-7 },
      { name: 'A_min', value: 1e9 },
    ],
    givens: { L: 'L', gm_id: '12', id: '2e-5', vds: '0.5' },
    equations: [{ name: 'A', expr: 'gm_gds' }],
    checks: [{ id: 'gain', kind: 'spec', lhs: 'A', op: '>=', rhs: 'A_min' }],
    blocks: [
      {
        name: 'ld',
        device: 'family:["demo_c","pmos_demo","p"]',
        doc: {
          title: 'load',
          polarity: 'p',
          params: [],
          givens: { L: '5e-7', gm_id: '10', id: '2e-5', vds: '0.5' },
          equations: [],
          checks: [],
        },
      },
    ],
  };
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'missing-load.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Gain with a missing load');

  // The verdict is the engine's, and comes first: non-compliant, as runSheet gives it. The badge
  // reads as it always does; the load prompt is the line under it.
  const badge = sp.locator('[data-feasibility]').first();
  await expect(badge).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(badge).not.toContainText('load');
  await expect(sp.locator('[data-load-prompt]')).toContainText(
    'Load pmos_demo · demo_c: block ld is sized on it.',
  );
  await expect(sp.locator('[data-load-prompt] [data-load-missing]')).toBeVisible();
  await expect(badge).toHaveClass(/\bv-fail\b/);

  // Over several conditions the badge and the sized row take the verdict's look too, never the
  // look of a point the engine left without an answer.
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  const multi = sp.locator('[data-feasibility]').first();
  await expect(multi).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(multi).toHaveClass(/\bv-fail\b/);
  const sized = sp.locator('[data-corner-row="tt"]');
  await expect(sized).toHaveClass(/\bst-no\b/);
  await expect(sized.locator('.ccl')).toHaveText('✗ non-compliant');
});

test('a library block that declares polarity p is bound to the one p-channel device of the process, and follows a switch', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-b-nmos', 'proc-b-pmos');
  // The first table imported is the active one: demo_a's NMOS.
  await expect(process(page, 'demo_a')).toHaveAttribute('aria-pressed', 'true');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  // ldr and ld name no device and declare p: each is sized on demo_a's one p-channel device, and
  // its device menu says so. Nothing is written into the sheet.
  for (const name of ['ldr', 'ld'])
    await expect(block(sp, name).locator('.dsel option:checked')).toHaveText(
      '↳ pmos_demo · demo_a · the one p-channel device',
    );
  await expect(block(sp, 'ldr').locator('.dsel')).toHaveValue('');
  await expect(sp.locator('.pwarn', { hasText: 'names no device, so it is sized on' })).toHaveCount(
    0,
  );
  // After a switch to demo_b, the same rule binds them to demo_b's one p-channel device.
  await process(page, 'demo_b').click();
  if (await pop(page).isVisible()) await pop(page).locator('[data-switch-confirm]').click();
  for (const name of ['ldr', 'ld'])
    await expect(block(sp, name).locator('.dsel option:checked')).toHaveText(
      '↳ pmos_demo · demo_b · the one p-channel device',
    );
});

test('with several p-channel devices the block asks which, and with none it asks for a table', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, 'proc-a-nmos', 'proc-a-pmos', 'proc-a-pmos-lvt');
  await selectTable(page, 'nmos_demo');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  // Two candidates: the block is sized on neither, and says which to pick. One click binds it.
  await expect(block(sp, 'ldr').locator('.dsel option:checked')).toHaveText(
    '↳ choose a p-channel device',
  );
  const choice = block(sp, 'ldr').locator('[data-polarity-choice]');
  await expect(choice.locator('button')).toHaveText([
    'pmos_demo · demo_a',
    'pmos_demo_lvt · demo_a',
  ]);
  await choice.locator('button', { hasText: 'pmos_demo_lvt' }).click();
  await expect(block(sp, 'ldr').locator('.dsel option:checked')).toContainText('pmos_demo_lvt');
  await expect(block(sp, 'ldr').locator('[data-polarity-choice]')).toHaveCount(0);

  // The sheet head offers the same candidates for every block left open: one click binds all.
  await addSheet(page);
  const sp3 = page.locator('.grid .panel').last();
  await pickSheet(sp3, '5T OTA');
  const head = sp3.locator('[data-load-prompt] [data-bind-type]');
  await expect(head).toContainText(
    'Bind them to one of: pmos_demo · demo_a, pmos_demo_lvt · demo_a. More than one p-channel device of this process is loaded, and blocks ldr and ld declare that type.',
  );
  await expect(sp3.locator('[data-load-missing]')).toHaveCount(0);
  await head.locator('[data-bind-candidate]', { hasText: 'pmos_demo_lvt' }).click();
  for (const name of ['ldr', 'ld'])
    await expect(block(sp3, name).locator('.dsel option:checked')).toContainText('pmos_demo_lvt');
  await expect(sp3.locator('[data-bind-type]')).toHaveCount(0);

  // None: only the NMOS loaded. The plain load prompt asks for a p-channel table.
  await page.goto('/');
  await openSettings(page, 'stored');
  await page.locator('[data-delete-everything]').click();
  await page.locator('[data-confirm-delete]').click();
  await closeSettings(page);
  await load(page, 'proc-a-nmos');
  await addSheet(page);
  const sp2 = page.locator('.grid .panel').last();
  await pickSheet(sp2, '5T OTA');
  await expect(sp2.locator('[data-load-prompt]')).toContainText(
    'Load a p-channel table: no p-channel device of this process is loaded, and blocks ldr and ld declare that type.',
  );
  await expect(block(sp2, 'ldr').locator('.dsel option:checked')).toHaveText(
    '↳ no p-channel device loaded',
  );
  await expect(sp2.locator('[data-load-missing]')).toBeVisible();
});

test('before the switch: listed in the popover; no device to move to: refused with why', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-b-nmos', 'proc-b-nmos-hv', 'proc-c-nmos');
  await addSheet(page);
  await pickSheet(page.locator('.grid .panel').last(), '5T OTA');
  await process(page, 'demo_b').click();
  // nmos_demo_hv is picked: it holds the lengths typed, so nothing is listed.
  await pop(page).locator('[data-switch-option="nmos_demo_hv"]').check();
  await expect(pop(page).locator('[data-switch-values]')).toContainText(
    'Typed lengths and bias voltages fit',
  );
  await page.keyboard.press('Escape');

  // The active device is the PMOS, and demo_c has none: the switch says why and cannot go.
  await selectTable(page, 'pmos_demo');
  await process(page, 'demo_c').click();
  await expect(pop(page).locator('[data-switch-blocked]')).toContainText(
    'demo_c has no PMOS, so the active device pmos_demo has nothing to move to',
  );
  await expect(pop(page).locator('[data-switch-confirm]')).toHaveAttribute('aria-disabled', 'true');
});

test('a block bound to one table moves with its device, and switches back to that table', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-b-nmos', 'proc-b-pmos');
  await addSheet(page);
  await pickSheet(page.locator('.grid .panel').last(), '5T OTA');
  // A document written before bindings named devices stores the raw table uid: patch the saved
  // layout to that shape for the ld block (index 5).
  const uid = await page.evaluate(() => {
    const reg = JSON.parse(localStorage.getItem('gmid.tables') ?? '{}') as { order?: string[] };
    const uid = (reg.order ?? []).find((u) => u.startsWith('pmos_demo'));
    if (!uid) return null;
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{}') as {
      tabs: { panels: { render: string; sheet?: { blocks?: { device?: string }[] } }[] }[];
      sheets?: { render: string; sheet?: { blocks?: { device?: string }[] } }[];
    };
    for (const p of [...dash.tabs.flatMap((t) => t.panels), ...(dash.sheets ?? [])])
      if (p.render === 'sheet' && p.sheet?.blocks?.[5]) p.sheet.blocks[5].device = uid;
    localStorage.setItem('gmid.dash.v4', JSON.stringify(dash));
    return uid;
  });
  expect(uid).toBeTruthy();
  await page.reload();
  const sp = page.locator('.grid .panel').last();
  const before = await block(sp, 'ld').locator('.dsel').inputValue();

  await process(page, 'demo_b').click();
  await expect(banner(page)).toContainText('PMOS pmos_demo → pmos_demo (the only PMOS; 1 block)');
  await expect(banner(page)).not.toContainText('stays');
  await expect(block(sp, 'ld').locator('.dsel option:checked')).toHaveText('pmos_demo · demo_b');
  await expect(sp.getByText('mixes two processes')).toHaveCount(0);

  await page.locator('[data-switch-back]').click();
  expect(await block(sp, 'ld').locator('.dsel').inputValue()).toBe(before);
});

test('a block bound to a device of a third process stays, and its sheet warns', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-b-nmos', 'proc-b-pmos', 'proc-c-pmos');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  const sel = block(sp, 'ld').locator('.dsel');
  const value = await sel
    .locator('option')
    .evaluateAll((os) =>
      os.map((o) => (o as HTMLOptionElement).value).find((v) => v.includes('"demo_c","pmos_demo"')),
    );
  await sel.selectOption(value!);
  // Already on demo_a the design reads two processes, and the result says so.
  await expect(sp.getByText(/block "ld" reads pmos_demo of process demo_c/).first()).toBeVisible();

  await process(page, 'demo_b').click();
  await expect(banner(page)).toContainText(
    'ld stays on demo_c, and its sheet warns that the design mixes processes',
  );
  await expect(sel.locator('option:checked')).toHaveText('pmos_demo · demo_c');
  await expect(
    sp
      .getByText(/the sheet's device is of process demo_b, so the design mixes two processes/)
      .first(),
  ).toBeVisible();
});

test('a corner the new process names differently is matched by the pick, remembered', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-d-nmos', 'proc-d-nmos-slow', 'proc-d-pmos');
  await otaOnPmos(page);
  const corners = page.locator('.grid .panel').last().locator('[data-corners]');
  await corners.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  await corners.locator('[data-corner-condition="ss@-40"] input').check();

  // demo_d names neither tt nor ss, so the switch asks, and matches nothing until a pick is made.
  await process(page, 'demo_d').click();
  await expect(pop(page)).toBeVisible();
  const tt = pop(page).locator('[data-switch-condition="tt"]');
  const ss = pop(page).locator('[data-switch-condition="ss"]');
  await expect(tt).toContainText('pick one');
  // A pick renames text only, so each corner is offered the one at its own temperature.
  await expect(tt.locator('label.opt')).toHaveText([
    'typical',
    'no match: the conditions with tt leave the selection',
  ]);
  await expect(ss.locator('[data-switch-match]')).toHaveCount(2);
  await expect(ss.locator('[data-switch-match="slow"]')).toHaveCount(1);
  await expect(pop(page).locator('[data-switch-confirm]')).toHaveAttribute('aria-disabled', 'true');
  await expect(pop(page).locator('[data-switch-blocked]')).toContainText(
    'Pick a match for corner tt, corner ss, or no match.',
  );
  await tt.locator('[data-switch-match="typical"]').check();
  await ss.locator('[data-switch-match="slow"]').check();
  await expect(pop(page).locator('[data-switch-conditions]')).not.toContainText('no match');
  await pop(page).locator('[data-switch-confirm]').click();

  // The active table and the chosen conditions move to their matches.
  await expect(banner(page)).toContainText('corner tt → typical (your pick)');
  await expect(banner(page)).toContainText('corner ss → slow (your pick)');
  await expect(banner(page)).toContainText('Remembered for demo_a → demo_d');
  await expect(page.locator('[data-header-conditions] .chip.on')).toHaveText('typical · 27 °C');
  await expect(corners.locator('[data-corner-condition="slow@-40"] input')).toBeChecked();
  await expect(banner(page)).not.toContainText('Dropped');
  // demo_d holds pmos_demo at typical only: at slow the loads read no table, so that condition is
  // not evaluated, and the panel names the block whose device lacks it.
  const sp = page.locator('.grid .panel').last();
  await expect(sp.getByText('Blocks ldr and ld are sized on pmos_demo.').first()).toBeAttached();

  // The pick is stored data, and the next switch takes it without a question.
  await openSettings(page, 'stored');
  await expect(page.locator('[data-remembered-pair="demo_a → demo_d"]')).toContainText(
    'tt → typical',
  );
  await closeSettings(page);
  await page.locator('[data-switch-back]').click();
  await expect(corners.locator('[data-corner-condition="ss@-40"] input')).toBeChecked();
  await process(page, 'demo_d').click();
  await expect(pop(page)).toHaveCount(0);
  await expect(banner(page)).toContainText('corner tt → typical (remembered pick)');
});

test('a condition with no match leaves the selection, and the banner names it', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-d-nmos', 'proc-d-nmos-slow', 'proc-d-pmos');
  await otaOnPmos(page);
  const corners = page.locator('.grid .panel').last().locator('[data-corners]');
  await corners.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  await corners.locator('[data-corner-condition="ss@-40"] input').check();
  // The bench reads ss: with no match for it, the active table cannot follow.
  await page.locator('[data-header-conditions] [data-condition]', { hasText: 'ss' }).click();

  await process(page, 'demo_d').click();
  const pick = (v: string, m: string) =>
    pop(page).locator(`[data-switch-condition="${v}"] [data-switch-match="${m}"]`);
  await pick('tt', 'typical').check();
  await pick('ss', 'none').check();
  await expect(pop(page).locator('[data-switch-conditions]')).toContainText(
    'ss · −40 °C has no match there.',
  );
  await pop(page).locator('[data-switch-remember]').uncheck();
  await pop(page).locator('[data-switch-confirm]').click();
  await expect(banner(page)).toContainText('corner ss → no match (your pick)');
  await expect(banner(page).locator('[data-switch-unmatched]')).toContainText(
    'demo_d holds no match for the active condition, ss · −40 °C, so the bench shows nmos_demo at typical.',
  );
  await expect(banner(page)).toContainText(
    'Dropped ss · −40 °C from the conditions the bench checks',
  );
  await expect(corners.locator('[data-corner-condition="ss@-40"]')).toHaveCount(0);
  await expect(corners.locator('[data-corner-condition="slow@-40"] input')).not.toBeChecked();
});

test('the chosen conditions keep only those the new process holds, and come back', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-b-nmos', 'proc-b-pmos');
  await otaOnPmos(page);
  const corners = page.locator('.grid .panel').last().locator('[data-corners]');
  await corners.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  const ss = corners.locator('[data-corner-condition="ss@-40"] input');
  await ss.check();
  await expect(ss).toBeChecked();

  // demo_b holds tt only: ss@-40 leaves the selection, and the banner says so.
  await process(page, 'demo_b').click();
  await expect(banner(page)).toContainText(
    'Dropped ss · −40 °C from the conditions the bench checks',
  );
  await expect(corners.locator('[data-corner-condition="ss@-40"]')).toHaveCount(0);

  // Switch back restores the selection as it was.
  await page.locator('[data-switch-back]').click();
  await expect(corners.locator('[data-corner-condition="ss@-40"] input')).toBeChecked();
});

/** The OTA as a sheet file, with its mirror load on demo_a's PMOS. */
const FILE_OTA = {
  ...OTA,
  imposed: { ...OTA.imposed, vinn: 'V_vinp' },
  transistors: OTA.transistors.map((t) =>
    t.type === 'p' ? { ...t, device: 'family:["demo_a","pmos_demo","p"]' } : t,
  ),
};

test('the transistors of a sheet file move to the other process and back', async ({ page }) => {
  await page.goto('/');
  await load(page, ...A, 'proc-b-nmos', 'proc-b-pmos');
  await loadSheetFile(page, FILE_OTA);
  const { line, row, field } = inPanel(page);
  const width = (id: string) => row(id).locator('.value.W .number');
  await expect(line).toContainText('Feasible at tt');
  const before = [
    await width('transistors.0').innerText(),
    await width('transistors.2').innerText(),
  ];

  await process(page, 'demo_b').click();
  await expect(banner(page)).toContainText(
    'PMOS pmos_demo → pmos_demo (the only PMOS; 2 transistors)',
  );
  await expect(banner(page)).toContainText("Typed lengths and bias voltages fit demo_b's tables.");
  // The devices of demo_b carry half the current, so each width is another one.
  await expect(line).toContainText('Feasible at tt');
  for (const [i, id] of ['transistors.0', 'transistors.2'].entries())
    await expect(width(id)).not.toHaveText(before[i]);
  await expect(field('gm/ID of M3')).toHaveValue('8');

  await page.locator('[data-switch-back]').click();
  await expect(process(page, 'demo_a')).toHaveAttribute('aria-pressed', 'true');
  for (const [i, id] of ['transistors.0', 'transistors.2'].entries())
    await expect(width(id)).toHaveText(before[i]);
});

test('the lengths and the transistors of a sheet file that the other process has no table for', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, ...A, 'proc-c-nmos');
  await loadSheetFile(page, FILE_OTA);
  const { line, field, type } = inPanel(page);
  await expect(line).toContainText('Feasible at tt');

  await process(page, 'demo_c').click();
  await expect(banner(page)).toContainText('demo_c has no PMOS, so M3 and M4 have no table');
  await expect(banner(page)).toContainText('2 typed values lie outside demo_c');
  await expect(banner(page)).toContainText('L of M1 500\u00a0nm');
  await expect(field('L of M1')).toHaveValue('500 n');
  await expect(line).toContainText('2 to correct: L of M1, M6');
  for (const name of ['L of M1', 'L of M6']) await type(name, '2u');
  await expect(line).toContainText('no table for pmos_demo');
});
