// The table error beside a number (docs/ui.md, "The table error"): where a mark stands and what it
// says, the reason it opens, that no mark of an earlier result stays, a margin inside its own
// error, a calculation that fails, and the sizer.
//
// The table has few bias steps, so that its numbers are off by more than 1 %. The common-gate stage
// is one transistor on it, and its drain and its source are both between two steps.

import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { addSheet, confirmImport, copyResults, pickSheet, sheetTab } from './helpers';

const FEW_STEPS = readFileSync('e2e/fixtures/demo-few-steps.mostab.csv', 'utf8');

/** The table with few bias steps, once for each corner. The corners have the same numbers. */
async function loadFewSteps(page: Page, corners: readonly string[] = ['tt']) {
  await page.locator('.load input[type=file]').setInputFiles(
    corners.map((c) => ({
      name: `demo-few-steps-${c}.mostab.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(FEW_STEPS.replace('# corner: tt', `# corner: ${c}`)),
    })),
  );
  await confirmImport(page);
}

async function open(page: Page, title: string, corners?: readonly string[]) {
  await page.goto('/');
  await loadFewSteps(page, corners);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, title);
  return sp;
}

/** The errors of every number on the panel are known. */
async function errorsReady(sp: Locator) {
  await expect(sp.locator('[data-feasibility]')).toBeVisible();
  await expect(sp.locator('[data-check] [data-table-error]').first()).toBeVisible();
  await expect(sp.locator('[data-table-error-state]')).toHaveCount(0);
}

const field = (sp: Locator, name: string) =>
  sp.locator(`[data-param="${name}"] input:not([type="range"])`);
async function setField(sp: Locator, name: string, value: string) {
  await field(sp, name).fill(value);
  await field(sp, name).press('Tab');
}

test('table error: the text of a mark, on each side of 100 % and in dB', async ({ page }) => {
  await page.goto('/');
  const texts = await page.evaluate(async () => {
    const m = await import('/src/errortext.ts');
    const of = (value: number, error: number, unit?: string, display?: string) =>
      m.errorText(value, { error }, { unit, display });
    const within = (margin: number, limit: number, error: number) =>
      m.withinTexts({ margin, limit, error: { error }, unit: 'V' });
    return {
      half: of(1.997e-15, 0.51 * 1.997e-15, 'F'),
      whole: of(-2e-18, 2e-18, 'F'),
      over: of(1.997e-15, 1.1e-14, 'F'),
      justOver: of(1.2e14, 1.01 * 1.2e14, 'rad/s'),
      noUnit: of(0.0002925, 0.0016),
      zero: of(0, 1.24e-3, 'V'),
      small: of(9.7, 0.107, 'V'),
      gain: of(10, 0.12, 'V/V', 'dB'),
      db: of(5.983, 0.0214, 'dB'),
      plain: within(0.4, 100, 1.1),
      close: within(1.6, 100, 1.7),
      negative: within(-0.3, 100, 0.4),
      noLimit: within(1.2e-3, 0, 4e-3),
      reason: m.reasonHtml({
        what: 'cgd',
        value: 1.997e-15,
        error: { error: 1.1e-14, most: { axis: 'l', by: 'near' } },
        unit: 'F',
        reads: [{ device: 'in', axis: 'l', at: 3.5e-7, points: [2.5e-7, 5e-7] }],
        gaps: [{ why: 'two-points', axis: 'vsb', table: 'nmos', devices: ['in'] }],
      }),
      named: m.sourceLines({ axis: 'l', by: 'near' }, [], {
        device: 'in',
        axis: 'l',
        at: 3.5e-7,
        points: [2.5e-7, 5e-7],
      })[0],
      gaps: [['in'], ['in', 'tail'], ['givens', 'in']].map((devices) =>
        m.gapText({ why: 'first-step', axis: 'vsb', table: 'nmos', devices, step: 0.3 }),
      ),
    };
  });
  expect(texts).toEqual({
    half: '51\u00a0%',
    whole: '100\u00a0%',
    over: '11\u00a0fF',
    justOver: '120\u00a0Trad/s',
    noUnit: '0.0016',
    zero: '1.2\u00a0mV',
    small: '1.1\u00a0%',
    gain: '0.1\u00a0dB',
    db: '0.02\u00a0dB',
    plain: { margin: '+0.4\u00a0%', error: '1.1\u00a0%' },
    // A margin is written in whole percent, and here +2 % would read as the larger of the two.
    close: { margin: '+1.6\u00a0%', error: '1.7\u00a0%' },
    negative: { margin: '−0.3\u00a0%', error: '0.4\u00a0%' },
    noLimit: { margin: '1.2\u00a0mV', error: '4\u00a0mV' },
    reason: [
      'The estimated table error of cgd is 11\u00a0fF, which is larger than the value.',
      'Most of it comes from reading the length between table points.',
      'Add a length of 350\u00a0nm to the table.',
      'The table error leaves out V<sub>SB</sub>, because the nmos table has 2 points in V<sub>SB</sub>.',
    ],
    named:
      'Most of it comes from transistor in, whose length of 350\u00a0nm is between table points at 250\u00a0nm and 500\u00a0nm.',
    gaps: [
      'The table error leaves out V_SB of transistor in, because its V_SB is below the first table step of 300\u00a0mV.',
      'The table error leaves out V_SB of transistors in and tail, because their V_SB is below the first table step of 300\u00a0mV.',
      'The table error leaves out V_SB of this sheet’s device and transistor in, because their V_SB is below the first table step of 300\u00a0mV.',
    ],
  });
});

