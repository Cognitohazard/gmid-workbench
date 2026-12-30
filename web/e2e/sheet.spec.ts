import { test, expect, type Locator, type Page } from '@playwright/test';
import { outcome, requirement, stage, transistorRow, typeValue, valueField } from './circuit';
import {
  addSheet,
  chartMenu,
  closeSettings,
  confirmImport,
  copyResults,
  dashMenu,
  deviceDetails,
  drawMap,
  expectInLibrary,
  loadDemo,
  reloadDemo,
  loadDemoNoVsb,
  loadDemoPair,
  openAddMenu,
  openSettings,
  pickQuantity,
  pickSheet,
  pickSweep,
  removeFromLibrary,
  selectTable,
  sheetList,
  sheetTab,
  splitAcrossLines,
  tablesChecked,
  takeExample,
  openList,
} from './helpers';

const SCREENS = 'e2e/__screens__';

/** What the console and the page report as an error, from here on. */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

const lastPanel = (page: Page): Locator => page.locator('.grid .panel').last();
const titleOf = (panel: Locator): Locator => panel.getByLabel('Title of the sheet');
const verdictOf = (panel: Locator): Locator => panel.locator('[data-feasibility]');
const widthOf = (panel: Locator, name: string): Locator =>
  transistorRow(panel, name).locator('.value.W .number');
const WIDTH = /^[\d.]+\u00a0[pnµm]?m$/;

/** Loads a sheet from a file, as the Load button does. The sheet opens in a panel of its own. */
async function load(page: Page, name: string, doc: object | string): Promise<void> {
  await page.locator('.load input[type=file]').setInputFiles({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(typeof doc === 'string' ? doc : JSON.stringify(doc)),
  });
}

test('design sheet: add, evaluate to a mix of pass and fail, recompute on an edit, persist', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemo(page);
  await expect(page.locator('.grid .panel')).toHaveCount(4); // the first charts

  await addSheet(page);
  await expect(page.locator('.grid .panel')).toHaveCount(5);
  const sp = lastPanel(page);
  await expect(titleOf(sp)).toHaveValue('Single NMOS gm/ID sizing');
  await expect(widthOf(sp, 'M1')).toHaveText('1.085\u00a0µm');

  // The fields show SI prefixes, and the description typesets its symbols.
  await expect(valueField(sp, 'CL')).toHaveValue('2 p');
  await expect(valueField(sp, 'L of M1')).toHaveValue('500 n');
  await sheetTab(sp, 'details');
  await expect(sp.locator('.sdesc sub').first()).toBeVisible();

  // At gm/ID = 12 the overdrive is 167 mV, below the 200 mV that the headroom asks for.
  await sheetTab(sp, 'design');
  const headroom = outcome(requirement(sp, 'headroom'));
  await expect(headroom).toHaveAccessibleName('not met');
  await expect(outcome(requirement(sp, 'GBW'))).toHaveAccessibleName('met');
  await page.screenshot({ path: `${SCREENS}/sheet.png`, fullPage: true });
  await typeValue(sp, 'gm/ID of M1', '8');
  await expect(headroom).toHaveAccessibleName('met');

  // The edited sheet is there again after a reload. "1u" reads 1 µ once the field is left.
  await reloadDemo(page);
  const again = lastPanel(page);
  await expect(valueField(again, 'gm/ID of M1')).toHaveValue('8');
  await expect(outcome(requirement(again, 'headroom'))).toHaveAccessibleName('met');
  await typeValue(again, 'L of M1', '1u');
  await expect(valueField(again, 'L of M1')).toHaveValue('1 µ');

  // A closed panel is gone.
  await again.locator('.sclose').click();
  await expect(page.locator('.grid .panel')).toHaveCount(4);
  expect(errors).toEqual([]);
});

for (const title of [
  'Single NMOS gm/ID sizing',
  'NMOS noise & matching',
  'NMOS cascode (gain-boosted output)',
])
  test(`design sheet: a sweep of ${title} says where the design passes, and its choice stays after a reload`, async ({
    page,
  }) => {
    const errors = errorsOf(page);
    await page.goto('/');
    await loadDemo(page);
    await addSheet(page, title);
    await sheetTab(lastPanel(page), 'sweep');
    await pickSweep(lastPanel(page), 'gm_id');
    await expect(lastPanel(page).locator('.pchart canvas')).toBeVisible();
    await expect(lastPanel(page).locator('[data-sweep-range-of] [data-range]')).toHaveText(
      /^[\d.]+ to [\d.]+$/,
    );

    await reloadDemo(page);
    await sheetTab(lastPanel(page), 'sweep');
    await expect(lastPanel(page).locator('.swsel select')).toHaveValue('gm_id');
    await expect(lastPanel(page).locator('.pchart canvas')).toBeVisible();
    expect(errors).toEqual([]);
  });

test('tab rename: inline edit commits on Enter and persists', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);

  // Double-click the active tab to edit its name in place (inline edit, keyboard-reachable). The
  // tabs are in the viewer row's chart menu.
  await dashMenu(page);
  const tab = page.locator('.tabs .tab').first();
  await expect(tab).toHaveText('Overview');
  await tab.dblclick();
  const edit = page.locator('.tabs .tabedit');
  await expect(edit).toBeFocused();
  await edit.fill('Bias sweep');
  await edit.press('Enter');

  // The edit box is gone and the tab shows the new name.
  await expect(page.locator('.tabs .tabedit')).toHaveCount(0);
  await expect(page.locator('.tabs .tab').first()).toHaveText('Bias sweep');

  // The rename lives in the persisted layout: reload, and the renamed tab restores.
  await reloadDemo(page);
  await dashMenu(page);
  await expect(page.locator('.tabs .tab').first()).toHaveText('Bias sweep');
});

test('device swap keeps the tabs of the designer, with the sheet in them', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  await expect(widthOf(lastPanel(page), 'M1')).toHaveText('1.085\u00a0µm');

  // The second device carries half the current per width, so the sheet is sized on it with other numbers.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-half.gmid');
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText('nmos_half');
  await expect(page.locator('.grid .panel')).toHaveCount(5);
  await expect(widthOf(lastPanel(page), 'M1')).toHaveText('2.17\u00a0µm');
  await expect(verdictOf(lastPanel(page))).toHaveAttribute('data-verdict', 'non-compliant');
});

