// The Sensitivity tab: one row for each choice, with its feasible range between the names of its two
// limits, and the change of each requirement for 1 % more and for 1 % less, or at the next lengths of the table.
// The numbers are the synthetic device's, so these tests read what stands where, and compare a range with
// the verdict at its two ends.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { requirement, typeValue, valueField } from './circuit';
import {
  addSheet,
  confirmImport,
  libraryFile,
  loadDemoPair,
  LONG_WAIT,
  open,
  openList,
  sheetTab,
} from './helpers';

const row = (sp: Locator, name: string) => sp.locator(`[data-choices] tr[data-choice="${name}"]`);
const range = (sp: Locator, name: string) => sp.locator(`[data-choices] [data-range="${name}"]`);
const find = (sp: Locator) => sp.locator('[data-find-ranges]');
/** What a choice does on each side: the steps, and the two changes of a requirement. */
const steps = (sp: Locator, name: string) => row(sp, name).locator('[data-steps] [data-side]');
const sides = (sp: Locator, name: string, check: string) =>
  row(sp, name).locator(`[data-change="${check}"] [data-side]`);
/** The names of the choices, in the order of their rows. */
const order = (sp: Locator) =>
  sp
    .locator('[data-choices] tr[data-choice]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-choice')));

async function type(field: Locator, text: string) {
  await field.fill(text);
  await field.press('Enter');
}

type Typed = (readonly [name: string, text: string])[];

/** The range of the gm/ID of the input pair, up to a gm/ID that the design can't have. The two ends of a
 *  range have their fields while the tool looks for the value. */
const WIDE: Typed = [
  ['gm/ID of in', 'find'],
  ['Highest gm/ID of in', '30'],
  ['gm/ID of in', '16'],
];

/** Gives the gm/ID of the input pair a range that ends at its value. */
async function typeAtEnd(sp: Locator) {
  await sheetTab(sp, 'design');
  await typeValue(sp, 'gm/ID of in', 'find');
  await typeValue(sp, 'Highest gm/ID of in', '16');
  await expect(valueField(sp, 'gm/ID of in')).toHaveValue('find');
  await typeValue(sp, 'gm/ID of in', '16');
  await sheetTab(sp, 'sensitivity');
}

/** The Sensitivity tab of the 5T OTA with these values, with the change of each requirement. */
async function ota(page: Page, values: Typed = []) {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = page.locator('.grid .panel').last();
  await typeValue(sp, 'offset', '30m');
  for (const [name, text] of values) await typeValue(sp, name, text);
  await sheetTab(sp, 'sensitivity');
  await expect(sides(sp, 'I_tail', 'gbw-spec')).toHaveText(['+0.99', '\u22120.99']);
  return sp;
}

test('the choices are ranked by how far they move a requirement, and a click on a head ranks by it', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const sp = await ota(page);

  // The changes are there when the tab opens. No range is calculated before it is asked for.
  await expect(sp.locator('[data-choices] tr[data-choice]')).toHaveCount(7);
  await expect(sp.locator('[data-choices] [data-range]')).toHaveText(['', '', '', '', '', '', '']);
  await expect(sp.locator('[data-feasible-bar="open"]')).toHaveCount(7);

  // Each column is read where its requirement is worst, and the head says where under the pointer.
  const titles = await sp
    .locator('th[data-column] button')
    .evaluateAll((heads) => heads.map((h) => h.getAttribute('title')));
  expect(titles[0]).toMatch(/^input headroom · CM_dc\s=\s1\.35\sV$/);
  expect(titles).toHaveLength(7);
  for (const title of titles) expect(title).toMatch(/ · (the design point|CM_dc\s=\s[\d.]+\sV)$/);

  // The lengths have rows of their own below the others, and each group is ranked by itself, by the larger
  // of the two changes. The offset moves most with the gm/ID of the input pair, and that change has its
  // sign. The current of the tail sets no gain, so its changes read zero.
  const size = (text: string) =>
    Math.max(...text.split(/\s+/).map((x) => Math.abs(Number(x.replace('\u2212', '-')))));
  for (const id of ['gain-spec', 'offset-spec']) {
    const head = sp.locator(`th[data-column="${id}"] button`);
    await head.click();
    await expect(head).toHaveAttribute('aria-pressed', 'true');
    for (const group of ['step', 'length']) {
      const changes = sp.locator(`[data-group="${group}"] [data-change="${id}"]`);
      const sizes = (await changes.allInnerTexts()).map(size);
      expect(sizes.length).toBeGreaterThan(2);
      expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
      await expect(changes.first()).toHaveText(/^[+\u2212]/);
    }
  }
  await expect(sides(sp, 'I_tail', 'gain-spec')).toHaveText(['0.00', '0.00']);
  expect((await order(sp))[0]).toBe('in.gm_id');
  expect(errors).toEqual([]);
});