test('table error: a mark follows its value, and opens its reason under the row', async ({
  page,
}) => {
  const sp = await open(page, 'Common gate');
  await errorsReady(sp);

  // After the value and before the limit, in the check row. The line under the title has no mark,
  // because the error is smaller than the margin.
  const row = sp.locator('[data-check="gain-spec"]');
  await expect(row).toContainText(/dB ±\u00a00\.\d+\u00a0dB \/ 20\u00a0dB/);
  await expect(sp.locator('[data-missed]')).toContainText(/kΩ \/ 2\u00a0kΩ −\d+\u00a0%/);
  await expect(sp.locator('[data-verdict-reason]')).not.toContainText('±');
  // The sheet's own device holds its width, so its gate-source voltage carries the error.
  await expect(sp.locator('[data-sized]')).toHaveText(
    /^W [\d.]+\u00a0µm · VGS [\d.]+\u00a0mV ±\u00a0[\d.]+\u00a0% · ID 20\u00a0µA$/,
  );
  // The limits are typed, so none has an error.
  await expect(sp.getByRole('button', { name: /^table error of the limit/ })).toHaveCount(0);

  const mark = row.getByRole('button', { name: /^table error of gain, ±/ });
  await expect(mark).toHaveAttribute('aria-expanded', 'false');
  await mark.click();
  await expect(mark).toHaveAttribute('aria-expanded', 'true');
  const reason = sp.locator('[data-table-error-reason]');
  await expect(reason).toHaveCount(1);
  await expect(sp.locator('[data-check="gain-spec"] ~ [data-error-row="gain-spec"]')).toBeVisible();
  await expect(reason).toContainText('The estimated table error of the gain is 0.');
  await expect(reason).toContainText('this sheet’s device, whose V');
  await expect(reason).toContainText(/Add a V(DS|SB) step between .+ and .+ to the table\./);
  await expect(reason).toContainText('The estimate keeps every width, leaves out a stored point');
  await expect(reason).toContainText('The real error can be smaller or larger.');
  await mark.click();
  await expect(reason).toHaveCount(0);

  // The values and the operating point of the device carry it too, and so does the copied text.
  await sheetTab(sp, 'details');
  await sp.locator('[data-values] > summary').click();
  // The reason of an operating-point value is under its row, before the values that follow.
  const point = sp.locator('[data-op-point=""]');
  await point.locator('summary').click();
  await point.getByRole('button', { name: /^table error of gm, / }).click();
  const [value, why, last] = await Promise.all(
    ['[aria-expanded="true"]', '[data-table-error-reason]', '.sopv:last-of-type'].map(
      async (s) => (await point.locator(s).last().boundingBox())!,
    ),
  );
  expect(why.y).toBeGreaterThan(value.y);
  expect(why.y).toBeLessThan(last.y);
  await expect(sp.getByRole('button', { name: /^table error of Rin, / })).toBeVisible();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await copyResults(sp);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^Rin\t[\d.]+k ± [\d.]+ % table error$/m);
  expect(copied).not.toContain('not calculated');
});

test('table error: a changed input takes every mark away at once', async ({ page }) => {
  const sp = await open(page, 'Common gate');
  await errorsReady(sp);
  await sp.locator('[data-check="gain-spec"] [data-table-error]').click();
  await expect(sp.locator('[data-table-error-reason]')).toHaveCount(1);

  // Read the panel before any worker can have answered: an answer is a task of its own, and only
  // microtasks run between the change and this look.
  const after = await field(sp, 'R_load').evaluate(async (el: HTMLInputElement) => {
    const panel = el.closest('.panel')!;
    el.value = '60k';
    el.dispatchEvent(new Event('change', { bubbles: true }));
    for (let i = 0; i < 50; i++) await Promise.resolve();
    const count = (s: string) => panel.querySelectorAll(s).length;
    return {
      marks: count('[data-table-error]'),
      reasons: count('[data-table-error-reason]'),
      calculating: count('[data-table-error-state="calculating"]') > 0,
    };
  });
  expect(after).toEqual({ marks: 0, reasons: 0, calculating: true });

  await errorsReady(sp);
  await expect(sp.locator('[data-table-error-reason]')).toHaveCount(0);
});

