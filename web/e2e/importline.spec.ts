import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  addSheet,
  conditionChip,
  confirmImport,
  deviceOption,
  deviceOptions,
  loadDemo,
  openConditions,
  showView,
} from './helpers';

// The files of an import are read in the background, a few at once, and their tables join the bench in the order
// of the files. Each test holds the reading of a file where it needs the time between two tables.

const SCREENS = 'e2e/__screens__';
const DEMO = readFileSync('e2e/fixtures/demo-coarse.mostab.csv', 'utf8');

/** The demo table as the device `device` at the corner `corner`, with `end` below its data. */
const demoAs = (device: string, corner = 'tt', end = ''): string =>
  DEMO.replace(/^# device:.*$/m, `# device: ${device}`).replace(
    /^# corner:.*$/m,
    `# corner: ${corner}`,
  ) + end;

const line = (page: Page) => page.locator('[data-import-line]');
const importScreen = (page: Page) => page.locator('[data-import-screen="new"]');

/** Chooses files, given by name with their text. The import screen opens on them. */
async function choose(page: Page, files: Record<string, string>): Promise<void> {
  await page.locator('.load input[type=file]').setInputFiles(
    Object.entries(files).map(([name, text]) => ({
      ...{ name, mimeType: 'text/csv', buffer: Buffer.from(text) },
    })),
  );
  await expect(importScreen(page)).toBeVisible();
}
/** Confirms the import screen and does not wait for the files. */
async function start(page: Page): Promise<void> {
  await importScreen(page).locator('[data-import-confirm]').click();
  await expect(importScreen(page)).toHaveCount(0);
}
const allRead = (page: Page): Promise<void> =>
  expect(page.locator('.load')).toHaveAttribute('aria-busy', 'false');

/** What the page does with the order to read the file of a name: it holds the order until `release`, or the
 *  worker answers what stands here in place of the reading. */
type Answer = 'held' | { share: number } | { needsBytes: true } | { stops: string };

/** Answers the orders to read some files, by name, in place of the worker. */
async function answer(page: Page, answers: Record<string, Answer[] | 'held'>): Promise<void> {
  await page.addInitScript((by) => {
    const w = window as unknown as { release: () => void; workers: Record<string, Worker> };
    const held: (() => void)[] = [];
    w.release = () => held.splice(0).forEach((post) => post());
    w.workers = {};
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (
      this: Worker,
      m: { file?: { name: string; source: unknown }; job?: unknown },
      ...rest: never[]
    ) {
      const send = (): void => post.call(this, m, ...rest);
      if (m.job) w.workers.sheet = this;
      if (!m.file) return send();
      w.workers.file = this;
      const said = m.file.source instanceof ArrayBuffer ? undefined : by[m.file.name];
      if (said === undefined) return send();
      if (said === 'held') return void held.push(send);
      for (const s of said)
        if (typeof s === 'object' && 'stops' in s)
          this.onerror?.(new ErrorEvent('error', { message: s.stops }));
        else this.onmessage?.(new MessageEvent('message', { data: s }));
    } as typeof Worker.prototype.postMessage;
  }, answers);
}
const release = (page: Page): Promise<void> =>
  page.evaluate(() => (window as unknown as { release: () => void }).release());

test('the line names the file that is read, and Stop keeps the tables that are read', async ({
  page,
}) => {
  await answer(page, { 'b.csv': 'held', 'c.csv': 'held' });
  await page.goto('/');
  await choose(page, {
    'a.csv': demoAs('nmos_a'),
    'b.csv': demoAs('nmos_b'),
    'c.csv': demoAs('nmos_c'),
  });
  await start(page);
  // The first table is on the bench while the second file is read.
  await expect(page.locator('[data-device]')).toContainText('nmos_a');
  await expect(line(page)).toContainText('Reading 2 of 3 files · b.csv');
  await expect(line(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33');
  await page.screenshot({ path: `${SCREENS}/import-line.png` });

  // A file that is chosen now joins the end of the list.
  await choose(page, { 'd.csv': demoAs('nmos_d') });
  await start(page);
  await expect(line(page)).toContainText('Reading 2 of 4 files · b.csv');

  await line(page).getByRole('button', { name: 'Stop' }).click();
  await expect(line(page)).toContainText('Stopped. 1 of 4 files are loaded.');
  await expect(deviceOptions(page)).toHaveCount(1);
  await line(page).getByRole('button', { name: 'Close' }).click();
  await expect(line(page)).toHaveCount(0);

  // The next import reads its files as usual, and its line goes away by itself.
  await choose(page, { 'e.csv': demoAs('nmos_e') });
  await confirmImport(page);
  await expect(deviceOptions(page)).toHaveCount(2);
  await expect(line(page)).toHaveCount(0);
});

test('a file that is read before the one ahead of it waits for its turn', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 4 }),
  );
  await answer(page, { 'a.csv': 'held', 'c.csv': 'held' });
  await page.goto('/');
  await choose(page, {
    'a.csv': demoAs('nmos_a'),
    'b.csv': demoAs('nmos_b'),
    'c.csv': demoAs('nmos_c'),
  });
  await start(page);
  // The second file is read to its end, and the bar counts it. Two files are read at once here.
  await expect(line(page)).toContainText('Reading 1 of 3 files · a.csv');
  await expect(line(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33');
  await expect(deviceOptions(page)).toHaveCount(0);
  await release(page);
  await expect(line(page)).toContainText('Reading 3 of 3 files · c.csv');
  await expect(page.locator('[data-device]')).toContainText('nmos_a');
  await release(page);
  await allRead(page);
  await expect(deviceOptions(page)).toHaveCount(3);
});

