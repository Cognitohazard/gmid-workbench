// The two sides of a sheet: the design with its numbers, and what its circuit can do with other numbers in the
// ranges of its choices. The numbers are the synthetic device's.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { inPanel, typeValue, valueField, whole } from './circuit';
import { addSheet, designList, loadDemoPair, loadSheetFile, open, sideTab } from './helpers';

const verdict = (sp: Locator) => sp.locator('[data-topology-verdict]');
const line = (sp: Locator) => sp.locator('[data-topology-line]');
/** The row of a choice, by its address in the design. */
const choice = (sp: Locator, address: string) => sp.locator(`[data-choice-row="${address}"]`);
/** A field on the side of the topology, by its name for a screen reader. */
const field = (sp: Locator, name: string) => sp.getByLabel(name, { exact: true });
const tick = (sp: Locator, name: string) => field(sp, `${name} may change`);

async function type(sp: Locator, name: string, text: string) {
  await field(sp, name).fill(text);
  await field(sp, name).press('Enter');
}

/** The 5T OTA of the library with these values, on the side of the topology. */
async function ota(page: Page, values: Record<string, string> = {}): Promise<Locator> {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = page.locator('.sheet').last();
  for (const [name, text] of Object.entries(values)) await typeValue(sp, name, text);
  await sideTab(sp, 'topology').click();
  return sp;
}

test('each side has its verdict, and a click on the other side changes no number', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA');
  const sp = page.locator('.sheet').last();
  await typeValue(sp, 'gain', '150');
  await expect(sideTab(sp, 'design')).toContainText('non-compliant');
  await expect(sideTab(sp, 'design')).toContainText('complies at 0 of 3 corners');
  await expect(sideTab(sp, 'topology')).toContainText('undetermined');
  const numbers = () =>
    sp
      .locator('[data-file-design] input.num')
      .evaluateAll((fields) => fields.map((f) => (f as HTMLInputElement).value));
  const before = await numbers();

  await sideTab(sp, 'design').focus();
  await page.keyboard.press('ArrowRight');
  await expect(sideTab(sp, 'topology')).toBeFocused();
  await expect(sideTab(sp, 'topology')).toHaveAttribute('aria-selected', 'true');
  await expect(line(sp)).toHaveText(
    'Undetermined at tt · this design misses offset and gain, and other values were not tried',
  );
  // Only the open side is on the page, so a value has one field at a time.
  await expect(sp.locator('[data-file-design]')).toHaveCount(0);
  await expect(field(sp, 'gain')).toHaveValue('150');
  await expect(sp.locator('[data-target]')).toHaveCount(5);
  await expect(sp.locator('[data-choice-row]')).toHaveCount(7);
  await expect(choice(sp, 'in.gm_id').locator('[data-now]')).toHaveText('16');
  await page.screenshot({ path: 'e2e/__screens__/topology.png' });

  await sideTab(sp, 'design').click();
  await expect(sp.locator('[data-verdict-sentence]')).toContainText('Non-compliant');
  expect(await numbers()).toEqual(before);
  expect(errors).toEqual([]);
});

test('a design that meets every target makes the topology feasible, also after a number is changed', async ({
  page,
}) => {
  await open(page, whole({ gain: 15 }));
  const sp = inPanel(page).panel;
  await expect(verdict(sp)).toHaveAttribute('data-verdict', 'feasible');
  await sideTab(sp, 'topology').click();
  await expect(line(sp)).toContainText('Feasible at tt · this design meets every target');

  // A gm/ID that misses the gain is another design of the same question.
  await sideTab(sp, 'design').click();
  await typeValue(sp, 'gm/ID of M1', '8');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await sideTab(sp, 'topology').click();
  await expect(line(sp)).toHaveText(
    /^Feasible at tt · an earlier design with [\d.]+\sµA and [\d.]+\sµm² meets every target\s*! 4 warnings$/,
  );

  // It counts as long as its own numbers are in the ranges.
  await type(sp, 'Highest gm/ID of M1', '20');
  await expect(line(sp)).toContainText('an earlier design');
  await type(sp, 'Highest gm/ID of M1', '9');
  await expect(verdict(sp)).toHaveAttribute('data-verdict', 'undetermined');
  await expect(line(sp)).toContainText('this design misses');
  await type(sp, 'Highest gm/ID of M1', '20');
  await expect(verdict(sp)).toHaveAttribute('data-verdict', 'feasible');
  // The gm/ID that is held is not the one of the earlier design.
  await tick(sp, 'gm/ID of M1').uncheck();
  await expect(verdict(sp)).toHaveAttribute('data-verdict', 'undetermined');
});

