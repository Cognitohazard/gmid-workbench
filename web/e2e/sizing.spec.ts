import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  biasField,
  chartMenu,
  confirmImport,
  dashMenu,
  lengthSwitches,
  loadDemo,
  openNoise,
  pickQuantity,
  pointOnCurve,
  selectTable,
  setBias,
  sizingFields,
  sizingRow,
  storedTables,
  sweepAlong,
  typeLength,
  typeSizing,
} from './helpers';

const SCREENS = 'e2e/__screens__';

// The operating point and the size of one transistor in the Viewer: its fields, what the tool says at
// each of them, and the point and the length that the charts draw for it.

const field = sizingRow;
const lengthField = (page: Page) => field(page, 'l').locator('input');
/** What stands under the field of a quantity: what gives its value, and the limits on it. */
const under = (page: Page, k: string) => sizingFields(page).locator(`[data-under="${k}"]`);
const toSet = (page: Page) => sizingFields(page).locator('[data-to-set]');
const release = (page: Page, name: string) =>
  sizingFields(page)
    .getByRole('button', { name: `release ${name}`, exact: true })
    .click();
const said = (page: Page, place: string) => sizingFields(page).locator(`[data-note="${place}"]`);

/** Load a table from the text of a fixture, changed by `edit`. */
async function loadEdited(page: Page, name: string, edit: (csv: string) => string) {
  const csv = readFileSync(`e2e/fixtures/${name}`, 'utf8');
  await page.locator('.load input[type=file]').setInputFiles({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from(edit(csv)),
  });
  await confirmImport(page);
}