test('a length goes to the next one of the table on each side, and the longest one has one side', async ({
  page,
}) => {
  const sp = await ota(page);
  const lengths = sp.locator('[data-choices] [data-group="length"]');
  await expect(lengths.locator('[data-choice]')).toHaveCount(3);
  await expect(lengths.locator('tr').first()).toContainText(
    /If L goes to the next length in the table\s+each result changes by, in\s%/,
  );
  await expect(steps(sp, 'L_in')).toHaveText(['2\u00a0µm', '500\u00a0nm']);
  const change = /^[+\u2212]\d+\.\d$/;
  await expect(sides(sp, 'L_in', 'gain-spec')).toHaveText([change, change]);
  await expect(steps(sp, 'I_tail')).toHaveText(['+1\u00a0%', '\u22121\u00a0%']);

  // A length between two stored ones goes to the stored one on each side.
  await type(row(sp, 'L_in').locator('.num'), '600n');
  await expect(steps(sp, 'L_in')).toHaveText(['1\u00a0µm', '500\u00a0nm']);
  // The longest one has only the change for a shorter one. The words of the other side stand over its empty cells.
  await type(row(sp, 'L_in').locator('.num'), '2u');
  await expect(steps(sp, 'L_in')).toHaveText(['longest in the table', '1\u00a0µm']);
  await expect(sides(sp, 'L_in', 'gain-spec')).toHaveText(['', change]);
  await expect(row(sp, 'L_in').locator('[data-change] details')).toHaveCount(0);

  // The same at the end of a range that the designer typed.
  await typeAtEnd(sp);
  await expect(steps(sp, 'in.gm_id')).toHaveText(['end of your range', '\u22121\u00a0%']);
  await expect(sides(sp, 'in.gm_id', 'gain-spec')).toHaveText(['', /^[+\u2212]\d\.\d\d$/]);

  // The list of all results has the same two groups.
  await sp.locator('[data-all-results] > summary').click();
  const heads = sp.locator('[data-decisions-view] thead tr');
  await expect(heads.first().locator('th b')).toHaveText([
    'If this value rises or falls 1\u00a0%',
    'If L goes to the next length in the table',
  ]);
  await expect(heads.last()).toContainText('longest in the table');
});

test('a feasible range stands between the requirements that set it, and the design passes at its ends', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // The typed range of the choice goes beyond the largest gm/ID that the design can have.
  const sp = await ota(page, WIDE);

  // A click on one hatched bar finds the range of that choice only.
  const gmId = row(sp, 'in.gm_id');
  await gmId.locator('[data-feasible-bar] button').click();
  await expect(range(sp, 'in.gm_id')).toHaveText(/^[\d.]+ to [\d.]+◐\sfrom [\d.]+$/);
  await expect(range(sp, 'I_tail')).toBeEmpty();
  await expect(find(sp)).toHaveText('Find how far each can go');
  await expect(gmId.locator('[data-limit="low"]')).toHaveText('offset');
  await expect(gmId.locator('[data-limit="high"]')).toHaveText('saturation of in');
  // A limit gives the requirement and the place where it fails first.
  await expect(gmId.locator('[data-limit="low"] button')).toHaveAttribute(
    'title',
    /^vos_max \u2264 30\u00a0mV · CM_dc\s=\s1\.35\sV$/,
  );

  // A click on a limit opens the requirement in the Design tab, and the range is still there after.
  await gmId.locator('[data-limit="low"] button').click();
  await expect(sp.locator('[data-sheet-tab="design"]')).toHaveAttribute('aria-selected', 'true');
  await expect(requirement(sp, 'offset')).toBeInViewport();
  await sheetTab(sp, 'sensitivity');

  // Just beyond each end, a requirement misses at a corner of the operating range, by less than the error
  // of the table. At the end, the design passes.
  const [low, high] = (await range(sp, 'in.gm_id').innerText()).match(/[\d.]+/g)!.map(Number);
  const field = gmId.locator('.num');
  const corners = sp.locator('[data-compliance]');
  const verdict = sp.locator('[data-feasibility]');
  for (const [end, beyond] of [
    [low, low - 0.02],
    [high, high + 0.02],
  ]) {
    await type(field, beyond.toFixed(4));
    await expect(corners).toHaveText('complies at 2 of 3 corners');
    await expect(verdict).toHaveAttribute('data-verdict', 'borderline');
    await type(field, String(end));
    await expect(corners).toHaveText('complies at 3 of 3 corners');
    await expect(verdict).toHaveAttribute('data-verdict', 'compliant');
  }
  expect(errors).toEqual([]);
});