test('device swap keeps an EDITED canonical panel (editing clears its auto marker)', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await expect(page.locator('.grid .panel')).toHaveCount(4);

  // Edit a canonical panel — flip the first one to a table. That makes it the user's own.
  const menu = await chartMenu(page.locator('.grid .panel').first());
  await menu.getByRole('button', { name: 'table', exact: true }).click();
  await expect(page.locator('.grid .ptable')).toHaveCount(1);

  // Swap the device (load a DIFFERENT one): the canonical charts regenerate, but the edited (now
  // user-owned) table survives. Before the fix it kept auto:true and was deleted with the preset.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('.grid .panel')).toHaveCount(5);
  await expect(page.locator('.grid .ptable')).toHaveCount(1);
});

test('device swap respects a deleted Overview tab (no canonical panels misplaced into a user tab)', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await expect(page.locator('.grid .panel')).toHaveCount(4);

  // Add a user tab, then delete the (active) Overview tab so no auto-marked tab remains.
  await (await dashMenu(page)).locator('.tab.add').click();
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await page.getByRole('button', { name: 'remove tab' }).click();

  // The surviving user tab is now at index 0. A device swap (load a DIFFERENT device) must NOT
  // inject the canonical panels into it (the old code assumed Overview was always tab 0).
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('.grid .panel')).toHaveCount(0);
});

test('design sheet: a table without body bias sizes what sits at the body, and refuses the rest with the reason', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemoNoVsb(page);
  await addSheet(page);
  const sp = lastPanel(page);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(widthOf(sp, 'M1')).toHaveText(WIDTH);
  await expect(sp.locator('[data-not-evaluated]')).toHaveCount(0);

  // The upper transistor of the cascode has its source 0.3 V above its body.
  await pickSheet(sp, 'NMOS cascode (gain-boosted output)');
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'undetermined');
  const reason = sp.locator('[data-verdict-reason]');
  await expect(reason).toContainText(/of M1 0\.3\sV\s\/\s0\sV, the only one in its table/);
  await expect(reason).toContainText(/load a table to VSB = 0\.3\sV/);
  await expect(sp.locator('[data-finding-row="M1"]')).toContainText(/0\.3\sV\s\/\s0\sV/);
  await reason.locator('[data-list-of="why"]').click();
  await expect(openList(page)).toContainText(/VSB of M1 outside its table/);
  await expect(openList(page)).toContainText(
    /The table has no column for the source-body voltage, so it holds only 0\sV\./,
  );
  await page.keyboard.press('Escape');
  await expect(widthOf(sp, 'M1')).toHaveCount(0);
  await expect(widthOf(sp, 'cs')).toHaveText(WIDTH);
  expect(errors).toEqual([]);
});

test('design sheet: the sheets of the library open from the menu of a panel, and the page is no taller than the window', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, 'CS amp, current-source load');
  const sp = lastPanel(page);
  await expect(titleOf(sp)).toHaveValue('CS amp, current-source load');
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'compliant');
  await expect(sp.locator('.requirement').first()).toContainText('≥');
  await expect(sp.locator('.equations math msub').first()).toBeVisible();

  // The menu has titles only: a verdict there would read as a recommendation.
  const list = sheetList(sp);
  await list.locator('.qtrigger').click();
  await expect(list.getByRole('option', { name: '5T OTA' }).first()).toHaveText('5T OTA');
  await page.keyboard.press('Escape');
  await pickSheet(sp, '5T OTA');
  await expect(titleOf(sp)).toHaveValue('5T OTA');
  await expect(sp.locator('[data-row^="transistors."]')).toHaveCount(5);
  await expect(sp.locator('[data-row^="blocks."]')).toHaveCount(1);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sp.locator('[data-verdict-sentence] [data-missed]')).toContainText('✗');
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test('design sheet: a p-channel table with signed voltages sizes the loads, with no sign to type', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/pmos-demo.gmid');
  await confirmImport(page);
  await selectTable(page, 'nmos_demo');
  await addSheet(page, '5T OTA');
  const sp = lastPanel(page);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', /^(compliant|non-compliant)$/);
  for (const name of ['ldr', 'ld']) await expect(widthOf(sp, name)).toHaveText(WIDTH);
  await expect(sp.locator('[data-warnings]')).toHaveCount(0);
});

/** One transistor with a gain, and the gain that it needs, which is shown in dB. */
const GAIN = {
  ...stage('Gain in dB', 0.9),
  params: [
    { name: 'V_half', owner: 'spec', value: 0.45, unit: 'V' },
    { name: 'Av_min', owner: 'spec', value: 30, unit: 'V/V', displayUnit: 'dB' },
  ],
  equations: [{ name: 'Av', expr: 'M1.gm/M1.gds' }],
  checks: [{ id: 'gain', kind: 'critical', lhs: 'Av', op: '>=', rhs: 'Av_min' }],
  metadata: { sweeps: { Av_min: { min: 10, max: 100 } } },
};

/** The same transistor with a drain voltage that a sweep takes past the end of the table, which is at 1.2 V. */
const EDGE = {
  ...GAIN,
  title: 'Edge',
  params: [
    { name: 'VD', owner: 'choice', value: 0.6, unit: 'V', range: { min: 0.4, max: 1.5 } },
    { name: 'gm_id', owner: 'choice', value: 12, unit: '1/V', range: { min: 6, max: 18 } },
  ],
  imposed: { in: 'find', out: 'VD' },
  transistors: [{ ...GAIN.transistors[0], gm_id: 'gm_id' }],
  checks: [{ ...GAIN.checks[0], rhs: 10 }],
  metadata: {},
};

test('design sheet: a sweep reads its value in the unit that the field shows', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await load(page, 'gain.json', GAIN);
  const sp = lastPanel(page);
  await expect(valueField(sp, 'Av')).toHaveValue(/^29\.5/);
  // The transistor has 34 V/V, which is 13 % more than the 30 V/V of the target.
  await expect(sp).toContainText(/\+13\s%/);
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'gain:limit');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  // 10 V/V to 100 V/V is 20 dB to 40 dB.
  await expect(sp.locator('[data-axis-title="x"]')).toContainText('(dB)');
  await expect(sp.locator('.pchart')).toHaveAttribute('data-x-range', /^20\.?\d*–40\.?\d*$/);
  // The limit is a target and no choice. It has only the range of the sweep, and it passes up to the
  // 34 V/V that the transistor has.
  await expect(sp.locator('[data-sweep-range-of] [data-range]')).toHaveText(/^20 to 30\.63\sdB$/);
  await sp.locator('[data-plot]').selectOption('Av');
  const caption = sp.locator('[data-sweep-caption][data-plot-curve="Av"]');
  await expect(caption).toContainText('in dB');
});

