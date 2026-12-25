import { test, expect, type Locator, type Page } from '@playwright/test';
import { inPanel, OTA, type Opened } from './circuit';
import { loadDemo, loadSheetFile } from './helpers';

// The rows of what stands outside the circuit show how far each value can go with the present sizes. The
// numbers are the synthetic device's, so these tests read which requirement ends a range.

const SCREENS = 'e2e/__screens__';

const spec = (name: string, value: number, unit: string) => ({ name, owner: 'spec', value, unit });

/** A common-source stage with a resistor as its load. Its supply feeds only the resistor. */
const STAGE = {
  formatVersion: 3,
  title: 'common-source stage',
  params: [
    spec('VDD', 1.2, 'V'),
    spec('VIN', 0.6, 'V'),
    spec('CL', 1e-12, 'F'),
    spec('SR', 2e7, 'V/s'),
    { name: 'R_L', owner: 'choice', value: 3e4, unit: 'ohm' },
  ],
  ports: ['vdd', 'in', 'out'],
  imposed: { vdd: 'VDD', in: 'VIN' },
  transistors: [
    { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7, id: 'SR*CL' },
  ],
  elements: [
    { name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 'R_L' },
    { name: 'C1', kind: 'C', between: ['out', 'gnd'], value: 'CL', testbench: true },
  ],
  equations: [
    { name: 'Av', expr: 'M1.gm/(M1.gds + 1/R_L)', unit: 'V/V' },
    { name: 'GBW', expr: 'M1.gm/(2*pi*CL)', unit: 'Hz' },
  ],
  checks: [
    { id: 'gain', label: 'Av', kind: 'critical', lhs: 'Av', op: '>=', rhs: 5 },
    { id: 'gbw', label: 'GBW', kind: 'critical', lhs: 'GBW', op: '>=', rhs: 2.5e7 },
  ],
};

interface Outside extends Opened {
  outside: Locator;
  /** The cell of a value in the last column. */
  cell: (param: string) => Locator;
  /** What stands at the lower and the upper end of a range, with the requirement below each. */
  ends: (param: string) => Promise<string[]>;
  find: Locator;
}

async function open(page: Page, sheet: { title: string }): Promise<Outside> {
  await page.goto('/');
  await loadDemo(page);
  await loadSheetFile(page, sheet);
  const opened = inPanel(page);
  await expect(opened.line).toContainText(/ at |left to set/);
  const outside = opened.design.getByRole('region', { name: 'Outside the circuit' });
  const cell = (param: string) => outside.locator(`[data-works-over="${param}"]`);
  return {
    ...opened,
    outside,
    cell,
    ends: async (param) => {
      await expect(cell(param).locator('[data-end]')).toHaveCount(2, { timeout: 30_000 });
      const texts = await cell(param).locator('[data-end], [data-limit]').allInnerTexts();
      return texts.map((text) => text.replace(/\s/g, ' '));
    },
    find: outside.locator('[data-find-reach]'),
  };
}

test('each value from outside gets how far it can go with these sizes', async ({ page }) => {
  const { outside, cell, ends, find, row, field, type, line } = await open(page, STAGE);
  await expect(find).toHaveText('Find how far each can go');
  await expect(cell('VDD').locator('[data-find-reach]')).toHaveCount(1);
  await expect(outside.locator('[data-works-over]')).toHaveCount(1);
  await outside.screenshot({ path: `${SCREENS}/works-over-before.png` });

  await find.click();
  // An end where nothing fails has no name below it.
  expect(await ends('VDD')).toEqual(['1.031 V', '> 1.8 V', 'Av']);
  expect(await ends('VIN')).toEqual(['585.7 mV', '657.2 mV', 'Av', 'saturation of M1']);
  expect(await ends('CL')).toEqual(['< 100 fF', '1.327 pF', 'GBW']);
  await expect(cell('CL').locator('[data-end="low"]')).toHaveAttribute(
    'title',
    /^nothing fails down to 100\sfF$/,
  );
  await expect(find).toHaveCount(0);
  await expect(outside.locator('[data-asked]')).toHaveCount(0);
  // The requirement says its number, because the name of a target is not on the screen.
  await expect(cell('CL').getByRole('button', { name: 'GBW' })).toHaveAttribute(
    'title',
    /^GBW ≥ 25\sMHz · the design point$/,
  );
  await outside.screenshot({ path: `${SCREENS}/works-over.png` });

  // A name below an end leads to its requirement, or to the transistor that leaves saturation.
  await cell('CL').getByRole('button', { name: 'GBW' }).click();
  await expect(row('checks.1')).toBeInViewport();
  await cell('VIN').getByRole('button', { name: 'saturation of M1' }).click();
  await expect(row('transistors.0')).toBeInViewport();
  // The names in the line under the title lead there too.
  await line.getByRole('button', { name: 'Av' }).click();
  await expect(row('checks.0')).toHaveClass(/sflash/);

  // A range that goes beyond an end is red there. A change of the design empties the column.
  await row('imposed.in').getByRole('button', { name: '+ range' }).click();
  await type('Lowest V(in)', '0.55');
  await type('Highest V(in)', '0.62');
  await expect(find).toHaveText('Find how far each can go');
  await expect(outside.locator('[data-end]')).toHaveCount(0);
  await find.click();
  expect(await ends('VIN')).toEqual(['✗ 585.7 mV', '657.2 mV', 'Av', 'saturation of M1']);
  await expect(cell('VIN').locator('[data-asked="outside"]')).toHaveCount(1);
  await expect(cell('VIN').locator('[data-asked="inside"]')).toHaveCount(1);
  // The gain fails at the lowest input whatever the supply and the load are.
  for (const param of ['VDD', 'CL']) {
    await expect(cell(param).locator('[data-none]')).toHaveText('none found');
    await expect(cell(param)).toContainText('Av');
  }
  await outside.screenshot({ path: `${SCREENS}/works-over-asked.png` });
  await expect(field('V(in)')).toHaveValue('600 m');
});

