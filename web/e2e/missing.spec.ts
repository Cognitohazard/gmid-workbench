import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import {
  confirmImport,
  expressionField,
  pickQuantity,
  selectTable,
  typeExpression,
} from './helpers';

// A table that lacks a column says, where the reader looks, which quantity it costs and which
// column it needs: at import, in the quantity picker, in a chart of it, and in the sizer. A table
// without the overlap capacitance says so where a figure is read from its gate capacitance.

/** The demo device without its cgg column, as a file the importer reads. */
function withoutCgg(): Buffer {
  const lines = readFileSync('e2e/fixtures/demo-coarse.mostab.csv', 'utf8').split('\n');
  const head = lines.findIndex((l) => !l.startsWith('#') && l.trim() !== '');
  const cols = lines[head].split(',');
  const drop = cols.findIndex((c) => c.trim().toLowerCase() === 'cgg');
  expect(drop).toBeGreaterThan(-1);
  const out = lines.map((l, i) =>
    i < head || l.trim() === ''
      ? l
      : l
          .split(',')
          .filter((_, k) => k !== drop)
          .join(','),
  );
  return Buffer.from(out.join('\n'));
}

async function loadWithoutCgg(page: Page): Promise<void> {
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'demo-no-cgg.mostab.csv',
    mimeType: 'text/csv',
    buffer: withoutCgg(),
  });
  // Import: one line under the table for each missing input, naming what it takes away.
  await expect(page.locator('[data-lacks]').first()).toContainText(
    /No cgg column: .*fT.* cannot be drawn or sized/,
  );
  await expect(page.locator('[data-lacks] code').first()).toHaveText('cgg');
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
}

test('a table without cgg says what it costs, at import, in the picker, the chart and the sizer', async ({
  page,
}) => {
  await page.goto('/');
  await loadWithoutCgg(page);

  // The picker lists fT, not offered, with why.
  const p0 = page.locator('.grid .panel').first();
  const ySel = p0.locator('.qpick').first();
  await ySel.locator('.qtrigger').click();
  const ft = ySel.locator('.qopt[data-value="ft"]');
  await expect(ft).toHaveAttribute('aria-disabled', 'true');
  await expect(ft).toContainText('ft needs the cgg column, which this table lacks');
  // It takes focus, so its reason is read out, but it cannot be chosen by key or by click.
  await ft.focus();
  await expect(ft).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await expect(ft).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ft).toBeVisible();
  await ft.dispatchEvent('click');
  await expect(ft).toBeVisible();
  await expect(ySel).not.toHaveAttribute('data-value', 'ft');
  await page.keyboard.press('Escape');

  // Typed by hand, it is not in the list of names, and the field says the same as the picker rather
  // than that the name is unknown. The chart keeps the last expression.
  await pickQuantity(ySel, '__custom__');
  const yCustom = expressionField(p0, 'Y');
  await yCustom.fill('');
  await yCustom.pressSequentially('ft');
  await expect(p0.getByRole('listbox')).toHaveCount(0);
  await yCustom.press('Enter');
  await expect(yCustom).toHaveAccessibleDescription(
    'ft needs the cgg column, which this table lacks.',
  );
  await typeExpression(yCustom, '2*cgg');
  await expect(yCustom).toHaveAccessibleDescription('The table has no cgg column.');
  await expect(p0.locator('.perr')).toHaveCount(0);
  await expect(p0.locator('canvas')).toBeVisible();

  // An X that does not vary along the sweep draws nothing, and nothing is left on screen.
  await typeExpression(yCustom, 'gm');
  const xSel = p0.locator('.qpick').first(); // Y is a typed field now, so X is the only list
  await pickQuantity(xSel, '__custom__');
  await typeExpression(expressionField(p0, 'X'), 'vth');
  await expect(p0.locator('.perr')).toContainText('does not vary with vgs, so nothing is drawn');
  await expect(p0.locator('canvas')).toHaveCount(0);

  // The sizer shows no value for fT, and why, never "undefined".
  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  await sizer.getByPlaceholder('1/V').fill('15');
  await sizer.getByPlaceholder('A · e.g. 100u').fill('100u');
  await expect(sizer.locator('[data-bind="ft"] input')).toHaveAttribute(
    'title',
    'no cgg column: this table gives no value for it',
  );
  await expect(sizer).toContainText('fT needs the cgg column, which this table lacks');
  await expect(sizer.locator('.warns code').first()).toHaveText('cgg');
  await expect(sizer).not.toContainText('undefined');
});

