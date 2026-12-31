import { test, expect, type Locator } from '@playwright/test';
import { whole, type Opened } from './circuit';
import { open, sideTab } from './helpers';

// The sign of a requirement, and how far a result can be from an exact limit (docs/ui.md, "The Design tab of a
// sheet with a circuit"). The gain of the sheet is 19.07, which is 91 % above a limit of 20 dB.

const undo = ({ design }: Opened): Promise<void> => design.locator('[data-file-undo]').click();
const parts = ({ row, field, design }: Opened) => {
  const gain = row('checks.1');
  return {
    gain,
    sign: gain.getByRole('button', { name: /^sign of Av: / }),
    list: design.getByRole('listbox'),
    limit: field('Av'),
    within: field('± of Av'),
    margin: gain.locator('.margin'),
    instead: gain.locator('[data-instead] button'),
  };
};
const pick = async (sign: Locator, entry: string): Promise<void> => {
  await sign.click();
  await sign.page().getByRole('option', { name: entry }).click();
};

test('the sign of a requirement has a list, which the keyboard moves in too', async ({ page }) => {
  const sheet = await open(page, whole());
  const { sign, list, limit, margin, within } = parts(sheet);
  await expect(margin).toHaveText('+91 %');
  await expect(within).toHaveCount(0);

  await sign.focus();
  await page.keyboard.press('Enter');
  const entries = list.getByRole('option');
  await expect(entries).toHaveText([
    /≥\s*at least/,
    /≤\s*at most/,
    /=\s*equal, within a tolerance/,
    'edit the line',
  ]);
  await expect(entries.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(entries.nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(sign).toBeFocused();
  await expect(sign).toContainText('≥');

  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(sign).toContainText('≤');
  await expect(sign).toBeFocused();
  await expect(limit).toHaveValue('20');
  await expect(margin).toHaveText('−91 %');
  await undo(sheet);
  await expect(margin).toHaveText('+91 %');
});

test('an exact limit has a ± field, and a miss offers the two limits', async ({ page }) => {
  const sheet = await open(page, whole());
  const { gain, sign, limit, within, margin, instead } = parts(sheet);
  await pick(sign, 'equal, within a tolerance');
  await expect(within).toHaveAttribute('placeholder', '0.1\u00a0%');
  await expect(within).toHaveValue('');
  await expect(margin).toHaveText('91 % above');
  await expect(instead).toHaveText(['at least 20 dB', 'at most 20 dB']);
  await expect(sheet.line).toContainText('Non-compliant');

  // With a typed ±, the designer says how far the result can be off.
  await within.fill('95');
  await within.press('Enter');
  await expect(within).toHaveValue('95 %');
  await expect(sheet.line).toContainText('Compliant');
  await expect(margin).toHaveText('91 % above');
  await expect(instead).toHaveCount(0);
  await within.fill('50 %');
  await within.press('Enter');
  await expect(gain.getByRole('img', { name: 'not met', exact: true })).toBeVisible();
  await expect(instead).toHaveCount(0);
  await expect(sheet.line).toContainText(/Av = 20\sdB ± 50\s%/);
  await expect(sheet.line).toContainText(/25\.61\sdB\s*91\s% above/);
  await within.fill('10 mV');
  await within.press('Enter');
  await expect(page.getByRole('alert')).toContainText(
    '± takes a percentage. Write one line with ≥ and one with ≤ for a range in V.',
  );
  await expect(within).toHaveValue('10 mV');
  await within.press('Escape');

  // One step takes back a sign with its ±.
  await pick(sign, 'at least');
  await expect(within).toHaveCount(0);
  await undo(sheet);
  await expect(within).toHaveValue('50 %');
  await within.fill('');
  await within.press('Enter');
  await expect(within).toHaveAttribute('placeholder', '0.1\u00a0%');

  await instead.first().click();
  await expect(sign).toContainText('≥');
  await expect(sign).toBeFocused();
  await expect(limit).toHaveValue('20');
  await expect(margin).toHaveText('+91 %');
  await expect(sheet.line).toContainText('Compliant');
});

test('the ± says that it is a tolerance, and which results pass', async ({ page }) => {
  const sheet = await open(page, whole());
  const { gain, sign, limit, within } = parts(sheet);
  await pick(sign, 'equal, within a tolerance');
  const plusMinus = gain.getByRole('button', { name: 'tolerance of Av, ± 0.1 %' });
  const box = page.getByRole('group', { name: 'tolerance of Av' });
  await plusMinus.hover();
  await expect(box.locator('tr')).toHaveText([
    /tolerance\s*of Av\s*± 0\.1\s%/,
    /lowest\s*19\.99\sdB/,
    /highest\s*20\.01\sdB/,
  ]);
  await expect(box).toContainText('A result between these two passes.');
  await limit.hover();
  await expect(box).toHaveCount(0);

  // The key before the field reaches it, and the next one goes on to the field.
  await within.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(plusMinus).toBeFocused();
  await expect(box).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(within).toBeFocused();
  await expect(box).toHaveCount(0);

  // A text that states no tolerance has no box.
  await within.fill('10 mV');
  await within.press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await plusMinus.click();
  await expect(box).toHaveCount(0);
  await within.fill('5');
  await within.press('Enter');
  await gain.getByRole('button', { name: 'tolerance of Av, ± 5 %' }).click();
  await expect(box.locator('tr').nth(1)).toHaveText(/lowest\s*19\.55\sdB/);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 400, height: 800 }, hasTouch: true });
  test('a tap on the ± opens its box inside the window', async ({ page }) => {
    const sheet = await open(page, whole());
    const { gain, sign, limit } = parts(sheet);
    await pick(sign, 'equal, within a tolerance');
    await gain.getByRole('button', { name: /^tolerance of Av/ }).tap();
    const box = page.getByRole('group', { name: 'tolerance of Av' });
    await expect(box).toBeInViewport({ ratio: 1 });
    await limit.tap();
    await expect(box).toHaveCount(0);
  });
});

