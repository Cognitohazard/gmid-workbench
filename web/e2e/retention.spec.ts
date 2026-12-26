import { test, expect, type Page } from '@playwright/test';
import {
  loadDemo,
  confirmImport,
  openSettings,
  closeSettings,
  storedRows,
  deviceOptions,
} from './helpers';

// Where a loaded table lives: stored in this browser (IndexedDB) so a reload restores it, or held
// for this session only and never written to browser storage. These tests read IndexedDB itself,
// not only what the page says about it.

/** One table's row in Settings > Stored data; `data-stored` says where it lives. */
const row = (page: Page, device: string) => storedRows(page).filter({ hasText: device });

/** What new tables do: kept after a reload ('stored') or held for this session only. */
async function newTables(page: Page, value: 'stored' | 'session') {
  await (await openSettings(page, 'stored')).locator('[data-new-tables]').selectOption(value);
  await closeSettings(page);
}

/** Every key the table store holds, read straight from the browser. Opens the database the way
 *  the app does, so a probe on a fresh profile creates the same store the app would. */
const storedKeys = (page: Page): Promise<string[]> =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const req = indexedDB.open('gmid');
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('tables'))
            req.result.createObjectStore('tables');
        };
        req.onsuccess = () => {
          const db = req.result;
          const keys = db.transaction('tables').objectStore('tables').getAllKeys();
          keys.onsuccess = () => {
            db.close();
            resolve(keys.result.map(String));
          };
          keys.onerror = () => {
            db.close();
            reject(keys.error);
          };
        };
        req.onerror = () => reject(req.error);
      }),
  );

test('retention: a session-only import is never stored and is gone after a reload; a stored one comes back', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // The default: kept after a reload, as before.
  await expect((await openSettings(page, 'stored')).locator('[data-new-tables]')).toHaveValue(
    'stored',
  );
  await closeSettings(page);

  // Session only: set new tables so, then import. Nothing is kept, so the gear has no dot.
  await newTables(page, 'session');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('[data-stored-dot]')).toHaveCount(0);
  await openSettings(page, 'stored');
  await expect(row(page, 'nch_lvt')).toHaveAttribute('data-stored', 'session');
  await expect(row(page, 'nch_lvt').locator('[data-stored-date]')).toHaveText('this session only');
  await closeSettings(page);

  // Stored: set it back and import another device.
  await newTables(page, 'stored');
  await loadDemo(page);

  // The gear says something is kept; the list of what the browser holds names the stored table
  // only, with a size and a date.
  await expect(page.locator('[data-stored-dot]')).toBeVisible();
  const gear = page.locator('[data-open-settings]');
  await expect(gear).toHaveAccessibleName('Settings · 1 table stored in this browser');
  await expect(gear).toHaveAttribute(
    'title',
    /^Settings · 1 table stored in this browser \(.+\): opens at Stored data$/,
  );
  // One click from the gear shows the stored list.
  await gear.click();
  await expect(page.locator('dialog[data-settings] [data-section="stored"]')).toBeVisible();
  await openSettings(page, 'stored');
  await expect(row(page, 'nmos_demo')).toHaveAttribute('data-stored', 'stored');
  const list = page.locator('dialog[data-settings] [data-section="stored"]');
  const rows = list.locator('[data-stored-row][data-stored="stored"]');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('nmos_demo');
  await expect(rows.first().locator('[data-stored-size]')).toHaveText(/^[\d.]+\u00a0[kMG]?B$/);
  await expect(rows.first().locator('[data-stored-date]')).toHaveText(
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
  );
  const date = await rows.first().locator('[data-stored-date]').textContent();
  await page.screenshot({ path: 'e2e/__screens__/retention.png' });

  // IndexedDB holds exactly that table, and the registry names nothing of the session-only one.
  await expect.poll(() => storedKeys(page), { timeout: 15_000 }).toHaveLength(1);
  expect((await storedKeys(page))[0]).toContain('nmos_demo');
  expect(await page.evaluate(() => localStorage.getItem('gmid.tables'))).not.toContain('nch_lvt');

  await page.reload();
  await expect(deviceOptions(page)).toHaveCount(1);
  await expect(deviceOptions(page)).toContainText('nmos_demo');
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
  // The import date is the one recorded with the table, not the time of the reload.
  await openSettings(page, 'stored');
  await expect(page.locator('[data-stored-row] [data-stored-date]')).toHaveText(date ?? '');

  expect(errors).toEqual([]);
});

