import { readdirSync, readFileSync } from 'node:fs';
import { test, expect, type Locator } from '@playwright/test';
import {
  loadDemo,
  loadDemoPair,
  confirmImport,
  setPickerBound,
  closeSettings,
  addSheet,
} from './helpers';

const SCREENS = 'e2e/__screens__';

// The searchable set recomputed from the sheets folder, independently of the app's own
// SEARCHABLE_SHEETS (which cannot be imported here — library.ts is built on import.meta.glob,
// which only resolves inside Vite). Recomputing it rather than hard-coding a number means the
// test tracks a sheet being added or excluded, and still catches the panel silently dropping
// one from the queue.
// Excluded by full path, as the core curation writes them: a basename match would also drop a
// future sheet of the same name filed in another group, so the oracle would keep agreeing with
// the app for a reason of its own rather than because both are right.
const NOT_SEARCHABLE = [
  'multistage/stage2-current-source-load.json',
  'stages/sampling-switch.json',
];
const SEARCHABLE = ['stages', 'otas', 'multistage']
  .flatMap((d) => readdirSync(`../sheets/${d}`).map((f) => `${d}/${f}`))
  .filter((f) => f.endsWith('.json') && !NOT_SEARCHABLE.includes(f)).length;

// The first test searches the whole library on the main thread, so it spends many seconds inside
// one click. The panel must stay responsive while that happens.
test.describe.configure({ timeout: 180_000 });

const titlesOf = (t: Locator) => t.locator('tr.row td.name b').allInnerTexts();

