import { expect, test, type Page } from '@playwright/test';
import { copyResults, loadDemo, loadSheetFile, onDesign, openList } from './helpers';

// A node for which no voltage is found: the miss as values, the change that helps, the range that was searched, the
// same values at the transistor, and the list behind "why".

/** A source follower on an ideal current source. */
const follower = (vdd: number) => ({
  formatVersion: 3,
  title: 'A source follower',
  ports: ['vdd', 'in'],
  imposed: { vdd, in: 0.3 },
  transistors: [{ name: 'M1', type: 'n', d: 'vdd', g: 'in', s: 's', b: 'gnd', L: 5e-7, gm_id: 12 }],
  elements: [{ name: 'ib', kind: 'I', between: ['s', 'gnd'], value: 2e-5 }],
});

async function opened(page: Page, vdd: number) {
  await page.goto('/');
  await loadDemo(page);
  await loadSheetFile(page, follower(vdd));
  return onDesign(page);
}

test('a node that no voltage fits gives the miss as values, and a hint that removes it', async ({
  page,
}) => {
  const { line, panel, row, type } = await opened(page, 1);
  await expect(line).toContainText('No operating point at tt');
  const values = line.locator('[data-finding-values]');
  await expect(values).toHaveText(
    /^✗\sVGS of M1\s300\smV\s\/\s\d+\smV\s−\d+\smV\sat\sV\(s\) = 0\sV$/,
  );
  await expect(line.locator('[data-finding-hint]')).toHaveText('raise V(in) or gm/ID of M1');

  // The bar stands for the range of the search, with a dashed line on the side of a solution.
  const sentence = 'A higher V(s) leaves less V_GS for M1, and the source ib needs at least 0 V.';
  const bar = panel.locator('[data-searched-bar]');
  await expect(bar.getByRole('img')).toHaveAccessibleName(sentence);
  await expect(bar.locator('[data-beyond]')).toHaveAttribute('data-beyond', 'below');
  await expect(bar).toContainText('below 0 V');

  const mark = row('transistors.0').locator('[data-finding-row]');
  await expect(mark).toHaveText(/VGS\s300\smV\s\/\s\d+\smV\s−\d+\smV\sat\sV\(s\) = 0\sV$/);

  await line.getByRole('button', { name: `why: ${sentence}` }).click();
  const list = openList(page);
  await expect(list).toContainText('no value fits');
  await expect(list).toContainText('V(in)300 mV');
  await page.keyboard.press('Escape');

  // A value stays beside its limit on a phone, and nothing is wider than the screen.
  await page.setViewportSize({ width: 400, height: 900 });
  const lines = await values
    .locator('.numbers')
    .evaluate((el) => new Set([...el.getClientRects()].map(({ bottom }) => bottom)).size);
  expect(lines).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);

  await type('gm/ID of M1', '28');
  await expect(values).toHaveCount(0);
  await expect(mark).toHaveCount(0);
});

test('a current source without enough voltage gives the voltage across it, also at an end of the operating range', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  await loadSheetFile(page, {
    formatVersion: 3,
    title: 'A diode under a current source',
    ports: ['vdd'],
    params: [
      { name: 'VDD', owner: 'spec', value: 1.2, unit: 'V', operatingRange: { min: 0.5, max: 1.2 } },
    ],
    imposed: { vdd: 'VDD' },
    transistors: [
      { name: 'M3', type: 'n', d: 'x', g: 'x', s: 'gnd', b: 'gnd', L: 5e-7, gm_id: 10 },
    ],
    elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'x'], value: 2e-5 }],
  });
  const { line, panel, type } = await onDesign(page);
  const miss = String.raw`oltage across I1\s−\d+\smV\s/\s0\sV, the lowest it can take`;
  await expect(line).toContainText(
    /^Non-compliant at tt\s+✗\s+no operating point at VDD\s=\s500\smV/,
  );
  await expect(line).toContainText(new RegExp(`v${miss}`));
  await expect(line.locator('[data-finding-hint]')).toHaveText('raise gm/ID of M3');
  const chip = panel.locator('.sedge[data-range-end="VDD=lo"]');
  await expect(chip).toContainText(new RegExp(`v${miss}$`));

  // The copied results give the same reason.
  await copyResults(panel);
  const reasonOf = () =>
    page.evaluate(async () => {
      const lines = (await navigator.clipboard.readText()).split('\n');
      return lines.filter((l) => l.startsWith('# reason: ')).join();
    });
  expect(await reasonOf()).toMatch(
    new RegExp(`^# reason: no operating point at VDD = 500 mV · v${miss} · raise gm/ID of M3$`),
  );

  await type('gm/ID of M3', '28');
  await expect(line).toContainText('Compliant at tt');
  await copyResults(panel);
  await expect.poll(reasonOf).toBe('');
});

test('a search that a table ends has no hint about the circuit, and the bar shows the part that is open', async ({
  page,
}) => {
  // The table ends at a V_DS of 1.2 V.
  const { line, panel } = await opened(page, 1.8);
  await expect(line).toContainText('Undetermined at tt · no value found for V(s)');
  await expect(line).not.toContainText(/raise/i);
  const bar = panel.locator('[data-searched-bar]');
  await expect(bar.locator('[data-beyond]')).toHaveCount(0);
  await expect(bar.getByRole('img')).toHaveAccessibleName(/^The tool found no V\(s\)/);
  await expect(bar.locator('[data-span="open"]')).not.toHaveCount(0);
});
