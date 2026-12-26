import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import {
  headerOf,
  importMostab,
  numbersOf,
  tableFileHead,
  tableFileOf,
  type DeviceTable,
} from '../../src/index';
import { sumOf } from '../../src/hash';
import {
  generateDemoDevice,
  scaleQuantities,
  toMostabCsv,
  type DemoOptions,
} from '../../src/demo/index';
import {
  conditionChips,
  confirmImport,
  openAddMenu,
  openSettings,
  closeSettings,
  selectCondition,
  showView,
  sizingFields,
  storedRows,
  typeSizing,
  withoutFolders,
} from './helpers';

// Tables that the app reads from the designer's own folder. The folder is one of the browser's private file
// system, because a test can't answer the window in which the browser asks for a folder. The app gets the same
// kind of handle to it.

const FEW: DemoOptions = {
  vds: { min: 0, max: 1.2, step: 0.3 },
  vsb: { min: 0, max: 0.9, step: 0.45 },
};
const BASE = generateDemoDevice(FEW);

/** The CSV of the demo device at a corner. `gds` makes it another table. */
const csvAt = (corner: string, gds = 1): string =>
  toMostabCsv({
    ...scaleQuantities(BASE, { gds }),
    id: { device: 'nmos_demo', condition: { corner, temp: 27 } },
    meta: { ...BASE.meta, temp: 27, pdk: 'demo', polarity: { device: 'n', signedInput: false } },
  });
function tableOf(csv: string): DeviceTable {
  const read = importMostab(new TextEncoder().encode(csv));
  if (!read.ok) throw new Error(read.errors[0].message);
  return read.dataset.tables[0];
}
/** The table file of a CSV. */
const gmidOf = (csv: string): Buffer => Buffer.concat(tableFileOf(tableOf(csv)));
const gmidAt = (corner: string, gds?: number): Buffer => gmidOf(csvAt(corner, gds));

/** The file of the same table from another version of the app, which stores every number in full. */
function otherGmidOf(csv: string): Buffer {
  const table = tableOf(csv);
  const { axes, quantities } = table.grid;
  const size = axes.at(-1)!.values.length;
  const lengths = axes[0].values.length;
  const parts = [...quantities.values()].flatMap((column) =>
    Array.from({ length: lengths }, (_, k) => {
      const count = axes.slice(1).reduce((n, a) => n * a.values.length, 1);
      const full = numbersOf(column, k * count, (k + 1) * count);
      const sums = Uint32Array.from({ length: count / size }, (_, i) =>
        sumOf(full.subarray(i * size, (i + 1) * size)),
      );
      const pieces = [Uint32Array.of(3, count), full, sums, new Uint8Array((sums.length % 2) * 4)];
      return Buffer.concat(pieces.map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));
    }),
  );
  const starts = [0];
  for (const p of parts) starts.push(starts.at(-1)! + p.length);
  // A Buffer can start at any byte, and a checksum needs whole numbers of 32 bits.
  const sums = Uint32Array.from(parts, (p) => sumOf(new Uint8Array(p)));
  const header = { ...headerOf(table), parts: { starts: Float64Array.from(starts), sums } };
  return Buffer.concat([tableFileHead(header), ...parts]);
}

type Files = Record<string, Buffer | null>;
/** Writes files into a folder that the app can choose. Null deletes a file. */
const write = (page: Page, folder: string, files: Files): Promise<void> =>
  page.evaluate(
    async ([name, list]) => {
      const root = await navigator.storage.getDirectory();
      const at = await root.getDirectoryHandle(name, { create: true });
      for (const [path, text] of list) {
        const parts = path.split('/');
        const leaf = parts.pop()!;
        let dir = at;
        for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
        if (text === null) {
          await dir.removeEntry(leaf);
          continue;
        }
        const out = await (await dir.getFileHandle(leaf, { create: true })).createWritable();
        await out.write(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
        await out.close();
      }
    },
    [folder, Object.entries(files).map(([p, b]) => [p, b?.toString('base64') ?? null])] as [
      string,
      [string, string | null][],
    ],
  );
const removeFolder = (page: Page, folder: string): Promise<void> =>
  page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(name, { recursive: true });
  }, folder);

/** The next folder that the designer chooses. */
const choosesNext = (page: Page, folder: string): Promise<void> =>
  page.evaluate((name) => sessionStorage.setItem('chosen', name), folder);