test('size: gm/ID and ID give the width, VGS, the noise and the matching', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  const col = sizingFields(page);
  await expect(col.locator('h3')).toHaveText([/^Operating point/, /^Size/, 'At this point']);
  // The length and the two voltages are typed, and two values are missing.
  await expect(toSet(page)).toHaveText('2 left to set · type any two, such as gm/ID and ID');

  // gm/ID = 15 (below the demo's ~30 ceiling) at ID = 100 µA.
  await typeSizing(page, { gm_id: '15', id: '100u' });
  await expect(field(page, 'W').locator('input')).toHaveValue(/ [nµ]$/); // solved a width
  await expect(col.locator('[data-size="ok"]')).toHaveText('✓'); // inside the table

  // One bias, shared with the charts: a value outside the table is read at its end, and the field
  // says so.
  await setBias(page, 'vds', '5');
  await expect(biasField(page, 'vds')).toHaveValue('1.2');
  await expect(said(page, 'vds')).toHaveText(
    'VDS = 5\u00a0V is outside the table. The transistor is read at VDS = 1.2\u00a0V, where the ' +
      'table ends.',
  );
  // The copied report says it too.
  await col.getByRole('button', { name: 'Copy sizing' }).click();
  expect((await page.evaluate(() => navigator.clipboard.readText())).split('\n')).toContain(
    '# warning: vds = 5 V is outside the table. The transistor is read at vds = 1.2 V, where the ' +
      'table ends.',
  );
  await setBias(page, 'vds', '800m');
  await expect(said(page, 'vds')).toHaveCount(0);

  // The noise and the matching are folded, and the closed line gives the thermal noise.
  const fold = col.locator('[data-noise]');
  await expect(fold.locator('summary')).toContainText('Noise and matching');
  await expect(fold.locator('summary .v')).toContainText('V/√Hz');
  await expect(fold.locator('.budget')).toBeHidden();
  await openNoise(page);
  await expect(fold.locator('[data-figure="sigmaVos"]')).toBeVisible();
  // A percentage carries no SI prefix: σ(I)/I reads in plain percent, never milli-percent.
  await expect(fold.locator('[data-figure="sigmaIrel"]')).toHaveText(/^\s*\d+(\.\d+)?\u00a0%\s*$/);
  // The demo declares neither Pelgrom coefficient: each is labelled a placeholder on its own, and
  // the figures say what rests on them.
  for (const c of ['avth', 'abeta'])
    await expect(fold.locator(`[data-from="${c}"]`)).toHaveText(
      'placeholder: type your foundry’s value',
    );
  const rests = fold.locator('[data-match-note]');
  await expect(rests).toContainText('AVT and Aβ are generic placeholders');
  await expect(rests).toContainText('every σ above rests');
  // It names the coefficients as their fields are labelled.
  await expect(rests.locator('sub').first()).toHaveText('VT');
  // The density says where its γ comes from: the demo table stores a gamma column of its own.
  await expect(fold.locator('.noise .from').first()).toHaveText('γ from the table');
  // The noise over the band holds thermal and flicker noise, so a higher 1/f corner raises it.
  const rms = fold.locator('[data-figure="rms"]');
  const rms0 = await rms.textContent();
  await fold.locator('#sz-fco').fill('100meg');
  await expect(rms).not.toHaveText(rms0 ?? '');
  await expect(fold.locator('[data-rms-from]')).toHaveText('band · corner entered');
  // The offset follows the matching coefficient.
  const sigVth = fold.locator('[data-figure="sigmaVth"]');
  const before = await sigVth.textContent();
  await fold.locator('#sz-avth').fill('8');
  await expect(sigVth).not.toHaveText(before ?? '');
  // A typed A_VT is labelled as entered. A_β alone is still a placeholder, and only the figures that
  // read it are said to rest on it.
  await expect(fold.locator('[data-from="avth"]')).toHaveText('entered');
  await expect(rests).toContainText('Aβ is a generic placeholder (1\u00a0%·µm)');
  await expect(rests).toContainText('σ(Vos) and σ(I)/I above rest');
  // The noise does not read the matching: a coefficient that is not a number hides the matching alone.
  await fold.locator('#sz-avth').fill('oops');
  await expect(fold.locator('.budget')).toHaveCount(0);
  await expect(fold.locator('.noise')).toContainText('V/√Hz');
  await expect(fold.getByRole('alert')).toBeVisible();
  await fold.locator('#sz-avth').fill('4');
  await expect(fold.locator('.budget')).toHaveCount(1);
  await page.screenshot({ path: `${SCREENS}/viewer-sizing.png` });

  // A gm/ID above what this length reaches gives no size, and says what the length reaches.
  await typeSizing(page, { gm_id: '60' });
  await expect(field(page, 'gm_id')).toHaveAttribute('data-state', 'bad');
  await expect(col.locator('[data-outside]')).toHaveText(
    /^gm\/ID is 60\. At this L the table has [\d.]+ to [\d.]+\.$/,
  );

  // What is typed survives a reload with the bench.
  await page.reload();
  await expect(field(page, 'gm_id').locator('input')).toHaveValue('60');
  await expect(field(page, 'id').locator('input')).toHaveValue('100 µ');
});