test('a choice outside its range does not make the topology feasible', async ({ page }) => {
  await open(page, whole());
  const sp = inPanel(page).panel;
  await sideTab(sp, 'topology').click();
  await type(sp, 'Lowest gm/ID of M1', '14');
  await expect(line(sp)).toHaveText(
    /^Undetermined at tt · this design meets every target, but gm\/ID of M1 is outside its range\s*! 3 warnings$/,
  );
  await expect(sideTab(sp, 'design')).toContainText('compliant');
  // Without its tick, the number stays where it is, and it has no range.
  await tick(sp, 'gm/ID of M1').uncheck();
  await expect(verdict(sp)).toHaveAttribute('data-verdict', 'feasible');
});

test('a range that lacks an end is named, and its name leads to the empty field', async ({
  page,
}) => {
  const sp = await ota(page);
  await expect(sp.locator('[data-without-end]')).toHaveCount(0);
  await type(sp, 'Highest Itail', '');
  await expect(sp.locator('[data-without-end]')).toHaveText(/· 1 range without an end: Itail$/);
  await expect(field(sp, 'Highest Itail')).not.toHaveAttribute('placeholder');
  // The end of a length is the end of its table.
  await type(sp, 'Highest L of in, inr', '');
  await expect(field(sp, 'Highest L of in, inr')).toHaveAttribute('placeholder', 'table');
  await expect(sp.locator('[data-without-end]')).toHaveText(/· 1 range without an end: Itail$/);
  await field(sp, 'Lowest L of in, inr').focus();
  await sp.locator('[data-without-end] button').click();
  await expect(field(sp, 'Highest Itail')).toBeFocused();
  await expect(field(sp, 'Highest Itail')).toHaveClass(/left/);
  await type(sp, 'Highest Itail', '100u');
  await expect(sp.locator('[data-without-end]')).toHaveCount(0);
});

test('a reversed range is marked at its two ends, and its name leads there', async ({ page }) => {
  const sp = await ota(page);
  await type(sp, 'Lowest L of ldr, ld', '3u');
  const ends = ['Lowest', 'Highest'].map((end) => field(sp, `${end} L of ldr, ld`));
  const row = choice(sp, 'L_ld');
  for (const end of ends) await expect(end).toHaveAttribute('aria-invalid', 'true');
  await expect(row).toContainText('The lowest value is above the highest.');
  await expect(line(sp)).toContainText('1 to correct: L of ldr, ld');
  await line(sp).getByRole('button', { name: 'L of ldr, ld' }).click();
  await expect(ends[0]).toBeFocused();
  await expect(sideTab(sp, 'topology')).toHaveAttribute('aria-selected', 'true');
  // The design has no corners to count until the range is corrected.
  await expect(sp.locator('[data-compliance]')).toHaveCount(0);
  await type(sp, 'Highest L of ldr, ld', '4u');
  for (const end of ends) await expect(end).not.toHaveAttribute('aria-invalid');
  await expect(sp.locator('[data-compliance]')).toHaveText(/^complies at/);
});

test('a target that is missed is named, although another corner has no number for it', async ({
  page,
}) => {
  const file = whole({ gain: 50 });
  const params = file.params.map((p) =>
    p.name === 'V_vinp' ? { ...p, operatingRange: { min: 0.6 } } : p,
  );
  await open(page, { ...file, params });
  const sp = inPanel(page).panel;
  await expect(sideTab(sp, 'design')).toContainText(/complies at 0 of 3 corners · 1 undetermined/);
  await sideTab(sp, 'topology').click();
  await expect(line(sp)).toContainText(
    'Undetermined at tt · this design misses Av, and other values were not tried',
  );
});