/** Whether the browser asks again at the next start if the app may read the folder. */
const asksAgain = (page: Page, isAsked: boolean): Promise<void> =>
  page.evaluate((v) => localStorage.setItem('test.asks', v), isAsked ? 'yes' : 'no');

/** Opens the app with a stand-in for the windows of the browser. */
async function openApp(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    let isAllowed = localStorage.getItem('test.asks') !== 'yes';
    const answer = (): Promise<PermissionState> =>
      Promise.resolve(isAllowed ? 'granted' : 'prompt');
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: answer,
      requestPermission: () => ((isAllowed = true), answer()),
    });
    Object.assign(window, {
      showDirectoryPicker: async () => {
        const root = await navigator.storage.getDirectory();
        return root.getDirectoryHandle(sessionStorage.getItem('chosen')!);
      },
    });
  });
  await page.goto('/');
  return errors;
}

async function loadFolder(page: Page, folder: string): Promise<void> {
  await choosesNext(page, folder);
  await page.locator('[data-load]').click();
  await page.locator('[data-load-from="folder"]').click();
}

/** The lines about the files of the designer. */
const lines = (page: Page) => page.locator('[data-table-line]');

/** The number of records in each store of the browser. */
const counts = (page: Page): Promise<Record<string, number>> =>
  page.evaluate(async () => {
    const done = <T>(r: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    const db = await done(indexedDB.open('gmid'));
    const tx = db.transaction(['tables', 'entries', 'places']);
    const names = ['tables', 'entries', 'places'];
    const found = await Promise.all(names.map((n) => done(tx.objectStore(n).count())));
    db.close();
    return Object.fromEntries(names.map((n, i) => [n, found[i]]));
  });

/** Opens the single transistor in a sheet and gives its width. */
const width = (page: Page) => sizingFields(page).locator('[data-bind="W"] input');
async function sized(page: Page): Promise<string> {
  await showView(page, 'viewer');
  await typeSizing(page, { gm_id: '15', id: '10u' });
  await expect(width(page)).not.toHaveValue('');
  return width(page).inputValue();
}
/** The gain of the same transistor, which tells a table from one with another gds. */
async function gainOf(page: Page): Promise<string> {
  await sized(page);
  return sizingFields(page).locator('[data-bind="gm_gds"] input').inputValue();
}

const THREE = {
  'tt.gmid': gmidAt('tt'),
  'ss.gmid': gmidAt('ss', 1.1),
  'fast/ff.gmid': gmidAt('ff', 1.2),
};

test('folder: its tables open again at the next start, and the browser keeps no copy of them', async ({
  page,
}) => {
  const errors = await openApp(page);
  await write(page, 'my-tables', THREE);
  await loadFolder(page, 'my-tables');
  const screen = page.locator('[data-import-screen="new"]');
  await expect(screen.locator('[data-row]')).toHaveCount(3);
  await confirmImport(page);
  await expect(conditionChips(page)).toHaveCount(3);
  await selectCondition(page, 'tt');
  const w = await sized(page);
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 3, places: 1 });

  await page.reload();
  await expect(conditionChips(page)).toHaveCount(3);
  expect(await sized(page)).toBe(w);
  await expect(lines(page)).toHaveCount(0);

  // A file that somebody put into the folder joins the bench at the next start.
  await write(page, 'my-tables', { 'sf.gmid': gmidAt('sf', 1.3) });
  await page.reload();
  await expect(conditionChips(page)).toHaveCount(4);
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 4, places: 1 });
  expect(errors).toEqual([]);
});

test('folder: the browser asks again, and no number shows before it is open', async ({ page }) => {
  const errors = await openApp(page);
  await write(page, 'my-tables', THREE);
  await loadFolder(page, 'my-tables');
  await confirmImport(page);
  await selectCondition(page, 'tt');
  const w = await sized(page);
  await openAddMenu(page);
  await page.locator('[data-new="all"]').click();
  await page.getByRole('menuitem', { name: 'Single NMOS gm/ID sizing' }).click();
  const verdict = page.locator('.sheetslot:not([hidden]) [data-feasibility]').first();
  // The demo device misses a target of this sheet.
  await expect(verdict).toHaveText(/non-compliant/, { timeout: 20_000 });

  await asksAgain(page, true);
  await page.reload();
  await expect(lines(page)).toHaveText(/^3 tables are in the folder my-tables\.\s*Open\s*$/);
  await expect(verdict).toHaveText(/undetermined/i);
  await showView(page, 'viewer');
  await expect(page.locator('[data-empty="not-open"]')).toContainText('No tables open');
  await showView(page, 'picker');
  await page.getByRole('button', { name: /^Search/ }).click();
  await expect(page.locator('.picker')).toContainText(
    'No circuit is searched. The table of nmos_demo at tt is not open.',
  );
  await lines(page).getByRole('button', { name: 'Open' }).click();
  await expect(lines(page)).toHaveCount(0);
  expect(await sized(page)).toBe(w);
  await showView(page, 'sheets');
  await expect(verdict).toHaveText(/non-compliant/, { timeout: 20_000 });
  expect(errors).toEqual([]);
});