test('My library: a sheet with the earliest names of its keys opens as a sheet file, and two names of one key are refused', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  // The requirement holds only at x = 0.25, where y = 0.5 and z = 1.5. So a key that got lost shows.
  await load(page, 'earlier-keys.json', {
    title: 'Earlier keys',
    polarity: 'n',
    params: [{ name: 'x', value: 0.3, min: 0, max: 1, pin: { lhs: 'y', rhs: '0.5' } }],
    uses: [
      {
        name: 'c',
        doc: {
          title: 'child',
          polarity: 'n',
          params: [{ name: 'k', value: 1 }],
          rows: [{ name: 'w', expr: 'k' }],
          rules: [],
          provide: ['w'],
        },
      },
    ],
    rows: [
      { name: 'y', expr: '2*x' },
      { name: 'z', expr: 'c__w + y' },
    ],
    rules: [{ id: 'at-root', kind: 'invariant', lhs: 'abs(z - 1.5)', op: '<=', rhs: '0.001' }],
  });
  await expect(titleOf(lastPanel(page))).toHaveValue('Earlier keys');
  const atRoot = lastPanel(page).locator('[data-row="checks.0"]');
  await expect(outcome(atRoot)).toHaveAccessibleName('met');
  const stored = await page.evaluate(() => localStorage.getItem('gmid.sheets.v3') ?? '');
  expect(stored).toContain('"formatVersion":3');
  for (const old of ['"rows"', '"rules"', '"uses"', '"provide"', '"pin"', '"invariant"'])
    expect(stored).not.toContain(old);

  await load(page, 'two-spellings.json', {
    title: 'Two spellings',
    params: [],
    rows: [{ name: 'y', expr: '1' }],
    equations: [{ name: 'y', expr: '2' }],
    checks: [],
  });
  await expect(page.locator('.qa.error')).toContainText(
    'The sheet has both rows and equations, which are two names of one key. Keep one of them.',
  );
  await expectInLibrary(page, 'two-spellings', false);
});

test('My library: the sheets of an earlier version are kept, and each one says what is wrong with it', async ({
  page,
}) => {
  const errors = errorsOf(page);
  const params = [{ name: 'Ib', value: 1e-5 }];
  const twice = ['>=', '<='].map((op, i) => ({
    ...{ id: 'ib-range', kind: 'spec', lhs: 'Ib', op, rhs: ['1e-6', '1e-4'][i] },
  }));
  const later = { title: 'From a later version', formatVersion: 4, params: [], wires4: { x: 1 } };
  const earlier = JSON.stringify([
    { name: 'two-of-one', doc: { title: 'Two of one name', params, equations: [], checks: twice } },
    { name: 'later', doc: later },
  ]);
  await page.addInitScript((text) => {
    if (!localStorage.getItem('gmid.sheets.v2')) localStorage.setItem('gmid.sheets.v2', text);
  }, earlier);
  await page.goto('/');
  await loadDemo(page);

  // Two requirements with one name: the sheet opens, and the row of the second one says so.
  await addSheet(page, 'Two of one name');
  const sp = lastPanel(page);
  await expect(sp.locator('[data-row="checks.1"]')).toContainText(
    'Entry 1 of checks and entry 2 of checks both have the name ib-range. Rename one.',
  );
  await expect(sp.locator('[data-verdict-sentence]')).toContainText('1 to correct');

  // A sheet of a later version can't be opened. The stored data says why, and deletes it.
  const entry = (await openAddMenu(page)).locator('[data-unread]');
  await expect(entry).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await openSettings(page, 'stored');
  await expect(page.locator('[data-stored-import="later"] ~ [data-sheet-unread]')).toContainText(
    'The sheet has format version 4. This app reads format version 2 or 3 and sheets with no version.',
  );
  await closeSettings(page);
  await removeFromLibrary(page, 'later');
  await reloadDemo(page);
  await expectInLibrary(page, 'later', false);
  await expectInLibrary(page, 'two-of-one');
  await removeFromLibrary(page, 'two-of-one');
  expect(await page.evaluate(() => localStorage.getItem('gmid.sheets.v3'))).toBe('[]');
  // What the earlier version stored is as it was.
  expect(await page.evaluate(() => localStorage.getItem('gmid.sheets.v2'))).toBe(earlier);
  expect(errors).toEqual([]);
});

test('My library: a loaded sheet joins it, a block can use it, and a sheet that can not be read is refused with the reason', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemo(page);
  const block = {
    title: 'My block',
    params: [{ name: 'x', value: 2 }],
    equations: [{ name: 'y', expr: '2*x' }],
    checks: [] as object[],
    provides: ['y'],
  };
  await load(page, 'my-block.json', block);
  await expectInLibrary(page, 'my-block');

  // A requirement that got lost would let the design pass without it, so such a sheet is refused.
  const refusal = page.locator('.qa.error');
  const wrong: [string, object | string, string][] = [
    [
      'huge',
      `{"title":"x","pad":"${'x'.repeat(2_100_000)}"}`,
      'The file is larger than 2 MB, the limit for a sheet.',
    ],
    [
      'bad-check',
      { ...block, checks: [{ id: 'y-max', kind: 'spec', lhs: 'y', op: '=<', rhs: '10' }] },
      "The tool can't read checks[0].",
    ],
    [
      'bad-device',
      { ...block, blocks: [{ name: 'b', ref: 'my-block', device: 7 }] },
      "The tool can't read blocks[0].device.",
    ],
    [
      'unknown-key',
      { ...block, params: [{ name: 'x', value: 2, sweep: true }] },
      "The tool can't read params[0].sweep.",
    ],
    [
      'nested-later',
      {
        ...block,
        formatVersion: 2,
        nodes: 'none',
        blocks: [{ name: 'a', doc: { formatVersion: 4 } }],
      },
      'Block a has format version 4. This app reads format version 2 and sheets with no version.',
    ],
  ];
  for (const [name, doc, says] of wrong) {
    await load(page, `${name}.json`, doc);
    await expect(refusal).toContainText(`${name}.json is not imported. ${says}`);
    await expectInLibrary(page, name, false);
  }

  // y = 2·3 = 6 in the block, so z = 7.
  await load(page, 'my-top.json', {
    title: 'My top',
    params: [{ name: 'x_top', value: 3 }],
    equations: [{ name: 'z', expr: 'b__y + 1' }],
    checks: [{ id: 'z-min', kind: 'spec', lhs: 'z', op: '>=', rhs: '1' }],
    blocks: [{ name: 'b', ref: 'my-block', params: { x: 'x_top' } }],
  });
  const isRight = async () => {
    await expect(titleOf(lastPanel(page))).toHaveValue('My top');
    await expect(lastPanel(page).locator('[data-row="blocks.0"]')).toContainText('user/my-block');
    await expect(requirement(lastPanel(page), 'z')).toContainText('7');
    await expect(verdictOf(lastPanel(page))).toHaveAttribute('data-verdict', 'compliant');
  };
  await isRight();
  await reloadDemo(page);
  await expectInLibrary(page, 'my-top');
  await isRight();
  // The open sheet holds a copy of its block, so it stays right without the one in the library.
  await removeFromLibrary(page, 'my-block');
  await isRight();
  expect(errors).toEqual([]);
});

