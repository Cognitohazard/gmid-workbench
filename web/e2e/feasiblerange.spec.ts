// The Sensitivity tab: one row for each choice, with its feasible range between the names of its two
// limits, and the change of each requirement for 1 % more. The numbers are the synthetic device's, so
// these tests read what stands where, and compare a range with the verdict at its two ends.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { addSheet, loadDemoPair, pickSheet, sheetTab } from './helpers';

// A range takes some seconds, and more on a machine with other work.
test.describe.configure({ timeout: 90_000 });

const row = (sp: Locator, name: string) => sp.locator(`[data-choices] tr[data-choice="${name}"]`);
const range = (sp: Locator, name: string) => sp.locator(`[data-range="${name}"]`);
const find = (sp: Locator) => sp.locator('[data-find-ranges]');
/** The names of the choices, in the order of their rows. */
const order = (sp: Locator) =>
  sp
    .locator('[data-choices] tr[data-choice]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-choice')));

async function type(field: Locator, text: string) {
  await field.fill(text);
  await field.press('Enter');
}

/** The Sensitivity tab of the 5T OTA with these values, with the change of each requirement. */
async function ota(page: Page, values: Record<string, string> = {}) {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  for (const [name, text] of Object.entries({ vos_target: '30m', ...values }))
    await type(sp.locator(`.svar[data-param="${name}"] .num`), text);
  await sheetTab(sp, 'sensitivity');
  await expect(row(sp, 'I_tail').locator('[data-change="gbw-spec"]')).toHaveText('+1.00', {
    timeout: 30_000,
  });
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
  await expect(sp.locator('[data-range]')).toHaveText(['', '', '', '', '', '', '']);
  await expect(sp.locator('[data-feasible-bar="open"]')).toHaveCount(7);

  // The first column is read at the end of the operating range where its requirement is worst, and the
  // others at the design point.
  const [first, ...others] = await sp
    .locator('th[data-column] button')
    .evaluateAll((heads) => heads.map((h) => h.getAttribute('title')));
  expect(first).toMatch(/^input headroom · CM_dc\s=\s1\.35\sV$/);
  expect(others).toContain('gain · the design point');
  for (const title of others) expect(title).toMatch(/ · the design point$/);

  // The offset moves most with the gm/ID of the input pair, and that change has its sign. The tail
  // current alone sets no gain, so it is last by the gain, and its change reads 0.00.
  const size = (text: string) => Math.abs(Number(text.replace('\u2212', '-')));
  for (const id of ['gain-spec', 'offset-spec']) {
    const head = sp.locator(`th[data-column="${id}"] button`);
    await head.click();
    await expect(head).toHaveAttribute('aria-pressed', 'true');
    const changes = sp.locator(`[data-change="${id}"]`);
    const sizes = (await changes.allInnerTexts()).map(size);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    await expect(changes.first()).toHaveText(/^[+\u2212]/);
    if (id === 'gain-spec') await expect(changes.last()).toHaveText('0.00');
  }
  expect((await order(sp))[0]).toBe('gm_id_in');
  expect(errors).toEqual([]);
});

test('a feasible range stands between the requirements that set it, and the design passes at its ends', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const sp = await ota(page);

  // A click on one hatched bar finds the range of that choice only.
  const gmId = row(sp, 'gm_id_in');
  await gmId.locator('[data-feasible-bar] button').click();
  await expect(range(sp, 'gm_id_in')).toHaveText(/^[\d.]+ to [\d.]+$/, { timeout: 30_000 });
  await expect(range(sp, 'I_tail')).toBeEmpty();
  await expect(find(sp)).toHaveText('Find ranges');
  await expect(gmId.locator('[data-limit="low"]')).toHaveText('offset');
  await expect(gmId.locator('[data-limit="high"]')).toHaveText('saturation of in');
  // A limit gives the requirement and the place where it fails first.
  await expect(gmId.locator('[data-limit="low"] button')).toHaveAttribute(
    'title',
    /^vos_max \u2264 vos_target · CM_dc\s=\s1\.35\sV$/,
  );

  // A click on a limit opens the requirement in the Design tab, and the range is still there after.
  await gmId.locator('[data-limit="low"] button').click();
  await expect(sp.locator('[data-sheet-tab="design"]')).toHaveAttribute('aria-selected', 'true');
  await expect(sp.locator('[data-check-sub="offset-spec"]')).toBeInViewport();
  await sheetTab(sp, 'sensitivity');

  // Just beyond each end, a requirement misses at a corner of the operating range, by less than the error
  // of the table. At the end, the design passes.
  const [low, high] = (await range(sp, 'gm_id_in').innerText()).split(' to ').map(Number);
  const field = gmId.locator('.num');
  const corners = sp.locator('[data-compliance]');
  const verdict = sp.locator('[data-feasibility]');
  for (const [end, beyond] of [
    [low, low - 0.02],
    [high, high + 0.02],
  ]) {
    await type(field, beyond.toFixed(4));
    await expect(corners).toHaveText('Complies at 2 of 3 corners');
    await expect(verdict).toHaveAttribute('data-verdict', 'borderline');
    await type(field, String(end));
    await expect(corners).toHaveText('Complies at 3 of 3 corners');
    await expect(verdict).toHaveAttribute('data-verdict', 'feasible');
  }
  expect(errors).toEqual([]);
});