test('table error: a slider dragged and brought back gets its marks again', async ({ page }) => {
  const sp = await open(page, 'Common gate');
  await errorsReady(sp);
  const slider = sp.locator('[data-param="gm_id"] input[type="range"]');
  const start = await slider.inputValue();
  // The thumb is as wide as the track is high, and its centre moves over what is left of the track.
  const box = (await slider.boundingBox())!;
  const [min, max] = await slider.evaluate((el: HTMLInputElement) => [+el.min, +el.max]);
  const x = box.x + box.height / 2 + ((+start - min) / (max - min)) * (box.width - box.height);
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 10, y);
  await expect(slider).not.toHaveValue(start);
  // The result follows the drag, and the errors wait for its end.
  await expect(sp.locator('[data-table-error-state="calculating"]').first()).toBeVisible();
  await page.mouse.move(x, y);
  await page.mouse.up();
  await errorsReady(sp);
});

test('table error: a margin inside its own error reads as a near miss, with the same verdict', async ({
  page,
}) => {
  const sp = await open(page, 'Common gate');
  await setField(sp, 'Rin_target', '10k');
  await setField(sp, 'Av_target', '19.2');
  await errorsReady(sp);
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');
  const row = sp.locator('[data-check="gain-spec"]');
  await expect(row).toContainText('!');
  await expect(row).not.toContainText('✓');
  await expect(row.locator('[data-table-error="within"]')).toHaveCount(1);
  await expect(sp.locator('[data-within-error="gain-spec"]')).toHaveText(
    /^margin \+[\d.]+\u00a0% is within its table error of [\d.]+\u00a0%$/,
  );
  await row.locator('[data-table-error]').click();
  await expect(sp.locator('[data-table-error-reason]')).toContainText(
    /The margin is \+[\d.]+\u00a0%, and its table error is [\d.]+\u00a0%\./,
  );

  // A check that fails keeps its cross.
  await setField(sp, 'Av_target', '19.4');
  await errorsReady(sp);
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(row).toContainText('✗');
  await expect(row.locator('[data-table-error="within"]')).toHaveCount(1);
});

test('table error: a margin has the same digits in the row, the line under the title and the corner table', async ({
  page,
}) => {
  const sp = await open(page, 'Common gate', ['tt', 'ss']);
  await setField(sp, 'gm_id', '14');
  await setField(sp, 'Rin_target', '10k');
  await setField(sp, 'Av_target', '21.79');
  await sp.getByRole('button', { name: /^all conditions/ }).click();
  await errorsReady(sp);

  // The row says the margin once, with the corner where it is smallest.
  const sub = sp.locator('[data-check-sub="gain-spec"]');
  const text = /worst \+([\d.]+)\u00a0% at (?:tt|ss), within its table error of ([\d.]+)\u00a0%$/;
  await expect(sub).toHaveText(text);
  const [, margin, error] = (await sub.innerText()).match(text)!;
  expect(+margin).toBeLessThan(+error);
  // In whole percent the margin would read as the larger of the two.
  expect(Math.round(+margin)).toBeGreaterThan(+error);

  const within = `within its table error of ${error}\u00a0%`;
  await expect(sp.locator('[data-tightest]')).toContainText(
    new RegExp(`tightest gain \\+${margin}\\u00a0% ±\\u00a0${error}\\u00a0% at (tt|ss)`),
  );
  // The same corner in the corner table.
  const corner = (await sub.innerText()).match(/ at (tt|ss),/)![1];
  await expect(sp.locator(`[data-corner-row^="${corner}"]`)).toContainText(
    `gain +${margin}\u00a0%, ${within}`,
  );
});

test('table error: node voltages and delivered currents say that they have none', async ({
  page,
}) => {
  const sp = await open(page, 'Common gate');
  await errorsReady(sp);
  const delivered = sp.locator('[data-delivered]');
  await expect(delivered).toContainText('· table error not calculated');
  await delivered.getByText('why', { exact: true }).click();
  await expect(delivered).toContainText('The estimate does not cover these currents.');

  await sheetTab(sp, 'details');
  const nodes = sp.locator('[data-wires]');
  await expect(nodes.locator('> summary')).toHaveText('node voltages · table error not calculated');
  await nodes.locator('> summary').click();
  await nodes.getByText('why', { exact: true }).click();
  await expect(nodes).toContainText('The estimate does not cover node voltages.');
});