test('device bar: it counts its tables from the first import, and tells where a table came from', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await tablesChecked(page, 1);
  const details = await deviceDetails(page);
  await expect(details).toBeVisible();
  await expect(details).toContainText('nmos_demo');
});

test('operating range: each end has a chip with its verdict, and an end without an answer says why', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = lastPanel(page);
  const chips = sp.locator('.sedge[data-range-end]');
  await expect(chips).toHaveCount(2);
  const center = sp.locator('.sedge').first();
  await expect(center).toHaveAttribute('data-design-point', '');
  await expect(center).toContainText('CM_dc\u00a0=\u00a01.1\u00a0V');
  await expect(chips.nth(0)).toContainText('CM_dc\u00a0=\u00a01\u00a0V');
  await expect(chips.nth(1)).toContainText('CM_dc\u00a0=\u00a01.35\u00a0V');
  // On these tables the offset misses its target at all three.
  for (const chip of await sp.locator('.sedge').all())
    await expect(chip).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sp.locator('[data-compliance]')).toHaveText('complies at 0 of 3 corners');

  // The sweep reads the ends when its switch is on, and then draws the worst margin.
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'CM_dc');
  await sp.locator('[data-sweep-range]').check();
  await expect(sp.locator('.skey')).toContainText('worst margin at CM_dc = ');
  await expect(sp.locator('[data-sweep-caption]')).toContainText(
    'a corner line is each design’s worst margin',
  );

  // The gate-source voltage alone is above 0.3 V, so no tail voltage gives an input of 0.3 V. The proof
  // stops at a V_DS of 1.2 V, where the table ends.
  await sheetTab(sp, 'design');
  await typeValue(sp, 'CMlo', '0.3');
  await expect(chips.nth(0)).not.toHaveAttribute('data-verdict', 'non-compliant');
  await expect(chips.nth(0)).toContainText(/VDS of in[lr]? over 1\.2\sV, the end of its table/);
  await expect(sp.locator('[data-compliance]')).toHaveText(
    /^complies at 0 of 3 corners · 1 (undetermined|without an operating point)$/,
  );
});

test('operating range: an end is not calculated while the design has no answer to hold', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = lastPanel(page);
  const chips = sp.locator('.sedge[data-range-end]');
  await expect(chips.nth(0)).toHaveAttribute('data-verdict', 'non-compliant');

  // At an input of 1.6 V the pair needs its tail node at about 0.93 V. The tables hold source-body
  // voltages up to 0.9 V only, so a design can exist there, and the tool can't find it.
  await typeValue(sp, 'gm/ID of in', '18');
  await typeValue(sp, 'V(out)', '1.3');
  await typeValue(sp, 'V(vinp)', '1.6');
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'undetermined');
  for (const i of [0, 1]) {
    await expect(chips.nth(i)).toHaveAttribute('data-verdict', 'not-calculated');
    await expect(chips.nth(i)).toHaveText(/^\s*— not calculated\s+·\s+CM_dc\s=\s[\d.]+\sV\s*$/);
  }
  await expect(sp.locator('[data-compliance]')).toHaveText(
    '0 of 3 corners decided · 1 undetermined · 2 not calculated',
  );
  // The screen has a hatch where a number is missing. The copied results name what has none.
  await copyResults(sp);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^# not calculated: .*V\(tail\), .*ldr\.W, ldr\.id, inr/m);

  // The ends are calculated again once the design has an answer.
  await typeValue(sp, 'V(vinp)', '1.1');
  await expect(chips.nth(0)).not.toHaveAttribute('data-verdict', 'not-calculated');
});

/** Holds back each calculation in a worker from now on, until the page calls `goOn`. */
const holdCalculations = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    const held: (() => void)[] = [];
    Worker.prototype.postMessage = function (this: Worker, ...message: unknown[]) {
      held.push(() => (post as (...m: unknown[]) => void).apply(this, message));
    } as typeof Worker.prototype.postMessage;
    Object.assign(window, {
      goOn: () => {
        Worker.prototype.postMessage = post;
        for (const send of held) send();
      },
    });
  });

test('design sheet: the page answers during a sweep, and another sweep replaces the one that runs', async ({
  page,
}) => {
  const errors = errorsOf(page);
  let workers = 0;
  page.on('worker', () => (workers += 1));
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = lastPanel(page);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(verdictOf(sp)).toHaveAttribute('aria-busy', 'false');

  // With both ends of the range, this sweep takes a second or more.
  const sweeping = sp.locator('[data-sweeping]');
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'CM_dc');
  await sp.locator('[data-sweep-range]').check();
  await expect(sweeping).toHaveText('sweeping input CM…');
  const start = Date.now();
  await page.evaluate(() => 0);
  expect(Date.now() - start).toBeLessThan(1000);
  await expect(sweeping).toHaveCount(0);

  // The worker of a sweep that has not ended is stopped, and a new one takes the next sweep.
  await holdCalculations(page);
  await pickSweep(sp, 'gm_id_ld');
  await expect(sweeping).toBeVisible();
  const before = workers;
  await pickSweep(sp, 'in.gm_id');
  await expect(sweeping).toHaveText('sweeping gm/ID of in…');
  await expect.poll(() => workers).toBeGreaterThan(before);
  await page.evaluate(() => (window as unknown as { goOn: () => void }).goOn());
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await expect(sp.locator('[data-axis-title="x"]')).toContainText('gm/ID of in');
  await expect(verdictOf(sp)).toHaveAttribute('aria-busy', 'false');
  expect(errors).toEqual([]);
});