test('Stop keeps the ranges that are found, and the button goes on from there', async ({
  page,
}) => {
  const { cell, ends, find } = await open(page, STAGE);
  // One range takes a tenth of a second here, so the page itself stops the search in the second row.
  const stopped = page.evaluate(
    () =>
      new Promise<{ text?: string | null; hasFocus: boolean }>((done) => {
        new MutationObserver((_, observer) => {
          if (!document.querySelector('[data-works-over="VIN"] [data-find-reach]')) return;
          observer.disconnect();
          setTimeout(() => {
            const button = document.querySelector<HTMLElement>('[data-find-reach]');
            done({ text: button?.textContent, hasFocus: document.activeElement === button });
            button?.click();
          });
        }).observe(document.body, { childList: true, subtree: true });
      }),
  );
  await find.focus();
  await page.keyboard.press('Enter');
  // The button has the cursor in its next row too.
  expect(await stopped).toEqual({ text: 'Stop', hasFocus: true });
  await expect(find).toHaveText('Find how far each can go');
  const first = await ends('VDD');
  await expect(find).toHaveCount(1);
  await find.click();
  await ends('CL');
  expect(await ends('VDD')).toEqual(first);
  // The last range takes the place of the button, and its row gets the cursor.
  await expect(find).toHaveCount(0);
  await expect(cell('CL')).toBeFocused();
});

test('a voltage that the tool finds has no range and no button', async ({ page }) => {
  const [M1] = STAGE.transistors;
  const { outside, row, ends, find } = await open(page, {
    ...STAGE,
    imposed: { vdd: 'VDD', in: 'find' },
    transistors: [{ ...M1, gm_id: 12 }],
  });
  await expect(find).toHaveCount(1);
  await find.click();
  await ends('VDD');
  await ends('CL');
  await expect(row('imposed.in')).toBeVisible();
  await expect(outside.locator('[data-works-over]')).toHaveCount(2);
  await expect(find).toHaveCount(0);
});

test('an end without an answer beyond it opens the reason', async ({ page }) => {
  // Without these requirements, the input goes up until the output has no operating point.
  const [M1] = STAGE.transistors;
  const { outside, cell, ends, find } = await open(page, {
    ...STAGE,
    transistors: [{ ...M1, region: 'none' }],
    checks: STAGE.checks.map((c) => ({ ...c, rhs: c.rhs / 1e4 })),
  });
  await find.click();
  expect(await ends('VIN')).toEqual(['< 300 mV', '706.3 mV', 'no answer']);
  const why = cell('VIN').getByRole('button', { name: 'no answer' });
  const words = cell('VIN').locator('[data-limit-words]');
  await expect(why).toHaveAttribute('aria-expanded', 'false');
  await why.focus();
  await page.keyboard.press('Enter');
  await expect(why).toHaveAttribute('aria-expanded', 'true');
  await expect(words).toContainText('the design point');
  await expect(words).toContainText('The tool found no V(out) that meets KCL at node out.');
  await outside.screenshot({ path: `${SCREENS}/works-over-why.png` });
  await page.keyboard.press('Escape');
  await expect(words).toHaveCount(0);
  await why.click();
  await expect(words).toBeVisible();
  await outside.getByRole('heading').click();
  await expect(words).toHaveCount(0);
});

test('both inputs of a pair have one row until they are untied, and one again after a tie', async ({
  page,
}) => {
  const imposed = { ...OTA.imposed, vinn: 'V_vinp' };
  const { outside, row, field, type } = await open(page, { ...OTA, imposed });
  const input = row('imposed.vinp');
  await expect(input).toContainText('vinp and vinn to GND');
  await expect(row('imposed.vinn')).toHaveCount(0);
  await outside.screenshot({ path: `${SCREENS}/works-over-tied.png` });
  await input.getByRole('button', { name: 'untie' }).click();
  await expect(input).toContainText('vinp to GND');
  await expect(field('V(vinn)')).toBeFocused();
  await expect(field('V(vinn)')).toHaveValue('1.1');
  await expect(outside.getByRole('button', { name: 'untie' })).toHaveCount(0);
  await type('V(vinn)', '1.2');
  await expect(field('V(vinp)')).toHaveValue('1.1');

  // The second input takes the voltage of the first one again.
  await expect(input.getByRole('button', { name: 'tie' })).toHaveCount(0);
  await row('imposed.vinn').getByRole('button', { name: 'tie' }).click();
  await expect(input).toContainText('vinp and vinn to GND');
  await expect(row('imposed.vinn')).toHaveCount(0);
  await expect(field('V(vinp)')).toBeFocused();
  await expect(field('V(vinp)')).toHaveValue('1.1');
});

test('the rows of a phone show the ends below their name', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 900 });
  const { outside, cell, ends, find } = await open(page, STAGE);
  await find.click();
  await ends('CL');
  const [section, vdd] = [await outside.boundingBox(), await cell('VDD').boundingBox()];
  expect(vdd!.width).toBeCloseTo(section!.width, -1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(400);
  await outside.screenshot({ path: `${SCREENS}/works-over-phone.png` });
});
