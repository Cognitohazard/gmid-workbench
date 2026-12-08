import { test, expect, type Page } from '@playwright/test';
import { segmentHitsBox } from '../src/labelgeom';
import { confirmImport, curves, loadDemo, pickQuantity, pickSheet, addSheet } from './helpers';

/** A label as the chart publishes it (data-end-labels); clear is set for one inside the plot. */
type EndLabel = {
  name: string;
  clip?: string;
  labelY: number;
  exitY: number;
  leader: boolean;
  clear?: boolean;
  noteY?: number;
  route?: number[];
  box?: number[];
  ticked?: boolean;
  noteColor?: string;
};

/** Each line is named once in the chart, inside the plot or in the gutter: no name, its clip
 *  words aside, stands twice. */
function onceInChart(placed: EndLabel[]): void {
  const names = placed.map((p) => p.name.split(',')[0]);
  for (const n of new Set(names))
    expect(
      names.filter((m) => m === n),
      `${n} in the chart`,
    ).toHaveLength(1);
}

/** Every leader to a label inside the plot is a short diagonal from where its line leaves: no
 *  longer than 36 px (37 for rounding), never a line across the data. */
function shortInside(placed: EndLabel[]): void {
  for (const p of placed.filter((p) => p.route && p.route.length === 4 && p.box)) {
    const [x0, y0, x1, y1] = p.route!;
    expect(Math.hypot(x1 - x0, y1 - y0), `${p.name}'s leader`).toBeLessThanOrEqual(37);
  }
}

// The chart style: series take the colour tokens --s1 to --s4 in a fixed order, and the margin
// chart styles each check line by its kind and hatches the span the engine could not calculate.

// The demo pair on its coarse grid, whose drain voltages start at 0.3 V: the 5T OTA's input pair
// and tail device fall below that at the two ends of its CM_dc slider, so a sweep across it has
// spans the engine cannot calculate. On the fine-grid tables the whole sweep is calculated. The
// p-channel table is the demo's numbers declared p, so the sheet's p-channel blocks bind to it.
async function loadTwinPair(page: Page) {
  await page
    .locator('.load input[type=file]')
    .setInputFiles([
      'e2e/fixtures/demo-coarse.mostab.csv',
      'e2e/fixtures/pmos-twin-coarse.mostab.csv',
    ]);
  await confirmImport(page);
}

test('viewer: a family of curves takes the four series slots in order, each with its own hue, dash and marker', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.mostab.csv');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  // Every value is written by the one engineering formatter, with a space before its unit.
  await expect.poll(() => curves(p0)).toContain('L = 180\u00a0nm');
  await expect.poll(() => curves(p0)).toContain('L = 2\u00a0µm');
  // The demo device holds four lengths: one per series slot, shortest first, in one chart, each
  // named at its end where the chart has room (so no key repeats them under it).
  await expect(p0.locator('canvas')).toHaveCount(1);
  await expect(p0.locator('.cell')).toHaveAttribute('data-end-labels', 'shown');
  await expect(p0.locator('[data-chart-key]')).toHaveCount(0);
  const chips = p0.locator('[data-slots] .schip');
  const dashes = ['', '6 3', '2 2', '1 3'];
  const marks = ['circle', 'rect', 'path', 'path'];
  for (let i = 0; i < 4; i++) {
    const line = chips.nth(i).locator('.sw line');
    await expect(line).toHaveAttribute('stroke', `var(--s${i + 1})`);
    await expect(line).toHaveAttribute('stroke-dasharray', dashes[i]);
    await expect(chips.nth(i).locator('.sw').locator(marks[i])).toHaveCount(1);
  }
  // The chart's header names what it plots and the slice it is read at.
  await expect(p0.locator('[data-chart-head]')).toContainText('Current density');
  await expect(p0.locator('[data-chart-head]')).toContainText('nmos_demo');
  // Axis titles carry their units.
  await expect(p0.locator('.ylabel')).toContainText('(A/m)');
  await expect(p0.locator('.xlabel')).toContainText('(1/V)');
  expect(errors).toEqual([]);
});