test('a table without the overlap capacitance says so where fT is read', async ({ page }) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles('e2e/fixtures/demo-channel-cgg.mostab.csv');
  await page.locator('[data-qa-toggle]').click();
  const finding = page.locator('[data-qa-list] li', { hasText: 'channel-capacitance' });
  await expect(finding).toContainText('leave out the overlap capacitance');
  await expect(finding).toContainText('Load a table that holds the total gate capacitance.');
  await confirmImport(page);

  // A chart of fT says it, and one that reads no capacitance does not.
  const p0 = page.locator('.grid .panel').first();
  const note = p0.locator('[data-reader-note]');
  const ySel = p0.locator('.qpick').first();
  await pickQuantity(ySel, 'ft');
  await expect(note).toHaveText('no overlap capacitance in the table · Cgg low, fT high');
  await expect(note).toHaveAttribute('title', /Load a table that holds the total/);
  await page.screenshot({ path: 'e2e/__screens__/channel-capacitance-chart.png' });
  await pickQuantity(ySel, 'gm_gds');
  await expect(note).toHaveCount(0);

  // The sizer shows fT, so it says it beside the result.
  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  await sizer.getByPlaceholder('1/V').fill('15');
  await sizer.getByPlaceholder('A · e.g. 100u').fill('100u');
  await expect(sizer.locator('.warns [data-reader-note]')).toHaveText(
    'no overlap capacitance in the table · Cgg low, fT high',
  );
  await page.screenshot({ path: 'e2e/__screens__/channel-capacitance-sizer.png' });
});

test('a table without the slope of the flicker noise says so where the corner is read', async ({
  page,
}) => {
  const lines = readFileSync('e2e/fixtures/demo-coarse.mostab.csv', 'utf8').split('\n');
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'no-slope.mostab.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(lines.filter((l) => !l.startsWith('# EF:')).join('\n')),
  });
  await confirmImport(page);

  const p0 = page.locator('.grid .panel').first();
  const note = p0.locator('[data-reader-note]');
  await pickQuantity(p0.locator('.qpick').first(), 'fco');
  await expect(note).toHaveText('≈ flicker slope 1 assumed · none in the table');
  await expect(note).toHaveAttribute(
    'title',
    'The table gives no slope of the flicker noise, so the noise corner and the noise over a band ' +
      'assume a slope of 1. Add a "# EF:" line with the slope to the table.',
  );
  await page.screenshot({ path: 'e2e/__screens__/flicker-slope-chart.png' });
  await pickQuantity(p0.locator('.qpick').first(), 'gm_gds');
  await expect(note).toHaveCount(0);

  // The noise over a band in the Sizer reads the slope.
  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  await sizer.getByPlaceholder('1/V').fill('15');
  await sizer.getByPlaceholder('A · e.g. 100u').fill('100u');
  await expect(sizer.locator('[data-reader-note]')).toHaveText(
    '≈ flicker slope 1 assumed · none in the table',
  );
  // It is a stand-in and no warning.
  await expect(sizer.locator('.warns', { hasText: 'slope' })).toHaveCount(0);
  await page.screenshot({ path: 'e2e/__screens__/flicker-slope-sizer.png', fullPage: true });
});

test('a chart of a slope of gm is marked where the table has a wide step of vgs', async ({
  page,
}) => {
  const lines = readFileSync('e2e/fixtures/demo-coarse.mostab.csv', 'utf8').split('\n');
  const header = lines.findIndex((l) => l !== '' && !l.startsWith('#'));
  const vgs = lines[header].split(',').indexOf('VGS');
  const onStep = (l: string): boolean => Math.round(Number(l.split(',')[vgs]) * 1e3) % 100 === 0;
  await page.goto('/');
  const wide = lines.filter((l, i) => i <= header || onStep(l)).join('\n');
  await page.locator('.load input[type=file]').setInputFiles(
    [
      { name: 'demo.mostab.csv', text: lines.join('\n') },
      { name: 'wide-step.mostab.csv', text: wide.replaceAll('nmos_demo', 'nmos_wide') },
    ].map(({ name, text }) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })),
  );
  await confirmImport(page);

  await selectTable(page, 'nmos_demo');
  await pickQuantity(page.locator('.grid .panel .qpick').first(), 'd2gm');
  const chart = page.locator('.grid .panel', { hasText: 'Second slope of gm' });
  const note = chart.locator('[data-reader-note]');
  await expect(chart.locator('.ylabel')).toContainText('gm″');
  await expect(note).toHaveCount(0);

  await selectTable(page, 'nmos_wide');
  await expect(note).toHaveText('≈ gm′ and gm″ from a VGS step of 100 mV');
  await expect(note).toHaveAttribute('title', /Load a table with a V_GS step of 50.mV or less\.$/);
});