test('the range of a length ends at a length of the table, with a hatched piece up to the next one', async ({
  page,
}) => {
  const sp = await ota(page, { Av_target: '28.3' });
  const load = row(sp, 'L_ld');
  await load.locator('[data-feasible-bar] button').click();
  await expect(range(sp, 'L_ld')).toHaveText('500\u00a0nm to 2\u00a0µm', { timeout: 30_000 });
  await expect(load.locator('[data-limit="low"] button')).toHaveAttribute(
    'title',
    /^vos_max \u2264 vos_target · fails at 180\u00a0nm · /,
  );
  const spans = load.locator('[data-feasible-bar] [data-span]');
  await expect(spans).toHaveCount(2);
  await expect(spans.first()).toHaveAttribute('data-span', 'open');
  await expect(spans.last()).toHaveAttribute('data-span', 'allowed');
});

test('where the design fails, the choices that repair it come first, then those whose limits cross', async ({
  page,
}) => {
  // More bandwidth than the gm/ID of the input pair can give before that pair leaves saturation.
  const sp = await ota(page, { GBW_target: '23M' });
  await find(sp).click();
  await expect(find(sp)).toHaveText('Stop');
  await expect(sp.locator('[data-sheet-tab="sensitivity"]')).toHaveText('Sensitivity · running');
  // When every range is known, there is nothing left to find.
  await expect(find(sp)).toHaveCount(0, { timeout: 60_000 });
  await expect(sp.locator('[data-sheet-tab="sensitivity"]')).toHaveText('Sensitivity');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');

  expect((await order(sp)).slice(0, 2)).toEqual(['I_tail', 'gm_id_in']);
  // Only more tail current repairs it. No requirement sets the upper end, so no name stands there.
  await expect(range(sp, 'I_tail')).toHaveText(/^[\d.]+ to 200\u00a0µA$/);
  await expect(row(sp, 'I_tail').locator('[data-limit="low"]')).toHaveText('GBW');
  await expect(row(sp, 'I_tail').locator('[data-limit="high"]')).toHaveCount(0);
  await expect(row(sp, 'I_tail').locator('[data-feasible-bar] .end.hi')).toHaveAttribute(
    'title',
    'end of the sweep range',
  );

  // Two limits that cross show both. Neither text says that no value exists.
  await expect(range(sp, 'gm_id_in')).toHaveText(
    /^none found\s·\s\u2264\s[\d.]+,\s\u2265\s[\d.]+$/,
  );
  const [most, least] = (await range(sp, 'gm_id_in').innerText()).match(/[\d.]+/g)!.map(Number);
  expect(most).toBeLessThan(least);
  await expect(row(sp, 'gm_id_in').locator('[data-limit="low"]')).toHaveText('saturation of in');
  await expect(row(sp, 'gm_id_in').locator('[data-limit="high"]')).toHaveText('GBW');

  // No length of the tail repairs it, and one requirement fails at every one that was tried.
  await expect(range(sp, 'L_tail')).toHaveText('none found');
  await expect(range(sp, 'L_tail')).toHaveAttribute('title', 'fails at every value tried');
  await expect(row(sp, 'L_tail').locator('[data-limit]')).toHaveText(['GBW']);
});

test('a changed value clears every range, and Stop keeps those that were found', async ({
  page,
}) => {
  const sp = await ota(page);
  await find(sp).click();
  const found = sp.locator('[data-range]:not(:empty)');
  await expect(found).not.toHaveCount(0, { timeout: 30_000 });
  await find(sp).click();
  await expect(find(sp)).toHaveText('Find ranges');
  const kept = await found.count();
  expect(kept).toBeLessThan(7);
  await expect(sp.locator('[data-sheet-tab="sensitivity"]')).toHaveText('Sensitivity');

  // The field of the row is the choice itself, so the design follows it.
  await type(row(sp, 'I_tail').locator('.num'), '30u');
  await expect(found).toHaveCount(0);
  await expect(sp.locator('.svar[data-param="I_tail"] .num')).toHaveValue('30 µ');
  await expect(find(sp)).toHaveText('Find ranges');
  await expect(sp.locator('[data-choices] tbody')).not.toHaveClass(/outdated/, { timeout: 30_000 });
});

test('at 400 px each choice has three lines, a list ranks them, and the page does not scroll sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  const sp = await ota(page);
  const gmId = row(sp, 'gm_id_in');
  await gmId.locator('[data-feasible-bar] button').click();
  await expect(range(sp, 'gm_id_in')).toHaveText(/ to /, { timeout: 30_000 });

  // The name, the value and one change, then the bar, then the range between its two limits.
  const top = async (l: Locator) => (await l.boundingBox())!.y;
  const lines = [
    [gmId.locator('th'), gmId.locator('.num'), gmId.locator('[data-change]:visible')],
    [gmId.locator('[data-feasible-bar]')],
    [
      gmId.locator('[data-limit="low"]'),
      range(sp, 'gm_id_in'),
      gmId.locator('[data-limit="high"]'),
    ],
  ];
  const tops = await Promise.all(lines.map((l) => Promise.all(l.map(top))));
  expect(Math.max(...tops[0])).toBeLessThan(Math.min(...tops[1]));
  expect(Math.max(...tops[1])).toBeLessThan(Math.min(...tops[2]));

  await sp.locator('[data-choices] select').selectOption('gain-spec');
  await expect(gmId.locator('[data-change]:visible')).toHaveAttribute('data-change', 'gain-spec');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(400);
});