test('retention: the default is a setting, and Stored data switches a table either way', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await newTables(page, 'session');
  // The setting is kept on every later visit.
  await page.reload();
  await expect((await openSettings(page, 'stored')).locator('[data-new-tables]')).toHaveValue(
    'session',
  );
  await closeSettings(page);

  await loadDemo(page);
  await expect(page.locator('[data-stored-dot]')).toHaveCount(0);
  await openSettings(page, 'stored');
  const keep = row(page, 'nmos_demo').locator('[data-keep-table]');
  await expect(row(page, 'nmos_demo')).toHaveAttribute('data-stored', 'session');
  await expect(keep).not.toBeChecked();

  // Session only → stored: the table is written, and the list shows it.
  await keep.check();
  await expect(row(page, 'nmos_demo')).toHaveAttribute('data-stored', 'stored');
  await expect.poll(() => storedKeys(page), { timeout: 15_000 }).toHaveLength(1);

  // Stored → session only: the stored copy is deleted.
  await keep.uncheck();
  await expect(row(page, 'nmos_demo')).toHaveAttribute('data-stored', 'session');
  await expect.poll(() => storedKeys(page), { timeout: 15_000 }).toHaveLength(0);
  await page.reload();
  await expect(page.locator('.welcome')).toBeVisible();

  // Re-importing a stored table as session only takes the stored copy away too.
  await newTables(page, 'stored');
  await loadDemo(page);
  await openSettings(page, 'stored');
  await expect(row(page, 'nmos_demo')).toHaveAttribute('data-stored', 'stored');
  await closeSettings(page);
  await expect.poll(() => storedKeys(page), { timeout: 15_000 }).toHaveLength(1);
  await newTables(page, 'session');
  // The browser only reports a change when the selection changes, so the same file is
  // re-selected from an empty one.
  await page.locator('.load input[type=file]').setInputFiles([]);
  await loadDemo(page);
  await expect(deviceOptions(page)).toHaveCount(1);
  await openSettings(page, 'stored');
  await expect(row(page, 'nmos_demo')).toHaveAttribute('data-stored', 'session');
  await expect.poll(() => storedKeys(page), { timeout: 15_000 }).toHaveLength(0);

  expect(errors).toEqual([]);
});

test('retention: a table stored before import dates were recorded restores and says so', async ({
  page,
}) => {
  await page.goto('/');
  // A record as an earlier build wrote it: the bare table, no import date beside it.
  await page.evaluate(async () => {
    const vgs = Float64Array.from([0.3, 0.5, 0.7]);
    const table = {
      id: { device: 'bare_dev', corner: 'tt', temp: 27 },
      meta: {},
      grid: {
        axes: [{ name: 'vgs', values: vgs }],
        shape: [3],
        quantities: new Map([
          ['vgs', vgs],
          ['id', Float64Array.from([1e-6, 4e-6, 2e-5])],
          ['gm', Float64Array.from([1e-5, 2e-5, 3e-5])],
        ]),
      },
    };
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('gmid');
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('tables')) req.result.createObjectStore('tables');
      };
      req.onsuccess = () => {
        const tx = req.result.transaction('tables', 'readwrite');
        tx.objectStore('tables').put(table, 'bare-key');
        tx.oncomplete = () => {
          req.result.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  });
  await page.reload();
  await expect(page.locator('[data-device]')).toContainText('bare_dev');
  await openSettings(page, 'stored');
  const bare = row(page, 'bare_dev');
  await expect(bare).toHaveAttribute('data-stored', 'stored');
  // Two columns with a head, three numbers and a checksum, in eight bytes each.
  await expect(bare.locator('[data-stored-size]')).toHaveText('80\u00a0B');
  await expect(bare.locator('[data-stored-date]')).toHaveText('import date not recorded');
});

test('retention: a reload while a save runs asks first, and the next start names the table it lost', async ({
  page,
}) => {
  // Hold every table save open while the flag is set: the put never reaches the store, so the
  // save stays running. The flag lives on the window, so the reloaded page saves normally.
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if ((window as { holdSaves?: boolean }).holdSaves) return {} as IDBRequest<IDBValidKey>;
      return put.apply(this, args);
    };
  });
  await page.goto('/');
  await page.evaluate(() => ((window as { holdSaves?: boolean }).holdSaves = true));
  await loadDemo(page);

  // The browser asks before it leaves the page; the user leaves anyway.
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.type());
    void d.accept();
  });
  await page.reload();
  expect(asked).toEqual(['beforeunload']);

  // The table never reached the store: it is named, and it is not on the bench.
  const note = page.locator('[data-store-unsaved]');
  await expect(note).toContainText('nmos_demo');
  await expect(note).toContainText('did not finish');
  await expect(note).toContainText('Load the file again');
  expect(await storedKeys(page)).toEqual([]);
  await expect(page.locator('[data-device]')).toHaveCount(0);

  // Loading the file again stores it, and the note goes.
  await loadDemo(page);
  await expect(note).toHaveCount(0);
  await expect.poll(() => storedKeys(page)).toHaveLength(1);
});

test('retention: an unreadable record beside a stored table does not stop the restore', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await expect.poll(() => storedKeys(page)).toHaveLength(1);
  // A record with no table in it, under a key the registry does not list.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('gmid');
        req.onsuccess = () => {
          const tx = req.result.transaction('tables', 'readwrite');
          tx.objectStore('tables').put({ v: 1, table: {} }, 'unreadable');
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
  );
  await page.reload();
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
  await expect(page.locator('[data-store-skipped]')).toBeVisible();
  await expect(page.locator('[data-store-unsaved]')).toHaveCount(0);
});
