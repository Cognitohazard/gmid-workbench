import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addressOf } from '../../src/sheet/types';
import { typeValue, valueField } from './circuit';
import {
  addSheet,
  conditionChips,
  confirmImport,
  loadSheetFile,
  pickSweep,
  selectCondition,
  sheetTab,
} from './helpers';

// The conditions and the ends of the ranges that the sheets are checked at. The chips name each corner,
// a sweep asks at the ends only when it is switched on, a map always does, and a bench stored with a
// selection for each panel loads into the one selection.

const SCREENS = 'e2e/__screens__';
const FIX = 'e2e/fixtures';

async function loadTables(page: Page, ...names: string[]): Promise<void> {
  await page.locator('.load input[type=file]').setInputFiles(names.map((n) => `${FIX}/${n}`));
  await confirmImport(page);
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

const outside = (name: string, value: number, unit: string) => ({
  ...{ name, owner: 'spec', value, unit },
});
const load = (name: string) => ({
  ...{ name, kind: 'C', between: ['out', 'gnd'], value: name, testbench: true },
});
/** One transistor with three values from outside the circuit: its output voltage and two loads. */
const STAGE = {
  formatVersion: 3,
  title: 'Stage with two loads',
  params: [
    outside('V_out', 0.6, 'V'),
    outside('CL', 2e-12, 'F'),
    outside('C2', 1e-13, 'F'),
    outside('GBW_target', 1e7, 'Hz'),
    { name: 'gm_id', owner: 'choice', value: 12, unit: '1/V', range: { min: 6, max: 18 } },
    { name: 'L', owner: 'choice', value: 5e-7, unit: 'm', range: { min: 1.8e-7, max: 2e-6 } },
  ],
  ports: ['in', 'out'],
  imposed: { in: 'find', out: 'V_out' },
  transistors: [
    {
      ...{ name: 'M1', type: 'n', L: 'L', gm_id: 'gm_id', id: 2e-5 },
      ...{ d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
    },
  ],
  elements: [load('CL'), load('C2')],
  equations: [{ name: 'GBW', expr: 'M1.gm/(2*pi*(CL + C2))', unit: 'Hz' }],
  checks: [{ id: 'gbw', kind: 'critical', lhs: 'GBW', op: '>=', rhs: 'GBW_target' }],
};
const [A, B] = ['CL', 'V(out)'];

/** The stage at tt with a range from 0.8 to 1.2 times its value for its output voltage and for its
 *  first load. */
async function sheetWithAxes(page: Page) {
  await selectCondition(page, 'tt');
  await loadSheetFile(page, STAGE);
  const sp = page.locator('.grid .panel').last();
  // The first result moves the rows, so the buttons are used after it.
  await expect(sp.locator('[data-feasibility]')).toHaveText('✓ feasible', { timeout: 20_000 });
  await typeRange(sp, 'imposed.out', 'V(out)', '480m', '720m');
  await typeRange(sp, 'elements.0', 'load capacitor CL', '1.6p', '2.4p');
  return sp;
}

/** Opens the range of a value from outside the circuit, and types its two ends. */
async function typeRange(sp: Locator, id: string, name: string, lowest: string, highest: string) {
  await sp.locator(`[data-row="${id}"]`).getByRole('button', { name: '+ range' }).click();
  await typeValue(sp, `Lowest ${name}`, lowest);
  await typeValue(sp, `Highest ${name}`, highest);
}

test('two ranges give four corners, named on their chips, and stay across a reload', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await loadTables(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  const sp = await sheetWithAxes(page);

  // Each corner's chip names the value of each input at that corner, and no two read the same.
  const chips = sp.locator('.sedge[data-corner]');
  await expect(chips).toHaveCount(4, { timeout: 30_000 });
  await expect(chips.first()).toHaveAttribute('data-corner', `${A}=lo,${B}=lo`);
  await expect(chips.first()).toContainText(`${A} = `);
  await expect(chips.first()).toContainText(`, ${B} = `);
  const texts = await chips.allTextContents();
  expect(new Set(texts).size).toBe(4);
  await expect(chips.last()).toHaveAttribute('data-corner', `${A}=hi,${B}=hi`);

  // The selection counts the ranges: leaving one out halves the corners at each condition.
  const corners = sp.locator('[data-corners]');
  await expect(corners.locator('[data-corner-count]')).toHaveText('5 corners');
  await corners.locator(`[data-corner-axis="${B}"] input`).uncheck();
  await expect(corners.locator('[data-corner-count]')).toHaveText('3 corners');
  await expect(corners.locator('[data-corner-left-out]')).toHaveText(
    `${B} stays at its design value`,
  );
  await expect(chips).toHaveCount(2, { timeout: 30_000 });
  await corners.locator('[data-corner-conditions] [data-mode="all"]').click();
  await expect(corners.locator('[data-corner-count]')).toHaveText('6 corners');

  // The ends and the selection survive a reload.
  await page.reload();
  await loadTables(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  const sp2 = page.locator('.grid .panel').last();
  await expect(valueField(sp2, 'Lowest V(out)')).toHaveValue('480 m');
  await expect(sp2.locator(`[data-corner-axis="${B}"] input`)).not.toBeChecked();
  await expect(sp2.locator('[data-corner-count]')).toHaveText('6 corners');

  // Without its two ends, an input has no range.
  for (const name of ['V(out)', 'load capacitor CL'])
    for (const end of ['Lowest', 'Highest']) {
      const field = valueField(sp2, `${end} ${name}`);
      await field.fill('');
      await field.press('Enter');
    }
  await expect(sp2.locator('[data-corner-axis]')).toHaveCount(0);
  await expect(sp2.locator('.sedge[data-corner]')).toHaveCount(0);
  await expect(sp2.locator('[data-corner-count]')).toHaveText('2 corners');
  expect(errors).toEqual([]);
});

test('a sweep asks at the ends of the operating range only when switched on, and a map always does', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await loadTables(page, 'demo.mostab.csv');
  const sp = await sheetWithAxes(page);

  // The sweep: off by default, and the chart says the range is not checked.
  await sheetTab(sp, 'sweep');
  await pickSweep(sp, 'gm_id');
  const sw = sp.locator('[data-sweep-range]');
  await expect(sw).not.toBeChecked();
  await expect(sp.locator('[data-range-not-checked]')).toBeVisible({ timeout: 30_000 });
  await sp.locator('.pchart').scrollIntoViewIfNeeded();
  await sp.screenshot({ path: `${SCREENS}/sweep-range-off.png` });
  await sw.check();
  await expect(sp.locator('[data-range-not-checked]')).toHaveCount(0, { timeout: 30_000 });
  // The legend carries the range ends once the sweep lands.
  await expect(sp.locator('.skey')).toContainText(
    /worst margin at CL\u00a0=\u00a0[^,]+, V\(out\)\u00a0=\u00a0/,
    {
      timeout: 60_000,
    },
  );
  // The chart is drawn again for the new answer, not left on the node the old one replaced.
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 1400 });
  await sp.locator('.skey').evaluate((e) => e.scrollIntoView({ block: 'end' }));
  const key = (await sp.locator('.skey').boundingBox())!;
  const top = Math.max(0, key.y - 300);
  await page.screenshot({
    path: `${SCREENS}/sweep-range-on.png`,
    clip: { x: key.x, y: top, width: key.width, height: key.y + key.height - top },
  });

  // The map checks what the verdict checks, so it has no switch of its own.
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel2 select').selectOption({ index: 1 });
  await expect(sp.locator('[data-draw-map]')).toBeVisible();
  await expect(sw).toHaveCount(0);
  await expect(sp.locator('[data-range-not-checked]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the run the app sends is the selection: its conditions, its base, and the range cut to it', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    const seen: unknown[] = [];
    (window as unknown as { __runs: unknown[] }).__runs = seen;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: unknown, ...rest: never[]) {
      const m = msg as { job?: { kind: string } };
      if (m?.job?.kind === 'run') seen.push(JSON.parse(JSON.stringify(m.job)));
      return post.call(this, msg, ...rest);
    } as typeof Worker.prototype.postMessage;
  });
  type Run = {
    keys: { corner: string; temp: number }[];
    base?: { corner: string; temp: number };
    doc: { operatingAxes?: { param: string }[] };
  };
  const last = () =>
    page.evaluate(() => {
      const r = (window as unknown as { __runs: unknown[] }).__runs;
      return r[r.length - 1];
    }) as Promise<Run>;

  await page.goto('/');
  await loadTables(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  const sp = await sheetWithAxes(page);
  const corners = sp.locator('[data-corners]');
  await expect(corners.locator('[data-corner-count]')).toHaveText('5 corners');

  // The default: the nominal alone, sized there, with every axis.
  await expect.poll(async () => (await last()).doc.operatingAxes?.length).toBe(2);
  let run = await last();
  expect(run.keys.map((k) => k.corner)).toEqual(['tt']);
  expect(run.base?.corner).toBe('tt');

  // Every condition, one axis: the run asks both, sized at the nominal, with that axis only.
  await corners.locator('[data-corner-conditions] [data-mode="all"]').click();
  await corners.locator(`[data-corner-axis="${A}"] input`).uncheck();
  const axes = async () => (await last()).doc.operatingAxes?.map((x) => addressOf(x.param));
  await expect.poll(axes).toEqual([B]);
  run = await last();
  expect(run.keys.map((k) => k.corner).sort()).toEqual(['ss', 'tt']);
  expect(run.base?.corner).toBe('tt');
  expect(errors).toEqual([]);
});