test('viewer: the overview draws the four gm/ID design charts, the fourth V_GS', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.mostab.csv');
  await confirmImport(page);
  const titles = page.locator('.grid .panel .ptitle');
  await expect(titles).toHaveText([
    'Current density',
    'Transit frequency',
    'Intrinsic gain',
    'Gate–source voltage',
  ]);
  // Thermal noise and V* (2/(gm/ID), the overview's own x axis) are offered in the add-panel
  // menu, not drawn by default.
  const menu = page.locator('select.tpl option');
  await expect(menu.filter({ hasText: 'noise (v_n,th) vs gm/ID' })).toHaveCount(1);
  await expect(menu.filter({ hasText: 'V* vs gm/ID' })).toHaveCount(1);
});

test('viewer: a fifth length opens a second chart, and a length keeps its hue while it stays on', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-six-l.mostab.csv');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  const slots = p0.locator('[data-slots]');
  const chip = (label: string) => slots.locator('.schip', { hasText: label });
  // Six lengths: the first four are drawn, one to each slot of one chart.
  await expect(p0.locator('canvas')).toHaveCount(1);
  await expect(chip('180\u00a0nm')).toHaveAttribute('data-slot', '0');
  await expect(chip('500\u00a0nm')).toHaveAttribute('data-slot', '3');
  await expect(chip('1\u00a0µm')).toHaveAttribute('aria-pressed', 'false');
  await expect(slots).toContainText('4 of 4 slots used: a fifth L opens a second chart');
  // A fifth length opens a second chart; a sixth joins it.
  await chip('1\u00a0µm').click();
  await expect(chip('1\u00a0µm')).toHaveAttribute('data-slot', '4');
  await expect(p0.locator('canvas')).toHaveCount(2);
  await chip('2\u00a0µm').click();
  await expect(chip('2\u00a0µm')).toHaveAttribute('data-slot', '5');

  // Switching the second length off empties its slot and repaints no other.
  await chip('250\u00a0nm').click();
  await expect(chip('250\u00a0nm')).toHaveAttribute('aria-pressed', 'false');
  await expect(chip('350\u00a0nm')).toHaveAttribute('data-slot', '2');
  await expect(chip('2\u00a0µm')).toHaveAttribute('data-slot', '5');
  await expect.poll(() => curves(p0)).not.toContain('L = 250\u00a0nm');
  // Switching the fifth and sixth off closes the second chart.
  await chip('1\u00a0µm').click();
  await chip('2\u00a0µm').click();
  await expect(p0.locator('canvas')).toHaveCount(1);
  // A length switched back on takes the first empty slot, in the first chart.
  await chip('2\u00a0µm').click();
  await expect(chip('2\u00a0µm')).toHaveAttribute('data-slot', '1');
  await expect(p0.locator('canvas')).toHaveCount(1);
  await expect(chip('2\u00a0µm').locator('.sw line')).toHaveAttribute('stroke', 'var(--s2)');

  // The choice is kept with the panel across a reload.
  await page.reload();
  await expect(chip('2\u00a0µm')).toHaveAttribute('data-slot', '1', { timeout: 15_000 });
  await expect(chip('250\u00a0nm')).toHaveAttribute('aria-pressed', 'false');
  // The last length on cannot be switched off.
  await chip('2\u00a0µm').click();
  await chip('350\u00a0nm').click();
  await chip('500\u00a0nm').click();
  await expect(chip('180\u00a0nm')).toHaveAttribute('aria-disabled', 'true');
  expect(errors).toEqual([]);
});