test('design sheet: a verdict of earlier values says that it is being updated', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = lastPanel(page);
  const badge = verdictOf(sp);
  await expect(badge).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(badge).toHaveAttribute('aria-busy', 'false');
  const count = await sp.locator('[data-compliance]').textContent();
  const line = await sp.locator('.slead').textContent();
  const width = (await badge.boundingBox())!.width;

  await holdCalculations(page);
  await typeValue(sp, 'gm/ID of in', '18');
  await expect(badge).toHaveText('updating…');
  await expect(badge).toHaveAttribute('data-verdict', 'updating');
  await expect(badge).toHaveAttribute('aria-busy', 'true');
  expect((await badge.boundingBox())!.width).toBeCloseTo(width, 0);
  // The count and the line keep their words, and no colour of a verdict is left.
  await expect(sp.locator('[data-compliance]')).toHaveText(count!);
  await expect(sp.locator('.slead')).toHaveText(line!);
  const grey = await badge.evaluate((e) => getComputedStyle(e).color);
  await expect(sp.locator('.slead .vw')).toHaveCSS('color', grey);
  await expect(sp.locator('[data-busy]')).toHaveCount(0);

  await page.evaluate(() => (window as unknown as { goOn: () => void }).goOn());
  await expect(badge).toHaveText(/^[✓✗◐?] /);
  await expect(badge).toHaveAttribute('aria-busy', 'false');
});

test('design sheet: a calculation that stops on an error does not bring the last verdict back', async ({
  page,
}) => {
  await page.addInitScript(() => {
    // Once the page says so, each calculation of the sheet stops its worker.
    const Real = window.Worker;
    let isBroken = false;
    Object.assign(window, { breakRuns: () => (isBroken = true) });
    window.Worker = class extends Real {
      postMessage(m: unknown, ...rest: unknown[]): void {
        if (isBroken && (m as { job?: { kind?: string } }).job?.kind === 'run')
          setTimeout(() =>
            this.dispatchEvent(new ErrorEvent('error', { message: 'out of memory' })),
          );
        else (super.postMessage as (...a: unknown[]) => void)(m, ...rest);
      }
    };
  });
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = lastPanel(page);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'non-compliant');
  await page.evaluate(() => (window as unknown as { breakRuns: () => void }).breakRuns());
  await typeValue(sp, 'gm/ID of M1', '14');
  await expect(sp.locator('.banner.err[data-stopped]')).toContainText(
    'The evaluation of this sheet stopped on an error in the app',
  );
  await expect(verdictOf(sp)).toHaveText('— not calculated');
  await expect(sp.locator('.slead')).toHaveText('Not calculated.');
  await expect(sp.locator('[data-compliance]')).toHaveCount(0);
});

test('design sheet: another sheet of the same title never shows the verdict of the first one', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await load(page, 'twin-passes.json', { ...GAIN, title: 'Twin' });
  await load(page, 'twin-fails.json', {
    ...GAIN,
    title: 'Twin',
    checks: [{ ...GAIN.checks[0], rhs: 1000 }],
  });
  await addSheet(page);
  const sp = lastPanel(page);
  const list = sheetList(sp);
  await list.locator('.qtrigger').click();
  const twins = await list
    .locator('.qopt:not([data-value^="open:"])', { hasText: 'Twin' })
    .evaluateAll((os) => os.map((o) => (o as HTMLElement).dataset.value!));
  expect(twins).toHaveLength(2);
  await page.keyboard.press('Escape');
  await pickQuantity(list, twins[0]);
  await takeExample(sp);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'compliant');

  await holdCalculations(page);
  await pickQuantity(list, twins[1]);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'none');
  await page.evaluate(() => (window as unknown as { goOn: () => void }).goOn());
  await takeExample(sp);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'non-compliant');
});

test('design sheet: without workers, the sheet is calculated on the page', async ({ page }) => {
  const errors = errorsOf(page);
  await page.addInitScript(() => {
    (window as unknown as { Worker: unknown }).Worker = undefined;
  });
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  await expect(verdictOf(lastPanel(page))).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(widthOf(lastPanel(page), 'M1')).toHaveText('1.085\u00a0µm');
  await expect(verdictOf(lastPanel(page))).toHaveAttribute('aria-busy', 'false');
  expect(errors).toEqual([]);
});

test('design sheet: a sweep that stops on an error is named, and the message goes when another one runs', async ({
  page,
}) => {
  await page.addInitScript(() => {
    // Every sweep of gm/ID stops its worker, as running out of memory does.
    const Real = window.Worker;
    let asked = 0;
    Object.assign(window, { sweepsAsked: () => asked });
    window.Worker = class extends Real {
      postMessage(m: unknown, ...rest: unknown[]): void {
        const { job } = m as { job?: { kind?: string; param?: string } };
        if (job?.kind === 'sweep' && job.param === 'gm_id' && ++asked)
          setTimeout(() =>
            this.dispatchEvent(new ErrorEvent('error', { message: 'out of memory' })),
          );
        else (super.postMessage as (...a: unknown[]) => void)(m, ...rest);
      }
    };
  });
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = lastPanel(page);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'non-compliant');
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'gm_id');
  const said = sp.locator('.banner.err[data-stopped]');
  await expect(said).toHaveText(
    /The sweep stopped on an error in the app: “out of memory”\. Change a value or reload the page to run it again\.$/,
  );
  await expect(sp.locator('[data-warnings]', { hasText: 'stopped on an error' })).toHaveCount(0);
  await expect(sp.locator('[data-sweeping]')).toHaveCount(0);
  await expect(verdictOf(sp)).toHaveAttribute('aria-busy', 'false');
  // It is asked for once, and the verdict stands.
  expect(
    await page.evaluate(() => (window as unknown as { sweepsAsked: () => number }).sweepsAsked()),
  ).toBe(1);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'non-compliant');

  await pickSweep(sp, 'L');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await expect(said).toHaveCount(0);
});