test('the range of a length ends at a length of the table, with a hatched piece up to the next one', async ({
  page,
}) => {
  const sp = await ota(page, [['gain', '28.3']]);
  const load = row(sp, 'L_ld');
  await load.locator('[data-feasible-bar] button').click();
  await expect(range(sp, 'L_ld')).toHaveText('500\u00a0nm to 2\u00a0µm');
  await expect(load.locator('[data-limit="low"] button')).toHaveAttribute(
    'title',
    /^vos_max \u2264 30\u00a0mV · fails at 180\u00a0nm · /,
  );
  const spans = load.locator('[data-feasible-bar] [data-span]');
  await expect(spans).toHaveCount(2);
  await expect(spans.first()).toHaveAttribute('data-span', 'open');
  await expect(spans.last()).toHaveAttribute('data-span', 'allowed');
});

test('beyond a limit the colour fades as far as the table error reaches, and a borderline length has a spot', async ({
  page,
}) => {
  // The length of the load lies between two stored ones, so the gain has a table error of some percent.
  const path = 'stages/cs-amp-current-source-load';
  const sheet = await open(
    page,
    libraryFile(path, 'Stage', () => {}),
  );
  const { panel } = sheet;
  await sheet.type('L of load', '300n');
  await sheet.type('gain', '25.34');
  await sheet.type('L of in', '1u');
  await sheet.type('gm/ID of in', '12');
  await sheet.type('gm/ID of load', '8');
  const badge = panel.locator('[data-feasibility]');
  await expect(badge).toHaveText('✓ compliant');
  await sheetTab(panel, 'sensitivity');
  await find(panel).click();
  await expect(find(panel)).toHaveCount(0, { timeout: LONG_WAIT });

  const mark = (name: string) => row(panel, name).locator('[data-near-range]');
  const length = row(panel, 'L');
  await expect(mark('L')).toHaveText('◐\u00a0500\u00a0nm');
  await expect(length.locator('[data-near-spot]')).toHaveCount(1);
  await expect(length.locator('[data-near-fade]')).toHaveCount(0);

  const gmId = row(panel, 'gm_id');
  await expect(gmId.locator('[data-near-fade]')).toHaveCount(1);
  await expect(mark('gm_id')).toHaveText(/^◐\u00a0from [\d.]+$/);
  const from = Number((await mark('gm_id').innerText()).match(/[\d.]+$/)![0]);
  const lowest = Number((await range(panel, 'gm_id').innerText()).split(' ')[0]);
  expect(from).toBeLessThan(lowest);

  // The verdict of the design changes where the mark says it, and the diamond is amber with it.
  const field = gmId.getByRole('textbox');
  await type(field, String(lowest - 0.01));
  await expect(badge).toHaveText('◐ borderline');
  await expect(gmId.locator('[data-feasible-bar] .near')).toHaveCount(1);
  await type(field, String(from));
  await expect(badge).toHaveText('◐ borderline');
  await type(field, String(from - 0.2));
  await expect(badge).toHaveText('✗ non-compliant');
  await expect(gmId.locator('[data-feasible-bar] .near')).toHaveCount(0);
});