test('margin chart: lines styled by check kind, and the span the engine could not calculate is hatched', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await loadTwinPair(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await sp.locator('.swsel select').first().selectOption('CM_dc');
  // Check each design at the ends of the operating range too, so the range ends' curves join.
  await sp.locator('[data-sweep-range]').check();
  await expect(sp.locator('.pchart canvas')).toBeVisible({ timeout: 60_000 });
  const key = sp.locator('.skey');
  await expect(key).toContainText('worst margin at CM_dc\u00a0=\u00a01.35\u00a0V', {
    timeout: 60_000,
  });

  // A check's line by its id; a range end's by the words of its curve.
  const item = (id: string) =>
    id.startsWith('worst margin')
      ? key.locator('.kitem', { hasText: id }).first()
      : key.locator(`.kitem[data-check="${id}"]`);
  const color = (id: string) => item(id).getAttribute('data-line-color');
  // Requirements take s1–s4 in the order the sheet lists them (the range ends' curves are
  // requirements too, after the authored ones); a fifth is ink.
  expect(await color('gain-spec')).toBe('var(--s1)');
  // The key names each check in the sheet's words, a block's by its own sheet's label, even where
  // the block is a reference to a library sheet; no line is named by its internal id.
  await expect(item('gain-spec')).toHaveText('gain');
  // The bias block's check does not move with the input common mode, and the key says it is level.
  await expect(item('bias.feasible-inversion')).toHaveText(
    /^gm\/ID within the table of bias\s·\slevel$/,
  );
  // The key groups its lines by kind and says how each kind is drawn, so the lines the chart does
  // not label at their ends are named too.
  await expect(key.locator('[data-key-zero]')).toContainText('on its limit');
  await expect(key.locator('[data-key-group="advisory"] .klabel')).toContainText('dashed');
  await expect(key.locator('[data-key-group="physical"] .klabel')).toContainText('thin ink');
  expect(await key.locator('[data-key-group="physical"] .kitem').count()).toBeGreaterThan(0);
  // The level physical limits are drawn as one line, the tightest: the others are named in the key
  // without a swatch.
  const level = key.locator('[data-key-group="physical"] .kitem[data-level]');
  const folded = key.locator('[data-key-group="physical"] .kitem[data-folded]');
  expect(await folded.count()).toBe(Math.max(0, (await level.count()) - 1));
  await expect(folded.locator('i')).toHaveCount(0);
  for (const entry of await key.locator('.kitem[data-check]').all())
    expect(await entry.innerText(), 'a key entry named by its id').not.toContain(
      (await entry.getAttribute('data-check'))!,
    );
  expect(await color('sr-spec')).toBe('var(--s2)');
  expect(await color('offset-spec')).toBe('var(--s3)');
  expect(await color('worst margin at CM_dc\u00a0=\u00a01\u00a0V')).toBe('var(--s4)');
  expect(await color('worst margin at CM_dc\u00a0=\u00a01.35\u00a0V')).toBe('var(--ink)');
  // Every advisory check is the same grey; a physical limit is ink.
  for (const id of ['gbw-spec', 'pm-spec', 'noise-spec', 'input-sat-margin'])
    expect(await color(id)).toBe('var(--advisory)');
  expect(await color('cm-not-below')).toBe('var(--ink)');
  expect(await color('cm-not-above')).toBe('var(--ink)');
  // The key draws each line's own width and dash.
  await expect(item('gain-spec').locator('i')).toHaveAttribute(
    'style',
    /border-top: 2px solid var\(--s1\)/,
  );
  await expect(item('gbw-spec').locator('i')).toHaveAttribute(
    'style',
    /border-top: 1\.5px dashed var\(--advisory\)/,
  );
  await expect(item('cm-not-below').locator('i')).toHaveAttribute(
    'style',
    /border-top: 1px solid var\(--ink\)/,
  );

  // On the coarse demo pair the design is not calculated at either end of CM_dc's range: both spans
  // are hatched, the upper one reaching the end of the range, and the panel says so in words.
  const chart = sp.locator('.pchart');
  await expect(chart).toHaveAttribute('data-uncalculated', /^850m–\S+ \S+–1\.45$/);
  await expect(sp.locator('[data-uncalculated-note]')).toContainText(
    'where the engine could not calculate the design',
  );

  // One named result plotted instead of the margins: a single requirement-style line in s1,
  // and the same span hatched.
  const plot = sp.locator('[data-plot]');
  const name = await plot.locator('option').nth(1).getAttribute('value');
  await plot.selectOption(name!);
  await expect(sp.locator('[data-plot-curve]')).toHaveAttribute('data-plot-curve', name!);
  await expect(key.locator('.kitem')).toHaveCount(1);
  await expect(key.locator('.kitem i')).toHaveAttribute('style', /2px solid var\(--s1\)/);
  await expect(chart).toHaveAttribute('data-uncalculated', /–1\.45$/);
  expect(errors).toEqual([]);
});