test('size: fT sets the operating point, and an unreachable one names the lengths that do', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const col = sizingFields(page);
  // The demo's fT reaches ~171 GHz at L = 180 nm and only ~1.3 GHz at L = 2 µm, so the shortest
  // device meets 30 GHz and the longest cannot.
  await typeLength(page, '2u');
  await typeSizing(page, { ft: '30G', id: '100u' });
  // The field turns red, and the reason under it gives the range in engineering notation.
  const none = col.locator('[data-no-size], [data-outside]');
  await expect(field(page, 'ft')).toHaveAttribute('data-state', 'bad');
  await expect(none).toHaveText(
    /^fT is 30\u00a0GHz\. At this L the table has at most [\d.]+\u00a0GHz, at gm\/ID [\d.]+\.$/,
  );
  await expect(col.locator('[data-fix]')).toHaveText('works at L = 180\u00a0nm');
  // With no size there is no point on the charts and no number in the fields.
  await expect(page.locator('.grid .pchart').first()).toHaveAttribute('data-point', '');
  await expect(field(page, 'W').locator('input')).toHaveValue('');

  await typeLength(page, '180n');
  await expect(none).toHaveCount(0);
  await expect(col.locator('[data-size="ok"]')).toBeVisible();
  // fT is typed. gm/ID follows from it, so its field is read-only and says what sets it.
  await expect(under(page, 'gm_id')).toHaveText('fT sets it');
  await expect(field(page, 'ft')).toHaveAttribute('data-state', 'typed');
  await expect(field(page, 'gm_id').locator('input')).not.toHaveValue('');
  await expect(field(page, 'gm_id').locator('input')).toHaveAttribute('readonly', '');

  // The range of a current is the one at the typed W, so the reason names W too.
  await typeSizing(page, { ft: '' });
  await typeSizing(page, { id: '1', W: '1u' });
  await expect(field(page, 'id')).toHaveAttribute('data-state', 'bad');
  await expect(none).toContainText('At this L and W the table has at most');
  await typeSizing(page, { W: '' });
  await typeSizing(page, { ft: '30G' });

  // Without a size, fT still sets the operating point, and gm/ID takes no typing beside it.
  await typeSizing(page, { id: '' });
  await expect(field(page, 'gm_id')).toHaveAttribute('data-state', 'solved');
  await expect(toSet(page)).toHaveText('1 left to set · type ID, W or gm');
});

/** The demo device with a gm/gds that rises and falls along V_GS, as that of a long transistor does. */
const loadPeaked = (page: Page) =>
  loadEdited(page, 'demo-coarse.mostab.csv', (csv) => {
    const lines = csv.split('\n');
    const header = lines.findIndex((l) => l !== '' && !l.startsWith('#'));
    const [vgs, gds] = ['VGS', 'GDS'].map((c) => lines[header].split(',').indexOf(c));
    return lines
      .map((line, i) => {
        const cells = line.split(',');
        if (i > header && line !== '')
          cells[gds] = String(
            Number(cells[gds]) * (1 + 10 ** ((0.45 - Number(cells[vgs])) / 0.15)),
          );
        return cells.join(',');
      })
      .join('\n');
  });

test('size: two transistors with one gm/gds, of which the smaller one is used', async ({
  page,
}) => {
  await page.goto('/');
  await loadPeaked(page);
  const col = sizingFields(page);
  await typeSizing(page, { id: '10u', gm_gds: '15' });
  const [width, gmId] = ['W', 'gm_id'].map((q) => field(page, q).locator('input'));
  await expect(width).not.toHaveValue('');
  const [used, point] = [await width.inputValue(), Number(await gmId.inputValue())];
  await expect(under(page, 'gm_id')).toHaveText('gm/gds sets it');

  // The other one stands under the width, and as a grey point on each chart.
  const also = col.locator('[data-also]');
  await expect(also).toContainText('also fits');
  const chart = page.locator('.grid .pchart').first();
  await expect(chart).toHaveAttribute('data-other-points', '1');

  // Why the first one is used, and what lies between the two.
  await also.getByRole('button', { name: 'also fits' }).click();
  const list = page.locator('[data-also-fits]');
  await expect(list).toContainText(
    'Two transistors have a gm/gds of 15. The one with the smaller current × area is used.',
  );
  await expect(list.locator('tbody tr')).toHaveCount(2);
  await expect(list).toContainText(
    /Between them, gm\/gds is higher, up to [\d.]+\. gm\/gds ≥ 15 leaves gm\/ID from [\d.]+ to [\d.]+\./,
  );
  await page.keyboard.press('Escape');

  // A limit on gm/ID takes the other one, and without the limit the first one is back.
  await also.getByRole('button', { name: 'use this one' }).click();
  await expect(also).toHaveCount(0);
  await expect(width).not.toHaveValue(used);
  expect(Number(await gmId.inputValue())).toBeGreaterThan(point);
  const limit = under(page, 'gm_id').getByRole('textbox', { name: 'at least gm/ID' });
  await expect(limit).toHaveValue(/^[\d.]+$/);
  await limit.fill('');
  await limit.press('Enter');
  await expect(width).toHaveValue(used);
  await expect(also).toHaveCount(1);

  // A gm/gds above the whole curve is out of reach.
  await typeSizing(page, { gm_gds: '400' });
  await expect(col.locator('[data-outside]')).toContainText(
    'gm/gds is 400. At this L the table has at most',
  );
});