test('where the design fails, the choices that repair it come first', async ({ page }) => {
  // More bandwidth than any gm/ID of the input pair can give, because a wide pair loads the output.
  const sp = await ota(page, [...WIDE, ['GBW', '23M']]);
  await find(sp).click();
  await expect(find(sp)).toHaveText('Stop');
  await expect(sp.locator('[data-sheet-tab="sensitivity"]')).toHaveText('Sensitivity · running');
  // When every range is known, there is nothing left to find.
  await expect(find(sp)).toHaveCount(0);
  await expect(sp.locator('[data-sheet-tab="sensitivity"]')).toHaveText('Sensitivity');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');

  expect((await order(sp))[0]).toBe('I_tail');
  // Only more tail current repairs it. No requirement sets the upper end, so the end of its range does.
  await expect(range(sp, 'I_tail')).toHaveText(/^[\d.]+ to 200\u00a0µA$/);
  await expect(row(sp, 'I_tail').locator('[data-limit="low"]')).toHaveText('GBW');
  const end = row(sp, 'I_tail').locator('[data-limit="high"]');
  await expect(end).toHaveText('end of your range');
  await expect(row(sp, 'I_tail').locator('[data-feasible-bar] .end.hi')).toHaveAttribute(
    'title',
    'end of your range',
  );

  await expect(range(sp, 'in.gm_id')).toHaveText('none found');

  // No length of the tail repairs it, and one requirement fails at every one that was tried.
  await expect(range(sp, 'L_tail')).toHaveText('none found');
  await expect(range(sp, 'L_tail')).toHaveAttribute('title', 'fails at every value tried');
  await expect(row(sp, 'L_tail').locator('[data-limit]')).toHaveText(['GBW']);

  // The end of the range is a click away. The row of the block that has the current opens for it.
  await end.locator('button').click();
  const highest = valueField(sp, 'Highest Iref of bias');
  await expect(highest).toBeFocused();
  await expect(highest).toHaveValue('200 µ');
  await highest.fill('');
  await highest.press('Enter');
  await expect(valueField(sp, 'Lowest Iref of bias')).toHaveValue('2 µ');
  await sheetTab(sp, 'sensitivity');
  // No table limits a current, so it needs both ends.
  await expect(range(sp, 'I_tail')).toHaveText('no range given');
  await expect(end).toHaveCount(0);
});

test('a choice whose two limits cross shows both, and stands before those with no limit', async ({
  page,
}) => {
  // More gain than the gm/ID of the input pair can give before that pair leaves saturation at the highest
  // input.
  const sp = await ota(page, [...WIDE, ['Highest V(vinp)', '1.4'], ['gain', '35.3']]);
  await find(sp).click();
  await expect(find(sp)).toHaveCount(0);
  expect((await order(sp))[0]).toBe('in.gm_id');

  // Two limits that cross show both. Neither text says that no value exists.
  await expect(range(sp, 'in.gm_id')).toHaveText(
    /^none found\s·\s\u2264\s[\d.]+,\s\u2265\s[\d.]+◐\s[\d.]+ to [\d.]+$/,
  );
  const [most, least] = (await range(sp, 'in.gm_id').innerText()).match(/[\d.]+/g)!.map(Number);
  expect(most).toBeLessThan(least);
  await expect(row(sp, 'in.gm_id').locator('[data-limit="low"]')).toHaveText('saturation of in');
  await expect(row(sp, 'in.gm_id').locator('[data-limit="high"]')).toHaveText('gain');
});

test('a changed value clears every range, and Stop keeps those that were found', async ({
  page,
}) => {
  const sp = await ota(page);
  await find(sp).click();
  const found = sp.locator('[data-choices] [data-range]:not(:empty)');
  await expect(found).not.toHaveCount(0);
  await find(sp).click();
  await expect(find(sp)).toHaveText('Find how far each can go');
  const kept = await found.count();
  expect(kept).toBeLessThan(7);
  await expect(sp.locator('[data-sheet-tab="sensitivity"]')).toHaveText('Sensitivity');

  // The field of the row is the choice itself, so the design follows it.
  await type(row(sp, 'I_tail').locator('.num'), '30u');
  await expect(found).toHaveCount(0);
  await expect(find(sp)).toHaveText('Find how far each can go');
  await expect(sp.locator('[data-choices] tbody.outdated')).toHaveCount(0);
  await sheetTab(sp, 'design');
  await expect(valueField(sp, 'Iref of bias')).toHaveValue('30 µ');
});

const change = (sp: Locator, name: string, check: string, side: 'more' | 'less' = 'more') =>
  row(sp, name).locator(`[data-change="${check}"] [data-side="${side}"]`).getByRole('button');
const percent = (text: string) => Number(text.replace('\u2212', '-').match(/[+-]?[\d.]+/)![0]);