test('margin chart: a sweep the engine calculates throughout has no hatched span', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.mostab.csv');
  await confirmImport(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await sp.locator('.swsel select').first().selectOption('gm_id');
  await expect(sp.locator('.pchart canvas')).toBeVisible({ timeout: 60_000 });
  await expect(sp.locator('.feas[data-sweep-window]')).toContainText('feasible for gm/ID');
  await expect(sp.locator('.pchart')).toHaveAttribute('data-uncalculated', '');
  await expect(sp.locator('[data-uncalculated-note]')).toHaveCount(0);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`viewer colormap (${scheme}): both ends of a many-valued family hold 3:1 against the ground`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo.mostab.csv');
    await confirmImport(page);
    const p0 = page.locator('.grid .panel').first();
    // vds holds 19 values: too many for series, so the panel colours them by the colormap.
    await p0.locator('select.fam').selectOption('vds');
    const strip = p0.locator('.cstrip');
    await expect(strip).toBeVisible();
    const { ends, bg } = await strip.evaluate((el) => {
      const g = getComputedStyle(el).backgroundImage;
      const cols = [...g.matchAll(/rgb\(\d+, \d+, \d+\)/g)].map((m) => m[0]);
      return {
        ends: [cols[0], cols[cols.length - 1]],
        bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
      };
    });
    const rgb = (c: string): number[] =>
      c.startsWith('#')
        ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
        : (c.match(/\d+/g) ?? []).slice(0, 3).map(Number);
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: number[], b: number[]) =>
      (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    expect(ends).toHaveLength(2);
    for (const end of ends) expect(ratio(rgb(end), rgb(bg))).toBeGreaterThanOrEqual(3);
  });
}

test('viewer: a length switch names the chart it is drawn in, or would open', async ({ page }) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-six-l.mostab.csv');
  await confirmImport(page);
  const slots = page.locator('.grid .panel').first().locator('[data-slots]');
  const chip = (label: string) => slots.locator('.schip', { hasText: label });
  await expect(chip('180\u00a0nm')).toHaveAttribute('title', /drawn in chart 1/);
  // With four on, a fifth would open the second chart.
  await expect(chip('1\u00a0µm')).toHaveAttribute('title', /click to draw it in chart 2/);
  await chip('1\u00a0µm').click();
  await expect(chip('1\u00a0µm')).toHaveAttribute('title', /drawn in chart 2/);
  // With the first chart's lengths all off, the one chart shown is chart 1.
  for (const l of ['180\u00a0nm', '250\u00a0nm', '350\u00a0nm', '500\u00a0nm'])
    await chip(l).click();
  await expect(page.locator('.grid .panel').first().locator('canvas')).toHaveCount(1);
  await expect(chip('1\u00a0µm')).toHaveAttribute('title', /drawn in chart 1/);
});