test('topology picker: search streams, sorts, partitions, and hands off to a sheet', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemoPair(page);
  await expect(page.locator('.grid .panel')).toHaveCount(4); // canonical preset

  // A sheet panel of the designer's own, to prove the picker never writes into one. Pinned by
  // INDEX, not `.last()`: locators re-resolve on every use, so `.last()` would silently become
  // the panel the picker adds later — and the assertion meant to protect this one would be
  // aimed at that one. Asserted on `.shead strong` (the title), never on `.shead`, whose sheet
  // <select> lists every library title and so satisfies a text match on any sheet panel.
  await addSheet(page);
  const own = page.locator('.grid .panel').nth(4);
  await expect(own.locator('.shead strong')).toHaveText('Single NMOS gm/ID sizing');

  // The evaluations end each search here, and not the clock, so the result is the same on every
  // machine.
  await setPickerBound(page, 'msBudget', '20000');
  await setPickerBound(page, 'evalBudget', '60');

  await page.locator('[data-view="picker"]').click();
  const pk = page.locator('aside.picker');
  await expect(pk).toBeVisible();
  // How the search works is behind the help icon: closed until it is clicked.
  await expect(pk.locator('[data-about]')).toBeHidden();
  await pk.locator('[data-about-toggle]').click();
  await expect(pk.locator('[data-about]')).toBeVisible();
  await expect(pk.locator('[data-about]')).toContainText('bounded search');
  await pk.locator('[data-about-toggle]').click();
  await expect(pk.locator('[data-about]')).toBeHidden();

  // Spec entry commits on change and shows what was understood, with its SI prefix and without
  // its unit, which the label beside it carries. Gain is typed in dB, its display unit, and the
  // engine receives V/V.
  const spec: [string, string, string][] = [
    ['VDD', '1.8', '1.8'],
    ['CL', '2p', '2 p'],
    ['Av_target', '32', '32'],
    ['GBW_target', '1e7', '10 M'],
  ];
  for (const [name, typed, shown] of spec) {
    const box = pk.locator(`input[data-spec="${name}"]`);
    await box.fill(typed);
    await box.blur();
    await expect(box).toHaveValue(shown);
  }
  // Each field is labelled in words with its unit.
  const gain = pk.locator('label:has(input[data-spec="Av_target"])');
  await expect(gain).toContainText('gain ≥');
  await expect(gain).toContainText('dB');
  // Its scripting name is not under the pointer: a click on "scripting names" shows it instead.
  await expect(gain).not.toHaveAttribute('title', /Av_target/);
  await expect(pk.locator('[data-conversion="Av_target"]')).toHaveText(
    'gain 32\u00a0dB = 39.81\u00a0V/V',
  );
  // Text that cannot be read marks the field invalid, says why, and keeps the value in force.
  const box = pk.locator('input[data-spec="Av_target"]');
  await box.fill('much');
  await box.blur();
  await expect(box).toHaveAttribute('aria-invalid', 'true');
  await expect(pk.locator('[data-conversion="Av_target"]')).toHaveText(
    'gain 32\u00a0dB = 39.81\u00a0V/V',
  );
  await box.fill('32');
  await box.blur();
  await expect(box).not.toHaveAttribute('aria-invalid');
  // A field shown in a scaled unit takes a plain number in it: "5n" in nV/√Hz would be scaled
  // twice, so it is refused with the reason, and nothing is set.
  const noise = pk.locator('input[data-spec="vn_target"]');
  await noise.fill('5n');
  await noise.blur();
  await expect(noise).toHaveAttribute('aria-invalid', 'true');
  await expect(pk.locator('.field-reason')).toContainText('without a prefix');
  await noise.fill('');
  await noise.blur();
  await expect(noise).not.toHaveAttribute('aria-invalid');

  // The number of sigmas follows the offset, and shows what an empty field uses.
  const names = await pk
    .locator('input[data-spec]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-spec')));
  expect(names[names.indexOf('vos_target') + 1]).toBe('n_sigma');
  const sigmas = pk.locator('input[data-spec="n_sigma"]');
  await expect(sigmas).toHaveValue('');
  await expect(sigmas).toHaveAttribute('placeholder', '3');

  // The spec fields read by the sheets' labels; the scripting names replace them on a click.
  const gainLabel = pk.locator('label:has(input[data-spec="Av_target"])');
  await expect(gainLabel).toContainText('gain');
  await expect(gainLabel).not.toHaveAttribute('title', /Av_target/);
  await pk.locator('[data-show-names]').click();
  await expect(gainLabel).toContainText('Av_target');
  await pk.locator('[data-show-names]').click();
  await expect(gainLabel).not.toContainText('Av_target');

  await pk.getByRole('button', { name: /^Search \d+ sheets/ }).click();

  // Progressive: rows land while the run is still going (the stop button is still up).
  const rows = pk.locator('tr.row');
  await expect(rows.first()).toBeVisible();
  await expect(pk.getByRole('button', { name: 'stop', exact: true })).toBeVisible();

  // ...and the run finishes on its own, one candidate per searchable sheet.
  await expect(pk.getByRole('button', { name: /^Search \d+ sheets/ })).toBeVisible({
    timeout: 150_000,
  });
  // Idle again, and still naming the condition the next search would answer about.
  await expect(pk.locator('.go .pbtn')).toHaveText(`Search ${SEARCHABLE} sheets at tt`);
  await expect(rows).toHaveCount(SEARCHABLE);
  await expect(pk.locator('[data-progress]')).toContainText(`${SEARCHABLE} of ${SEARCHABLE}`);
  // A sheet the queue could not evaluate at all is named, not silently missing from the count.
  await expect(pk.locator('p.fail')).toHaveCount(0);

  // Each verdict renders as its own chip, and no cause cell comes out visually empty. That the
  // core never composes a blank cause is pinned in vitest across the whole library; what is
  // checked here is that the panel shows the verdicts this library produces. (The third,
  // "not searched", needs a sheet whose own evaluation does not settle; none ships.)
  // The chip is the engine's verdict on the point the search stopped at; beneath it, how the
  // search went. A closed search stopped on a feasible design.
  await expect(pk.locator('tr.v-closed [data-sheet-verdict]').first()).toHaveText('✓ feasible');
  await expect(pk.locator('tr.v-closed .vchip').first()).toContainText('search closed');
  await expect(pk.locator('tr.v-did-not-close .vchip').first()).toContainText(
    /^search (did not close|ran out of (time|evaluations)); verdict at the point it reached/,
  );
  for (const v of await pk
    .locator('tr.v-did-not-close')
    .evaluateAll((rs) => rs.map((r) => r.getAttribute('data-verdict'))))
    expect(v).not.toBe('feasible');
  // By margin, the ranked rows read in verdict order: feasible, non-compliant, infeasible,
  // undetermined, and the heading says so.
  const order = ['feasible', 'non-compliant', 'infeasible', 'undetermined', 'none'];
  const groups = (
    await pk
      .locator('table[data-section="ranked"] tr.row')
      .evaluateAll((rs) => rs.map((r) => r.getAttribute('data-verdict') ?? 'none'))
  ).map((v) => order.indexOf(v));
  expect(groups).toEqual([...groups].sort((a, b) => a - b));
  await expect(pk.locator('[data-stale]')).toHaveCount(0);
  await expect(pk.locator('.sortbar .hint')).toContainText(
    'best margin first; a design that misses a typed advisory target ranks lower; ' +
      'non-compliant, infeasible and undetermined below',
  );
  const whys = await pk.locator('tr.row td.why').allInnerTexts();
  // A long reason opens in full on click, and closes again.
  const why = pk.locator('tr.row td.why [data-why]').first();
  await expect(why).toHaveAttribute('aria-expanded', 'false');
  await why.click();
  await expect(why).toHaveAttribute('aria-expanded', 'true');
  await why.click();
  await expect(why).toHaveAttribute('aria-expanded', 'false');
  // A count of one is singular.
  for (const t of await pk.locator('tr.row .vchip').allInnerTexts())
    expect(t).not.toMatch(/\b1 evals\b/);
  expect(whys).toHaveLength(SEARCHABLE);
  expect(whys.filter((t) => t.trim() === '')).toEqual([]);
  await page.screenshot({ path: `${SCREENS}/picker.png`, fullPage: true });

  // The sort dropdown reorders the ranked section (same candidates, different order).
  const ranked = pk.locator('table[data-section="ranked"]');
  const byMargin = await titlesOf(ranked);
  await pk.locator('select[data-sort]').selectOption('current');
  const byCurrent = await titlesOf(ranked);
  expect(byCurrent).not.toEqual(byMargin);
  expect([...byCurrent].sort()).toEqual([...byMargin].sort());

  // Candidates that consumed under two of the four supplied fields are partitioned out of the
  // sort entirely — they answer a different question, and are never mixed into the ranking.
  // What the partition RULE is stays a core concern (rankCandidates, pinned in vitest); what
  // this suite owns is that the panel renders the two sections as disjoint tables.
  const partition = pk.locator('table[data-section="partition"]');
  const partitioned = await titlesOf(partition);
  expect(partitioned.length).toBeGreaterThan(0);
  expect(byCurrent.filter((t) => partitioned.includes(t))).toEqual([]);

  // Handing off: the row opens a NEW sheet panel carrying the knobs the search found and the
  // spec fields the sheet consumed.
  const row = pk.locator('tr.row[data-path="multistage/two-stage-miller-ota"]');
  const knob = row.locator('code[data-knob]').first();
  // Named rather than asserted-through: if the search ever stops moving a knob on this sheet the
  // failure should read as "no knob was reported", not as a locator timeout on a value read.
  await expect(knob).toBeVisible();
  const knobName = await knob.getAttribute('data-knob');
  const knobValue = await knob.locator('.kv').innerText();
  expect(knobValue).toBeTruthy();

  await row.locator('button.open').click();
  await expect(page.locator('.grid .panel')).toHaveCount(6);
  const opened = page.locator('.grid .panel').nth(5);
  await expect(opened.locator('.shead strong')).toHaveText('Two-stage Miller OTA');
  // The row reads the knob as the field does, through the one formatter: the same number and
  // prefix, with the unit the field's label carries. The row joins number and prefix with a
  // no-break space; a field, which never wraps, with an ordinary one.
  const knobField = opened.locator(`.svar[data-param="${knobName}"]`);
  const fieldValue = await knobField.locator('.num').inputValue();
  expect(fieldValue).toBeTruthy();
  expect(knobValue.replace(/\u00a0/g, ' ').startsWith(fieldValue)).toBe(true);
  await expect(opened.locator('.svar[data-param="VDD"] .num')).toHaveValue('1.8');
  await expect(opened.locator('.svar[data-param="CL"] .num')).toHaveValue('2 p');
  // The gain typed in dB reaches the sheet, which shows it in the same display unit: 32 dB.
  await expect(opened.locator('.svar[data-param="Av_target"] .num')).toHaveValue('32');
  await expect(opened.locator('.svar[data-param="Av_target"]')).toContainText('dB');

  // The designer's own sheet panel is untouched — the handoff appends, it never adopts.
  await expect(own.locator('.shead strong')).toHaveText('Single NMOS gm/ID sizing');

  // The hand-off shows the new sheet in the sheets view; the picker keeps its results in its tab.
  await expect(page.locator('[data-view="sheets"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-view="sheets"]')).toBeFocused();
  await page.locator('[data-view="picker"]').click();
  await expect(rows.first()).toBeVisible();

  // Stopping a run keeps what it found and says it stopped.
  await pk.getByRole('button', { name: /^Search \d+ sheets/ }).click();
  await expect(rows.first()).toBeVisible();
  await pk.getByRole('button', { name: 'stop', exact: true }).click();
  await expect(pk.locator('[data-progress]')).toContainText('stopped');
  const stoppedAt = await rows.count();
  await page.waitForTimeout(800);
  expect(await rows.count()).toBe(stoppedAt);

  expect(errors).toEqual([]);
});

