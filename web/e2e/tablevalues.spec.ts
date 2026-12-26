import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import {
  columnOf,
  importMostab,
  tableContentHash,
  type Condition,
  type DeviceTable,
  type ValueFindings,
} from '../../src/index';
import { formerHash } from '../../src/formerhash';
import {
  generateDemoDevice,
  scaleQuantities,
  toMostabCsv,
  withColumns,
  type DemoOptions,
} from '../../src/demo/index';
import {
  addSheet,
  conditionChips,
  confirmImport,
  designateNominal,
  deviceOptions,
  loadDemo,
  openAddMenu,
  openConditions,
  openSettings,
  overlayTable,
  pickSheet,
  selectCondition,
  selectTable,
  showView,
  sizingFields,
  takeExample,
  typeSizing,
} from './helpers';

// The app starts from what each stored table says of itself, and reads the values of a table when a
// sheet or a chart asks for them. These tests count the reads of the store itself.

const FEW: DemoOptions = {
  vds: { min: 0, max: 1.2, step: 0.3 },
  vsb: { min: 0, max: 0.9, step: 0.45 },
};
const CONDITIONS = [27, -40, 125].flatMap((temp) =>
  ['tt', 'ss', 'ff'].map((corner) => ({ corner, temp })),
);

/** An n-channel device and its p-channel twin, each at nine conditions, in small tables. */
function eighteenTables() {
  const one = generateDemoDevice(FEW);
  const base = withColumns(one, { cgd: 3e-10 * (one.meta.W as number) });
  return CONDITIONS.flatMap(({ corner, temp }, i) =>
    (['n', 'p'] as const).map((device) => {
      const csv = toMostabCsv({
        ...scaleQuantities(base, { gds: 1 + i / 20 }),
        id: { device: device === 'n' ? 'nmos_demo' : 'pmos_twin', condition: { corner, temp } },
        meta: { ...base.meta, temp, polarity: { device, signedInput: false } },
      });
      return file(`${device}-${corner}-${temp}.csv`, csv);
    }),
  );
}
const file = (name: string, text: string) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(text),
});

interface Watched {
  /** The key of each table whose values were read from the store. */
  reads: string[];
  /** The ids of the tables that each worker of the page was given, by worker. */
  given: string[][];
}

/** Record each read of a stored table and each table handed to a worker, from the next load on. */
async function watch(page: Page): Promise<() => Promise<Watched>> {
  await page.addInitScript(() => {
    const seen: Watched = { reads: [], given: [] };
    (window as unknown as { __seen: Watched }).__seen = seen;
    const { get, getAll } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.get = function (key: IDBValidKey) {
      if (this.name === 'tables') seen.reads.push(String(key));
      return get.call(this, key);
    };
    IDBObjectStore.prototype.getAll = function (...args: never[]) {
      if (this.name === 'tables') seen.reads.push('every table');
      return getAll.apply(this, args);
    };
    const workers = new Map<Worker, string[]>();
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: unknown, ...rest: never[]) {
      if (!workers.has(this)) {
        workers.set(this, []);
        seen.given.push(workers.get(this)!);
      }
      const { table } = msg as { table?: [string] };
      if (table) workers.get(this)!.push(table[0]);
      return post.call(this, msg, ...rest);
    } as typeof post;
  });
  return () => page.evaluate(() => (window as unknown as { __seen: Watched }).__seen);
}

/** The keys that the browser holds in each of its two stores. */
const stored = (page: Page): Promise<{ tables: string[]; entries: string[] }> =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('gmid');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['tables', 'entries']);
          const [tables, entries] = ['tables', 'entries'].map((s) =>
            tx.objectStore(s).getAllKeys(),
          );
          tx.oncomplete = () => {
            db.close();
            resolve({ tables: tables.result.map(String), entries: entries.result.map(String) });
          };
        };
      }),
  );
/** Wait until the browser holds `n` tables, each with its entry. */
async function storedBoth(page: Page, n: number): Promise<void> {
  await expect.poll(async () => (await stored(page)).tables.length, { timeout: 30_000 }).toBe(n);
  const { tables, entries } = await stored(page);
  expect(entries).toEqual(tables);
}