test('design sheet: an undetermined verdict has no changes, no ranges and no map, and says why', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemo(page);
  await load(page, 'edge.json', {
    ...EDGE,
    params: [{ ...EDGE.params[0], value: 1.5 }, EDGE.params[1]],
  });
  const sp = lastPanel(page);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'undetermined');
  await sheetTab(sp, 'sensitivity');
  await expect(sp.locator('[data-no-changes]')).toHaveText(
    'The verdict is undetermined, so no design stands to measure here. The lines under the verdict say why, and what to change.',
  );
  const find = sp.locator('[data-find-ranges]');
  await expect(find).toHaveAttribute('aria-disabled', 'true');
  await expect(sp.locator('[data-change]:not(:empty)')).toHaveCount(0);
  await expect(sp.locator('[data-all-results]')).toHaveCount(0);
  await expect(sp.locator('[data-device-properties]')).toHaveCount(0);

  // A map tells where the verdict changes, so it needs a design with a verdict.
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'VD', 'gm_id');
  await expect(sp.locator('[data-no-map]')).toBeVisible();
  await expect(sp.locator('[data-draw-map]')).toHaveAttribute('aria-disabled', 'true');
  expect(errors).toEqual([]);
});

interface StoredPanel {
  xExpr?: unknown;
  designs?: unknown;
}
interface StoredLayout {
  tabs: { panels: StoredPanel[] }[];
  sheets?: StoredPanel[];
}
const LAYOUT = 'gmid.dash.v6';
const storedLayout = (page: Page): Promise<StoredLayout> =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{"tabs":[]}'), LAYOUT);
const storeLayout = (page: Page, layout: StoredLayout): Promise<void> =>
  page.evaluate(([key, text]) => localStorage.setItem(key, text), [
    LAYOUT,
    JSON.stringify(layout),
  ] as const);

test('dashboard: a stored layout with a chart that can not be read stays as it is, until the designer keeps the new one', async ({
  page,
}) => {
  const errors = errorsOf(page);
  const stored = async () => {
    const panels = (await storedLayout(page)).tabs[0]?.panels ?? [];
    return { count: panels.length, x: panels[4]?.xExpr };
  };
  await page.goto('/');
  await loadDemo(page);
  await (await dashMenu(page)).getByRole('button', { name: '+ panel', exact: true }).click();
  await expect.poll(async () => (await stored()).count).toBe(5);
  const layout = await storedLayout(page);
  layout.tabs[0].panels[4].xExpr = { expr: '' };
  await storeLayout(page, layout);
  await reloadDemo(page);
  const line = page.locator('[data-layout-lost]');
  await expect(line).toContainText('tabs[0].panels[4]');
  await expect(page.locator('.grid .panel')).toHaveCount(4);
  // A change is not saved while the stored layout is held.
  await (await dashMenu(page)).getByRole('button', { name: '+ panel', exact: true }).click();
  await expect(page.locator('.grid .panel')).toHaveCount(5);
  await expect.poll(stored).toEqual({ count: 5, x: { expr: '' } });

  await line.locator('[data-layout-keep]').click();
  await expect(line).toHaveCount(0);
  await expect.poll(stored).toEqual({ count: 5, x: 'gm_id' });
  expect(errors).toEqual([]);
});

test('design sheet: an open sheet that can not be read again is named and stays stored, and no other one takes its place', async ({
  page,
}) => {
  const errors = errorsOf(page);
  const storedSheets = async () => (await storedLayout(page)).sheets?.map(({ designs }) => designs);
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  await expect(titleOf(lastPanel(page))).toHaveValue('Single NMOS gm/ID sizing');
  await expect.poll(async () => (await storedSheets())?.length).toBe(1);
  const layout = await storedLayout(page);
  const damaged = { title: 'Damaged', formatVersion: 4 };
  layout.sheets![0].designs = {
    versions: [{ version: 'x', sheet: damaged }],
    list: [{ id: 'one', version: 'x', design: damaged }],
    open: 'one',
  };
  await storeLayout(page, layout);
  await reloadDemo(page);
  const line = page.locator('[data-layout-lost]');
  await expect(line).toContainText('the sheet Damaged');
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect.poll(storedSheets).toEqual([layout.sheets![0].designs]);
  await line.locator('[data-layout-keep]').click();
  await expect.poll(storedSheets).toEqual([]);
  expect(errors).toEqual([]);
});

test('copy results: the copied numbers carry the verdict and what they rest on', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = lastPanel(page);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'non-compliant');
  await copyResults(sp);
  const lines = (await page.evaluate(() => navigator.clipboard.readText())).split('\n');
  expect(lines[0]).toBe('# Single NMOS gm/ID sizing');
  expect(lines[1]).toMatch(/^# non-compliant/);
  const values = lines.filter((l) => !l.startsWith('#'));
  expect(values.length).toBeGreaterThan(5);
  expect(values.every((l) => l.split('\t').length === 2)).toBe(true);
  expect(values.find((l) => l.startsWith('GBW\t'))).toBeDefined();
});

/** `x` is searched from 0 to 1 for 2x + 1 = 50, so no value is found. Below a goal of 3 there is one. */
const FAILED_SEARCH = {
  ...{ formatVersion: 3, title: 'Failed search' },
  params: [
    { name: 'Ib', owner: 'choice', value: 1e-5, unit: 'A', range: { min: 1e-6, max: 1e-4 } },
    { name: 'goal', owner: 'choice', value: 50, range: { min: 1, max: 60 } },
    { name: 'x', owner: 'choice', value: 'find', range: { min: 0, max: 1 } },
  ],
  ports: ['in'],
  imposed: { out: 0.9, in: 'find' },
  required: { y: 'goal' },
  transistors: [
    {
      ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
      ...{ L: 5e-7, gm_id: 10, id: 'Ib' },
    },
  ],
  equations: [
    { name: 'y', expr: '2*x + 1' },
    { name: 'z', expr: 'y*3' },
    { name: 'u', expr: 'Ib*2' },
  ],
  checks: [
    { id: 'zcap', kind: 'critical', lhs: 'z', op: '<=', rhs: 1000 },
    { id: 'upos', kind: 'critical', lhs: 'u', op: '>=', rhs: 0 },
  ],
};