test('folder: a folder that moved is chosen again, and its tables stay on the bench', async ({
  page,
}) => {
  await openApp(page);
  await write(page, 'my-tables', THREE);
  await loadFolder(page, 'my-tables');
  await confirmImport(page);
  await selectCondition(page, 'ss');
  const w = await sized(page);

  await write(page, 'other-name', THREE);
  await removeFolder(page, 'my-tables');
  await page.reload();
  await expect(lines(page)).toHaveText(
    /^The folder my-tables moved or has another name\.\s*Choose folder\s*$/,
  );
  await choosesNext(page, 'other-name');
  await lines(page).getByRole('button').click();
  await expect(lines(page)).toHaveCount(0);
  await expect(page.locator('[data-import-screen]')).toHaveCount(0);
  await expect(conditionChips(page)).toHaveCount(3);
  await selectCondition(page, 'ss');
  expect(await sized(page)).toBe(w);
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 3, places: 1 });
});

test('folder: a file that is replaced, missing or damaged is named, and one with a new date is not', async ({
  page,
}) => {
  await openApp(page);
  await write(page, 'my-tables', THREE);
  await loadFolder(page, 'my-tables');
  await confirmImport(page);
  await selectCondition(page, 'tt');
  const w = await sized(page);

  // The same file again, and a file that moved inside the folder.
  await write(page, 'my-tables', {
    'tt.gmid': THREE['tt.gmid'],
    'fast/ff.gmid': null,
    'ff.gmid': THREE['fast/ff.gmid'],
  });
  await typeSizing(page, { gm_id: '14' });
  await expect(width(page)).not.toHaveValue(w);
  await page.reload();
  await expect(conditionChips(page)).toHaveCount(3);
  await expect(lines(page)).toHaveCount(0);

  // A new sweep wrote another table into one file, and somebody deleted another one.
  await write(page, 'my-tables', { 'tt.gmid': gmidAt('tt', 3), 'ss.gmid': null });
  await page.reload();
  await expect(lines(page)).toHaveText([
    /^1 of 3 tables is not in my-tables\.\s*Choose folder\s*$/,
    /^1 file in my-tables now holds another table\.\s*Use it\s*$/,
  ]);
  await lines(page).nth(1).getByRole('button', { name: '1 file' }).click();
  await expect(lines(page).nth(1).locator('li')).toHaveText('tt.gmid');
  await lines(page).nth(1).getByRole('button', { name: 'Use it' }).click();
  await expect(lines(page)).toHaveCount(1);
  await expect(conditionChips(page)).toHaveCount(3);
  await selectCondition(page, 'tt');
  await sized(page);

  // Damage in the numbers shows when a calculation reads them.
  const bad = Buffer.from(THREE['fast/ff.gmid']);
  for (let i = bad.length - 200_000; i < bad.length; i += 64) bad[i] ^= 1;
  await write(page, 'my-tables', { 'ff.gmid': bad });
  await page.reload();
  await expect(lines(page)).toHaveCount(1);
  await selectCondition(page, 'ff');
  await showView(page, 'viewer');
  await expect(lines(page).nth(1)).toHaveText(
    /^The file of nmos_demo.*ff.* is damaged\. Replace it, or load the CSV\.\s*$/,
  );
});

/** The files in a folder, by name. */
const filesOf = (page: Page, folder: string): Promise<string[]> =>
  page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory();
    let at = root;
    for (const part of name.split('/')) at = await at.getDirectoryHandle(part);
    const names: string[] = [];
    for await (const n of (at as unknown as { keys: () => AsyncIterable<string> }).keys())
      names.push(n);
    return names.sort();
  }, folder);
const csvFile = (name: string, text: string) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(text),
});

