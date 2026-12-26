import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import {
  confirmImport,
  addSheet,
  conditionChips,
  conditionChip,
  designateNominal,
  selectCondition,
  openConditions,
  deviceOption,
  deviceSelect,
  showView,
  qaList,
  deviceDetails,
} from './helpers';

// The import screen: one row per table with its device and its value in each condition
// dimension, opened on a batch of new files and reopened on the stored tables. These tests drive
// it the way a designer does and read the result from the bench and from IndexedDB itself.

const SCREENS = 'e2e/__screens__';
const DEMO = readFileSync('e2e/fixtures/demo-coarse.mostab.csv', 'utf8');

/** The demo table with its header lines rewritten: `drop` removes a `# key:` line, `add` puts
 *  lines after `# device:`. */
function demoWith(edit: { drop?: string[]; add?: string[] }): string {
  let text = DEMO;
  for (const k of edit.drop ?? []) text = text.replace(new RegExp(`^# ${k}:.*\\r?\\n`, 'm'), '');
  if (edit.add?.length) text = text.replace(/^(# device:.*\r?\n)/m, `$1${edit.add.join('\n')}\n`);
  return text;
}

/** Choose files through the toolbar's file input; the import screen opens on them. */
async function choose(page: Page, files: { name: string; text: string }[]): Promise<void> {
  await page
    .locator('.load input[type=file]')
    .setInputFiles(
      files.map((f) => ({ name: f.name, mimeType: 'text/csv', buffer: Buffer.from(f.text) })),
    );
  await expect(page.locator('[data-import-screen="new"]')).toBeVisible();
}

const row = (page: Page, name: string) => page.locator(`tr[data-row="${name}"]`);

interface Stored {
  key: string;
  device: string;
  condition: Record<string, string | number>;
  temp?: number;
  filled: string[];
  unset: string[];
  extra: Record<string, unknown>;
}

/** What the browser holds of every stored table beside its values, read straight from IndexedDB. */
const stored = (page: Page): Promise<Stored[]> =>
  page.evaluate(
    () =>
      new Promise<Stored[]>((resolve, reject) => {
        const req = indexedDB.open('gmid');
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('entries')) return (db.close(), resolve([]));
          const store = db.transaction('entries').objectStore('entries');
          const keys = store.getAllKeys();
          const vals = store.getAll();
          vals.onsuccess = () => {
            db.close();
            resolve(
              vals.result.map((r, i) => {
                const t = r.entry.table;
                return {
                  key: String(keys.result[i]),
                  device: t.id.device,
                  condition: t.id.condition,
                  temp: t.meta.temp,
                  filled: t.meta.filled ?? [],
                  unset: t.meta.unset ?? [],
                  extra: t.meta.extra ?? {},
                };
              }),
            );
          };
          vals.onerror = () => (db.close(), reject(vals.error));
        };
        req.onerror = () => reject(req.error);
      }),
  );