test('viewer: the png export carries a header band, the axis titles and the charts together', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-six-l.mostab.csv');
  await confirmImport(page);
  const p0 = page.locator('.grid .panel').first();
  await p0.locator('[data-slots] .schip', { hasText: '1\u00a0µm' }).click();
  await expect(p0.locator('canvas')).toHaveCount(2);
  const charts = (await p0.locator('.charts').boundingBox())!;
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    p0.locator('button.png').click(),
  ]);
  const path = await download.path();
  const { readFileSync } = await import('node:fs');
  const png = readFileSync(path!);
  // PNG header: width and height, big-endian, at bytes 16 and 20.
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);
  const dpr = await page.evaluate(() => devicePixelRatio);
  // Wider than the charts by the y-title margin, taller by the header and x-title bands.
  expect(w / dpr).toBeGreaterThan(charts.width + 15);
  expect(h / dpr).toBeGreaterThan(charts.height + 40);
});

test('margin chart: the level physical limits are drawn as one line, the others named in the key', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/pmos-twin.mostab.csv']);
  await confirmImport(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await sp.locator('.swsel select').first().selectOption('I_tail');
  const key = sp.locator('.skey');
  await expect(key.locator('[data-key-group="physical"] .kitem').first()).toBeVisible({
    timeout: 60_000,
  });
  // Against the tail current the blocks' checks and the input range do not move: many level
  // limits, one drawn.
  const level = key.locator('[data-key-group="physical"] .kitem[data-level]');
  const folded = key.locator('[data-key-group="physical"] .kitem[data-folded]');
  expect(await level.count()).toBeGreaterThan(2);
  expect(await folded.count()).toBe((await level.count()) - 1);
  await expect(folded.locator('i')).toHaveCount(0);
  await expect(level.filter({ hasNot: page.locator('[data-folded]') }).locator('i')).toHaveCount(1);

  // Every drawn line is named where it leaves the plot: each label within a few pixels of its
  // line's exit, or joined to it by a leader, and no label inside the plot crossed by a line.
  // Slew rate leaves through the top, and is named there.
  await expect(sp.locator('.pchart')).toHaveAttribute('data-end-labels', /slew rate/);
  const placed = JSON.parse(
    (await sp.locator('.pchart').getAttribute('data-end-labels')) ?? '[]',
  ) as EndLabel[];
  shortInside(placed);
  onceInChart(placed);
  expect(placed.length).toBeGreaterThanOrEqual(8);
  for (const p of placed.filter((p) => p.clear !== undefined))
    expect(p.clear, `${p.name} clears every line`).toBe(true);
  for (const p of placed)
    expect(
      p.leader || p.ticked || Math.abs(p.labelY - p.exitY) <= 8,
      `${p.name} sits at its exit`,
    ).toBe(true);
  // Slew rate is clipped at the top of the plot, and its name says so.
  const slew = placed.find((p) => p.name.startsWith('slew rate'))!;
  // Wherever slew rate is named, inside the plot or in the gutter (which the fonts decide), its clip
  // is said with it: folded into the name inside the plot, or on the row under it in the gutter.
  expect(slew.clip).toBe('above 100\u00a0%');
  if (slew.box) expect(slew.name).toBe('slew rate, above 100\u00a0%');
  else expect(slew.noteY, 'slew rate says its clip under its name').toBeDefined();
  // A clip is on its own row under its name, as in the gutter: every label inside the plot that
  // clips takes two rows.
  for (const p of placed.filter((p) => p.box && p.clip))
    expect(p.box![3] - p.box![1], `${p.name} takes two rows`).toBeGreaterThan(20);
  // Noise and offset come up from below −100 % and end at the right edge: each is named once, at
  // its end in the gutter, its clip on the row under its name.
  for (const n of ['noise', 'offset']) {
    const at = placed.filter((p) => p.name.split(',')[0] === n);
    expect(at, n).toHaveLength(1);
    expect(at[0].box, `${n} is named in the gutter`).toBeUndefined();
    expect(at[0].clip).toBe('below −100\u00a0%');
    expect(at[0].noteY).toBeDefined();
  }
  // A gutter label keeps its bare name, and its clip is said on the row under it.
  const gutterClipped = placed.filter((p) => p.clip && !p.name.endsWith(p.clip));
  expect(gutterClipped.length).toBeGreaterThan(0);
  for (const p of gutterClipped)
    expect(
      Math.abs(p.noteY! - p.labelY - 13),
      `${p.name}'s clip sits under its name`,
    ).toBeLessThanOrEqual(1);
});