test('a sheet without a critical requirement says so', async ({ page }) => {
  const file = whole();
  const checks = file.checks.map((check) => ({ ...check, kind: 'advisory' }));
  await open(page, { ...file, checks });
  const sp = inPanel(page).panel;
  await sideTab(sp, 'topology').click();
  await expect(line(sp)).toContainText('Feasible at tt · the sheet has no target');
  await expect(sp.locator('[data-target]')).toHaveCount(0);
  await expect(sp).toContainText('No critical requirement');
});

test('each side keeps its place, and another design keeps the side', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  const sp = await ota(page);
  const top = () => sp.evaluate((el) => el.scrollTop);
  await sideTab(sp, 'design').click();
  await sp.evaluate((el) => (el.scrollTop = 300));
  await sideTab(sp, 'topology').click();
  await sp.evaluate((el) => (el.scrollTop = 60));
  await sideTab(sp, 'design').click();
  await expect.poll(top).toBe(300);
  await sideTab(sp, 'topology').click();
  await expect.poll(top).toBe(60);

  await designList(sp).locator('.qtrigger').click();
  await designList(sp).getByRole('option', { name: '+ design' }).click();
  await expect(line(sp)).toContainText('left to set');
  await expect(sideTab(sp, 'topology')).toHaveAttribute('aria-selected', 'true');
});

test('a choice without its tick keeps its number, and a reload keeps the tick and the side', async ({
  page,
}) => {
  const sp = await ota(page);
  const pairLength = choice(sp, 'L_in');
  await tick(sp, 'L of in, inr').uncheck();
  await expect(pairLength).toContainText('stays');
  await expect(field(sp, 'L of in, inr')).toHaveValue('1 µ');
  await expect(field(sp, 'Lowest L of in, inr')).toHaveCount(0);
  await type(sp, 'L of in, inr', '2u');
  await expect(tick(sp, 'L of in, inr')).not.toBeChecked();

  await page.reload();
  await expect(sideTab(sp, 'topology')).toHaveAttribute('aria-selected', 'true');
  await expect(tick(sp, 'L of in, inr')).not.toBeChecked();
  await expect(field(sp, 'L of in, inr')).toHaveValue('2 µ');

  // The two sides have one number and one `Undo`, which takes a tick back too.
  await sideTab(sp, 'design').click();
  await expect(valueField(sp, 'L of in')).toHaveValue('2 µ');
  await sideTab(sp, 'topology').click();
  const undo = sp.getByRole('button', { name: 'Undo', exact: true });
  await tick(sp, 'gm/ID of in').uncheck();
  await undo.click();
  await expect(tick(sp, 'gm/ID of in')).toBeChecked();
  await type(sp, 'Lowest gm/ID of in', '8');
  await sideTab(sp, 'design').click();
  await undo.click();
  await sideTab(sp, 'topology').click();
  await expect(field(sp, 'Lowest gm/ID of in')).toHaveValue('6');
});

test('a gm/ID that is cleared keeps its range and its tick for the next number', async ({
  page,
}) => {
  const sp = await ota(page);
  const name = 'gm/ID of in';
  await type(sp, `Lowest ${name}`, '8');
  await sideTab(sp, 'design').click();
  await typeValue(sp, name, '');
  await expect(sp.locator('[data-file-design]')).toBeVisible();
  await expect(valueField(sp, name)).toHaveValue('');
  await typeValue(sp, name, '15');
  await sideTab(sp, 'topology').click();
  await expect(field(sp, `Lowest ${name}`)).toHaveValue('8');
  await expect(field(sp, `Highest ${name}`)).toHaveValue('18');

  // Without its tick, the row keeps its one field while it is empty, and the question waits for the number.
  await tick(sp, name).uncheck();
  await type(sp, name, '');
  await expect(tick(sp, name)).not.toBeChecked();
  await expect(line(sp)).toContainText(`1 left to set: ${name}`);
  await line(sp).getByRole('button', { name }).click();
  await expect(field(sp, name)).toBeFocused();
  await type(sp, name, '14');
  await expect(tick(sp, name)).not.toBeChecked();
  await tick(sp, name).check();
  await expect(field(sp, `Lowest ${name}`)).toHaveValue('8');

  // Another quantity takes the place of the gm/ID and of its range.
  await sideTab(sp, 'design').click();
  const row = sp.locator('[data-row]', { has: page.getByLabel(name, { exact: true }) }).first();
  await row.locator('.qtrigger').click();
  await row.locator('.qopt[data-value="W"]').click();
  await expect(sp.locator('[data-verdict-sentence]')).toContainText('1 left to set: W of in');
});