test('table error: a value of an operating point keeps its column when the marks arrive', async ({
  page,
}) => {
  // Hold back each job that estimates the errors, until the test lets it go.
  await page.addInitScript(() => {
    const held: (() => void)[] = [];
    Object.assign(window, { letGo: () => held.splice(0).forEach((f) => f()) });
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, m: { job?: { kind: string } }) {
      if (m.job?.kind === 'errors') held.push(() => post.call(this, m));
      else post.call(this, m);
    };
  });
  const sp = await open(page, 'Common gate');
  await expect(sp.locator('[data-table-error-state="calculating"]').first()).toBeVisible();
  await sheetTab(sp, 'details');
  const point = sp.locator('[data-op-point=""]');
  await point.locator('summary').click();
  const columns = () =>
    point.locator('.sopv').evaluateAll((vs) => vs.map((v) => (v as HTMLElement).offsetLeft));
  const before = await columns();
  expect(before.length).toBeGreaterThan(10);
  await page.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
  await expect(point.locator('[data-table-error]').first()).toBeVisible();
  expect(await columns()).toEqual(before);
});

test('table error: a calculation that fails says so, and the result stays', async ({ page }) => {
  // Take the sheet out of every job that estimates the errors, so that the job fails.
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, m: { job?: { kind: string } }) {
      const broken = m.job?.kind === 'errors' ? { ...m, job: { ...m.job, doc: null } } : m;
      post.call(this, broken);
    };
  });
  const sp = await open(page, 'Common gate');
  await expect(sp.locator('[data-table-error-state="failed"]').first()).toContainText(
    'table error not calculated',
  );
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sp.locator('[data-check="gain-spec"]')).toContainText('dB');
  await expect(sp.locator('[data-table-error]')).toHaveCount(0);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await copyResults(sp);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    '# table error not calculated',
  );
});

test('table error: the ends of an operating range carry their own', async ({ page }) => {
  const sp = await open(page, 'Differential pair + tail');
  // A CMRR target that the ends miss, so that each end shows its CMRR, with its table error.
  const target = sp.locator('.svar[data-param="CMRR_target"] .num');
  await target.fill('80');
  await target.press('Enter');
  await errorsReady(sp);
  const chips = sp.locator('[data-range-end]');
  await expect(chips.first()).toBeVisible();
  const marks = chips.locator('[data-table-error]');
  await expect(marks.first()).toBeVisible();
  await marks.first().click();
  await expect(sp.locator('[data-table-error-reason]')).toHaveCount(1);
});

test('table error: the sizer marks what it works out, and not what is typed', async ({ page }) => {
  await page.goto('/');
  await loadFewSteps(page);
  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  const bias = sizer.locator('.bax input');
  for (const [i, v] of ['0.5', '0.2'].entries()) {
    await bias.nth(i).fill(v);
    await bias.nth(i).press('Tab');
  }
  await sizer.locator('[data-bind="gm_id"] input').fill('15');
  await sizer.locator('[data-bind="id"] input').fill('20u');

  const width = sizer.locator('[data-bind="W"]');
  const mark = width.getByRole('button', { name: /^table error of W, ±/ });
  await expect(mark).toBeVisible();
  for (const typed of ['gm_id', 'id'])
    await expect(sizer.locator(`[data-bind="${typed}"] [data-table-error]`)).toHaveCount(0);

  await mark.click();
  const reason = sizer.locator('[data-table-error-reason]');
  await expect(reason).toHaveCount(1);
  await expect(reason).toContainText('The estimated table error of W is ');
  await expect(reason).toContainText(/Most of it comes from reading V(DS|SB) at \d+\u00a0mV, /);
  await expect(reason).toContainText('The estimate keeps the two values you set, leaves out');

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await sizer.getByRole('button', { name: 'Copy sizing' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^W\t[\d.]+[nu]m ± [\d.]+ % table error$/m,
  );

  // At a step of the table there is nothing between two points, so no mark and no reason is left.
  await bias.nth(0).fill('0.6');
  await bias.nth(0).press('Tab');
  await bias.nth(1).fill('0');
  await bias.nth(1).press('Tab');
  await expect(sizer.locator('[data-table-error]')).toHaveCount(0);
  await expect(reason).toHaveCount(0);
});