/** Poll until the store holds `n` tables, then return them. */
async function storedN(page: Page, n: number): Promise<Stored[]> {
  await expect.poll(async () => (await stored(page)).length).toBe(n);
  return stored(page);
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

test('import screen: a header offered as a dimension is prefilled and declared; a file without it leaves it out', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');

  // A file that declares # vdd: 1.62. The screen offers vdd as a dimension; adding it prefills
  // the value from the header, declared, and the dimension is a number.
  await choose(page, [{ name: 'demo-vdd.csv', text: demoWith({ add: ['# vdd: 1.62'] }) }]);
  await page.locator('[data-offer="vdd"]').click();
  await expect(page.locator('th[data-dim="vdd"]')).toHaveAttribute('data-kind', 'number');
  await expect(row(page, 'demo-vdd.csv').locator('input[data-cell="vdd"]')).toHaveValue('1.62');
  await expect(row(page, 'demo-vdd.csv').locator('[data-assumed="vdd"]')).toHaveCount(0);
  await confirmImport(page);

  let tables = await storedN(page, 1);
  expect(tables[0].condition).toEqual({ corner: 'tt', temp: 27, vdd: 1.62 });
  expect(tables[0].extra.vdd).toBeDefined();
  expect(tables[0].filled).not.toContain('vdd');

  // The same file with no vdd header, on the bench that now has vdd: nothing fills it, so the
  // condition leaves vdd out and QA says so, naming the file and the dimension.
  await choose(page, [{ name: 'demo-novdd.csv', text: DEMO }]);
  await expect(row(page, 'demo-novdd.csv').locator('input[data-cell="vdd"]')).toHaveValue('');
  await confirmImport(page);

  tables = await storedN(page, 2);
  const plain = tables.find((t) => !('vdd' in t.condition));
  expect(plain?.condition).toEqual({ corner: 'tt', temp: 27 });
  expect(plain?.unset).toEqual(['vdd']);
  const qa = page.locator('.qa');
  await expect(qa.locator('[data-rule="condition-left-out"]').first()).toBeAttached();
  await expect(qa).toContainText('demo-novdd.csv');
  await expect(qa).toContainText('declares no vdd');
  // It matches no condition that has vdd: the two are two conditions of one device, not one.
  await expect(conditionChips(page)).toHaveCount(2);
  await expect(page.locator('.qa [data-rule="device-duplicate-condition"]')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('import screen: a typed temperature is declared and is the one the engine reads', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');

  await choose(page, [{ name: 'demo-notemp.csv', text: demoWith({ drop: ['temp'] }) }]);
  const cell = row(page, 'demo-notemp.csv').locator('input[data-cell="temp"]');
  await expect(cell).toHaveValue('27');
  await expect(row(page, 'demo-notemp.csv').locator('[data-assumed="temp"]')).toBeVisible();
  await cell.fill('125');
  await expect(row(page, 'demo-notemp.csv').locator('[data-assumed="temp"]')).toHaveCount(0);
  await confirmImport(page);

  const [t] = await storedN(page, 1);
  expect(t.temp).toBe(125);
  expect(t.condition).toEqual({ corner: 'tt', temp: 125 });
  expect(t.filled).not.toContain('temp');

  // The header, the noise source and QA all read 125 °C, none of it assumed.
  await expect((await deviceDetails(page)).locator('[data-temp]')).toHaveText(/125\u00a0°C/);
  await expect((await deviceDetails(page)).locator('[data-temp]')).not.toContainText('assumed');
  await expect((await deviceDetails(page)).locator('[data-noise]')).not.toContainText('assumed');
  const qa = page.locator('.qa');
  await expect(qa.locator('[data-rule="no-temp"]')).toHaveCount(0);
  // The demo's weak-inversion gm/ID sits under the 27 °C ceiling and above the 125 °C one.
  await expect(qa.locator('[data-rule="gm-id-ceiling"]').first()).toBeAttached();
  await expect(qa).toContainText('1/U_T at 125\u00a0°C)');

  expect(errors).toEqual([]);
});

test('import screen: with temperature removed as a dimension, two temperatures of one corner are a duplicate', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');

  await choose(page, [
    { name: 'demo-27.csv', text: DEMO },
    { name: 'demo-125.csv', text: demoWith({ drop: ['temp'], add: ['# temp: 125'] }) },
  ]);
  await page.getByRole('button', { name: 'remove dimension temp' }).click();
  await expect(page.locator('th[data-dim="temp"]')).toHaveCount(0);
  await confirmImport(page);

  const tables = await storedN(page, 2);
  expect(tables.map((t) => t.condition)).toEqual([{ corner: 'tt' }, { corner: 'tt' }]);
  // Each keeps the temperature its file declared: the engine reads each at its own.
  expect(tables.map((t) => t.temp).sort()).toEqual([125, 27]);

  await expect(
    (await qaList(page)).locator('[data-rule="device-duplicate-condition"]').first(),
  ).toBeVisible();
  // A sheet is sized at that one condition, and told which device's tables claim it and the fix.
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-blocked="nominal"]')).toHaveCount(0);
  await expect(sp.locator('[data-feasibility]').first()).toHaveAttribute(
    'data-verdict',
    'undetermined',
  );
  await expect(sp.locator('[data-verdict-sentence]')).toContainText('Remove all but one of them.');

  expect(errors).toEqual([]);
});