/** Delete one stored table the way another tab of the app does. */
const deletedElsewhere = (page: Page, key: string): Promise<void> =>
  page.evaluate(
    (k) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('gmid');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['tables', 'entries'], 'readwrite');
          for (const s of ['tables', 'entries']) tx.objectStore(s).delete(k);
          tx.oncomplete = () => (db.close(), resolve());
        };
      }),
    key,
  );

/** Change a few bytes in each part of the values that the browser holds of one table. */
const damaged = (page: Page, key: string): Promise<void> =>
  page.evaluate(async (k) => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const open = indexedDB.open('gmid');
      open.onsuccess = () => resolve(open.result);
    });
    const tables = (mode: IDBTransactionMode) =>
      db.transaction('tables', mode).objectStore('tables');
    const done = <T>(r: IDBRequest<T>) =>
      new Promise<T>((resolve) => (r.onsuccess = () => resolve(r.result)));
    const record = await done(tables('readonly').get(k));
    const bytes = new Uint8Array(await record.values.arrayBuffer());
    for (let i = 0; i < bytes.length; i += 64) bytes[i] ^= 1;
    await done(tables('readwrite').put({ ...record, values: new Blob([bytes]) }, k));
    db.close();
  }, key);

/** `table` at another condition. */
const at = (table: DeviceTable, condition: Condition): DeviceTable => ({
  ...table,
  id: { ...table.id, condition },
});

/** Write a store as the first build that had one wrote it, with the table of a file at one condition under
 *  each of `keys`. Gives that table. */
async function earlierStore(
  page: Page,
  keys: readonly string[] | ((t: DeviceTable) => string[]),
): Promise<DeviceTable> {
  const text = readFileSync('e2e/fixtures/demo-coarse.mostab.csv', 'utf8');
  const read = importMostab(new TextEncoder().encode(text));
  if (!read.ok) throw new Error('the fixture does not import');
  const [table] = read.dataset.tables;
  // A page of the same origin without the app, so the store is there before the app opens it.
  await page.route('**/before', (r) => r.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto('/before');
  await page.evaluate(
    async ({ id, meta, axes, shape, columns, passthrough, records }) => {
      const grid = {
        axes: axes.map((a) => ({ name: a.name, values: Float64Array.from(a.values) })),
        shape,
        quantities: new Map(columns.map(([k, v]) => [k, Float64Array.from(v)])),
      };
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('gmid', 1);
        open.onerror = () => reject(open.error);
        open.onupgradeneeded = () => open.result.createObjectStore('tables');
        open.onsuccess = () => {
          const tx = open.result.transaction('tables', 'readwrite');
          const importedAt = Date.UTC(2026, 0, 2);
          for (const { key, condition } of records) {
            const t = { id: { ...id, condition }, meta, passthrough: new Set(passthrough), grid };
            tx.objectStore('tables').put({ v: 1, table: t, importedAt }, key);
          }
          tx.oncomplete = () => (open.result.close(), resolve());
        };
      });
    },
    {
      id: { device: table.id.device },
      meta: JSON.parse(JSON.stringify(table.meta)) as typeof table.meta,
      axes: table.grid.axes.map((a) => ({ name: a.name, values: [...a.values] })),
      shape: [...table.grid.shape],
      // It stored the coordinates of every point as columns too.
      columns: [...table.grid.quantities.keys(), ...table.grid.axes.map((a) => a.name)].map(
        (k): [string, number[]] => [k, [...columnOf(table.grid, k)!]],
      ),
      passthrough: [...(table.passthrough ?? [])],
      records: (typeof keys === 'function' ? keys(table) : keys).map((key, i) => ({
        key,
        condition: CONDITIONS[i],
      })),
    },
  );
  return table;
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