test('margin chart: a narrow plot still carries two or more x ticks', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/pmos-twin.mostab.csv']);
  await confirmImport(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await sp.locator('.swsel select').first().selectOption('I_tail');
  // The tail-current sweep is drawn: its key is up.
  await expect(sp.locator('.skey .kitem').first()).toBeVisible({ timeout: 60_000 });
  const chart = sp.locator('.pchart');
  await expect(chart).toHaveAttribute('data-x-ticks', /^\d+$/, { timeout: 60_000 });
  expect(Number(await chart.getAttribute('data-x-ticks'))).toBeGreaterThanOrEqual(2);
  // Narrow, the labels inside the plot still clear every line.
  await expect(chart).toHaveAttribute('data-end-labels', /slew rate/);
  const placed = JSON.parse((await chart.getAttribute('data-end-labels')) ?? '[]') as EndLabel[];
  shortInside(placed);
  onceInChart(placed);
  for (const p of placed.filter((p) => p.clear !== undefined))
    expect(p.clear, `${p.name} clears every line`).toBe(true);
  // No leader runs along a value inside the plot, where it would read as a line: a leader may
  // cross the plot only as a short diagonal from where its line leaves, so no part of one that
  // lies wholly inside the plot is longer than 40 px.
  const [pl, pt, pr, pb] = JSON.parse(
    (await chart.getAttribute('data-plot-box')) ?? '[]',
  ) as number[];
  const within = (x: number, y: number): boolean => x >= pl && x <= pr && y > pt + 2 && y < pb - 2;
  const routed = placed.filter((p) => p.route);
  expect(routed.length).toBeGreaterThan(0);
  for (const r of routed) {
    const ps = r.route!;
    for (let k = 0; k + 3 < ps.length; k += 2)
      if (within(ps[k], ps[k + 1]) && within(ps[k + 2], ps[k + 3]))
        expect(
          Math.hypot(ps[k + 2] - ps[k], ps[k + 3] - ps[k + 1]),
          `${r.name}'s leader runs inside the plot`,
        ).toBeLessThanOrEqual(40);
  }
  // A label sent to the gutter from an edge is joined to its exit through the margin outside the
  // plot, or its line ends in a tick there; its leader crosses no label and shares no run.
  const fromEdge = placed.filter((p) => p.ticked || (p.route && p.route.length === 8));
  expect(fromEdge.length).toBeGreaterThan(0);
  const runs = fromEdge.filter((p) => p.route);
  expect(runs.length, 'a leader is routed through the margin').toBeGreaterThan(0);
  for (const r of runs) {
    const ly = r.route![3];
    // Above the plot, with clear ground over the top edge where a clipped line runs.
    expect(pt - ly, `${r.name}'s run keeps 8 px clear of the plot`).toBeGreaterThanOrEqual(8);
  }
  for (const a of runs)
    for (const b of runs)
      if (a !== b && Math.abs(a.route![3] - b.route![3]) < 2)
        expect(
          Math.max(a.route![2], b.route![2]) >= Math.min(a.route![4], b.route![4]),
          `${a.name} and ${b.name} share a leader run`,
        ).toBe(true);
  for (const r of runs)
    for (const p of placed.filter((p) => p.box)) {
      const [x0, y0, x1, y1] = p.box!;
      const ps = r.route!;
      for (let k = 0; k + 3 < ps.length; k += 2)
        expect(
          segmentHitsBox(ps[k], ps[k + 1], ps[k + 2], ps[k + 3], { x0, y0, x1, y1 }),
          `${r.name}'s leader crosses ${p.name}`,
        ).toBe(false);
    }
});