test('settings: a table that the browser keeps moves into a folder when it is saved there', async ({
  page,
}) => {
  const errors = await openApp(page);
  await write(page, 'my-tables', { 'ss.gmid': gmidAt('ff') });
  await page
    .locator('.load input[type=file]')
    .setInputFiles([csvFile('tt.mostab.csv', csvAt('tt')), csvFile('ss.csv', csvAt('ss', 1.1))]);
  await confirmImport(page);
  await expect(conditionChips(page)).toHaveCount(2);
  await selectCondition(page, 'tt');
  const w = await sized(page);
  await expect.poll(() => counts(page)).toEqual({ tables: 2, entries: 2, places: 0 });

  const list = await openSettings(page, 'stored');
  const device = list.locator('[data-stored-device]');
  await expect(device).toHaveCount(1);
  await expect(device).toContainText(/2 tables · [\d.]+\skB/);
  await expect(list.locator('[data-table-group="browser"]')).toContainText(
    /2 tables · [\d.]+\skB of 1\sGB/,
  );
  await choosesNext(page, 'my-tables');
  await device.locator('[data-save-as="gmid"]').click();
  const folder = list.locator('[data-table-group="my-tables"]');
  await expect(folder).toContainText('2 tables');
  await expect(list.locator('[data-table-group="browser"]')).toHaveCount(0);
  // It replaces no file of another table.
  expect(await filesOf(page, 'my-tables')).toEqual(['ss-2.gmid', 'ss.gmid', 'tt.gmid']);
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 2, places: 1 });
  await closeSettings(page);
  await page.reload();
  await expect(conditionChips(page)).toHaveCount(3);
  await selectCondition(page, 'tt');
  expect(await sized(page)).toBe(w);

  // The CSV comes back as it was.
  await openSettings(page, 'stored');
  const download = page.waitForEvent('download');
  await storedRows(page, 'nmos_demo')
    .filter({ hasText: 'tt' })
    .locator('[data-save-as="csv"]')
    .click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('tt.csv');
  expect(readFileSync(await saved.path(), 'utf8')).toBe(csvAt('tt'));

  // For this session only, and then off the list. The files stay.
  await folder.locator('[data-keep-table]').uncheck();
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 0, places: 0 });
  await folder.locator('[data-keep-table]').check();
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 3, places: 1 });
  await folder.locator('[data-remove-folder]').click();
  await expect(folder).toHaveCount(0);
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 0, places: 0 });
  expect(await filesOf(page, 'my-tables')).toHaveLength(3);
  expect(errors).toEqual([]);
});

/** Makes the CSV files of these names look as large as a set that the browser can't keep, until `areReal`. */
const areLarge = (page: Page, names: string): Promise<void> =>
  page.addInitScript((of) => {
    const { get } = Object.getOwnPropertyDescriptor(Blob.prototype, 'size')!;
    Object.defineProperty(File.prototype, 'size', {
      get(this: File) {
        const isLarge = new RegExp(of).test(this.name) && !sessionStorage.getItem('areReal');
        return isLarge ? 9.6e9 : get!.call(this);
      },
    });
  }, names);
const areReal = (page: Page): Promise<void> =>
  page.evaluate(() => sessionStorage.setItem('areReal', 'yes'));
const saveOffer = (page: Page) => page.locator('[data-save-offer]');

test('CSV files that are too large for the browser are written beside themselves as they are read', async ({
  page,
}) => {
  await areLarge(page, 'mostab.csv$');
  const errors = await openApp(page);
  await write(page, 'my-tables', {
    'nmos/tt.mostab.csv': Buffer.from(csvAt('tt')),
    'nmos/ss.mostab.csv': Buffer.from(csvAt('ss', 1.1)),
  });
  await loadFolder(page, 'my-tables');
  await expect(saveOffer(page)).toHaveText(
    /^\s*save as \.gmid in\s+my-tables\s+· about 2\.7\sGB, and this browser keeps at most 1\sGB\s*$/,
  );
  const box = page.locator('[data-save-tables]');
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(saveOffer(page)).toContainText(
    'keeps at most 1 GB. The tables that do not fit are gone when you close the page.',
  );
  await box.check();
  await confirmImport(page);
  await expect(conditionChips(page)).toHaveCount(2);
  await selectCondition(page, 'tt');
  const w = await sized(page);
  expect(await filesOf(page, 'my-tables/nmos')).toEqual([
    'ss.gmid',
    'ss.mostab.csv',
    'tt.gmid',
    'tt.mostab.csv',
  ]);
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 2, places: 1 });

  await areReal(page);
  await page.reload();
  await expect(conditionChips(page)).toHaveCount(2);
  await selectCondition(page, 'tt');
  expect(await sized(page)).toBe(w);
  await expect(lines(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('CSV files that were chosen alone are written into a folder that the designer chooses', async ({
  page,
}) => {
  await areLarge(page, 'mostab.csv$');
  const errors = await openApp(page);
  await write(page, 'my-tables', {});
  await page.locator('.load input[type=file]').setInputFiles(csvFile('tt.mostab.csv', csvAt('tt')));
  await expect(saveOffer(page)).toContainText(
    /save as \.gmid in a folder that you\s+choose\s+· about 1\.3\sGB/,
  );
  // The designer closes the window of the browser, so the screen stays.
  await page.evaluate(() => {
    const w = window as unknown as { showDirectoryPicker: unknown };
    const choose = w.showDirectoryPicker;
    w.showDirectoryPicker = () => {
      w.showDirectoryPicker = choose;
      return Promise.reject(new DOMException('', 'AbortError'));
    };
  });
  await page.locator('[data-import-confirm]').click();
  await expect(page.locator('[data-import-confirm]')).toHaveAttribute('aria-busy', 'false');
  expect(await filesOf(page, 'my-tables')).toEqual([]);

  await choosesNext(page, 'my-tables');
  await confirmImport(page);
  await expect(conditionChips(page)).toHaveCount(1);
  expect(await filesOf(page, 'my-tables')).toEqual(['tt.gmid']);
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 1, places: 1 });
  expect(errors).toEqual([]);
});