test('size: what the typed values fix is worked out, and a released value opens its fields', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const col = sizingFields(page);

  // gm/ID fixes the operating point, and no size.
  await typeSizing(page, { gm_id: '15' });
  await expect(toSet(page)).toHaveText('1 left to set · type ID, W or gm');
  for (const k of ['ft', 'gm_gds', 'vgs', 'id_w']) {
    await expect(field(page, k)).toHaveAttribute('data-state', 'solved');
    await expect(field(page, k).locator('input')).not.toHaveValue('');
  }
  for (const k of ['id', 'W', 'gm'])
    await expect(field(page, k)).toHaveAttribute('data-state', 'open');

  await typeSizing(page, { id: '10u' });
  await expect(toSet(page)).toHaveCount(0);
  // The others are read-only, in engineering notation with the prefix only, because the unit stands beside
  // the field.
  for (const k of ['ft', 'gm_gds', 'gm', 'W', 'vgs']) {
    await expect(field(page, k)).toHaveAttribute('data-state', 'solved');
    await expect(field(page, k).locator('input')).toHaveAttribute('readonly', '');
  }
  await expect(field(page, 'gm').locator('input')).toHaveValue('150 µ');
  await expect(field(page, 'W').locator('input')).toHaveValue(/^\d+(\.\d+)? [nµ]$/);
  await expect(field(page, 'vgs').locator('input')).toHaveValue(/ m$/);

  // A released value leaves what still follows from the others.
  await release(page, 'gm/ID');
  await expect(field(page, 'gm_id').locator('input')).toBeFocused();
  for (const k of ['gm_id', 'ft', 'gm_gds', 'gm', 'W', 'vgs']) {
    await expect(field(page, k)).toHaveAttribute('data-state', 'open');
    await expect(field(page, k).locator('input')).toHaveValue('');
  }

  // A gm and a current give the gm/ID. The two set it together.
  await typeSizing(page, { gm: '150u' });
  await expect(field(page, 'gm_id').locator('input')).toHaveValue('15');
  await expect(under(page, 'gm_id')).toHaveText('ID and gm set it');

  // Text that is not a number says so at its field and counts as no value.
  await release(page, 'gm');
  await typeSizing(page, { W: 'ten' });
  await expect(field(page, 'W')).toHaveAttribute('data-state', 'bad');
  await expect(col.getByRole('alert')).toHaveCount(1);
  await expect(toSet(page)).toContainText('1 left to set');
});

test('size: a V_DS that the typed values hardly fix says so, and can be typed in place of one', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const Vds = field(page, 'vds').locator('input');
  await typeLength(page, '2u');
  await typeSizing(page, { gm_id: '14', id: '20u' });
  const [W, gm] = await Promise.all(
    ['W', 'gm'].map((q) => field(page, q).locator('input').inputValue()),
  );
  await release(page, 'gm/ID');
  await typeSizing(page, { W });
  await release(page, 'VDS');
  await typeSizing(page, { gm });
  await expect(under(page, 'vds')).toHaveText('gm sets it');
  const hint = sizingFields(page).locator('[data-hint]');
  await expect(hint).toHaveText(/^1 % of gm moves it by .*V\.\s+Type VDS in place of gm or ID\.$/);
  await hint.locator('.moves').click();
  await expect(page.getByRole('group', { name: 'what moves it' })).toContainText(
    'almost the same thing',
  );
  await page.keyboard.press('Escape');

  // The number stays, and the gm follows from it.
  const found = await Vds.inputValue();
  await hint.locator('[data-in-place-of="gm"]').click();
  await expect(Vds).toBeFocused();
  await expect(Vds).toHaveValue(found);
  await expect(field(page, 'vds')).toHaveAttribute('data-state', 'typed');
  await expect(field(page, 'gm')).toHaveAttribute('data-state', 'solved');
  await expect(field(page, 'gm').locator('input')).toHaveValue(gm);
  await expect(hint).toHaveCount(0);
});