test('chart: an axis whose unit is a pure number reads plain numbers, never a prefix', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const p0 = page.locator('.grid .panel').first();
  // gmb/gm is a ratio of like quantities: its ticks read 0.1, 0.2, as its value reads everywhere.
  await pickQuantity(p0.locator('.qpick').first(), 'gmb_gm');
  const chart = p0.locator('.pchart').first();
  await expect(chart).toHaveAttribute('data-y-ticks', /\d/, { timeout: 30_000 });
  const ticks = JSON.parse((await chart.getAttribute('data-y-ticks')) ?? '[]') as string[];
  expect(ticks.length).toBeGreaterThan(1);
  for (const t of ticks) expect(t).toMatch(/^−?(\d+(\.\d+)?|\d(\.\d+)?e−?\d+)$/);
  expect(ticks.some((t) => t.startsWith('0.'))).toBe(true);
});

test('chart: a custom expression, its unit undeclared, reads plain ticks as its readout does', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const p0 = page.locator('.grid .panel').first();
  await pickQuantity(p0.locator('.qpick').first(), '__custom__');
  const y = p0.locator('.ex').first();
  await y.fill('gmb/gm');
  await y.blur();
  const chart = p0.locator('.pchart').first();
  await expect(chart).toHaveAttribute('data-y-ticks', /\d/, { timeout: 30_000 });
  const ticks = JSON.parse((await chart.getAttribute('data-y-ticks')) ?? '[]') as string[];
  expect(ticks.length).toBeGreaterThan(1);
  for (const t of ticks) expect(t).toMatch(/^−?(\d+(\.\d+)?|\d(\.\d+)?e−?\d+)$/);
});

test('margin chart: a full margin keeps the leaders of the higher kinds; the rest end in a tick', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto('/');
  await loadDemo(page);
  // Eight checks on gm against the tail current, each crossing 100 % in turn near the left: more
  // lines leaving through the top than short leaders inside the plot and the margin above hold.
  const kinds = [
    'spec',
    'physical',
    'advisory',
    'spec',
    'physical',
    'advisory',
    'spec',
    'physical',
  ] as const;
  const word = { spec: 'req', advisory: 'adv', physical: 'phys' } as const;
  const rank = { req: 2, adv: 1, phys: 0 } as Record<string, number>;
  const checks = kinds.map((kind, k) => ({
    n: String.fromCharCode(97 + k),
    kind,
    g: (30 + (60 / 8) * k) * 1e-6,
  }));
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'margin-full.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Margin full',
        polarity: 'n',
        formatVersion: 2,
        params: [
          { name: 'L', value: 5e-7 },
          { name: 'Ib', value: 1e-5, min: 2e-6, max: 5e-5, unit: 'A' },
          ...checks.map((c) => ({ name: 'g' + c.n, value: c.g, unit: 'S', role: 'spec' })),
        ],
        givens: { L: 'L', id: 'Ib', gm_id: '12', vds: '0.9' },
        nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        levels: { out: '0.9' },
        ports: ['in'],
        equations: [{ name: 'G', expr: 'gm' }],
        checks: checks.map((c) => ({
          id: 'chk_' + c.n,
          label: `${word[c.kind]} ${c.n.toUpperCase()}`,
          kind: c.kind,
          lhs: 'G',
          op: '>=',
          rhs: 'g' + c.n,
        })),
      }),
    ),
  });
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Margin full');
  await sp.locator('.swsel select').first().selectOption('Ib');
  const chart = sp.locator('.pchart');
  await expect(chart).toHaveAttribute('data-end-labels', /"ticked":true/, { timeout: 60_000 });
  const placed = JSON.parse((await chart.getAttribute('data-end-labels')) ?? '[]') as EndLabel[];
  shortInside(placed);
  onceInChart(placed);
  const kindOf = (p: EndLabel): number => rank[p.name.split(' ')[0]];
  // Lines sent to the gutter from the top: four keep a leader through the margin, the rest end in
  // a tick, and no line that ticks outranks one that keeps its leader.
  const led = placed.filter((p) => p.route && p.route.length === 8);
  const ticked = placed.filter((p) => p.ticked);
  expect(led).toHaveLength(4);
  expect(ticked.length).toBeGreaterThan(0);
  for (const t of ticked)
    for (const l of led)
      expect(kindOf(t), `${t.name} gives way before ${l.name}`).toBeLessThanOrEqual(kindOf(l));
  // A line that ticks says its clip under its name in its own colour, not the muted grey.
  for (const t of ticked) {
    expect(t.noteY, `${t.name} says its clip`).toBeDefined();
    expect(t.noteColor).toBeTruthy();
  }
  // The margin above grew past uPlot's own 17 px to hold four lanes, and holds there.
  const box = async () =>
    JSON.parse((await chart.getAttribute('data-plot-box')) ?? '[]') as number[];
  const [, top] = await box();
  expect(top).toBeGreaterThan(17);
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  expect((await box())[1]).toBe(top);
  // Each leader keeps 8 px of clear ground above the plot.
  for (const l of led) expect(top - l.route![3], `${l.name}'s run`).toBeGreaterThanOrEqual(8);
});