test('topology picker: each typed target is critical or advisory, and the box changes the result', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  await page.locator('[data-view="picker"]').click();
  const pk = page.locator('aside.picker');
  const type = async (name: string, text: string) => {
    const box = pk.locator(`input[data-spec="${name}"]`);
    await box.fill(text);
    await box.blur();
  };
  const search = async () => {
    await pk.getByRole('button', { name: /^Search \d+ sheets/ }).click();
    await expect(pk.getByRole('button', { name: 'stop', exact: true })).toBeVisible();
    await expect(pk.getByRole('button', { name: /^Search \d+ sheets/ })).toBeVisible({
      timeout: 120_000,
    });
  };
  // The evaluations end each search here, and not the clock, so the result is the same on every
  // machine.
  await setPickerBound(page, 'msBudget', '20000');
  await setPickerBound(page, 'evalBudget', '60');

  // An empty field has no box, and neither has a condition. A target starts critical, and the
  // noise target starts advisory.
  await expect(pk.locator('[data-critical]')).toHaveCount(0);
  await type('VDD', '1.8');
  await type('CL', '2p');
  await expect(pk.locator('[data-critical]')).toHaveCount(0);
  await type('GBW_target', '100M');
  const gbw = pk.getByRole('checkbox', { name: 'GBW is critical' });
  await expect(gbw).toBeChecked();
  await type('vn_target', '3');
  const noise = pk.locator('[data-critical="vn_target"]');
  await expect(noise).not.toBeChecked();
  await type('vn_target', '');
  await expect(noise).toHaveCount(0);
  await type('vos_target', '40m');

  // As a critical target, 100 MHz is what the search works towards.
  const ota = pk.locator('tr.row[data-path="otas/five-transistor-ota"]');
  const current = async () => {
    const [, v, prefix] = /([\d.]+)\s*([µmn]?)A/.exec(await ota.locator('td.iq').innerText())!;
    return Number(v) * { '': 1, m: 1e-3, µ: 1e-6, n: 1e-9 }[prefix as 'm']!;
  };
  await search();
  await expect(ota).toHaveAttribute('data-verdict', 'feasible');
  await expect(ota.locator('[data-advisory="gbw-spec"]')).toHaveCount(0);
  const reached = await current();

  // As an advisory one, the design takes less current, and its row names the miss. The noise target
  // is missed by more, so the row names it first, and a click on the count lists both.
  await gbw.uncheck();
  await expect(pk.locator('[data-stale]')).toContainText('search again');
  await type('vn_target', '3');
  await search();
  await expect(ota).toHaveAttribute('data-verdict', 'feasible');
  expect(await current()).toBeLessThan(reached / 5);
  await expect(ota.locator('td.why')).toHaveText(
    /^\s*✗\s*noise [\d.]+\u00a0nV\/√Hz \/ 3\u00a0nV\/√Hz, advisory\u00a0·\s*1 more\s*tightest: /,
  );
  await ota.locator('[data-more]').click();
  await expect(ota.locator('[data-more]')).toHaveText('less');
  await expect(ota.locator('[data-advisory="gbw-spec"]')).toHaveText(
    /^✗\s*GBW [\d.]+\u00a0MHz \/ 100\u00a0MHz, advisory$/,
  );

  // The degenerated pair asks for a linear range, which has no field here. So that target is
  // advisory, and the row counts it after its tightest requirement. A click lists it.
  const pair = pk.locator('tr.row[data-path="otas/degenerated-differential-pair"]');
  await expect(pair).toHaveAttribute('data-verdict', 'feasible');
  const library = pair.locator('[data-library]');
  await expect(library).toHaveText(/^✗ \d library targets? missed$/);
  await expect(pair.locator('td.why')).toHaveText(/tightest: .*library targets? missed\s*$/);
  await expect(pair.locator('[data-advisory="linrange-spec"]')).toHaveCount(0);
  await library.click();
  await expect(library).toHaveAttribute('aria-expanded', 'true');
  await expect(pair.locator('[data-advisory="linrange-spec"]')).toHaveText(
    /^linear range [\d.]+\u00a0m?V \/ [\d.]+\u00a0m?V$/,
  );

  // The sheet that the row opens has the same boxes, and so the same verdict. A target that was
  // not typed has no tick.
  await ota.locator('button.open').click();
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('.shead strong')).toHaveText('5T OTA');
  await expect(sp.locator('[data-critical="gbw-spec"]')).not.toBeChecked();
  await expect(sp.locator('[data-critical="noise-spec"]')).not.toBeChecked();
  await expect(sp.locator('[data-critical="gain-spec"]')).not.toBeChecked();
  await expect(sp.locator('[data-critical="offset-spec"]')).toBeChecked();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');
});