test('import screen: a dimension removed while importing leaves the loaded tables too', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');

  await choose(page, [{ name: 'demo.csv', text: DEMO }]);
  await confirmImport(page);
  await storedN(page, 1);

  await choose(page, [
    { name: 'demo-ss.csv', text: demoWith({ drop: ['corner', 'temp'], add: ['# corner: ss'] }) },
  ]);
  await page.getByRole('button', { name: 'remove dimension temp' }).click();
  await confirmImport(page);

  await expect
    .poll(async () => (await stored(page)).map((t) => t.condition))
    .toEqual(expect.arrayContaining([{ corner: 'tt' }, { corner: 'ss' }]));
  expect(await stored(page)).toHaveLength(2);

  await openConditions(page);
  await expect(page.locator('th[data-dim="temp"]')).toHaveCount(0);
  await expect(page.locator('[data-import-screen="stored"] tbody tr[data-row]')).toHaveCount(2);

  expect(errors).toEqual([]);
});

test('import screen: files chosen while it is open replace its rows, and import under their own names', async ({
  page,
}) => {
  await page.goto('/');
  await choose(page, [{ name: 'first.csv', text: demoWith({ drop: ['device'] }) }]);
  const screen = page.locator('[data-import-screen="new"]');
  await expect(row(page, 'first.csv')).toBeVisible();
  await screen.locator('input[data-cell="corner"]').fill('ff');

  const later = readFileSync('e2e/fixtures/demo-ss-coarse.mostab.csv', 'utf8');
  await choose(page, [{ name: 'later.csv', text: later }]);
  await expect(row(page, 'later.csv')).toBeVisible();
  await expect(row(page, 'first.csv')).toHaveCount(0);
  await expect(screen.locator('input[data-cell="corner"]')).toHaveValue('ss');
  await confirmImport(page);

  const [table, ...others] = await storedN(page, 1);
  expect(others).toEqual([]);
  expect([table.device, table.condition.corner]).toEqual(['nmos_demo', 'ss']);
});

test('import screen: cancelling a selection still says what it could not import', async ({
  page,
}) => {
  await page.goto('/');
  await choose(page, [
    { name: 'broken.json', text: '{ not json' },
    { name: 'demo.csv', text: DEMO },
  ]);
  await page.locator('[data-import-cancel]').click();
  await expect(page.locator('[data-import-screen]')).toHaveCount(0);
  await expect(page.getByText(/broken\.json/)).toBeVisible();
});

test('import screen: without a temperature dimension or header, 27 °C is assumed and said', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');

  await choose(page, [{ name: 'demo-notemp.csv', text: demoWith({ drop: ['temp'] }) }]);
  await page.getByRole('button', { name: 'remove dimension temp' }).click();
  await confirmImport(page);

  const [t] = await storedN(page, 1);
  expect(t.condition).toEqual({ corner: 'tt' });
  expect(t.temp).toBeUndefined();
  expect(t.filled).toContain('temp');
  await expect(page.locator('.qa [data-rule="no-temp"]').first()).toBeAttached();
  await expect((await deviceDetails(page)).locator('[data-noise]')).toContainText(
    'at 27\u00a0°C (assumed)',
  );

  expect(errors).toEqual([]);
});

test('import screen: changing a nominal, chosen condition moves the designation and the selection with it', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');

  // Two conditions of one device; tt designated nominal and chosen in a sheet.
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/demo-ss.mostab.csv']);
  // The screen opened on a new batch: the files, the device, and each condition value.
  const screen = page.locator('[data-import-screen="new"]');
  await expect(screen.locator('tr[data-row]')).toHaveCount(2);
  await screen.screenshot({ path: `${SCREENS}/import-screen-new.png` });
  await confirmImport(page);

  await designateNominal(page, 'tt');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await sp.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  await expect(sp.locator('[data-corner-condition="tt"] input')).toBeChecked();
  const before = await storedN(page, 2);
  const oldKey = before.find((t) => t.condition.corner === 'tt')!.key;

  // Reopen the screen on the stored tables and give tt's table the corner tt_lv.
  await openConditions(page);
  const reopened = page.locator('[data-import-screen="stored"]');
  const corners = reopened.locator('input[data-cell="corner"]');
  const values = await corners.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  await corners.nth(values.indexOf('tt')).fill('tt_lv');
  await reopened.locator('[data-import-confirm]').click();
  await expect(reopened).toHaveCount(0);

  // The same table under the new condition, still nominal; the selection names tt_lv; nothing
  // is unresolved; the old stored record is gone and the new one is there.
  await expect(conditionChip(page, 'tt')).toHaveCount(0);
  await expect(conditionChip(page, 'tt_lv')).toHaveAttribute('data-nominal', 'designated');
  await expect(sp.locator('[data-corner-condition="tt_lv"] input')).toBeChecked();
  await expect(sp.locator('[data-corner-condition="tt"]')).toHaveCount(0);
  await expect(page.locator('[data-condition-notes]')).toHaveCount(0);
  await expect.poll(async () => (await stored(page)).map((t) => t.key)).not.toContain(oldKey);
  const after = await storedN(page, 2);
  expect(after.map((t) => t.condition.corner).sort()).toEqual(['ss', 'tt_lv']);

  expect(errors).toEqual([]);
});