test('size: the list of quantities is as wide as the column of the fields', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  const col = sizingFields(page);
  await col.getByRole('button', { name: '+ quantity' }).click();
  const list = col.getByRole('listbox');
  await expect(list).toBeVisible();
  for (const box of [col, list])
    expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test('size: an open length takes a limit on gm/gds, and no exact value between two lengths', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const L = lengthField(page);
  await typeSizing(page, { gm_id: '15', id: '10u' });
  const gain = field(page, 'gm_gds').locator('input');
  // The values of a table file can come a moment after its name.
  await expect(gain).not.toHaveValue('');
  const at180 = parseFloat(await gain.inputValue());

  await release(page, 'L');
  await expect(L).toHaveValue('');
  await expect(toSet(page)).toHaveText('1 left to set · type L, W or gm/gds');
  // Only the gm still follows from what is typed.
  await expect(field(page, 'gm').locator('input')).toHaveValue('150 µ');
  await expect(gain).toHaveValue('');

  // The shortest length of the table that reaches the limit.
  await gain.fill(`>= ${(at180 * 1.5).toPrecision(3)}`);
  await gain.press('Enter');
  await expect(L).toHaveValue('500 n');
  await expect(L).toHaveAttribute('readonly', '');
  await expect(under(page, 'l')).toHaveText('gm/gds sets it');
  await expect(page.locator('[data-lengths] .own')).toHaveText('500\u00a0nm');
  expect(parseFloat(await gain.inputValue())).toBeGreaterThan(at180 * 1.5);

  // A limit that no length reaches.
  const limit = under(page, 'gm_gds').locator('input');
  await limit.fill('5k');
  await limit.press('Enter');
  await expect(sizingFields(page).locator('[data-outside]')).toHaveText(
    'No length of the table gives a gm/gds of at least 5000.',
  );
  await expect(L).toHaveValue('');
  await limit.fill('');
  await limit.press('Enter');

  // No length of the table has this gm/gds, so the tool offers it as a limit.
  const wanted = String(Math.round(at180 * 1.2));
  await typeSizing(page, { gm_gds: wanted });
  const refusal = sizingFields(page).locator('[data-outside]');
  await expect(refusal).toContainText(
    `A found L comes in steps, so gm/gds can't be exactly ${wanted}.`,
  );
  await expect(field(page, 'gm_gds')).toHaveAttribute('data-state', 'bad');
  await expect(L).toHaveValue('');
  await expect(field(page, 'W').locator('input')).toHaveValue('');
  await refusal.getByRole('button', { name: `require at least ${wanted}` }).click();
  await expect(refusal).toHaveCount(0);
  await expect(L).toHaveValue('500 n');
  await expect(limit).toHaveValue(wanted);
  expect(parseFloat(await gain.inputValue())).toBeGreaterThan(Number(wanted));

  // A reload keeps what is typed, the limit and what is released.
  await page.reload();
  await expect(L).toHaveValue('500 n');
  await expect(L).toHaveAttribute('readonly', '');
});

