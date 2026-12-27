import { expect, test, type Page } from '@playwright/test';
import { inPanel, whole } from './circuit';
import { open } from './helpers';

// Whole fingers: a panel under the heading of the transistors shows the design with a whole number of fingers in
// each transistor beside the present one. Its button puts these numbers into the design.

const SCREENS = 'e2e/__screens__';

/** The OTA at ten times the current, so that each transistor has several fingers. */
const ota = () => {
  const sheet = whole();
  const params = sheet.params.map((p) => (p.name === 'IB' ? { ...p, value: 1e-4 } : p));
  return { ...sheet, params };
};

/** The panel, the link that opens it, and the number of fingers under each W. */
const wholeFingers = (page: Page) => {
  const { design } = inPanel(page);
  const panel = design.locator('[data-whole-fingers]');
  return {
    panel,
    link: design.locator('h3').getByRole('button', { name: 'Use whole fingers' }),
    use: panel.getByRole('button', { name: 'Use whole fingers' }),
    row: (name: string) =>
      panel.getByRole('row').filter({ has: page.getByRole('rowheader', { name }) }),
    counts: design.locator('[data-fingers]'),
  };
};

test('whole fingers: the panel shows what they change, and the button uses them in one step', async ({
  page,
}) => {
  const { panel: sheet, design, line, field } = await open(page, ota());
  const { panel, link, use, row, counts } = wholeFingers(page);
  await expect(line).toContainText('Compliant at tt');
  await expect(counts.first()).toHaveText(/^\s*15\.3 × 500\snm\s*$/);

  // By the keyboard. Nothing changes while the panel is open, and `Escape` closes it.
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toContainText(/fingers of 500\snm/);
  await expect(row('M1, M2')).toContainText(/15\.26\s+15\s+−2\s%/, { useInnerText: true });
  await expect(row('Verdict')).toContainText(/compliant\s*compliant/i);
  await expect(row('Av')).toContainText(/≥\s20\sdB\s+✓\s+25\.61\sdB\s+✓\s+25\.\d+\sdB/, {
    useInnerText: true,
  });
  await expect(row('gate area')).toContainText(/18\.2\sµm²\s+1\d(\.\d)?\sµm²/, {
    useInnerText: true,
  });
  await page.screenshot({ path: `${SCREENS}/whole-fingers.png` });
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(link).toBeFocused();
  await expect(counts.first()).toHaveText(/^\s*15\.3 ×/);
  await link.click();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel).toBeHidden();
  await expect(link).toBeFocused();

  // With them, the fingers set each transistor, and nothing is left to round.
  await link.click();
  await use.click();
  await expect(panel).toBeHidden();
  await expect(sheet.getByRole('button', { name: 'Undo' })).toBeFocused();
  await expect(field('fingers of M1')).toHaveValue('15');
  await expect(counts).toHaveText([15, 15, 6, 6, 10, 20].map((n) => new RegExp(`^\\s*${n} ×`)));
  await expect(link).toHaveCount(0);
  await expect(line).toContainText('Compliant at tt');
  await page.keyboard.press('Enter');
  await expect(design.getByLabel('fingers of M1', { exact: true })).toHaveCount(0);
  await expect(counts.first()).toHaveText(/^\s*15\.3 ×/);
  await expect(link).toBeVisible();
});

test('whole fingers: a requirement that fails with them is red, and the button still works', async ({
  page,
}) => {
  const { line, type } = await open(page, ota());
  const { panel, link, use, row, counts } = wholeFingers(page);
  await expect(line).toContainText('Compliant at tt');
  await link.click();
  await expect(row('Verdict')).toContainText(/compliant\s*compliant/i);
  // The panel follows a change beside it. Two fingers of M6 carry a little more than one of M5.
  await type('SR', '95');
  await expect(row('Verdict')).toContainText(/non-compliant/i);
  await expect(row('SR')).toContainText('✗');
  await expect(use).not.toHaveAttribute('aria-disabled', 'true');
  await use.click();
  await expect(panel).toBeHidden();
  await expect(counts.first()).toHaveText(/^\s*15 ×/);
});

test('whole fingers: the panel and the comparison are open one at a time', async ({ page }) => {
  const { panel: sheet, line } = await open(page, ota());
  const { panel, link } = wholeFingers(page);
  const compare = sheet.getByRole('button', { name: 'Compare', exact: true });
  const comparison = sheet.locator('[data-compare-panel]');
  await expect(line).toContainText('Compliant at tt');
  await link.click();
  await expect(panel).toBeVisible();
  await compare.click();
  await expect(comparison).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(link).toHaveAttribute('aria-expanded', 'false');
  // The comparison covers the link here, so only the keyboard reaches it.
  await link.press('Enter');
  await expect(panel).toBeVisible();
  await expect(comparison).toHaveCount(0);
  await expect(compare).toHaveAttribute('aria-expanded', 'false');
});

test('whole fingers: what stays as it is says why, also on a phone', async ({ page }) => {
  const sheet = ota();
  const other: Record<string, object> = { M3: { gm_id: 'gm_id_M1' }, M5: { W: '2.37*M6.W' } };
  const transistors = sheet.transistors.map((t) => ({ ...t, ...other[t.name] }));
  await open(page, { ...sheet, transistors });
  const { panel, link, row } = wholeFingers(page);
  await link.click();
  await expect(row('M1, M2')).toContainText('shares gm_id_M1 with M3');
  await expect(row('M3, M4')).toContainText('shares gm_id_M1 with M1');
  // The ratio of the mirror is not one of two whole numbers.
  await expect(panel.locator('[data-ratio]')).toHaveText(
    /^ratio 2\.37 asked, 26 to 11 fingers give 2\.364$/,
  );
  await page.screenshot({ path: `${SCREENS}/whole-fingers-stays.png` });

  await page.setViewportSize({ width: 400, height: 800 });
  await panel.scrollIntoViewIfNeeded();
  const box = (await panel.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(400);
  expect(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${SCREENS}/whole-fingers-stays-400.png` });
});