test('a bench stored with the old per-panel corner fields loads into the one selection', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await loadTables(page, 'demo-coarse.mostab.csv', 'demo-ss-coarse.mostab.csv');
  await selectCondition(page, 'tt');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-corners]')).toBeVisible();

  // The stored bench rewritten as an older build left it: no selection on the bench, and the
  // sheet panel holding the condition it asked about and whether it held the nominal design.
  const rewrite = (fields: Record<string, unknown>) =>
    page.evaluate((f) => {
      const dash = JSON.parse(localStorage.getItem('gmid.dash.v5')!);
      delete dash.corners;
      for (const p of [
        ...(dash.tabs as { panels: Record<string, unknown>[] }[]).flatMap((t) => t.panels),
        ...((dash.sheets ?? []) as Record<string, unknown>[]),
      ])
        if (p.render === 'sheet') Object.assign(p, f);
      // As that build stored it: the sheets in the first tab, in the slot it wrote.
      dash.tabs[0].panels.push(...(dash.sheets ?? []));
      delete dash.sheets;
      delete dash.activeSheet;
      delete dash.view;
      localStorage.setItem('gmid.dash.v3', JSON.stringify(dash));
      localStorage.removeItem('gmid.dash.v5');
    }, fields);
  const ss = { corner: 'ss', temp: -40 };

  // One chosen condition, not held: the design was sized there.
  await rewrite({ sheetCornerMode: 'chosen', sheetCornerKeys: [ss] });
  await page.reload();
  await loadTables(page, 'demo-coarse.mostab.csv', 'demo-ss-coarse.mostab.csv');
  let sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('[data-corner-condition="ss@-40"] input')).toBeChecked();
  await expect(sp2.locator('[data-badge-stamp]')).toHaveText('sized at ss · −40 °C');

  // The same, held: the nominal design held at ss.
  await rewrite({ sheetCornerMode: 'chosen', sheetCornerKeys: [ss], sheetCornerHold: true });
  await page.reload();
  await loadTables(page, 'demo-coarse.mostab.csv', 'demo-ss-coarse.mostab.csv');
  sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('[data-badge-stamp]')).toHaveText('sized at tt, checked at ss · −40 °C');

  // Every condition.
  await rewrite({ sheetCornerMode: 'all', sheetCornerKeys: undefined, sheetCornerHold: undefined });
  await page.reload();
  await loadTables(page, 'demo-coarse.mostab.csv', 'demo-ss-coarse.mostab.csv');
  sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('[data-corner-conditions]')).toHaveAttribute(
    'data-corner-conditions',
    'all',
  );
  await expect(sp2.locator('.scorntab tbody tr')).toHaveCount(2);

  // Following the clicked table, which nothing stored: the nominal alone.
  await rewrite({ sheetCornerMode: 'active' });
  await page.reload();
  await loadTables(page, 'demo-coarse.mostab.csv', 'demo-ss-coarse.mostab.csv');
  sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('[data-corner-conditions]')).toHaveAttribute(
    'data-corner-conditions',
    'base',
  );
  await expect(sp2.locator('.scond')).toHaveText('at tt');
  expect(errors).toEqual([]);
});