test('table values: a start with 18 stored tables reads none, and a sheet reads the ones it evaluates once', async ({
  page,
}) => {
  test.slow();
  const errors = watchErrors(page);
  const seen = await watch(page);
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles(eighteenTables());
  await confirmImport(page);
  await designateNominal(page, 'tt');
  await showView(page, 'sheets');
  await storedBoth(page, 18);

  // The Sheets view is open with no sheet: the header names every table, and none is read.
  await page.reload();
  await expect(conditionChips(page)).toHaveCount(9);
  const settings = await openSettings(page, 'stored');
  await expect(settings.locator('[data-stored-row][data-stored="stored"]')).toHaveCount(18);
  await page.locator('[data-settings-close]').click();
  expect(await seen()).toEqual({ reads: [], given: [] });

  // The amplifier reads the n-channel and the p-channel table of the nominal condition.
  await openAddMenu(page);
  await page.getByRole('menuitem', { name: '5T OTA' }).first().click();
  const sp = page.locator('.sheetslot:not([hidden]) .panel');
  await takeExample(sp);
  await expect(sp.locator('[data-feasibility]')).toHaveText(/feasible|non-compliant/, {
    timeout: 60_000,
  });
  const first = (await seen()).given[0];
  expect(first.map((uid) => uid.split(' · ')[0]).sort()).toEqual(['nmos_demo', 'pmos_twin']);

  // Every condition: the same worker gets the other sixteen, and none of the eighteen twice.
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  await expect(sp.locator('.scorntab tbody tr')).toHaveCount(9, { timeout: 60_000 });
  const all = (await seen()).given[0];
  expect(all).toHaveLength(18);
  expect(new Set(all).size).toBe(18);
  expect((await seen()).reads).not.toContain('every table');
  expect(errors).toEqual([]);
});

test('table values: a chart reads its table and its overlays when they are drawn', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const seen = await watch(page);
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles(eighteenTables().slice(0, 4));
  await confirmImport(page);
  await storedBoth(page, 4);
  await page.reload();
  const chart = page.locator('.grid .panel').first();
  await expect(chart.locator('.cell[role=figure]').first()).toBeVisible();
  expect((await seen()).reads).toHaveLength(1);
  // The chart of another condition replaces it, and the transistor is sized on the same table.
  await selectCondition(page, 'ss');
  await expect.poll(async () => (await seen()).reads.length).toBe(2);
  await expect(chart.locator('.cell[role=figure]').first()).toBeVisible();
  await overlayTable(page, 'pmos_twin', 'tt');
  await expect.poll(async () => (await seen()).reads.length).toBe(3);
  await typeSizing(page, { gm_id: '15', id: '10u' });
  await expect(sizingFields(page).locator('[data-bind="W"] input')).not.toHaveValue('');
  await expect(chart.locator('.pchart').first()).toHaveAttribute('data-point', /"x"/);
  expect((await seen()).reads).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('table values: a store that an earlier build wrote opens with every table, and gets its entries', async ({
  page,
}) => {
  const table = await earlierStore(page, ['old-tt', 'old-ss']);

  const seen = await watch(page);
  await page.goto('/');
  await expect(conditionChips(page)).toHaveCount(2);
  await storedBoth(page, 2);
  // Each is under the name that this build gives to the same file.
  const names = CONDITIONS.slice(0, 2).map((c) => tableContentHash(at(table, c)));
  const keys = (await stored(page)).tables;
  expect(keys.map((key) => key.split('#').at(-1)).sort()).toEqual(names.sort());
  await expect(page.locator('.grid .panel .cell[role=figure]').first()).toBeVisible();

  // The next start reads the entries, and the values of the one table that the charts show.
  await showView(page, 'sheets');
  await page.reload();
  await expect(conditionChips(page)).toHaveCount(2);
  expect((await seen()).reads).toEqual([]);
  await openSettings(page, 'stored');
  await expect(page.locator('[data-stored-row] [data-stored-date]').first()).toContainText('2026');
});

test('table values: a page that closes while it stores the tables of an earlier build again loses none', async ({
  page,
}) => {
  // The whole test takes 12 s alone and 23 s on a busy machine, close to the usual limit of 30 s.
  test.setTimeout(60_000);
  // The list of an earlier build names each table by the hash of that build.
  let before: string[] = [];
  await earlierStore(page, (t) => {
    before = CONDITIONS.map(
      (c) => `${t.id.device} · ${c.corner} · ${c.temp}°C#${formerHash(at(t, c))}`,
    );
    return before;
  });
  await page.evaluate(
    (order) =>
      localStorage.setItem(
        'gmid.tables',
        JSON.stringify({ v: 2, order, active: 0, nominalByFamily: {}, names: {} }),
      ),
    before,
  );
  // The store takes three tables, and the next write doesn't end before the page closes.
  await page.addInitScript(() => {
    const { transaction } = IDBDatabase.prototype;
    let left = sessionStorage.getItem('closed') ? Infinity : 3;
    IDBDatabase.prototype.transaction = function (...args: Parameters<typeof transaction>) {
      if (args[1] !== 'readwrite' || left-- > 0) return transaction.apply(this, args);
      const never = () => ({});
      return {
        objectStore: () => ({ put: never, delete: never, count: never }),
      } as unknown as IDBTransaction;
    };
  });
  await page.goto('/');
  await expect(page.locator('[data-store-renewing]')).toHaveText(
    '3 of 9 tables are done. This happens once.',
  );
  await page.screenshot({ path: 'e2e/__screens__/tables-renewed.png' });
  // A table that is imported meanwhile writes the list.
  await loadDemo(page);
  const listed = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('gmid.tables')!).order as string[]);
  await expect.poll(async () => (await listed()).length).toBe(before.length + 1);

  page.on('dialog', (d) => void d.accept());
  await page.evaluate(() => sessionStorage.setItem('closed', 'yes'));
  await page.reload();
  await expect.poll(async () => (await stored(page)).tables.length).toBe(9);
  // The page stores the other tables in their new form before it shows the nine. That took 2.5 s in a
  // run of this test alone and 4.7 s on a busy machine.
  await expect(conditionChips(page)).toHaveCount(9, { timeout: 20_000 });
  // Each is there once, under its present name, and the list says so.
  const { tables } = await stored(page);
  expect(tables.filter((k) => before.includes(k))).toEqual([]);
  await expect.poll(async () => (await listed()).sort()).toEqual(tables.sort());
  await expect(page.locator('[data-store-skipped]')).toHaveCount(0);
});