test('import screen: reopened on a stored table after a reload, a change is stored under the new condition', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.mostab.csv');
  await confirmImport(page);
  const [first] = await storedN(page, 1);

  await page.reload();
  await expect(conditionChips(page)).toHaveCount(1);
  await openConditions(page);
  const screen = page.locator('[data-import-screen="stored"]');
  await expect(screen.locator('tr[data-row]')).toHaveCount(1);
  const temp = screen.locator('input[data-cell="temp"]');
  await expect(temp).toHaveValue('27');
  await expect(screen.locator('input[data-cell="corner"]')).toHaveValue('tt');
  await screen.screenshot({ path: `${SCREENS}/import-screen-stored.png` });

  await temp.fill('125');
  await screen.locator('[data-import-confirm]').click();
  await expect(screen).toHaveCount(0);
  await expect(conditionChip(page, 'tt@125')).toBeVisible();
  await expect.poll(async () => (await stored(page)).map((t) => t.key)).not.toContain(first.key);
  const [moved] = await storedN(page, 1);
  expect(moved.condition).toEqual({ corner: 'tt', temp: 125 });
  expect(moved.temp).toBe(125);

  // The change is what is stored: a reload brings the table back under its new condition.
  await page.reload();
  await expect(conditionChip(page, 'tt@125')).toBeVisible();
  await expect((await deviceDetails(page)).locator('[data-temp]')).toHaveText(/125\u00a0°C/);

  expect(errors).toEqual([]);
});

test('import screen: a new file is assigned to a device on the bench or to a new one', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-coarse.mostab.csv');
  await confirmImport(page);

  // A file that names no device: the importer takes the file name, and the screen says so.
  // Assigned to the demo device already on the bench, it joins it as a second condition.
  await choose(page, [
    { name: 'ss-run.csv', text: demoWith({ drop: ['device', 'corner'], add: [] }) },
    { name: 'other.csv', text: DEMO },
  ]);
  const ss = row(page, 'ss-run.csv');
  const device = ss.locator('input[data-cell="device"]');
  await expect(ss.locator('[data-assumed="device"]')).toBeVisible();
  await expect(device).not.toHaveValue('nmos_demo');
  // The bench's devices are offered.
  await expect(page.locator('#import-devices option[value="nmos_demo"]')).toHaveCount(1);
  await device.fill('nmos_demo');
  await expect(ss.locator('[data-assumed="device"]')).toHaveCount(0);
  await ss.locator('input[data-cell="corner"]').fill('ss');
  // The second file is named as a device of its own.
  await row(page, 'other.csv').locator('input[data-cell="device"]').fill('nmos_lvt');
  await row(page, 'other.csv').locator('input[data-cell="corner"]').fill('ff');
  await page.locator('[data-import-screen="new"]').screenshot({
    path: `${SCREENS}/import-screen-device.png`,
  });
  await confirmImport(page);

  await expect(deviceOption(page, 'nmos_demo')).toContainText('2 conditions');
  await expect(deviceOption(page, 'nmos_lvt')).toHaveCount(1);
  await expect(deviceOption(page, 'nmos_lvt')).not.toContainText('conditions');
  const tables = await storedN(page, 3);
  expect(tables.map((t) => `${t.device}@${t.condition.corner}`).sort()).toEqual([
    'nmos_demo@ss',
    'nmos_demo@tt',
    'nmos_lvt@ff',
  ]);
  expect(tables.every((t) => !t.filled.includes('device'))).toBe(true);

  // An empty device is refused on its row, and nothing is applied.
  await choose(page, [{ name: 'blank.csv', text: DEMO }]);
  await row(page, 'blank.csv').locator('input[data-cell="device"]').fill('  ');
  await page.locator('[data-import-confirm]').click();
  await expect(page.locator('[data-row-error="blank.csv"]')).toContainText('device name');
  await page.locator('[data-import-cancel]').click();
  await storedN(page, 3);

  expect(errors).toEqual([]);
});

