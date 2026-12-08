import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { confirmImport, pickQuantity } from './helpers';

// A table that lacks a column says, where the reader looks, which quantity it costs and which
// column it needs: at import, in the quantity picker, in a chart of it, and in the sizer.

/** The demo device without its cgg column, as a file the importer reads. */
function withoutCgg(): Buffer {
  const lines = readFileSync('e2e/fixtures/demo.mostab.csv', 'utf8').split('\n');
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
    /No cgg column: .*ft.* cannot be drawn or sized/,
  );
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
  await expect(ft).toBeDisabled();
  await expect(ft).toContainText('ft needs the cgg column, which this table lacks');
  await page.keyboard.press('Escape');

  // A chart of it, typed by hand, says the same rather than that a name is unknown, and the
  // chart drawn before it does not stay up under the message.
  await expect(p0.locator('canvas')).toBeVisible();
  await pickQuantity(ySel, '__custom__');
  const yCustom = p0.locator('.ex').first();
  await yCustom.fill('ft');
  await yCustom.blur();
  await expect(p0.locator('.perr')).toHaveText('ft needs the cgg column, which this table lacks');
  await expect(p0.locator('canvas')).toHaveCount(0);

  // An X that does not vary along the sweep draws nothing, and nothing is left on screen.
  await yCustom.fill('gm');
  await yCustom.blur();
  await expect(p0.locator('canvas')).toBeVisible();
  const xSel = p0.locator('.qpick').first(); // Y is a typed field now, so X is the only list
  await pickQuantity(xSel, '__custom__');
  const xCustom = p0.locator('.ex').nth(1);
  await xCustom.fill('vth');
  await xCustom.blur();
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
  await expect(sizer).toContainText('ft needs the cgg column, which this table lacks');
  await expect(sizer).not.toContainText('undefined');
});