test('a tick that has to stay gives its reason on a click', async ({ page }) => {
  const sp = await ota(page, { 'gm/ID of in': 'find' });
  const reason = sp.locator('[data-kept]');
  await tick(sp, 'gm/ID of in').click();
  await expect(tick(sp, 'gm/ID of in')).toBeChecked();
  await expect(reason).toHaveText('The tool finds this value, so there is no number to hold.');

  await sideTab(sp, 'design').click();
  await typeValue(sp, 'gm/ID of in', '16');
  await sideTab(sp, 'topology').click();
  const ticks = sp.locator('[data-choice-row] input[type="checkbox"]');
  for (let i = 0; i < 6; i++) await ticks.nth(i).uncheck();
  await ticks.nth(6).click();
  await expect(ticks.nth(6)).toBeChecked();
  await expect(reason).toHaveText(
    'At least one choice has to change. With none, This design has the answer.',
  );
});

test('a sheet with only choices open shows the topology first, and typing keeps the side', async ({
  page,
}) => {
  const file = whole();
  const params = file.params.map((p) =>
    ['L_M1', 'gm_id_M1', 'gm_id_M3'].includes(p.name) ? { ...p, value: undefined } : p,
  );
  await page.goto('/');
  await loadDemoPair(page);
  await loadSheetFile(page, { ...file, params });
  const sp = page.locator('.sheet').first();
  await expect(sideTab(sp, 'topology')).toHaveAttribute('aria-selected', 'true');
  await expect(sideTab(sp, 'design')).toContainText('3 open');
  await expect(line(sp)).toHaveText(
    /^Undetermined at tt · 3 choices are open, and no values were tried$/,
  );

  // An empty target stops the question. Its name leads to its field here, and the one of a supply leads to the
  // other side.
  await type(sp, 'Av', '');
  await expect(line(sp)).toContainText('1 left to set: Av');
  await line(sp).getByRole('button', { name: 'Av' }).click();
  await expect(field(sp, 'Av')).toBeFocused();
  await expect(sideTab(sp, 'topology')).toHaveAttribute('aria-selected', 'true');
  await sideTab(sp, 'design').click();
  await typeValue(sp, 'bias current', '');
  await sideTab(sp, 'topology').click();
  await line(sp).getByRole('button', { name: 'bias current' }).click();
  await expect(sideTab(sp, 'design')).toHaveAttribute('aria-selected', 'true');
  await expect(valueField(sp, 'bias current')).toBeFocused();
});

test('an empty sheet of the library opens on the design', async ({ page }) => {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page, '5T OTA', { empty: true });
  const sp = page.locator('.sheet').last();
  await expect(sideTab(sp, 'design')).toHaveAttribute('aria-selected', 'true');
  await expect(sideTab(sp, 'design')).toHaveText(/^This design \? undetermined\s*$/);
  await sideTab(sp, 'topology').click();
  await expect(sp.locator('[data-choice-row]')).toHaveCount(7);
  await expect(line(sp)).toContainText('left to set');
});

test('on a phone the tabs share the width, and the count of the corners stands below the line', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  const sp = await ota(page);
  const [one, other] = [sideTab(sp, 'design'), sideTab(sp, 'topology')];
  const [a, b] = [(await one.boundingBox())!, (await other.boundingBox())!];
  expect(Math.abs(a.width - b.width)).toBeLessThan(12);
  expect(a.y).toBeCloseTo(b.y, 0);
  expect(await sp.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'e2e/__screens__/topology-phone.png' });

  await one.click();
  const count = (await sp.locator('[data-compliance]').boundingBox())!;
  const sentence = (await sp.locator('[data-verdict-sentence]').boundingBox())!;
  expect(count.y).toBeGreaterThanOrEqual(sentence.y + sentence.height);
});