test('size: an open drain voltage follows from the five typed values', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await setBias(page, 'vds', '600m');
  await typeSizing(page, { gm_id: '15', id: '10u' });
  const gain = await field(page, 'gm_gds').locator('input').inputValue();
  await release(page, 'VDS');
  await expect(toSet(page)).toHaveText('1 left to set · type VDS, W or gm/gds');
  await typeSizing(page, { gm_gds: gain });
  await expect(under(page, 'vds')).toHaveText('gm/gds sets it');
  const vds = await biasField(page, 'vds').inputValue();
  expect(parseFloat(vds) / 600).toBeCloseTo(1, 1);
  await expect(toSet(page)).toHaveCount(0);

  // The gm/ID of this table does not change with V_DS, so a gate voltage beside it gives none.
  await typeSizing(page, { gm_gds: '' });
  await typeSizing(page, { vgs: '0.6' });
  await expect(sizingFields(page).locator('[data-outside]')).toHaveText(
    /^No VDS from .* to .* was found that gives these values together\.$/,
  );
});

test('size: any other quantity of the table gets a row, and sets the transistor there', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const add = sizingFields(page).getByRole('button', { name: '+ quantity' });
  await add.click();
  // Typed letters shorten the list.
  await page.getByRole('textbox', { name: 'Find a quantity' }).fill('output res');
  await expect(sizingFields(page).getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  const ro = field(page, 'ro').locator('input');
  await expect(ro).toBeFocused();
  await ro.fill('200k');
  await typeSizing(page, { gm_id: '15' });
  await expect(field(page, 'W').locator('input')).not.toHaveValue('');
  await page.reload();
  await expect(ro).toHaveValue('200 k');
  // The first press takes the value away, and the second one the row.
  await release(page, 'ro');
  await expect(ro).toHaveValue('');
  await sizingFields(page).getByRole('button', { name: 'remove ro' }).click();
  await expect(field(page, 'ro')).toHaveCount(0);
});

test('size: a coefficient that is a placeholder, not from the process, reads amber with its note', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const fold = await openNoise(page);
  const box = (id: string) => fold.locator('.fld', { has: page.locator(`#sz-${id}`) });
  // The demo declares no Pelgrom coefficients: both fields are in the amber placeholder state. They
  // can be typed before a size exists.
  for (const c of ['avth', 'abeta']) await expect(box(c)).toHaveClass(/\bout\b/);
  await expect(fold.locator('[data-from="abeta"]')).toHaveClass(/\bout\b/);
  // The value of the foundry takes the place of the placeholder.
  await fold.locator('#sz-abeta').fill('0.8');
  await expect(box('abeta')).not.toHaveClass(/\bout\b/);
  await expect(fold.locator('[data-from="abeta"]')).toHaveText('entered');
  await expect(box('avth')).toHaveClass(/\bout\b/);
});

test('size: a wide transistor is given as copies in parallel near the width of the table', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const copies = sizingFields(page).locator('[data-copies]');
  await typeSizing(page, { gm_id: '15', id: '1u' });
  await expect(field(page, 'W').locator('input')).not.toHaveValue('');
  await expect(copies).toHaveCount(0);
  await typeSizing(page, { id: '10m' });
  await expect(copies).toHaveText(
    /^\s*\d+ × [\d.]+\u00a0nm in parallel, each [+−][\d.]+% vs table W/,
  );
});

