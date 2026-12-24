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
  selectTable,
  setBias,
  sizingFields,
  storedTables,
  sweepAlong,
  typeLength,
  typeSizing,
} from './helpers';

const SCREENS = 'e2e/__screens__';

// The operating point and the size of one transistor in the Viewer: its fields, what the tool says at
// each of them, and the point and the length that the charts draw for it.

const field = (page: Page, k: string) => sizingFields(page).locator(`[data-bind="${k}"]`);
const lengthField = (page: Page) => sizingFields(page).locator('[data-length] input');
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

test('size: bind any two of {gm, gm/ID, ID} → width, vgs, noise and matching', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  const col = sizingFields(page);
  await expect(col).toContainText('Operating point · your choice');
  await expect(col).toContainText('Size · set by your target');
  await expect(col).toContainText('At this point');
  await expect(col.locator('[data-pair]')).toContainText('Type any two'); // nothing entered yet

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
    /^fT is 30\u00a0GHz\. At this L the table has [\d.]+\u00a0[kMG]?Hz to [\d.]+\u00a0GHz\.$/,
  );
  await expect(col.locator('[data-fix]')).toHaveText('works at L = 180\u00a0nm');
  // With no size there is no point on the charts and no number in the fields.
  await expect(page.locator('.grid .pchart').first()).toHaveAttribute('data-point', '');
  await expect(field(page, 'W').locator('input')).toHaveValue('');

  await typeLength(page, '180n');
  await expect(none).toHaveCount(0);
  await expect(col.locator('[data-size="ok"]')).toBeVisible();
  // fT is typed. gm/ID is worked out, so its field is read-only.
  await expect(field(page, 'ft')).toHaveAttribute('data-state', 'typed');
  await expect(field(page, 'gm_id').locator('input')).not.toHaveValue('');
  await expect(field(page, 'gm_id').locator('input')).toHaveAttribute('readonly', '');

  // The range of a current is the one at the typed W, so the reason names W too.
  await typeSizing(page, { ft: '' });
  await typeSizing(page, { id: '1', W: '1u' });
  await expect(field(page, 'id')).toHaveAttribute('data-state', 'bad');
  await expect(none).toContainText('At this L and W the table has');
  await typeSizing(page, { W: '' });
  await typeSizing(page, { ft: '30G' });

  // Two targets of the operating point and no size: both set the gate voltage, and the line says so.
  await typeSizing(page, { id: '' });
  await typeSizing(page, { gm_id: '15' });
  await expect(none).toContainText('both set the operating point');
});

test('size: a gm/gds curve that rises and falls at a length says so, and names the lengths that work', async ({
  page,
}) => {
  await page.goto('/');
  // At the shortest length, a tenfold gds near threshold makes gm/gds fall again toward low V_GS.
  await loadEdited(page, 'demo-coarse.mostab.csv', (csv) => {
    const lines = csv.split('\n');
    const header = lines.findIndex((l) => l !== '' && !l.startsWith('#'));
    const [L, vgs, gds] = ['L', 'VGS', 'GDS'].map((c) => lines[header].split(',').indexOf(c));
    return lines
      .map((line, i) => {
        const cells = line.split(',');
        if (i > header && Number(cells[L]) < 2e-7 && Number(cells[vgs]) < 0.4)
          cells[gds] = String(10 * Number(cells[gds]));
        return cells.join(',');
      })
      .join('\n');
  });
  const col = sizingFields(page);
  await typeSizing(page, { gm_gds: '20', id: '10u' });
  await expect(field(page, 'gm_gds')).toHaveAttribute('data-state', 'bad');
  await expect(col.locator('[data-outside]')).toHaveText(
    'At this L, gm/gds rises and falls along VGS, so it does not set the operating point.',
  );
  await expect(col.locator('[data-fix]')).toContainText('works at L = 500\u00a0nm');
  // A gain above the whole curve is out of reach, whatever the shape of the curve.
  await typeSizing(page, { gm_gds: '400' });
  await expect(col.locator('[data-outside]')).toContainText(
    'gm/gds is 400. At this L the table has',
  );
});