test('a press on a change opens the parts that move the result, and they add up to it', async ({
  page,
}) => {
  const sp = await ota(page);
  const list = openList(page);
  const ofGmId = change(sp, 'in.gm_id', 'gain-spec');
  await ofGmId.click();
  await expect(ofGmId).toHaveAttribute('aria-expanded', 'true');
  const head = list.locator('.head');
  // The head has the side, and the end of the operating range where the gain is worst.
  await expect(head).toHaveText(
    /^gain gm\/ID of in, 1\s% higher, at CM_dc\s=\s1\.35\sV\s*[+\u2212]\d\.\d\d\s%$/,
  );
  await expect(list.locator('thead')).toHaveText(/changes by\s*moves the gain by$/);
  await expect(list.locator('.eqn').first()).toHaveAttribute('data-typed', /^gm_pair == /);
  // One cause stands behind the name of its part.
  await expect(list.locator('tbody th', { hasText: 'gm of in, inr' })).toHaveText(
    /^gm of in, inr mostly from their own gm\/ID$/,
  );

  // The number of the table is in the head, and the parts add up to it. The indented rows divide a part.
  const pressed = percent(await head.locator('.number').innerText());
  expect(Math.abs(pressed - percent(await ofGmId.innerText()))).toBeLessThan(0.005);
  const parts = list.locator('.parts tbody tr:not(.under) td:last-child');
  const moves = (await parts.allInnerTexts()).map(percent);
  expect(moves.length).toBeGreaterThan(1);
  expect(Math.abs(moves.reduce((sum, x) => sum + x, 0) - pressed)).toBeLessThan(
    0.005 * (moves.length + 1),
  );

  // A screen reader hears the side of a number.
  await expect(ofGmId).toHaveAccessibleName(
    /^gain [+\u2212]\d\.\d\d\s% for 1\s% more of gm\/ID of in$/,
  );

  // The keyboard goes along the line and between the lines, and opens and closes a list.
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(ofGmId).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const beside = change(sp, 'in.gm_id', 'gbw-spec');
  await expect(beside).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(change(sp, 'in.gm_id', 'gbw-spec', 'less')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(head).toHaveText(/^GBW gm\/ID of in, 1\s% lower, .+\s*\u2212\d\.\d\d\s%$/);
  await expect(list.locator('.parts')).toBeVisible();

  // A length has the two lengths.
  await change(sp, 'L_ld', 'gain-spec', 'less').click();
  await expect(list).toHaveCount(1);
  await expect(head).toHaveText(/^gain L of ld, 700\snm to 500\snm, .+\s*[+\u2212][\d.]+\s%$/);

  // Each result of the sheet has the list too.
  await sp.locator('[data-all-results] > summary').click();
  await sp.locator('[data-decisions-view] tbody td button').first().click();
  await expect(list.locator('.parts')).toBeVisible();

  // An edit makes the changes outdated, and the list closes.
  await change(sp, 'in.gm_id', 'gain-spec').click();
  await expect(list.locator('.parts')).toBeVisible();
  await row(sp, 'I_tail').locator('.num').focus();
  await expect(list).toHaveCount(1);
  await type(row(sp, 'I_tail').locator('.num'), '30u');
  await expect(list).toHaveCount(0);
});

test('at 400 px each choice has three lines, a list ranks them, and the page does not scroll sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  const sp = await ota(page, WIDE);
  const gmId = row(sp, 'in.gm_id');
  await gmId.locator('[data-feasible-bar] button').click();
  await expect(range(sp, 'in.gm_id')).toHaveText(/ to /);

  // The name, the value and one change, then the bar, then the range between its two limits.
  const top = async (l: Locator) => (await l.boundingBox())!.y;
  const lines = [
    [gmId.locator('th'), gmId.locator('.num'), gmId.locator('[data-change]:visible')],
    [gmId.locator('[data-feasible-bar]')],
    [
      gmId.locator('[data-limit="low"]'),
      range(sp, 'in.gm_id'),
      gmId.locator('[data-limit="high"]'),
    ],
  ];
  const tops = await Promise.all(lines.map((l) => Promise.all(l.map(top))));
  expect(Math.max(...tops[0])).toBeLessThan(Math.min(...tops[1]));
  expect(Math.max(...tops[1])).toBeLessThan(Math.min(...tops[2]));

  await sp.locator('[data-choices] select').selectOption('gain-spec');
  await expect(gmId.locator('[data-change]:visible')).toHaveAttribute('data-change', 'gain-spec');
  // The two steps stand with the changes.
  await expect(steps(sp, 'L_in')).toHaveText(['2\u00a0µm', '500\u00a0nm']);
  const right = async (l: Locator) => l.boundingBox().then((b) => b!.x + b!.width);
  expect(await right(steps(sp, 'L_in').first())).toBeLessThan(
    (await sides(sp, 'L_in', 'gain-spec').first().boundingBox())!.x,
  );
  await expect(sp.locator('[data-group="length"] .head')).toContainText('the gain changes by, in');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(400);

  // The list of this change is longer than the room above its number and the room below it. It scrolls, so it stays
  // inside the window and beside its number.
  await sp.locator('[data-choices] select').selectOption('noise-spec');
  await page.setViewportSize({ width: 400, height: 640 });
  const number = change(sp, 'L_in', 'noise-spec');
  await number.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await number.click();
  const list = openList(page);
  await expect(list.locator('.parts')).toBeVisible();
  // The list takes its place in the frame after its text came.
  await expect(async () => {
    const [box, at] = [(await list.boundingBox())!, (await number.boundingBox())!];
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(400);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
    expect(box.y + box.height <= at.y || box.y >= at.y + at.height).toBe(true);
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  }).toPass();
});