test('topology picker: with no spec typed, every sheet is screened at its own values', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await page.locator('[data-view="picker"]').click();
  const pk = page.locator('aside.picker');

  // A short per-sheet budget: this run is about what the panel SAYS with an empty spec, not
  // about how deep the search gets, and it exercises the budget control at the same time.
  await setPickerBound(page, 'msBudget', '30');
  // The picker reads its bounds from Settings, says so, and opens Settings to change them.
  await expect(pk.locator('[data-budget]')).toContainText(
    'each sheet: 30\u00a0ms or 200 evaluations',
  );
  await pk.locator('[data-budget-change]').click();
  await expect(page.locator('dialog[data-settings] [data-section="solver"]')).toBeVisible();
  await closeSettings(page);

  await pk.getByRole('button', { name: /^Search \d+ sheets/ }).click();
  await expect(pk.getByRole('button', { name: /^Search \d+ sheets/ })).toBeVisible({
    timeout: 120_000,
  });
  await expect(pk.locator('tr.row')).toHaveCount(SEARCHABLE);

  // With nothing supplied there is nothing to be short of, so nothing is partitioned out...
  await expect(pk.locator('table[data-section="partition"]')).toHaveCount(0);
  // ...and the coverage cell says what happened rather than reporting "0 of your 0".
  const cov = await pk.locator('tr.row td.cov').allInnerTexts();
  expect([...new Set(cov)]).toEqual(['defaults']);

  // Nothing typed asks for nothing, so no target of a sheet rejects its design.
  await expect(pk.locator('tr.v-did-not-close')).toHaveCount(0);

  // Typing a field after the run says so, instead of leaving the table looking like its answer.
  const gbw = pk.locator('input[data-spec="GBW_target"]');
  await gbw.fill('100M');
  await gbw.blur();
  await expect(pk.locator('[data-stale]')).toContainText('search again');
  await pk.getByRole('button', { name: /^Search \d+ sheets/ }).click();
  await expect(pk.getByRole('button', { name: 'stop', exact: true })).toBeVisible();
  await expect(pk.getByRole('button', { name: /^Search \d+ sheets/ })).toBeVisible({
    timeout: 120_000,
  });
  await expect(pk.locator('tr.row')).toHaveCount(SEARCHABLE);

  // A search that the time limit stopped says so under its verdict, and only such a search does.
  const stopped = pk.locator('tr.v-did-not-close');
  const byTime = stopped.filter({ hasText: 'The search stopped at its time limit of 30\u00a0ms' });
  const saysTime = stopped.filter({ hasText: 'search ran out of time' });
  expect(await byTime.count()).toBeGreaterThan(0);
  expect(await saysTime.count()).toBe(await byTime.count());
  await expect(byTime.filter({ hasText: 'search ran out of time' })).toHaveCount(
    await byTime.count(),
  );
});