test('import screen: a stored table given another device takes its nominal designation along; what bound the old device is unresolved', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/demo-ss.mostab.csv']);
  await confirmImport(page);

  // ss designated the demo device's nominal; a transistor bound to the demo device by name.
  await designateNominal(page, 'ss@-40');
  await selectCondition(page, 'tt');
  await addSheet(page, 'NMOS cascode (gain-boosted output)');
  const sp = page.locator('.grid .panel').last();
  const design = sp.locator('[data-file-design]');
  await design.getByRole('button', { name: 'form of cs', exact: true }).click();
  const dsel = design.locator('select[name="device"]');
  const binding = await dsel
    .locator('option')
    .evaluateAll((os) =>
      os.map((o) => (o as HTMLOptionElement).value).find((v) => v.includes('nmos_demo')),
    );
  expect(binding).toBeTruthy();
  await dsel.selectOption(binding!);

  // Move ss to a new device. Its designation goes with it, the demo device's own designation
  // now names a table it no longer holds and says so. The transistor still resolves: tt is left.
  await openConditions(page);
  const screen = page.locator('[data-import-screen="stored"]');
  const devices = screen.locator('input[data-cell="device"]');
  await expect(devices).toHaveCount(2);
  const corners = await screen
    .locator('input[data-cell="corner"]')
    .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  await devices.nth(corners.indexOf('ss')).fill('nmos_lvt');
  await screen.locator('[data-import-confirm]').click();
  await expect(screen).toHaveCount(0);

  // The device select is the viewer's.
  await showView(page, 'viewer');
  await expect(deviceOption(page, 'nmos_lvt')).toHaveCount(1);
  await expect(deviceSelect(page)).toHaveValue(/nmos_demo/);
  await expect((await qaList(page)).locator('[data-rule="nominal-unresolved"]')).toBeVisible();
  const notes = page.locator('[data-condition-notes]');
  await expect(notes).toContainText('device nmos_demo: its designated nominal condition');
  await expect(notes).not.toContainText('transistor');
  const tables = await storedN(page, 2);
  expect(tables.map((t) => `${t.device}@${t.condition.corner}`).sort()).toEqual([
    'nmos_demo@tt',
    'nmos_lvt@ss',
  ]);

  // Move tt too: the demo device is gone, and the transistor bound to it is listed with why.
  await notes.locator('button').click();
  await openConditions(page);
  const corners2 = await screen
    .locator('input[data-cell="corner"]')
    .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  await screen.locator('input[data-cell="device"]').nth(corners2.indexOf('tt')).fill('nmos_lvt');
  await screen.locator('[data-import-confirm]').click();
  await expect(screen).toHaveCount(0);
  await expect(deviceOption(page, 'nmos_demo')).toHaveCount(0);
  await expect(deviceOption(page, 'nmos_lvt')).toContainText('2 conditions');
  // The new device's own designation stands.
  await expect(conditionChip(page, 'ss@-40')).toHaveAttribute('data-nominal', 'designated');
  await expect(notes).toContainText('transistor cs is bound to the device nmos_demo');
  await expect(notes).toContainText('bind the transistor to a device again');

  expect(errors).toEqual([]);
});