test('length: any length inside the table, and one outside is refused with the reason', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  const L = lengthField(page);
  await expect(L).toHaveValue('180 n');
  // Between two stored lengths: the charts draw its curve, and its switch joins the others.
  await typeLength(page, '300n');
  await expect(L).toHaveValue('300 n');
  await expect(lengthSwitches(page)).toHaveText([
    '180\u00a0nm',
    '300\u00a0nm',
    '500\u00a0nm',
    '1\u00a0µm',
    '2\u00a0µm',
  ]);
  await expect(page.locator('[data-lengths] .own')).toHaveText('300\u00a0nm');
  // The numbers are then estimates. The field says so, and the copied report too.
  const estimated = '300 nm is not in the table, so its values are estimated.';
  await expect(said(page, 'L')).toContainText(estimated);
  await typeSizing(page, { gm_id: '15', id: '100u' });
  await sizingFields(page).getByRole('button', { name: 'Copy sizing' }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.split('\n')).toContain(`# warning: ${estimated}`);
  await said(page, 'L').getByRole('button', { name: 'use 500 nm' }).click();
  await expect(L).toHaveValue('500 n');
  await expect(said(page, 'L')).toHaveCount(0);
  await typeLength(page, '300n');
  // Outside: the field keeps its text, marks it and says what the table holds and what is read.
  await typeLength(page, '100n');
  await expect(L).toHaveAttribute('aria-invalid', 'true');
  await expect(sizingFields(page).getByRole('alert')).toHaveText(
    /180\u00a0nm.*It is still 300\u00a0nm\.$/,
  );
  await expect(page.locator('[data-lengths] .own')).toHaveText('300\u00a0nm');
});

test('length: a table that does not reach the typed length is read at its shortest, and the field says so', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await typeLength(page, '300n');
  await loadEdited(page, 'demo-coarse.mostab.csv', (csv) => {
    const lines = csv.replaceAll('nmos_demo', 'nmos_long').split('\n');
    const header = lines.findIndex((l) => l !== '' && !l.startsWith('#'));
    const at = lines[header].split(',').indexOf('L');
    return lines.filter((l, i) => i <= header || Number(l.split(',')[at]) > 4e-7).join('\n');
  });
  await expect(page.locator('[data-device]')).toContainText('nmos_long');
  await expect(lengthField(page)).toHaveValue('500 n');
  await expect(said(page, 'L')).toContainText('300\u00a0nm');
  await expect(said(page, 'L')).toContainText('The transistor is read at 500\u00a0nm.');
  // The typed length comes back with a table that reaches it.
  await selectTable(page, 'nmos_demo');
  await expect(lengthField(page)).toHaveValue('300 n');
  await expect(said(page, 'L')).not.toContainText('is read at');
});

for (const [name, length] of [
  ['that the table has', '500n'],
  ['between two that the table has', '300n'],
] as const)
  test(`the point lies on the curve of its length on every chart, at a length ${name}`, async ({
    page,
  }) => {
    await page.goto('/');
    await loadDemo(page);
    await typeLength(page, length);
    await typeSizing(page, { gm_id: '14', id: '10u' });
    // One chart along another axis than gm/ID shows the point at its own place.
    await (await dashMenu(page)).locator('select.tpl').selectOption({ label: 'f_T vs I_D' });
    const charts = page.locator('.grid .pchart');
    await expect(charts).toHaveCount(5);
    const labels: string[] = [];
    for (let i = 0; i < 5; i++) {
      labels.push((await pointOnCurve(charts.nth(i), `chart ${i}`)).label);
    }
    // Each label is the value that the fields show, to the digits that a chart has room for.
    const shown = async (l: Locator) => parseFloat(await l.locator('input').inputValue());
    const gain = await shown(field(page, 'gm_gds'));
    expect(parseFloat(labels[2]) / gain).toBeCloseTo(1, 2);
    const vgs = await shown(field(page, 'vgs'));
    expect(parseFloat(labels[3]) / vgs).toBeCloseTo(1, 2);
  });

test('a quantity that grows with the width names the width of the table at its point', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await typeSizing(page, { gm_id: '14', id: '10u' });
  const p0 = page.locator('.grid .panel').first();
  const point = async () =>
    (
      JSON.parse((await p0.locator('.pchart').getAttribute('data-point')) || '{}') as {
        label?: string;
      }
    ).label;
  // A current density does not depend on the width, and a current does. The charts draw the current
  // of the width that the table was made at.
  await expect.poll(point).not.toContain('for W');
  await pickQuantity(p0.locator('.qpick').first(), 'id');
  await expect.poll(point).toContain('for W');
});