/** Rewrites the stored bench as an older build left it: no selection on the bench, and each sheet
 *  panel, in order, holding the corner fields given for it. */
const storeOldFields = (page: Page, perPanel: Record<string, unknown>[]) =>
  page.evaluate((per) => {
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v5')!);
    delete dash.corners;
    let i = 0;
    for (const p of [
      ...(dash.tabs as { panels: Record<string, unknown>[] }[]).flatMap((t) => t.panels),
      ...((dash.sheets ?? []) as Record<string, unknown>[]),
    ])
      if (p.render === 'sheet') Object.assign(p, per[i++] ?? {});
    // As that build stored it: the sheets in the first tab, in the slot it wrote.
    dash.tabs[0].panels.push(...(dash.sheets ?? []));
    delete dash.sheets;
    delete dash.activeSheet;
    delete dash.view;
    localStorage.setItem('gmid.dash.v3', JSON.stringify(dash));
    localStorage.removeItem('gmid.dash.v5');
  }, perPanel);

const sheetPanels = (page: Page) =>
  page.locator('.grid .panel').filter({ has: page.locator('[data-file-design]') });

/** Two tables loaded (tt and ss) and `n` sheet panels added at tt. */
async function benchWithSheets(page: Page, n: number) {
  await page.goto('/');
  await loadTables(page, 'demo-coarse.mostab.csv', 'demo-ss-coarse.mostab.csv');
  await selectCondition(page, 'tt');
  for (let i = 0; i < n; i++) await addSheet(page);
  await expect(sheetPanels(page)).toHaveCount(n);
  await expect(sheetPanels(page).last().locator('[data-corners]')).toBeVisible();
}