test('design sheet: a value whose search fails has no number, nor has what reads it, and a sweep still runs', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemo(page);
  await load(page, 'failed-search.json', FAILED_SEARCH);
  const sp = lastPanel(page);
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    /Non-compliant at tt ✗\s*x\s*at least 24\.5\s\/\s1, the end of its range/,
  );
  await expect(outcome(requirement(sp, 'u'))).toHaveAccessibleName('met');
  await expect(outcome(requirement(sp, 'z'))).toHaveAccessibleName('not calculated');
  const equation = (i: number) => sp.locator(`[data-row="equations.${i}"]`);
  for (const i of [0, 1])
    await expect(equation(i).getByRole('button', { name: /waits for x$/ })).toBeVisible();
  await expect(equation(2)).toContainText('20\u00a0µ');

  // Each point of a sweep is a design of its own, so the failed search does not stop it.
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'goal');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await expect(sp.getByText('no design to sweep')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('design sheet: a sweep past the end of the table says where the table ends, and the map stops there', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemo(page);
  await load(page, 'edge.json', EDGE);
  const sp = lastPanel(page);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'compliant');
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'VD');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await expect(sp.locator('[data-sweep-range-of] [data-range]')).toHaveText(
    /^0\.4 to 1\.2\sV$|^400\smV to 1\.2\sV$/,
  );
  const ends = sp.locator('[data-uncalculated-note]');
  await expect(ends).toContainText('because transistor M1 is outside its table.');
  await ends.locator('[data-stop-why] summary').click();
  await expect(ends).toContainText(/VDS of M1 1\.\d+\sV\s\/\s1\.2\sV, the end of its table\./);
  const map = await drawMap(sp, 'VD', 'gm_id');
  await expect(map.locator('[data-map-plot]')).toHaveAccessibleName(
    /^VD 400\u00a0mV to 1\.2\u00a0V, /,
  );
  expect(errors).toEqual([]);
});

test('design sheet: each transistor has its operating point, each source its current, and each node its voltage', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = lastPanel(page);
  // The voltage of each node stands in its row.
  for (const [node, voltage] of [
    ['vdd', '1.8\u00a0V'],
    ['tail', '496.9\u00a0mV'],
    ['mir', '1.255\u00a0V'],
  ])
    await expect(sp.locator(`[data-row="node.${node}"]`)).toContainText(voltage);

  // What enters at vdd leaves at ground. On a narrow screen each number stays with its node and unit.
  const delivered = sp.locator('[data-delivered]');
  await expect(delivered).toContainText(
    /^current delivered at each imposed voltage: .*gnd\u00a0−[\d.]+\u00a0µA.*vdd\u00a0[\d.]+\u00a0µA/,
  );
  await page.setViewportSize({ width: 400, height: 900 });
  expect(await splitAcrossLines(delivered, /\w+\s[-\u2212]?[\d.]+\s[pnµm]?A/g)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });

  await sheetTab(sp, 'details');
  const points = sp.locator('[data-op-points] [data-op-point]');
  await expect(points).toHaveCount(6);
  await expect(sp.locator('[data-op-points]')).toContainText(/Operating points\s*·\s*6 devices/);
  const input = sp.locator('[data-op-point="in"]');
  await input.locator('summary').click();
  await expect(input.locator('.sopq', { hasText: /^gds$/ })).toHaveCount(1);
  await expect(input.locator('.sopv').first()).toBeVisible();
  await input.screenshot({ path: `${SCREENS}/operating-point.png` });
  expect(errors).toEqual([]);
});

test('design sheet: a sweep draws a result of the sheet as a curve', async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page);
  const sp = lastPanel(page);
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'gm_id');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  const plot = sp.locator('[data-plot]');
  await expect(plot).toHaveValue('');
  await plot.selectOption('GBW');
  await expect(sp.locator('[data-plot-curve="GBW"]')).toContainText(
    /^The curve is GBW\sin Hz against gm\/ID\sin 1\/V at tt, /,
  );
  await expect(sp.locator('.skey .kitem')).toHaveCount(1);
  // The chart is drawn again for its own scale, and still fills its box.
  await expect
    .poll(() =>
      sp
        .locator('.pchart')
        .evaluate(
          (e) => (e.querySelector('canvas') as HTMLCanvasElement).clientHeight - e.clientHeight,
        ),
    )
    .toBe(0);
  await plot.selectOption('');

  // A voltage that the tool finds is a result too.
  await pickSheet(sp, '5T OTA');
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'L_in');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await plot.selectOption('V(tail)');
  await expect(sp.locator('[data-plot-curve]')).toContainText(/^The curve is V\(tail\)\sin V/);
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  expect(errors).toEqual([]);
});

test('design sheet: the results by choice and by device property open in lists, and follow a change', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = lastPanel(page);
  await expect(widthOf(sp, 'M1')).toHaveText('1.085\u00a0µm');
  // Neither is calculated while its tab is closed.
  await expect(sp.locator('[data-decisions-view]')).toHaveCount(0);
  await expect(sp.locator('[data-properties-view]')).toHaveCount(0);

  await sheetTab(sp, 'sensitivity');
  const decisions = sp.locator('[data-decisions-view]');
  await expect(sp.locator('[data-all-results] > summary')).toHaveText(/^All \d+ results$/);
  await expect(decisions).toBeHidden();
  await sp.locator('[data-all-results] > summary').click();
  await expect(decisions.locator('thead th', { hasText: 'gm/ID' })).toBeVisible();
  const filled = decisions.locator('tbody td:not(.none)').first();
  await expect(filled).toHaveText(/^(?:[+\u2212]\d+\.\d\d|0\.00)$/);
  await expect(filled).toHaveAttribute(
    'title',
    /^.+ (?:[+\u2212]\d+\.\d\d|0\.00)\u00a0% for 1\u00a0% more of .+$/,
  );

  await sp.locator('[data-device-properties] > summary').click();
  const props = sp.locator('[data-properties-view]');
  await expect(props.locator('[data-properties-statement]')).toContainText(
    'It does not size or solve the circuit again, so it is not what the hardware does when a property changes',
  );
  await expect(props.locator('thead th', { hasText: 'gm' }).first()).toBeVisible();
  await expect(props.locator('td:not(.none):not(.zero)').first()).toHaveText(/^[+\u2212]\d+\.\d\d/);
  await page.screenshot({ path: `${SCREENS}/sheet-sensitivity-views.png`, fullPage: true });

  const numbers = (view: Locator) => view.locator('tbody').first().innerText();
  const before = [await numbers(decisions), await numbers(props)];
  const gmId = sp.locator('[data-choice="gm_id"] .num');
  await gmId.fill('16');
  await gmId.press('Enter');
  await expect.poll(() => numbers(decisions)).not.toBe(before[0]);
  await expect.poll(() => numbers(props)).not.toBe(before[1]);
  await expect(decisions).not.toHaveClass(/outdated/);
  expect(errors).toEqual([]);
});