test('margin chart: where the names fall back to the key, the key says each clip and the ticks stay', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto('/');
  await loadDemo(page);
  // Eleven checks that leave through the top in turn: more names than the plot and the gutter
  // hold, so they fall back to the key, all of them.
  const kinds = [
    'spec',
    'advisory',
    'physical',
    'spec',
    'physical',
    'advisory',
    'spec',
    'physical',
    'advisory',
    'physical',
    'spec',
  ] as const;
  const checks = kinds.map((kind, k) => ({
    n: String.fromCharCode(97 + k),
    kind,
    g: (30 + 8 * k) * 1e-6,
  }));
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'margin-crowded.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Margin crowded',
        polarity: 'n',
        formatVersion: 2,
        params: [
          { name: 'L', value: 5e-7 },
          { name: 'Ib', value: 1e-5, min: 2e-6, max: 5e-5, unit: 'A' },
          ...checks.map((c) => ({ name: 'g' + c.n, value: c.g, unit: 'S', role: 'spec' })),
        ],
        givens: { L: 'L', id: 'Ib', gm_id: '12', vds: '0.9' },
        nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        levels: { out: '0.9' },
        ports: ['in'],
        equations: [{ name: 'G', expr: 'gm' }],
        checks: checks.map((c) => ({
          id: 'chk_' + c.n,
          label: `check ${c.n.toUpperCase()}`,
          kind: c.kind,
          lhs: 'G',
          op: '>=',
          rhs: 'g' + c.n,
        })),
      }),
    ),
  });
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Margin crowded');
  await sp.locator('.swsel select').first().selectOption('Ib');
  const chart = sp.locator('.pchart');
  // The names fall back to the key, and each clip is still marked where it happens.
  await expect(chart).toHaveAttribute('data-clip-ticks', /^[1-9]\d*$/, { timeout: 60_000 });
  await expect(chart).toHaveAttribute('data-end-labels', '');
  expect(Number(await chart.getAttribute('data-clip-ticks'))).toBe(checks.length);
  // Every check's key entry says its clip.
  const items = sp.locator('.skey .kitem[data-check^="chk_"]');
  await expect(items).toHaveCount(checks.length);
  // One space before the dot, one after: "check A · above 100 %".
  for (const item of await items.all())
    expect((await item.innerText()).replace(/\u00a0/g, ' ')).toMatch(/^check [A-K] · above 100 %$/);
});