test('a line states an exact limit with its ±', async ({ page }) => {
  const { panel, design, row, field } = await open(page, whole());
  /** What stands behind the limit on the side `This topology`. */
  const inTopology = async (text: string) => {
    await sideTab(panel, 'topology').click();
    await expect(panel.locator('[data-target="V(out)"] .u').last()).toHaveText(text);
    await sideTab(panel, 'design').click();
  };
  const line = design.getByRole('combobox', { name: 'new requirement' });
  await line.fill('V(out) = 0.9 V +- 60 %');
  await line.press('Enter');
  await expect(field('V(out)')).toHaveValue('900 m');
  await expect(field('± of V(out)')).toHaveValue('60 %');
  const added = row('checks.2');
  await expect(added.locator('.margin')).toHaveText(/^[\d.]+\s% (above|below)$/);
  await expect(added.getByRole('img', { name: 'met', exact: true })).toBeVisible();
  await inTopology('V ± 60 %');
  await sideTab(panel, 'topology').click();
  await panel.getByRole('button', { name: 'tolerance of V(out), ± 60 %' }).click();
  await expect(page.getByRole('group', { name: 'tolerance of V(out)' })).toContainText('1.44 V');
  await sideTab(panel, 'design').click();
  await pick(
    added.getByRole('button', { name: 'sign of V(out): equal, within a tolerance' }),
    'edit the line',
  );
  const text = design.getByRole('combobox', { name: 'requirement on V(out)' });
  await expect(text).toHaveValue('V(out) = 900 mV ± 60 %');
  await text.fill('V(out) = 0');
  await text.press('Enter');

  // A percentage of 0 has no size.
  await expect(field('± of V(out)')).toBeDisabled();
  await inTopology('V');
  await expect(added.locator('[data-instead] button')).toHaveText(['at least 0 V', 'at most 0 V']);
  await added.getByRole('button', { name: 'at least 0' }).click();
  await expect(added.getByRole('img', { name: 'met', exact: true })).toBeVisible();
});

test('a range that is missed by less than the table error is borderline', async ({ page }) => {
  const sheet = await open(page, whole());
  const { gain, sign, margin, instead } = parts(sheet);
  // Between two stored lengths, the gain of 23.69 dB has a table error of a few percent.
  await sheet.type('L of M1', '300n');
  await sheet.type('Av', '23.6');
  await pick(sign, 'equal, within a tolerance');
  await expect(sheet.line).toContainText('Borderline');
  await expect(gain.getByRole('img', { name: /less than the table error/ })).toBeVisible();
  await expect(margin).toHaveText(/^1(\.\d)?\s% above$/);
  await expect(gain.locator('[data-within-error]')).toHaveText(
    /^[\d.]+\s% outside · table error [\d.]+\s%$/,
  );
  await expect(instead).toHaveCount(0);
});