test('at several conditions each requirement is read at its worst one, which stands under its name', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(
      ['demo', 'demo-ss', 'pmos-twin', 'pmos-twin-ss'].map((f) => `e2e/fixtures/${f}.gmid`),
    );
  await confirmImport(page);
  await addSheet(page, '5T OTA');
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sensitivity');
  await expect(change(sp, 'in.gm_id', 'gain-spec')).toBeVisible();
  const corners = sp.locator('th[data-column] [data-corner]');
  const heading = sp.locator('[data-choices] .changes .head').first();
  await expect(corners).toHaveCount(0);
  await expect(heading).toContainText(/each result changes by, in\s%/);
  const gains = sp.locator('[data-change="gain-spec"] [data-side]');
  const atOne = await gains.allInnerTexts();

  await sheetTab(sp, 'design');
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    'Non-compliant at 2 of 2 conditions',
  );
  await sheetTab(sp, 'sensitivity');
  await expect(corners).toHaveCount(7);
  await expect(heading).toContainText(/each result at its worst corner changes by, in\s%/);
  // The offset and the gain are worst at another condition than the one that sizes the design.
  const offset = sp.locator('th[data-column="offset-spec"]');
  await expect(offset.locator('[data-corner]')).toHaveText(/^ss \u221240\s°C$/);
  await expect(offset.getByRole('img')).toHaveAccessibleName('not met');
  expect(await gains.allInnerTexts()).not.toEqual(atOne);
  await change(sp, 'in.gm_id', 'offset-spec').click();
  const list = openList(page);
  await expect(list.locator('.head')).toContainText(/, at ss \u221240\s°C/);
  await expect(list.locator('.parts')).toBeVisible();
  await page.keyboard.press('Escape');

  // A result has no worst condition, so the list of all results names the one that sizes the design.
  await sp.locator('[data-all-results] > summary').click();
  await expect(sp.locator('[data-decisions-view] thead')).toContainText(
    /each result at tt, 27\s°C changes by, in\s%/,
  );
  await sp.locator('[data-all-results] > summary').click();

  // The table has no scroll at 1280 px, and at 400 px it cuts nothing, also with large text.
  const scroll = sp.locator('[data-choices] .scroll');
  const over = () => scroll.evaluate((el) => el.scrollWidth - el.clientWidth);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(over).toBe(0);
  await page.setViewportSize({ width: 400, height: 900 });
  await sp.locator('[data-choices] select').selectOption('offset-spec');
  await expect(heading).toContainText(/the offset at ss \u221240\s°C changes by, in\s%/);
  for (const scale of [1, 1.3, 1.6]) {
    await page.evaluate(
      (x) => document.documentElement.style.setProperty('--text-scale', String(x)),
      scale,
    );
    // The bar of a choice reaches 4 px over each edge of its row.
    await expect.poll(over).toBeLessThanOrEqual(4);
  }
});