test('a browser that can write into no folder gives large tables as downloads', async ({
  page,
}) => {
  await areLarge(page, 'mostab.csv$');
  await withoutFolders(page);
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles(csvFile('tt.mostab.csv', csvAt('tt')));
  await expect(saveOffer(page)).toContainText(/save as \.gmid files\s+· about 1\.3\sGB/);
  const download = page.waitForEvent('download');
  await confirmImport(page);
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('tt.gmid');
  expect(readFileSync(await saved.path()).equals(gmidAt('tt'))).toBe(true);
});

test('a chosen file whose table is open shows this table, and a damaged one is named', async ({
  page,
}) => {
  await openApp(page);
  const input = page.locator('.load input[type=file]');
  const file = (name: string, buffer: Buffer) => ({ name, mimeType: '', buffer });
  await input.setInputFiles([file('tt.gmid', gmidAt('tt')), file('ss.gmid', gmidAt('ss', 1.1))]);
  await confirmImport(page);
  await expect(conditionChips(page)).toHaveCount(2);
  await selectCondition(page, 'tt');
  await input.setInputFiles(file('again.gmid', gmidAt('ss', 1.1)));
  await expect(page.locator('[data-qa]')).toContainText('nmos_demo · demo · ss');
  await expect(page.locator('[data-import-confirm]')).toHaveCount(0);

  await input.setInputFiles(file('cut.gmid', gmidAt('tt').subarray(0, 90_000)));
  await expect(page.locator('.qa.error')).toContainText(
    /cut\.gmid is not imported\. The file is not complete, .+ of .+B\. Copy it again\./,
  );
});