test('topology picker: a result that rests on an assumption is marked, and its tooltip names it', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // The demo device on its coarse grid, with its temperature header taken out: every device
  // sized on it reads kT at an assumed 27 °C, which each candidate that sized one has to say.
  const csv = readFileSync('e2e/fixtures/demo-coarse.mostab.csv', 'utf8').replace(
    /^# temp:.*\r?\n/m,
    '',
  );
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'demo-no-temp.mostab.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText('27 °C (assumed)');

  await page.locator('[data-view="picker"]').click();
  const pk = page.locator('aside.picker');
  await setPickerBound(page, 'msBudget', '30');
  await pk.getByRole('button', { name: /^Search \d+ sheets/ }).click();
  await expect(pk.getByRole('button', { name: /^Search \d+ sheets/ })).toBeVisible({
    timeout: 120_000,
  });
  await expect(pk.locator('tr.row')).toHaveCount(SEARCHABLE);

  const marked = pk.locator('tr.row [data-caveats]');
  await expect(marked.first()).toBeVisible();
  await expect(marked.first()).toContainText(/≈ \d+ caveats?/);
  await expect(marked.first()).toHaveAttribute('title', /at 27\u00a0°C \(assumed\)/);

  // The coarse grid leaves a node of some sheets unsolved. No critical requirement fails there, so
  // the margin cell shows a dash, and its tooltip gives the smallest margin and its requirement.
  await expect(
    pk.locator('tr.row td.mar[title^="No critical requirement of this design fails."]').first(),
  ).toHaveAttribute('title', /The smallest margin is \+?[\d.]+\s%, for .+\.$/);

  expect(errors).toEqual([]);
});