test('a file that gives no table is named with the reason, and the next file is read', async ({
  page,
}) => {
  await answer(page, { 'stops.csv': [{ share: 0.1 }, { stops: 'out of memory' }] });
  await page.goto('/');
  const cut = demoAs('nmos_cut').trimEnd();
  await choose(page, {
    'a.csv': demoAs('nmos_a'),
    'stops.csv': demoAs('nmos_b'),
    'cut.csv': cut.slice(0, cut.lastIndexOf(',')),
    'twice.csv': demoAs('nmos_t').replace(',GDS,', ',ID,'),
    'd.csv': demoAs('nmos_d'),
  });
  await start(page);
  await allRead(page);
  await expect(deviceOptions(page)).toHaveCount(2);
  await expect(deviceOption(page, 'nmos_d')).toHaveCount(1);
  await expect(line(page)).toContainText('2 of 5 files are loaded. 3 could not be read.');
  await line(page).getByRole('button', { name: '3 could not be read.' }).click();
  // The file that the import screen refused comes first, and it has no line of its own.
  await expect(page.locator('.qa.error')).toHaveCount(0);
  await expect(line(page).locator('li')).toHaveText([
    'twice.csv · The header names the column ID two times. Remove or rename one of the two columns.',
    'stops.csv · out of memory',
    /^cut\.csv · Line \d+ has \d+ cells, and the header has \d+ columns\./,
  ]);
  await page.screenshot({ path: `${SCREENS}/import-line-unread.png` });
});

test('the page reads the file where a worker can read none', async ({ page }) => {
  await answer(page, { 'a.csv': [{ needsBytes: true }], 'b.csv': [{ stops: 'not allowed' }] });
  await page.goto('/');
  await choose(page, { 'a.csv': demoAs('nmos_a'), 'b.csv': demoAs('nmos_b') });
  await confirmImport(page);
  await expect(deviceOptions(page)).toHaveCount(2);

  // A file that the page can't read whole names the way out.
  await page.evaluate(() => {
    const whole = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      return this.name === 'a.csv' ? Promise.reject(new Error('no')) : whole.call(this);
    };
  });
  await choose(page, { 'a.csv': demoAs('nmos_c') });
  await start(page);
  await expect(line(page)).toContainText(
    'a.csv · too large for this browser when the app is opened from a file',
  );
  await expect(line(page)).toContainText(
    'Open the app from its website, or use Chrome, Edge or Firefox.',
  );
});

test('a table that arrives late becomes the active one only where nobody works on another', async ({
  page,
}) => {
  await answer(page, { 'b.csv': 'held', 'c.csv': 'held' });
  await page.goto('/');
  await loadDemo(page);
  await choose(page, { 'b.csv': demoAs('nmos_b') });
  await start(page);
  await expect(line(page)).toContainText('b.csv');
  await release(page);
  await expect(page.locator('[data-device]')).toContainText('nmos_b');

  await choose(page, { 'c.csv': demoAs('nmos_c') });
  await start(page);
  await expect(line(page)).toContainText('c.csv');
  await page.locator('.main').click({ position: { x: 4, y: 4 } });
  await release(page);
  await allRead(page);
  await expect(deviceOption(page, 'nmos_c')).toHaveCount(1);
  await expect(page.locator('[data-device]')).toContainText('nmos_b');
});