test('charts along another axis are held at the sized gate voltage, or at the one of its own field', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await sweepAlong(page, 'vds');
  const gate = page.locator('[data-gate]');
  await expect(gate).toBeVisible();
  await gate.fill('5');
  await gate.press('Enter');
  await expect(page.locator('[data-gate-note]')).toContainText('is outside the table');
  await gate.fill('600m');
  await gate.press('Enter');
  await expect(page.locator('[data-gate-note]')).toHaveCount(0);
  await expect(gate).toHaveValue('600 m');
  // The gate voltage of a sized transistor stands with the fields, so this one leaves.
  await typeSizing(page, { gm_id: '14', id: '10u' });
  await expect(field(page, 'vgs').locator('input')).not.toHaveValue('');
  await expect(gate).toHaveCount(0);
});

test('a session saved in the Sizer opens in the Viewer with its transistor and its lengths', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await expect(page.locator('.grid canvas')).toHaveCount(4);
  await storedTables(page, 1);
  // What an earlier build stored: the open view, the typed text and the lengths of each chart.
  await page.evaluate(() => {
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v6')!) as {
      view?: string;
      tabs: { auto?: boolean; lengths?: number[]; panels: { slots?: (number | null)[] }[] }[];
    };
    dash.view = 'sizer';
    delete dash.tabs[0].auto;
    delete dash.tabs[0].lengths;
    dash.tabs[0].panels[0].slots = [null, 1e-6, null, null];
    localStorage.setItem('gmid.dash.v4', JSON.stringify(dash));
    localStorage.removeItem('gmid.dash.v6');
    localStorage.setItem(
      'gmid.sizer',
      JSON.stringify({ gm_id: '15', id: '100 µ', flo: '1', fhi: '1 G', L: 5e-7, si: true }),
    );
  });
  // The layout is written when the page is left, so it is put back before the app starts.
  const stored = await page.evaluate(() => ({ ...localStorage }));
  await page.addInitScript((s) => {
    if (sessionStorage.getItem('put')) return;
    sessionStorage.setItem('put', '1');
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v as string);
  }, stored);
  await page.reload();
  await expect(page.locator('[data-view="viewer"]')).toHaveAttribute('aria-selected', 'true');
  await expect(field(page, 'gm_id').locator('input')).toHaveValue('15');
  await expect(field(page, 'id').locator('input')).toHaveValue('100 µ');
  await expect(lengthField(page)).toHaveValue('500 n');
  await expect(field(page, 'W').locator('input')).toHaveValue(/ µ$/);
  await expect(page.locator('[data-lengths] .on')).toHaveText(['500\u00a0nm', '1\u00a0µm']);
});

test('the Viewer at 400 px: the fields first, then the charts one below the other', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await typeSizing(page, { gm_id: '15', id: '10u' });
  const col = sizingFields(page);
  const box = async (l: Locator) => (await l.boundingBox())!;
  // Wide: beside the charts.
  const first = page.locator('.grid .panel').first();
  expect((await box(col)).x + (await box(col)).width).toBeLessThan((await box(first)).x);

  await page.setViewportSize({ width: 400, height: 900 });
  const second = page.locator('.grid .panel').nth(1);
  expect((await box(col)).y + (await box(col)).height).toBeLessThanOrEqual((await box(first)).y);
  expect((await box(first)).y + (await box(first)).height).toBeLessThanOrEqual(
    (await box(second)).y,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);
  // The row above them is one line.
  expect((await box(page.locator('[data-viewbar]'))).height).toBeLessThan(48);
  // The menu of a chart opens inside the window.
  const menu = await chartMenu(first);
  const list = await box(menu.locator('.plist'));
  expect(list.x).toBeGreaterThanOrEqual(0);
  expect(list.x + list.width).toBeLessThanOrEqual(400);
  await page.screenshot({ path: `${SCREENS}/viewer-400.png` });
});