test('import screen: rows are grouped by process, with their polarity, and a loaded table with every QA finding', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  const PMOS = readFileSync('e2e/fixtures/pmos-demo-coarse.mostab.csv', 'utf8');
  await choose(page, [
    { name: 'a-tt.csv', text: demoWith({ add: ['# pdk: demo_a'] }) },
    {
      name: 'a-ss.csv',
      text: demoWith({ add: ['# pdk: DEMO_A'] }).replace('# corner: tt', '# corner: ss'),
    },
    { name: 'a-pmos.csv', text: PMOS.replace(/^(# device:.*)$/m, '$1\n# pdk: demo_a') },
    { name: 'b-tt.csv', text: demoWith({ add: ['# pdk: demo_b'] }) },
    { name: 'raw.csv', text: demoWith({ drop: ['temp'] }) },
    { name: 'broken.csv', text: '# mostab: 0.1\n# device: x\nL,VGS\n1,2\n' },
  ]);
  const screen = page.locator('[data-import-screen="new"]');
  await expect(screen.locator('h2')).toHaveText('Import 5 tables');
  await expect(screen.locator('[data-import-sub]')).toHaveText(/from 6 files · 3 processes/);

  // One head per process, in the order the files came, counting what each holds; a process is
  // one whatever its letter case, as the bench groups it.
  const heads = screen.locator('tr[data-process-group]');
  await expect(heads).toHaveCount(3);
  await expect(heads.nth(0)).toHaveText(/demo_a · 3 tables · 2 devices · 2 conditions/);
  await expect(heads.nth(1)).toHaveText(/demo_b · 1 table · 1 device · 1 condition/);
  await expect(heads.nth(2)).toHaveText(/no process declared · 1 table/);
  await expect(row(page, 'b-tt.csv').locator('[data-process]')).toHaveText('demo_b');
  await expect(row(page, 'raw.csv').locator('[data-process]')).toHaveText('not declared');
  await expect(row(page, 'a-tt.csv').locator('[data-polarity]')).toHaveText('NMOS');
  await expect(row(page, 'a-pmos.csv').locator('[data-polarity]')).toHaveText('PMOS, signed');

  // A value the file does not declare is grey and marked; a file that cannot be read is named.
  await expect(row(page, 'raw.csv').locator('input[data-cell="temp"]')).toHaveClass(/assumed/);
  await expect(screen.locator('[data-import-failed] [data-failed="broken.csv"]')).toContainText(
    'The file has no id or gm column. A table needs the columns vgs, id and gm.',
  );

  // The values of a new file are not read yet, so no row says that they are clean.
  await expect(screen.locator('[data-qa]')).toHaveCount(0);
  await expect(screen.locator('th', { hasText: 'QA' })).toHaveCount(0);
  await expect(screen.locator('[data-import-retention]')).toContainText('Stored in this browser');
  await screen.screenshot({ path: `${SCREENS}/import-screen-grouped.png` });

  // The row's error state: a blank device is refused on its row and nothing is applied.
  await row(page, 'a-tt.csv').locator('input[data-cell="device"]').fill(' ');
  await page.locator('[data-import-confirm]').click();
  await expect(row(page, 'a-tt.csv')).toHaveClass(/bad/);
  await expect(page.locator('[data-row-error="a-tt.csv"]')).toContainText('device name');
  await expect(row(page, 'a-tt.csv').locator('input[data-cell="device"]')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(screen).toBeVisible();
  await page.locator('[data-import-cancel]').click();
  await expect(page.getByText(/broken\.csv/)).toBeVisible();

  // Every QA finding on a loaded table is counted on its row and listed in place, none dropped.
  await choose(page, [{ name: 'raw.csv', text: demoWith({ drop: ['temp'] }) }]);
  await confirmImport(page);
  await openConditions(page);
  const loaded = page.locator('[data-import-screen="stored"]');
  const qa = loaded.locator('[data-qa-toggle]');
  const count = Number((await qa.innerText()).match(/(\d+) warnings?/)![1]);
  expect(count).toBeGreaterThan(0);
  await qa.click();
  await expect(qa).toHaveAttribute('aria-expanded', 'true');
  await expect(loaded.locator('[data-qa-list] li')).toHaveCount(count);
  await expect(loaded.locator('[data-qa-list]')).toContainText('no-temp');
  await qa.click();
  await expect(loaded.locator('[data-qa-list]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