test('folder: a file that another version of the app wrote with the same numbers holds the same table', async ({
  page,
}) => {
  const errors = await openApp(page);
  const [tt, ss] = [csvAt('tt'), csvAt('ss', 1.1)];
  expect(otherGmidOf(tt).length).toBeGreaterThan(gmidOf(tt).length);
  await write(page, 'my-tables', { 'tt.gmid': gmidOf(tt), 'ss.gmid': gmidOf(ss) });
  await loadFolder(page, 'my-tables');
  await confirmImport(page);
  await selectCondition(page, 'ss');
  const before = await gainOf(page);
  await selectCondition(page, 'tt');

  // The app reads the files while they change, and at the next start.
  await write(page, 'my-tables', { 'tt.gmid': otherGmidOf(tt), 'ss.gmid': otherGmidOf(ss) });
  await selectCondition(page, 'ss');
  expect(await gainOf(page)).toBe(before);
  await page.reload();
  await expect(conditionChips(page)).toHaveCount(2);
  await selectCondition(page, 'ss');
  expect(await gainOf(page)).toBe(before);
  await expect(lines(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('folder: the browser gives its copy of a table up for a file that another version of the app wrote', async ({
  page,
}) => {
  await openApp(page);
  await page
    .locator('.load input[type=file]')
    .setInputFiles({ name: 'tt.csv', mimeType: '', buffer: Buffer.from(csvAt('tt')) });
  await confirmImport(page);
  await expect.poll(() => counts(page)).toEqual({ tables: 1, entries: 1, places: 0 });
  const before = await gainOf(page);
  await write(page, 'my-tables', { 'tt.gmid': otherGmidOf(csvAt('tt')) });
  await loadFolder(page, 'my-tables');
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 1, places: 1 });
  await expect(page.locator('.qa.error')).toHaveCount(0);
  await page.reload();
  expect(await gainOf(page)).toBe(before);
});

test('a browser without folders takes the file of a table again whose values it lost', async ({
  page,
}) => {
  await withoutFolders(page);
  await page.goto('/');
  const input = page.locator('.load input[type=file]');
  const file = { name: 'tt.gmid', mimeType: '', buffer: gmidAt('tt') };
  await input.setInputFiles(file);
  await confirmImport(page);
  await expect.poll(() => counts(page)).toEqual({ tables: 1, entries: 1, places: 0 });
  const before = await gainOf(page);

  // The store gives other bytes back.
  await page.evaluate(async () => {
    const done = <T>(r: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    const db = await done(indexedDB.open('gmid'));
    const tables = db.transaction(['tables'], 'readwrite').objectStore('tables');
    const [key] = await done(tables.getAllKeys());
    await done(tables.put({ v: 2, values: new Blob([new Uint8Array(1000)]) }, key));
    db.close();
  });
  await page.reload();
  await showView(page, 'viewer');
  const note = page.locator('[data-store-unread]');
  await expect(note).toContainText('Load the file again');

  await input.setInputFiles(file);
  await expect(note).toHaveCount(0);
  await expect(page.locator('[data-import-confirm]')).toHaveCount(0);
  await page.reload();
  expect(await gainOf(page)).toBe(before);
  await expect(note).toHaveCount(0);
});

test('a browser without folders names a damaged file before it keeps a copy', async ({ page }) => {
  await withoutFolders(page);
  await page.goto('/');
  const input = page.locator('.load input[type=file]');
  const [good, bad] = [gmidAt('tt'), gmidAt('tt')];
  bad[bad.length - 5_000] ^= 1;
  await input.setInputFiles({ name: 'tt.gmid', mimeType: '', buffer: bad });
  await confirmImport(page);
  await expect(page.locator('[data-import-line]')).toContainText(
    'tt.gmid · The file is damaged. Copy it again, or load the CSV.',
  );
  expect(await counts(page)).toEqual({ tables: 0, entries: 0, places: 0 });

  await input.setInputFiles({ name: 'tt.gmid', mimeType: '', buffer: good });
  await confirmImport(page);
  await expect(conditionChips(page)).toHaveCount(1);
  await expect.poll(() => counts(page)).toEqual({ tables: 1, entries: 1, places: 0 });
});

test('a CSV that differs from its table file is read again, and replaces the table file', async ({
  page,
}) => {
  const errors = await openApp(page);
  await write(page, 'my-tables', {
    'tt.gmid': gmidAt('tt'),
    'tt.csv': Buffer.from(csvAt('tt', 1.5)),
    'ss.gmid': gmidAt('ss', 1.1),
    'ss.csv': Buffer.from(csvAt('ss', 1.1)),
  });
  await loadFolder(page, 'my-tables');
  await confirmImport(page);
  await expect(conditionChips(page)).toHaveCount(2);
  await selectCondition(page, 'tt');
  const before = Number(await gainOf(page));
  const line = lines(page);
  await expect(line).toHaveText(/1 CSV file in my-tables differs from its \.gmid file\./);
  await line.getByRole('button', { name: 'Read it' }).click();
  await expect(saveOffer(page)).toHaveText(
    /^\s*save as \.gmid in\s+my-tables\s+· replaces 1 file\s*$/,
  );
  await confirmImport(page);
  await expect(line).toHaveCount(0);
  await expect(conditionChips(page)).toHaveCount(2);
  expect(await filesOf(page, 'my-tables')).toEqual(['ss.csv', 'ss.gmid', 'tt.csv', 'tt.gmid']);
  await expect.poll(() => counts(page)).toEqual({ tables: 0, entries: 2, places: 1 });
  await selectCondition(page, 'tt');
  const gain = await gainOf(page);
  expect(Number(gain) * 1.5).toBeCloseTo(before, 0);
  await page.reload();
  await expect(conditionChips(page)).toHaveCount(2);
  await expect(lines(page)).toHaveCount(0);
  await selectCondition(page, 'tt');
  expect(await gainOf(page)).toBe(gain);
  expect(errors).toEqual([]);
});