test('table values: the list that an earlier build writes deletes no stored table', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles(eighteenTables().slice(0, 3));
  await confirmImport(page);
  await storedBoth(page, 3);
  // An earlier build cannot open the store. It shows no table, and after an import there it writes a
  // list with no stored table in its own slot.
  const empty = { v: 2, order: [], active: 0, nominalByFamily: {} };
  await page.evaluate((list) => localStorage.setItem('gmid.devreg', JSON.stringify(list)), empty);
  await page.reload();
  await expect(deviceOptions(page)).toHaveCount(2);
  await storedBoth(page, 3);

  // Nor where this build has no list of its own.
  await page.evaluate(() => localStorage.removeItem('gmid.tables'));
  await page.reload();
  await expect(deviceOptions(page)).toHaveCount(2);
  await storedBoth(page, 3);

  // The slot of the earlier build goes with the tables.
  const settings = await openSettings(page, 'stored');
  await settings.locator('[data-clear-tables]').click();
  await storedBoth(page, 0);
  expect(await page.evaluate(() => localStorage.getItem('gmid.devreg'))).toBeNull();
});

const LOST = {
  'that another tab deleted': deletedElsewhere,
  'whose stored values are damaged': damaged,
};
for (const [what, lose] of Object.entries(LOST))
  test(`table values: a table ${what} is named, and a sheet that needs it is undetermined`, async ({
    page,
  }) => {
    const files = eighteenTables().slice(0, 4);
    await page.goto('/');
    await page.locator('.load input[type=file]').setInputFiles(files);
    await confirmImport(page);
    await designateNominal(page, 'tt');
    await showView(page, 'sheets');
    await storedBoth(page, 4);
    const { tables } = await stored(page);
    await page.reload();
    await expect(conditionChips(page)).toHaveCount(2);
    await lose(
      page,
      tables.find((k) => k.startsWith('pmos_twin') && /\btt\b/.test(k))!,
    );

    await openAddMenu(page);
    await page.getByRole('menuitem', { name: '5T OTA' }).first().click();
    const sp = page.locator('.sheetslot:not([hidden]) .panel');
    await takeExample(sp);
    const note = page.locator('[data-store-unread]');
    await expect(note).toContainText('could not read the stored values of pmos_twin · tt');
    await expect(note).toContainText('Load the file again');
    const verdict = sp.locator('[data-feasibility]');
    await expect(verdict).toHaveAttribute('data-verdict', 'undetermined');
    await page.screenshot({ path: 'e2e/__screens__/table-unread.png' });

    // A chart of that table goes, and does not leave the curves of the table before it.
    await showView(page, 'viewer');
    const figure = page.locator('.grid .panel .cell[role=figure]');
    await expect(figure.first()).toBeVisible();
    await selectTable(page, 'pmos_twin', 'tt');
    await expect(page.locator('.grid .panel .perr').first()).toContainText('could not read');
    await expect(figure).toHaveCount(0);
    await page.screenshot({ path: 'e2e/__screens__/chart-unread.png' });

    // Its file loaded again ends both.
    await page.locator('.load input[type=file]').setInputFiles(files[1]);
    await confirmImport(page);
    await expect(note).toHaveCount(0);
    await expect(figure.first()).toBeVisible();
    await showView(page, 'sheets');
    await expect(verdict).toHaveText(/feasible|non-compliant/);
  });