test('value fields read SI prefixes: M is mega, m is milli, meg is mega, and an unknown suffix is refused', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await page.locator('[data-view="picker"]').click();
  const gbw = page.locator('aside.picker input[data-spec="GBW_target"]'); // a field in Hz
  const commit = async (text: string) => {
    await gbw.fill(text);
    await gbw.blur();
  };

  // Each commit reformats the field to what was understood.
  await commit('8 M');
  await expect(gbw).toHaveValue('8 M');
  await commit('8 m');
  await expect(gbw).toHaveValue('8 m');
  await commit('1meg');
  await expect(gbw).toHaveValue('1 M');
  await commit('8MHz');
  await expect(gbw).toHaveValue('8 M');
  await expect(gbw).not.toHaveAttribute('aria-invalid', 'true');

  // An unknown suffix is refused: the field turns invalid and says why, and the value in force
  // stays.
  await commit('8 x');
  await expect(gbw).toHaveAttribute('aria-invalid', 'true');
  const reason = await gbw.evaluate((el) => (el as HTMLInputElement).validationMessage);
  expect(reason).toContain('"x" in "8 x" is not an SI prefix or the unit Hz');
  expect(reason).toContain('still 8\u00a0MHz');
  // The reason stays shown under the field, not only in a passing tooltip.
  await expect(page.locator('.field-reason')).toHaveText(reason);
  await expect(gbw).toHaveAttribute('aria-describedby', /field-reason-/);
  // So does a unit that is not the field's.
  await commit('8 MV');
  await expect(gbw).toHaveAttribute('aria-invalid', 'true');
  // A good entry clears the mark.
  await commit('10 MHz');
  await expect(gbw).toHaveValue('10 M');
  await expect(gbw).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('.field-reason')).toHaveCount(0);
});