test('design sheet: the results by choice have two decimals and readable names, and an empty cell opens its reason', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemo(page);
  // `flat` does not move, apart from the last digits of its number. `z` is zero at the design, so it has
  // no relative change.
  await load(page, 'zero-result.json', {
    ...{ formatVersion: 3, title: 'Zero result' },
    params: [
      { name: 'x', label: 'the choice', owner: 'choice', value: 2, range: { min: 1, max: 3 } },
    ],
    equations: [
      { name: 'y', expr: '2*x' },
      { name: 'gm_in', expr: '3 - x' },
      { name: 'flat', expr: '0.1*x/x + 1' },
      { name: 'z', expr: 'x - x' },
    ],
    checks: [{ id: 'z-max', kind: 'critical', lhs: 'z', op: '<=', rhs: 1 }],
  });
  const sp = lastPanel(page);
  await sheetTab(sp, 'sensitivity');
  await sp.locator('[data-all-results] > summary').click();
  const decisions = sp.locator('[data-decisions-view]');
  const row = (name: string) =>
    decisions.locator('tr', { has: page.locator(`th[data-result="${name}"]`) });
  await expect(row('y').locator('td')).toHaveText(['+1.00', '\u22121.00']);
  await expect(row('gm_in').locator('td')).toHaveText(['\u22122.00', '+2.00']);
  await expect(row('gm_in').locator('td').last()).toHaveAttribute(
    'title',
    'gm,in +2.00\u00a0% for 1\u00a0% less of the choice',
  );
  await expect(row('flat').locator('td')).toHaveText(['0.00', '0.00']);
  await expect(row('flat').locator('td').first()).toHaveClass(/\bzero\b/);

  await expect(decisions.locator('th[data-result="gm_in"] sub')).toHaveText('m,in');
  await expect(decisions.locator('th[data-knob="x"]')).toHaveText('the choice');
  await decisions.locator('[data-show-names]').click();
  await expect(decisions.locator('th[data-result="gm_in"]')).toHaveText('gm_in');
  await expect(decisions.locator('th[data-knob="x"]')).toHaveText('x');
  await decisions.locator('[data-show-names]').click();

  // The reason opens on a click and from the keyboard, and its button says what it is about.
  const empty = row('z').locator('[data-empty-cell]').first();
  const reason = empty.locator('details p');
  await expect(empty.locator('summary')).toHaveAttribute(
    'aria-label',
    'why is z empty for +1\u00a0% of the choice',
  );
  await expect(reason).toBeHidden();
  await empty.getByText('why').click();
  await expect(reason).toContainText(/^z is zero at the design/);
  await empty.locator('summary').press('Enter');
  await expect(reason).toBeHidden();
  const change = sp.locator('tr[data-choice="x"] [data-change="z-max"] [data-side="more"]');
  await expect(change.locator('details p')).toBeHidden();
  await change.locator('summary').press('Enter');
  await expect(change.locator('details p')).not.toBeEmpty();
  expect(errors).toEqual([]);
});

test('sheet panel: the verdict leads with one reason, and the description opens on a click', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = lastPanel(page);
  const lead = sp.locator('[data-verdict-sentence] .slead');
  await expect(lead).toContainText(
    /^\s*Non-compliant at tt\s+✗ offset [\d.]+\u00a0mV \/ 10\u00a0mV −\d+\u00a0%/,
  );

  await sheetTab(sp, 'details');
  const description = sp.locator('[data-clamp="desc"]');
  const height = async () => (await description.boundingBox())?.height ?? 0;
  const closed = await height();
  await expect(description).toHaveAttribute('aria-expanded', 'false');
  await description.click();
  await expect(description).toHaveAttribute('aria-expanded', 'true');
  expect(await height()).toBeGreaterThan(2 * closed);
  await description.press('Enter');
  await expect(description).toHaveAttribute('aria-expanded', 'false');

  await sheetTab(sp, 'design');
  await typeValue(sp, 'offset', '30m');
  await expect(lead).toContainText(/^\s*Compliant at tt/);
  // With the output at 1.3 V the tail node has to be at 0.99 V, past what the tables hold.
  await typeValue(sp, 'V(out)', '1.3');
  await typeValue(sp, 'V(vinp)', '1.7');
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'undetermined');
  await expect(lead).toContainText(/^\s*Undetermined at tt/);
  expect((await lead.innerText()).match(/undetermined/gi)).toHaveLength(1);
  await expect(lead).not.toContainText('The verdict is');
  expect(errors).toEqual([]);
});

test('design sheet: a field that can not be read is marked, and its value stays as it was', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  // "f" is femto, and a prefix can't follow a prefix.
  await typeValue(lastPanel(page), 'CL', '3 pf');
  await expect(valueField(lastPanel(page), 'CL')).toHaveAttribute('aria-invalid', 'true');
  await page.reload();
  await expect(valueField(lastPanel(page), 'CL')).toHaveValue('2 p');
});

test('design sheet: units that do not agree have a line, and missing units have one note', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  await load(page, 'units.json', {
    ...{ formatVersion: 3, title: 'Units' },
    params: [
      { name: 'g_out', owner: 'choice', value: 1e-6, unit: 'S' },
      { name: 'C_L', owner: 'choice', value: 1e-12, unit: 'F' },
      { name: 'C_x', owner: 'choice', value: 1e-12 },
    ],
    equations: [
      { name: 'p_out', expr: 'g_out/(2*pi)', unit: 'Hz' },
      { name: 'tau', expr: '1/(2*pi*p_out)', unit: 's' },
      { name: 'p_x', expr: 'g_out/(2*pi*(C_L + C_x))', unit: 'Hz' },
    ],
    checks: [{ id: 'pole', kind: 'critical', lhs: 'g_out', op: '>=', rhs: 1e-7 }],
  });
  const sp = lastPanel(page);
  // Only the equation with the fault has a line, and not the one that reads it. The verdict stays.
  await expect(sp.locator('[data-file-design]').getByText(/^This gives /)).toHaveText([
    'This gives S, not Hz.',
  ]);
  await expect(verdictOf(sp)).toHaveAttribute('data-verdict', 'compliant');
  await sheetTab(sp, 'details');
  await sp.locator('[data-range-notes] summary').click();
  await expect(sp.locator('[data-units-note]')).toHaveText('Cx has no unit · px not checked');
  await copyResults(sp);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('# warning: p_out is in S, declared Hz');
  expect(copied).toContain('# note: C_x has no unit · p_x not checked');
});