const reloadBench = async (page: Page) => {
  await page.reload();
  await loadTables(page, 'demo-coarse.mostab.csv', 'demo-ss-coarse.mostab.csv');
};

test('a stored bench whose panels chose differently runs every condition any of them ran, and says so', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await benchWithSheets(page, 2);
  const ss = { corner: 'ss', temp: -40 };
  await storeOldFields(page, [
    { sheetCornerMode: 'all' },
    { sheetCornerMode: 'chosen', sheetCornerKeys: [ss] },
  ]);
  await reloadBench(page);
  const [first, second] = [sheetPanels(page).first(), sheetPanels(page).last()];
  // The union: every condition, so the panel that ran them all checks no less than it did.
  await expect(first.locator('[data-corner-conditions]')).toHaveAttribute(
    'data-corner-conditions',
    'all',
  );
  await expect(first.locator('.scorntab tbody tr')).toHaveCount(2);
  await expect(second.locator('.scorntab tbody tr')).toHaveCount(2);
  // The panel whose run is unchanged says nothing; the one that sized at ss says what changed.
  await expect(first.locator('[data-corner-migrated]')).toHaveCount(0);
  const note = second.locator('[data-corner-migrated]');
  await expect(note.locator('[data-corner-before]')).toHaveText(
    'ss · −40 °C, sized at ss · −40 °C',
  );
  await expect(note.locator('[data-corner-now]')).toHaveText('tt, ss · −40 °C, sized at tt');
  // Not the generic restore banner: the layout was read whole.
  await expect(page.locator('[data-layout-lost]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a stored panel that followed the active table runs at the condition the bench recorded, or at the nominal with a note', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await benchWithSheets(page, 1);
  // The stored bench records ss as the active table.
  await selectCondition(page, 'ss@-40');
  await storeOldFields(page, [{ sheetCornerMode: 'active' }]);
  await reloadBench(page);
  let sp = sheetPanels(page).last();
  await expect(sp.locator('[data-corner-condition="ss@-40"] input')).toBeChecked();
  await expect(sp.locator('[data-badge-stamp]')).toHaveText('sized at ss · −40 °C');
  // It ran there before too, so there is nothing to say.
  await expect(sp.locator('[data-corner-migrated]')).toHaveCount(0);

  // A stored bench that does not record the active table: the nominal, and the note says so.
  await storeOldFields(page, [{ sheetCornerMode: 'active' }]);
  await page.evaluate(() => localStorage.removeItem('gmid.tables'));
  await reloadBench(page);
  sp = sheetPanels(page).last();
  await expect(sp.locator('[data-corner-conditions]')).toHaveAttribute(
    'data-corner-conditions',
    'base',
  );
  await expect(sp.locator('.scond')).toHaveText('at tt');
  const note = sp.locator('[data-corner-migrated]');
  await expect(note.locator('[data-corner-before]')).toHaveText(
    "the active table's condition, which the stored bench does not record",
  );
  await expect(note.locator('[data-corner-now]')).toHaveText('tt, sized at tt');
  expect(errors).toEqual([]);
});

test('a stored panel that chose no condition runs the nominal, and the note stays until dismissed', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await benchWithSheets(page, 1);
  await storeOldFields(page, [{ sheetCornerMode: 'chosen', sheetCornerKeys: [] }]);
  await reloadBench(page);
  const sp = sheetPanels(page).last();
  await expect(sp.locator('.scond')).toHaveText('at tt');
  const note = sp.locator('[data-corner-migrated]');
  await expect(note.locator('[data-corner-before]')).toContainText('no condition was chosen');
  await expect(note.locator('[data-corner-now]')).toHaveText('tt, sized at tt');
  await page.screenshot({ path: `${SCREENS}/corners-migrated-note.png` });
  // It stays across a reload until the user dismisses it, and a dismissal stays dismissed.
  await reloadBench(page);
  await expect(sheetPanels(page).last().locator('[data-corner-migrated]')).toBeVisible();
  await sheetPanels(page).last().locator('[data-corner-migrated-dismiss]').click();
  await expect(sheetPanels(page).last().locator('[data-corner-migrated]')).toHaveCount(0);
  await reloadBench(page);
  await expect(sheetPanels(page).last().locator('.scond')).toHaveText('at tt');
  await expect(sheetPanels(page).last().locator('[data-corner-migrated]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a stored panel that chose several conditions, unchanged in what it ran, says nothing', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const ss = readFileSync(`${FIX}/demo-ss-coarse.mostab.csv`, 'utf8');
  const ff = ss.replace('# corner: ss', '# corner: ff');
  const files = [
    {
      name: 'demo.mostab.csv',
      mimeType: 'text/csv',
      buffer: readFileSync(`${FIX}/demo-coarse.mostab.csv`),
    },
    { name: 'demo-ss.mostab.csv', mimeType: 'text/csv', buffer: Buffer.from(ss) },
    { name: 'demo-ff.mostab.csv', mimeType: 'text/csv', buffer: Buffer.from(ff) },
  ];
  const loadAll = async () => {
    await page.locator('.load input[type=file]').setInputFiles(files);
    await confirmImport(page);
  };
  await page.goto('/');
  await loadAll();
  await selectCondition(page, 'tt');
  for (let i = 0; i < 2; i++) await addSheet(page);
  await expect(sheetPanels(page)).toHaveCount(2);
  await expect(sheetPanels(page).last().locator('[data-corners]')).toBeVisible();
  // Before, the second panel held ss and ff from the design sized at the nominal, which ran
  // too; the bench now lists the nominal among its conditions, and nothing runs differently.
  await storeOldFields(page, [
    {},
    {
      sheetCornerMode: 'chosen',
      sheetCornerKeys: [
        { corner: 'ss', temp: -40 },
        { corner: 'ff', temp: -40 },
      ],
    },
  ]);
  await page.reload();
  await loadAll();
  const sp = sheetPanels(page).last();
  await expect(sp.locator('.scorntab tbody tr')).toHaveCount(3);
  await expect(sp.locator('[data-corner-migrated]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('on a device with no nominal, a stored bench is sized where a stored panel sized it', async ({
  page,
}) => {
  const errors = watchErrors(page);
  // Two tables and no typical one: nothing designates a nominal.
  const ss = readFileSync(`${FIX}/demo-ss-coarse.mostab.csv`, 'utf8');
  const ff = ss.replace('# corner: ss', '# corner: ff');
  const loadBoth = async () => {
    await page.locator('.load input[type=file]').setInputFiles([
      { name: 'demo-ss.mostab.csv', mimeType: 'text/csv', buffer: Buffer.from(ss) },
      { name: 'demo-ff.mostab.csv', mimeType: 'text/csv', buffer: Buffer.from(ff) },
    ]);
    await confirmImport(page);
  };
  await page.goto('/');
  await loadBoth();
  await conditionChips(page).first().click();
  for (let i = 0; i < 2; i++) await addSheet(page);
  await expect(sheetPanels(page)).toHaveCount(2);
  await expect(sheetPanels(page).last().locator('[data-corners]')).toBeVisible();
  await storeOldFields(page, [
    { sheetCornerMode: 'all' },
    { sheetCornerMode: 'chosen', sheetCornerKeys: [{ corner: 'ff', temp: -40 }] },
  ]);
  await page.reload();
  await loadBoth();
  const [first, second] = [sheetPanels(page).first(), sheetPanels(page).last()];
  // Every condition, sized at ff where the second panel sized it, and every one evaluated.
  await expect(first.locator('[data-corner-conditions]')).toHaveAttribute(
    'data-corner-conditions',
    'all',
  );
  for (const sp of [first, second]) {
    await expect(sp.locator('.scorntab tbody tr')).toHaveCount(2);
    await expect(sp.locator('.scorntab tbody tr.st-skip')).toHaveCount(0);
    await expect(sp.locator('[data-corner-migrated] [data-corner-now]')).toContainText(
      'sized at ff · −40 °C',
    );
  }
  expect(errors).toEqual([]);
});

/** A bench at ss and ff, with no typical table, so nothing designates a nominal; `n` sheet
 *  panels added. Returns the reload that restores it from storage. */
async function benchWithoutNominal(page: Page, n: number) {
  const ss = readFileSync(`${FIX}/demo-ss-coarse.mostab.csv`, 'utf8');
  const ff = ss.replace('# corner: ss', '# corner: ff');
  const loadBoth = async () => {
    await page.locator('.load input[type=file]').setInputFiles([
      { name: 'demo-ss.mostab.csv', mimeType: 'text/csv', buffer: Buffer.from(ss) },
      { name: 'demo-ff.mostab.csv', mimeType: 'text/csv', buffer: Buffer.from(ff) },
    ]);
    await confirmImport(page);
  };
  await page.goto('/');
  await loadBoth();
  await conditionChips(page).first().click();
  for (let i = 0; i < n; i++) await addSheet(page);
  await expect(sheetPanels(page)).toHaveCount(n);
  await expect(sheetPanels(page).last().locator('[data-corners]')).toBeVisible();
  return async () => {
    await page.reload();
    await loadBoth();
  };
}

test('on a device with no nominal, a stored bench with nowhere to size the design says to choose a base', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const reload = await benchWithoutNominal(page, 2);
  // The second panel followed the active table, which the stored bench does not record.
  await storeOldFields(page, [{ sheetCornerMode: 'all' }, { sheetCornerMode: 'active' }]);
  await page.evaluate(() => localStorage.removeItem('gmid.tables'));
  await reload();
  const [first, second] = [sheetPanels(page).first(), sheetPanels(page).last()];
  for (const sp of [first, second]) {
    await expect(sp.locator('[data-corner-conditions]')).toHaveAttribute(
      'data-corner-conditions',
      'all',
    );
    await expect(sp.locator('[data-corner-base]')).toHaveValue('');
  }
  // The panel that ran every condition ran nothing then either: no nominal to size at.
  await expect(first.locator('[data-corner-migrated]')).toHaveCount(0);
  const now = second.locator('[data-corner-migrated] [data-corner-now]');
  await expect(now).toContainText('no condition is set as the base');
  await expect(now).toContainText('choose one under "sized at" in the corner selection');
  expect(errors).toEqual([]);
});

test('a stored panel that chose no condition, on a device with no nominal, ran nothing then and now and says nothing', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const reload = await benchWithoutNominal(page, 1);
  await storeOldFields(page, [{ sheetCornerMode: 'chosen', sheetCornerKeys: [] }]);
  await reload();
  const sp = sheetPanels(page).last();
  await expect(sp.locator('[data-blocked="nominal"]')).toBeVisible();
  await expect(sp.locator('[data-corner-migrated]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('choosing conditions on a bench with no nominal starts from a checked condition and stays chosen', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  // Two slow-corner tables and no typical one: nothing designates a nominal.
  const ss = readFileSync(`${FIX}/demo-ss-coarse.mostab.csv`, 'utf8');
  const hot = ss.replace('# temp: -40', '# temp: 125');
  await page.locator('.load input[type=file]').setInputFiles([
    { name: 'ss-cold.mostab.csv', mimeType: 'text/csv', buffer: Buffer.from(ss) },
    { name: 'ss-hot.mostab.csv', mimeType: 'text/csv', buffer: Buffer.from(hot) },
  ]);
  await confirmImport(page);
  await conditionChips(page).first().click();
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  const corners = sp.locator('[data-corners]');
  await corners.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  await expect(corners.locator('[data-corner-conditions]')).toHaveAttribute(
    'data-corner-conditions',
    'chosen',
  );
  await expect(corners.locator('[data-corner-condition] input').first()).toBeChecked();
  expect(errors).toEqual([]);
});

test('an axis added after another was left out counts, and the stored exclusion loads the same', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await loadTables(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  const sp = await sheetWithAxes(page);
  const corners = sp.locator('[data-corners]');
  await corners.locator(`[data-corner-axis="${B}"] input`).uncheck();
  await expect(corners.locator('[data-corner-count]')).toHaveText('3 corners');

  // The bench stores what was left out, not what counts.
  const stored = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('gmid.dash.v5')!).corners);
  await expect.poll(stored).toMatchObject({ excludeAxes: [B], excludeEnds: [] });

  // A third range is counted from the moment it is typed: 1 + 2 × 2 corners at the base.
  await typeRange(sp, 'elements.1', 'load capacitor C2', '50f', '200f');
  await expect(corners.locator('[data-corner-axis="C2"] input')).toBeChecked();
  await expect(corners.locator(`[data-corner-axis="${A}"] input`)).toBeChecked();
  await expect(corners.locator('[data-corner-count]')).toHaveText('5 corners');

  // Reloaded, the stored exclusion reads the same.
  await page.reload();
  await loadTables(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  const sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator(`[data-corner-axis="${B}"] input`)).not.toBeChecked();
  await expect(sp2.locator('[data-corner-axis="C2"] input')).toBeChecked();
  await expect(sp2.locator('[data-corner-count]')).toHaveText('5 corners');
  await expect(sp2.locator('[data-corner-left-out]')).toHaveText(`${B} stays at its design value`);
  expect(errors).toEqual([]);
});