test('size: the pair in force is named, the rest is worked out, and releasing one reopens the fields', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const col = sizingFields(page);
  const pair = col.locator('[data-pair]');

  await typeSizing(page, { gm_id: '15' });
  await expect(pair).toContainText('You set gm/ID. Type one more.');
  // One typed value determines nothing: every other field stays open for typing.
  await expect(field(page, 'ft')).toHaveAttribute('data-state', 'open');

  await typeSizing(page, { id: '10u' });
  await expect(pair).toHaveText(/^\s*You set gm\/ID and ID\.\s*$/);
  // The other four are worked out: read-only, in engineering notation with the prefix only, because
  // the unit stands beside the field.
  for (const k of ['ft', 'gm_gds', 'gm', 'W']) {
    await expect(field(page, k)).toHaveAttribute('data-state', 'solved');
    await expect(field(page, k).locator('input')).toHaveAttribute('readonly', '');
  }
  await expect(field(page, 'gm').locator('input')).toHaveValue('150 µ');
  await expect(field(page, 'W').locator('input')).toHaveValue(/^\d+(\.\d+)? [nµ]$/);
  await expect(col.locator('[data-out="vgs"] input')).toHaveValue(/ m$/);

  // Releasing one of the two clears it. The worked-out values go with it, and the fields take typing
  // again.
  await col.getByRole('button', { name: 'release ID' }).click();
  await expect(pair).toContainText('You set gm/ID. Type one more.');
  for (const k of ['ft', 'gm_gds', 'gm', 'W', 'id']) {
    await expect(field(page, k)).toHaveAttribute('data-state', 'open');
    await expect(field(page, k).locator('input')).toHaveValue('');
  }
  await expect(col.locator('[data-out="vgs"] input')).toHaveValue('');

  // A different pair: gm/ID with W, and now ID is worked out.
  await typeSizing(page, { W: '1u' });
  await expect(pair).toContainText('You set gm/ID and W.');
  await expect(field(page, 'id')).toHaveAttribute('data-state', 'solved');
  await expect(field(page, 'id').locator('input')).toHaveValue(/ µ$/);

  // Text that is not a number says so at its field and counts as no value.
  await col.getByRole('button', { name: 'release W' }).click();
  await typeSizing(page, { id: 'ten' });
  await expect(field(page, 'id')).toHaveAttribute('data-state', 'bad');
  await expect(col.getByRole('alert')).toHaveCount(1);
  await expect(pair).toContainText('You set gm/ID. Type one more.');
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
    /^\s*\d+ × [\d.]+\u00a0µm in parallel, each [+−][\d.]+% vs table W/,
  );
});

test('length: any length inside the table, and one outside is refused with the reason', async ({
  page,
}) => {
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
  await expect(said(page, 'L')).toHaveCount(0);
});

/** The middle of the accent curve in a column of a chart, in CSS px from its top. `dx` is the distance
 *  of the column from the point. */
async function curveBeside(chart: Locator, at: { x: number; y: number }, dx: number) {
  return chart.evaluate(
    (el, [x, y]) => {
      const canvas = el.querySelector('canvas')!;
      const dpr = devicePixelRatio;
      const probe = document.createElement('canvas').getContext('2d')!;
      probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent');
      probe.fillRect(0, 0, 1, 1);
      const accent = probe.getImageData(0, 0, 1, 1).data;
      const top = Math.round((y - 30) * dpr);
      const column = canvas
        .getContext('2d')!
        .getImageData(Math.round(x * dpr), top, 1, Math.round(60 * dpr)).data;
      const rows: number[] = [];
      for (let i = 0; i < column.length / 4; i++) {
        const off = [0, 1, 2].map((c) => Math.abs(column[4 * i + c] - accent[c]));
        if (column[4 * i + 3] > 200 && Math.max(...off) < 60) rows.push(i);
      }
      return rows.length ? (top + rows.reduce((a, b) => a + b, 0) / rows.length + 0.5) / dpr : null;
    },
    [at.x + dx, at.y],
  );
}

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
      const chart = charts.nth(i);
      await chart.scrollIntoViewIfNeeded();
      await expect(chart).toHaveAttribute('data-point', /"x"/);
      const at = JSON.parse((await chart.getAttribute('data-point'))!) as {
        x: number;
        y: number;
        label: string;
      };
      labels.push(at.label);
      // The curve on the two sides of the circle, 9 px away, passes through its middle.
      const [left, right] = [await curveBeside(chart, at, -9), await curveBeside(chart, at, 9)];
      expect(left, `chart ${i}: a curve left of the point`).not.toBeNull();
      expect(right, `chart ${i}: a curve right of the point`).not.toBeNull();
      expect(Math.abs((left! + right!) / 2 - at.y), `chart ${i}`).toBeLessThanOrEqual(2);
    }
    // Each label is the value that the fields show, to the digits that a chart has room for.
    const shown = async (l: Locator) => parseFloat(await l.locator('input').inputValue());
    const gain = await shown(field(page, 'gm_gds'));
    expect(parseFloat(labels[2]) / gain).toBeCloseTo(1, 2);
    const vgs = await shown(sizingFields(page).locator('[data-out="vgs"]'));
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
  await expect(sizingFields(page).locator('[data-out="vgs"] input')).not.toHaveValue('');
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
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v4')!) as {
      view?: string;
      tabs: { auto?: boolean; lengths?: number[]; panels: { slots?: (number | null)[] }[] }[];
    };
    dash.view = 'sizer';
    delete dash.tabs[0].auto;
    delete dash.tabs[0].lengths;
    dash.tabs[0].panels[0].slots = [null, 1e-6, null, null];
    localStorage.setItem('gmid.dash.v4', JSON.stringify(dash));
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