test('a comment below the data counts, and a line says where the table is another one', async ({
  page,
}) => {
  await page.goto('/');
  await choose(page, { 'a.csv': demoAs('nmos_a', 'tt', '\n# corner: ss\n# temp: 85\n') });
  await expect(importScreen(page).locator('input[data-cell="corner"]')).toHaveValue('tt');
  await confirmImport(page);
  await expect(conditionChip(page, 'ss@85')).toHaveCount(1);
  await expect(line(page).locator('li')).toHaveText(
    'a.csv · ss, 85 °C, from a comment below its data · the import screen showed tt, 27 °C',
  );

  await line(page).getByRole('button', { name: 'Close' }).click();

  // What the designer typed stands.
  await choose(page, { 'b.csv': demoAs('nmos_b', 'tt', '\n# corner: ss\n') });
  await importScreen(page).locator('input[data-cell="corner"]').fill('ff');
  await confirmImport(page);
  await expect(conditionChip(page, 'ff')).toHaveCount(1);
  await expect(line(page)).toHaveCount(0);

  // Among several files, the line counts them and opens the list.
  await choose(page, {
    'c.csv': demoAs('nmos_c', 'tt', '\n# corner: sf\n'),
    'd.csv': demoAs('nmos_d'),
  });
  await confirmImport(page);
  await expect(line(page)).toContainText('2 files are loaded. 1 differs from the import screen.');
  await line(page).getByRole('button', { name: '1 differs from the import screen.' }).click();
  await expect(line(page).locator('li')).toHaveText(
    'c.csv · sf, from a comment below its data · the import screen showed tt',
  );
});

test('a dimension that a second import adds reaches a table that is still read', async ({
  page,
}) => {
  await answer(page, { 'a.csv': 'held' });
  await page.goto('/');
  await choose(page, { 'a.csv': demoAs('nmos_a') });
  await start(page);
  await expect(line(page)).toContainText('a.csv');

  await choose(page, { 'b.csv': demoAs('nmos_b').replace(/^# corner:/m, '# vdd: 1.8\n# corner:') });
  await importScreen(page).locator('[data-offer="vdd"]').click();
  await start(page);
  await release(page);
  await allRead(page);
  await expect(deviceOptions(page)).toHaveCount(2);
  await openConditions(page);
  const vdd = page.locator('[data-import-screen="stored"] input[data-cell="vdd"]');
  await expect(vdd).toHaveCount(2);
  await expect(vdd.nth(0)).toHaveValue('');
  await expect(vdd.nth(1)).toHaveValue('1.8');
});

test('files that are chosen while the import screen is open join it with what it has', async ({
  page,
}) => {
  const withVdd = (device: string, vdd: number): string =>
    demoAs(device).replace(/^# corner:/m, `# vdd: ${vdd}\n# corner:`);
  await page.goto('/');
  await choose(page, { 'a.csv': withVdd('nmos_a', 1.8) });
  await importScreen(page).locator('[data-offer="vdd"]').click();
  await importScreen(page).locator('input[data-cell="corner"]').fill('ff');
  await choose(page, { 'b.csv': withVdd('nmos_b', 3.3) });
  const cells = (name: string) => importScreen(page).locator(`input[data-cell="${name}"]`);
  await expect(cells('device')).toHaveCount(2);
  await expect(cells('corner').nth(0)).toHaveValue('ff');
  await expect(cells('corner').nth(1)).toHaveValue('tt');
  await expect(cells('vdd').nth(0)).toHaveValue('1.8');
  await expect(cells('vdd').nth(1)).toHaveValue('3.3');
  await confirmImport(page);
  await expect(deviceOptions(page)).toHaveCount(2);
  await openConditions(page);
  const stored = page.locator('[data-import-screen="stored"]');
  await expect(stored.locator('input[data-cell="corner"]').nth(0)).toHaveValue('ff');
  await expect(stored.locator('input[data-cell="vdd"]').nth(1)).toHaveValue('3.3');
});

test('a sheet calculates while a file is read', async ({ page }) => {
  await answer(page, { 'b.csv': 'held' });
  await page.goto('/');
  await loadDemo(page);
  await choose(page, { 'b.csv': demoAs('nmos_b') });
  await start(page);
  await expect(line(page)).toContainText('b.csv');
  await addSheet(page);
  const panel = page.locator('.grid .panel').last();
  await expect(panel.locator('[data-feasibility]')).toHaveAttribute('data-verdict', /./);
  await expect(panel.locator('[data-feasibility]')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.load')).toHaveAttribute('aria-busy', 'true');
  // The file has a worker of its own, so neither waits for the other.
  const isShared = await page.evaluate(() => {
    const { workers } = window as unknown as { workers: { sheet: Worker; file: Worker } };
    return workers.sheet === workers.file;
  });
  expect(isShared).toBe(false);
  await release(page);
  await allRead(page);
  await showView(page, 'viewer');
  await expect(deviceOption(page, 'nmos_b')).toHaveCount(1);
});