test('table values: a table for this session only leaves no record, and works as a stored one', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  const settings = await openSettings(page, 'stored');
  await settings.locator('[data-new-tables]').selectOption('session');
  await page.locator('[data-settings-close]').click();
  await loadDemo(page);
  await expect(page.locator('.grid .panel .cell[role=figure]').first()).toBeVisible();
  await addSheet(page);
  const sp = page.locator('.sheetslot:not([hidden]) .panel');
  await expect(sp.locator('[data-feasibility]')).toHaveText(/feasible|non-compliant/);
  // Its condition changes, and the sheet reads the same values under the new one.
  await openConditions(page);
  await page.locator('[data-import-screen="stored"] [data-cell="corner"]').fill('ff');
  await page.locator('[data-import-confirm]').click();
  await expect(conditionChips(page)).toHaveText(/ff/);
  await expect(sp.locator('[data-feasibility]')).toHaveText(/feasible|non-compliant/);
  await expect(page.locator('[data-store-unread]')).toHaveCount(0);
  expect(await stored(page)).toEqual({ tables: [], entries: [] });

  // Kept in the browser and let go again: both records come, and both go.
  const row = page.locator('dialog[data-settings] [data-stored-row]');
  await openSettings(page, 'stored');
  await row.locator('[data-keep-table]').check();
  await storedBoth(page, 1);
  await row.locator('[data-keep-table]').uncheck();
  await storedBoth(page, 0);
  await page.locator('[data-settings-close]').click();
  await pickSheet(sp, 'NMOS cascode');
  await expect(sp.locator('[data-feasibility]')).toHaveText(/feasible|non-compliant/);
  expect(errors).toEqual([]);
});

test('table values: deleting everything stored leaves no record of either kind', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles(eighteenTables().slice(0, 2));
  await confirmImport(page);
  await storedBoth(page, 2);
  const settings = await openSettings(page, 'stored');
  await settings.locator('[data-delete-everything]').click();
  await settings.locator('[data-confirm-delete]').click();
  await storedBoth(page, 0);
});

test('table values: the findings of earlier checks stay until the table is checked again', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await showView(page, 'sheets');
  await storedBoth(page, 1);
  /** The stored findings in the values of the one table, after they became `other` where these are given. */
  const findings = (other?: ValueFindings): Promise<ValueFindings> =>
    page.evaluate(
      (other) =>
        new Promise((resolve) => {
          const open = indexedDB.open('gmid');
          open.onsuccess = () => {
            const tx = open.result.transaction('entries', 'readwrite');
            const at = tx.objectStore('entries').openCursor();
            let said: ValueFindings;
            at.onsuccess = () => {
              const facts = at.result?.value.entry.table.facts;
              if (!facts) return;
              said = facts.findings;
              if (!other) return;
              facts.findings = other;
              at.result!.update(at.result!.value);
            };
            tx.oncomplete = () => (open.result.close(), resolve(said));
          };
        }),
      other,
    );
  const now = await findings();
  const [rule] = now.list.map((f) => f.rule);
  expect(rule).toBeDefined();
  const earlier = { rule: 'earlier', severity: 'info' as const, message: 'an earlier check' };
  await findings({ version: 0, list: [earlier] });

  const seen = await watch(page);
  await page.reload();
  await expect.poll(() => findings()).toEqual(now);
  expect((await seen()).reads).toHaveLength(1);
  // The next start has nothing to check.
  await page.reload();
  await expect(conditionChips(page)).toHaveCount(1);
  await expect(page.locator('[data-qa-checked]')).toBeAttached();
  expect((await seen()).reads).toEqual([]);
});
