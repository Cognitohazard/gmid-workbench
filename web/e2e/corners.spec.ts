import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  loadDemo,
  pickSheet,
  confirmImport,
  openSettings,
  closeSettings,
  setPickerBound,
  addSheet,
  conditionChips,
  conditionChip,
  designateNominal,
  clearNominal,
  selectCondition,
  selectTable,
  removeTable,
  deviceOptions,
  overlayMenu,
  overlayTable,
  qaList,
  storedRows,
  tablesChecked,
  overlayChoices,
  deviceDetails,
  sheetTab,
  sheetSide,
  openNoise,
  sizingFields,
  typeSizing,
} from './helpers';

const SCREENS = 'e2e/__screens__';
const FIX = 'e2e/fixtures';

/** Load one or more files through the toolbar's file input — one selection, one transaction —
 *  and confirm the import screen it opens. */
async function load(page: Page, ...names: string[]): Promise<void> {
  await page.locator('.load input[type=file]').setInputFiles(names.map((n) => `${FIX}/${n}`));
  await confirmImport(page);
}

/** Two drops dispatched in the SAME task, so the second selection comes while the first is still reading
 *  its files. Driving this through the file input could not say when the second one landed. */
async function dropTwice(page: Page, first: string[], second: string[]): Promise<void> {
  const read = (names: string[]): [string, string][] =>
    names.map((n) => [n, readFileSync(`${FIX}/${n}`, 'utf8')]);
  await page.evaluate(
    ([a, b]) => {
      const drop = (files: [string, string][]): void => {
        const dt = new DataTransfer();
        for (const [name, text] of files)
          dt.items.add(new File([text], name, { type: 'text/csv' }));
        document
          .querySelector('.main')
          ?.dispatchEvent(
            new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }),
          );
      };
      drop(a);
      drop(b);
    },
    [read(first), read(second)],
  );
  await expect(page.locator('[data-import-screen="new"] h2')).toHaveText(
    `Import ${first.length + second.length} tables`,
  );
  await confirmImport(page);
}

test('device conditions: two conditions of one device group as one entry, with a nominal and QA', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // One selection, two files: a multi-corner export is several files, and they arrive together.
  await load(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');

  // One logical device: a single entry in the device select holding both conditions, each a chip
  // in the header.
  await expect(deviceOptions(page)).toHaveCount(1);
  await expect(deviceOptions(page)).toContainText('nmos_demo');
  await expect(deviceOptions(page)).toContainText('2 conditions');
  await expect(conditionChips(page)).toHaveCount(2);
  await expect(conditionChip(page, 'tt')).toBeVisible();
  await expect(conditionChip(page, 'ss@-40')).toBeVisible();

  // tt at 27 °C designates itself without anyone choosing, and says the rule chose it.
  await expect(conditionChip(page, 'tt')).toHaveAttribute('data-nominal', 'auto');
  await expect(conditionChip(page, 'tt')).toHaveAttribute('title', /by the automatic rule/);
  await expect(conditionChip(page, 'ss@-40')).not.toHaveAttribute('data-nominal');

  // Each condition shows where it came from, so a grouping made on the device name alone is a
  // fact the designer can check rather than one the bench made out of sight: on its chip, and in
  // the QA list's provenance of the table the bench reads.
  await expect(conditionChip(page, 'tt')).toHaveAttribute('title', /demo-ekv/);
  await expect(conditionChip(page, 'ss@-40')).toHaveAttribute('title', /demo-ekv/);
  await selectCondition(page, 'ss@-40');
  await expect(await deviceDetails(page)).toContainText('demo-ekv');

  // Pinning the condition the rule had already chosen is still a bench statement, and the chip
  // must stop crediting the rule for it — the two differ only in who chose, which is the whole
  // point of saying which. Clearing it hands the choice back to the rule.
  await designateNominal(page, 'tt');
  await expect(conditionChip(page, 'tt')).toHaveAttribute('data-nominal', 'designated');
  await clearNominal(page, 'tt');
  await expect(conditionChip(page, 'tt')).toHaveAttribute('data-nominal', 'auto');

  // Redesignating is a bench statement and it sticks across a reload (the registry sidecar
  // carries it alongside the load order).
  await designateNominal(page, 'ss@-40');
  await page.reload();
  await expect(conditionChip(page, 'ss@-40')).toHaveAttribute('data-nominal', 'designated');
  await expect(conditionChip(page, 'tt')).not.toHaveAttribute('data-nominal');

  // Deleting the designated table does NOT quietly hand the title to the survivor: the bench
  // said which condition is nominal, and it now says that choice is unresolved.
  await selectCondition(page, 'tt');
  await removeTable(page, 'nmos_demo', 'ss · −40 °C');
  await expect(conditionChips(page)).toHaveCount(1);
  await expect(await qaList(page)).toContainText(
    'designated nominal condition of nmos_demo is not loaded',
  );

  await page.screenshot({ path: `${SCREENS}/corner-family-header.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test('device conditions: overlaying the corners is a chart menu control, absent on a sole condition', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  // A device loaded at one condition has nothing to overlay and nothing to choose between: the
  // overlay menu lists only the table the bench reads, which cannot be ticked off, and there is
  // one condition chip.
  await expect(overlayMenu(page).locator('[data-overlay-fixed]')).toHaveCount(1);
  await expect(overlayChoices(page)).toHaveCount(0);
  await expect(conditionChips(page)).toHaveCount(1);

  await load(page, 'demo-ss.mostab.csv');
  await expect(conditionChips(page)).toHaveCount(2);
  await selectCondition(page, 'tt'); // nominal active, ss free to overlay

  // Overlaid curves are named in each chart's own key, under that chart.
  const p0 = page.locator('.grid .panel').first();
  const ssKey = p0.locator('[data-chart-key] span', { hasText: 'ss' });
  await expect(ssKey).toHaveCount(0);
  await overlayTable(page, 'nmos_demo', 'ss@-40');
  await expect(ssKey.first()).toBeVisible(); // the corner spread is on every panel
  await overlayTable(page, 'nmos_demo', 'ss@-40', false);
  await expect(ssKey).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('device conditions: two tables claiming one condition are an ambiguity a sheet is told of, with its fix', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // Two characterizations of the SAME device at the SAME condition, with different numbers.
  await load(page, 'demo-coarse.mostab.csv', 'demo-tt-alt.mostab.csv');
  await expect(conditionChips(page)).toHaveCount(2);

  // The device says so, at error severity, in the QA list — no silent last-one-wins.
  const qa = await qaList(page);
  await expect(qa.locator('[data-rule="device-duplicate-condition"]')).toHaveClass(/error/);
  await expect(qa).toContainText('remove all but one of them, or replace it explicitly');
  // Not "designate one": designating does not settle a condition its tables are ambiguous at.
  await expect(qa).not.toContainText('no nominal condition');

  // A sheet is still sized at that condition, never on whichever table loaded last: the engine
  // reads its own device as having no table there, and the verdict says which device and the fix.
  // No "designate" choice is offered: the condition is known; its tables are the problem.
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-blocked="nominal"]')).toHaveCount(0);
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    'More than one table of the device nmos_demo claims this condition, and this sheet is sized on it. Remove all but one of them.',
  );

  // Removing one settles it, and the design evaluates again.
  await openSettings(page, 'stored');
  await storedRows(page).nth(1).locator('[data-delete-table]').click();
  await closeSettings(page);
  await expect(sp.locator('[data-feasibility]')).toHaveText(/feasible|non-compliant/);

  expect(errors).toEqual([]);
});

test('a block whose device more than one table claims at the sizing condition: the engine says so, and its fix', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  // The child's device, nmos_twice: two characterizations at the same condition. The sheet's own
  // device: the demo, at tt and at ss.
  await load(page, 'twice-a.mostab.csv', 'twice-b.mostab.csv');
  await load(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  await selectTable(page, 'nmos_demo', 'tt');
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'ambiguous-load.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Gain with an ambiguous load',
        formatVersion: 2,
        nodes: 'none',
        polarity: 'n',
        params: [{ name: 'L', value: 5e-7 }],
        givens: { L: 'L', gm_id: '12', id: '2e-5', vds: '0.5' },
        equations: [{ name: 'A', expr: 'gm_gds' }],
        checks: [],
        blocks: [
          {
            name: 'ld',
            doc: {
              title: 'load',
              polarity: 'n',
              params: [],
              givens: { L: '5e-7', gm_id: '10', id: '2e-5', vds: '0.5' },
              equations: [],
              checks: [],
            },
          },
        ],
      }),
    ),
  });
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Gain with an ambiguous load');
  // Bind the block to the device two tables claim.
  const dsel = sp.locator('.suse[data-block="ld"] .dsel');
  const child = await dsel
    .locator('option')
    .evaluateAll(
      (os) =>
        os.map((o) => o as HTMLOptionElement).find((o) => o.textContent?.includes('nmos_twice'))
          ?.value,
    );
  await dsel.selectOption(child!);

  // The design is sized around the block and is undetermined, in the engine's words, with the fix
  // for this problem — not a load prompt, which is for a table that is missing.
  const badge = sp.locator('[data-feasibility]').first();
  await expect(badge).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    'claims this condition, and block ld is sized on it. Remove all but one of them.',
  );
  await expect(sp.locator('[data-load-prompt]')).toHaveCount(0);
  await expect(sp.locator('[data-load-missing]')).toHaveCount(0);

  // Over both conditions, the sized row reads its centre's own word.
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  const sized = sp.locator('[data-corner-row="tt"]');
  await expect(sized.locator('.ccl')).toHaveText('? undetermined');
  await expect(sized.locator('.ccd')).not.toContainText('not calculated');
  expect(errors).toEqual([]);
});

test('a device whose only condition more than one table claims: the sheet is sized there, and told the fix', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, 'twice-a.mostab.csv', 'twice-b.mostab.csv');
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'gain.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Gain on its own device',
        formatVersion: 2,
        nodes: 'none',
        polarity: 'n',
        params: [{ name: 'L', value: 5e-7 }],
        givens: { L: 'L', gm_id: '12', id: '2e-5', vds: '0.5' },
        equations: [{ name: 'A', expr: 'gm_gds' }],
        checks: [],
      }),
    ),
  });
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Gain on its own device');
  // Never "not calculated", and no designate choice: the badge is the engine's verdict, and the
  // line names the device and its fix.
  await expect(sp.locator('[data-blocked="nominal"]')).toHaveCount(0);
  const badge = sp.locator('[data-feasibility]').first();
  await expect(badge).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    'More than one table of the device nmos_twice claims this condition, and this sheet is sized on it. Remove all but one of them.',
  );
});

test('a sheet sized where more than one table of its own device claims the condition: the engine says so, and its fix', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  // nmos_twice: two tables at tt, one at ss. With ss designated nominal the bench has a nominal,
  // and the design can still be asked to size at tt.
  await load(page, 'twice-a.mostab.csv', 'twice-b.mostab.csv', 'twice-ss.mostab.csv');
  await designateNominal(page, 'ss@-40');
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'gain.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Gain on its own device',
        formatVersion: 2,
        nodes: 'none',
        polarity: 'n',
        params: [{ name: 'L', value: 5e-7 }],
        givens: { L: 'L', gm_id: '12', id: '2e-5', vds: '0.5' },
        equations: [{ name: 'A', expr: 'gm_gds' }],
        checks: [],
      }),
    ),
  });
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Gain on its own device');
  await sp.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  await sp.locator('[data-corner-condition="tt"] input').check();
  await sp.locator('[data-corner-condition="ss@-40"] input').uncheck();
  await sp.locator('[data-corner-base]').selectOption({ label: 'tt' });

  // Sized at tt, the design reads the engine's verdict, with the device and its fix.
  const badge = sp.locator('[data-feasibility]').first();
  await expect(badge).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    'More than one table of the device nmos_twice claims this condition, and this sheet is sized on it. Remove all but one of them.',
  );
  await expect(sp.locator('[data-load-prompt]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('import: the order of the files is kept, one table is loaded once, and a bad file is named', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // The tables of two quick drops join one import screen, in the order of the drops.
  await dropTwice(page, ['sample.mostab.csv'], ['single-l.mostab.csv']);
  await expect(deviceOptions(page)).toHaveCount(2);
  await expect(deviceOptions(page).nth(0)).toContainText('nch_lvt');
  await expect(deviceOptions(page).nth(1)).toContainText('nch_singleL');
  await expect(page.locator('[data-device]')).toContainText('nch_lvt');

  // The same file twice in one selection is one table, and the import still selects it.
  await load(page, 'single-l.mostab.csv', 'single-l.mostab.csv');
  await expect(deviceOptions(page)).toHaveCount(2);
  await expect(page.locator('[data-device]')).toContainText('nch_singleL');

  // A bad file in the middle does not cost the good ones, and it is named — the report survives
  // the selection change that follows it.
  await (await openSettings(page, 'stored')).locator('[data-clear-tables]').click();
  await closeSettings(page);
  await load(page, 'not-mostab.csv', 'sample.mostab.csv', 'single-l.mostab.csv');
  await expect(deviceOptions(page)).toHaveCount(2);
  const line = page.locator('[data-import-line="ended"]');
  await expect(line).toContainText('2 of 3 files are loaded.');
  await line.getByRole('button', { name: '1 could not be read.' }).click();
  await expect(line.locator('li')).toHaveText(
    /^not-mostab\.csv · The file has no vgs, id or gm column\./,
  );
  // Order is the selection's.
  const names = await deviceOptions(page).allInnerTexts();
  expect(names[0]).toContain('nch_lvt');
  expect(names[1]).toContain('nch_singleL');
  // The first file that actually imported is the active one.
  await expect(page.locator('[data-device]')).toContainText('nch_lvt');

  // Kinds mix inside one selection: the sheet joins the library and the table joins the bench,
  // out of the same selection (and a table already loaded is refreshed in place, not doubled).
  await page.locator('.load input[type=file]').setInputFiles([
    {
      name: 'mixed-block.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          title: 'Mixed block',
          polarity: 'n',
          params: [{ name: 'x', value: 2 }],
          equations: [{ name: 'y', expr: '2*x' }],
          checks: [],
          provides: ['y'],
        }),
      ),
    },
    {
      name: 'sample.mostab.csv',
      mimeType: 'text/csv',
      buffer: readFileSync(`${FIX}/sample.mostab.csv`),
    },
  ]);
  await confirmImport(page);
  await expect(deviceOptions(page)).toHaveCount(2);
  await openSettings(page, 'stored');
  await expect(page.locator('[data-stored-import="mixed-block"]')).toBeVisible();
  await closeSettings(page);

  expect(errors).toEqual([]);
});

test('sheet panel: the corner selection stamps every verdict and names what it could not evaluate', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // The demo at two conditions, plus a device characterized at tt only — the child bound to it
  // has nothing to evaluate at ss.
  await load(page, 'demo.mostab.csv', 'demo-ss.mostab.csv', 'sample.mostab.csv');
  await expect(deviceOptions(page)).toHaveCount(2);
  await tablesChecked(page, 3);
  await selectTable(page, 'nmos_demo', 'tt');
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');

  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'NMOS cascode (gain-boosted output)');

  // One condition: today's verdict, now saying which condition it belongs to.
  await expect(sp.locator('[data-feasibility]')).toHaveText(/feasible|non-compliant/);
  await expect(sp.locator('.scond')).toHaveText('at tt');

  // Every condition: no bare verdict — the header states the aggregate over the set, and each
  // condition keeps its own answer beside its own label.
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  await expect(sp.locator('.scorntab tbody tr')).toHaveCount(2);
  // One design across both: sized at the nominal condition and checked at the other. Each row says
  // whether that design complies at its own condition.
  await expect(sp.locator('[data-corner-row="tt"] .cdes')).toHaveText('sized here');
  await expect(sp.locator('[data-corner-row="ss@-40"] .cdes')).toHaveText('sized at tt');
  await expect(sp.locator('[data-corner-row="tt"] .ccl')).toHaveText('✓ compliant');
  // Held at ss, the node under the cascode's gate is re-found inside its range and every device
  // reads where it was asked for; the design then misses its gain target there. A verdict,
  // named by the check that fails — not an open question.
  await expect(sp.locator('[data-corner-row="ss@-40"] .ccl')).toHaveText('✗ non-compliant');
  await expect(sp.locator('[data-corner-row="ss@-40"]')).not.toHaveClass(/st-skip/);
  // The failing check is named by its label, never its scripting id.
  await expect(sp.locator('[data-corner-row="ss@-40"] .ccd')).toContainText('gain');
  await expect(sp.locator('[data-corner-row="ss@-40"] .ccd')).not.toContainText('gain-spec');
  // The badge gives the verdict at the worst condition, and the count says how many comply.
  await expect(sp.locator('[data-feasibility]')).toHaveText('✗ non-compliant');
  await expect(sp.locator('[data-compliance]')).toHaveText('Complies at 1 of 2 corners');
  // Every check row says where that check is tightest over the points measured: the gain target
  // is missed in a corner check, at its own operating point.
  await expect(sp.locator('[data-worst-at="gain-spec"]')).toContainText(
    /^worst −\d+\u00a0% at ss\u00a0·\u00a0−40\u00a0°C$/,
  );
  // The line under the title counts the conditions that fail, and names the worst miss with its own.
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    /^\s*Non-compliant at 1 of 2 conditions\s+✗ gain [\d.]+\u00a0dB \/ [\d.]+\u00a0dB −\d+\u00a0% at ss, −40\u00a0°C/,
  );
  await sp.locator('.srules').screenshot({ path: `${SCREENS}/corner-worst-per-check.png` });

  // A child bound to a device that is not characterized at every condition: that condition is
  // NOT EVALUATED and says which device is missing — never counted as a design that fails.
  const child = sp.locator('.suse', { hasText: 'cs' });
  await child.locator('.dsel').selectOption({ label: 'nch_lvt' });
  await expect(sp.locator('[data-corner-row="ss@-40"]')).toContainText('not calculated');
  await expect(sp.locator('[data-corner-row="ss@-40"]')).toContainText('nch_lvt');
  await expect(sp.locator('[data-corner-row="ss@-40"]')).not.toContainText('non-compliant');
  // With the child on that device the tt run starts and does not complete, because the child
  // states a drain voltage and that table sweeps only length and gate voltage. No condition gives
  // an answer, so the badge says undetermined, and the count keeps the condition that ran apart
  // from the one that has no table.
  await expect(sp.locator('[data-corner-row="tt"] .ccd')).toContainText(
    'Transistor cs cannot be sized.',
  );
  await expect(sp.locator('[data-corner-row="tt"] .ccd')).toContainText(
    'The table has no column for the drain-source voltage',
  );
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sp.locator('[data-compliance]')).toHaveText(
    '0 of 2 corners decided · 1 undetermined · 1 not calculated',
  );

  // No design stands to move while the verdict is undetermined, so no range can be found.
  await expect(sp.locator('[data-find-ranges]')).toHaveAttribute('aria-disabled', 'true');

  // One condition is its own question, wherever it is: looking at the ss table alone sizes the
  // design THERE — no table of conditions, the verdict stamped with ss, and the one-point tools
  // back. Holding the nominal design is what asking about several conditions means.
  await child.locator('.dsel').selectOption({ index: 0 });
  await sp.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  await sp.locator('[data-corner-condition="ss@-40"] input').check();
  await sp.locator('[data-corner-condition="tt"] input').uncheck();
  await sp.locator('[data-corner-base]').selectOption({ label: 'ss · −40 °C' });
  await expect(sp.locator('.scorntab')).toHaveCount(0);
  await expect(sp.locator('.scond')).toHaveText('at ss · −40 °C');
  // The condition never breaks inside: its spaces are no-break spaces.
  expect(await sp.locator('.scond').textContent()).toContain('ss\u00a0·\u00a0−40\u00a0°C');
  // Sized at a corner, the badge says so: this is not the nominal design.
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sp.locator('[data-badge-stamp]')).toHaveText('sized at ss · −40 °C');
  await expect(sp.locator('[data-compliance]')).toHaveCount(0);
  await expect(sp.locator('[data-find-ranges]')).not.toHaveAttribute('aria-disabled', 'true');

  // The other way to ask about one corner: hold the nominal design there. It is sized at tt and
  // held at ss — the same two rows several conditions give — and the badge says it is the nominal
  // design, held, with its answer there.
  await sp.locator('[data-corner-base]').selectOption({ index: 0 });
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sp.locator('[data-badge-stamp]')).toHaveText('sized at tt, checked at ss · −40 °C');
  await expect(sp.locator('.scorntab tbody tr')).toHaveCount(2);
  await expect(sp.locator('[data-corner-row="tt"] .cdes')).toHaveText('sized here');
  await expect(sp.locator('[data-corner-row="ss@-40"] .cdes')).toHaveText('sized at tt');
  await expect(sp.locator('[data-compliance]')).toHaveText('Complies at 1 of 2 corners');
  await expect(sp.locator('.sstamp')).toContainText('ss · −40 °C, with the hardware sized at tt');
  // A feasible range covers every checked condition, so a design held at another one has its ranges.
  await expect(sp.locator('[data-find-ranges]')).not.toHaveAttribute('aria-disabled', 'true');
  await sp.locator('[data-corner-base]').selectOption({ label: 'ss · −40 °C' });
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sp.locator('[data-badge-stamp]')).toHaveText('sized at ss · −40 °C');

  await page.screenshot({ path: `${SCREENS}/corner-breakdown.png`, fullPage: true });
  expect(errors).toEqual([]);
});

/** The verdict of the sheet at each place that gives one: the badge, the first word of the line
 *  under the title, the header of the netlist export and the first line of the copied results. */
async function verdictPlaces(page: Page, sp: Locator) {
  const badge = (await sp.locator('[data-feasibility]').getAttribute('data-verdict'))!;
  const word = await sp.locator('[data-verdict-sentence] .slead .vw').first().innerText();
  await sp.locator('.sexpmenu summary').click();
  await sp.locator('[data-spice-open]').click();
  const text = await page.locator('[data-spice-text]').innerText();
  await page.keyboard.press('Escape');
  const spice = text.split('\n').find((l) => l.startsWith('* verdict: '));
  await sp.locator('.sexpmenu summary').click();
  await sp.locator('[data-copy-results]').click();
  const copied = (await page.evaluate(() => navigator.clipboard.readText())).split('\n');
  return { badge, word: word.toLowerCase(), spice, copied };
}

test('sheet panel: the badge, the line, the netlist export and the copied results give the verdict of the worst condition', async ({
  page,
  context,
}) => {
  test.slow();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await load(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  await selectCondition(page, 'tt');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  // This cascode complies where it is sized, and misses its gain target at ss.
  await pickSheet(sp, 'NMOS cascode (gain-boosted output)');
  await expect(sp.locator('[data-feasibility]')).toHaveText('✓ feasible');
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  await expect(sp.locator('[data-corner-row="tt"] .ccl')).toHaveText('✓ compliant', {
    timeout: 60_000,
  });
  await expect(sp.locator('[data-feasibility]')).toHaveText('✗ non-compliant');
  const places = await verdictPlaces(page, sp);
  expect(places).toMatchObject({
    badge: 'non-compliant',
    word: 'non-compliant',
    spice: '* verdict: non-compliant at 1 of 2 conditions',
  });
  expect(places.copied.some((l) => l.includes('non-compliant at 1 of 2 conditions'))).toBe(true);
});

/** A transistor whose gate voltage sets the voltage of its source, on a second transistor. The
 *  gate has a lower end of its range at which no source voltage satisfies the equation. */
function followerSheet() {
  const volt = (name: string, value: number) => ({ name, value, unit: 'V', class: 'independent' });
  const leaf = (givens: Record<string, string>, params: [string, number][]) => ({
    title: 'n-channel transistor',
    polarity: 'n',
    params: params.map(([name, value]) => ({ name, value })),
    givens: { L: '0.5e-6', id: 'Id', gm_id: '10', vds: 'vd', ...givens },
    equations: [],
    checks: [],
    provides: ['vgs', 'id'],
  });
  return {
    title: 'Source follower with a gate range',
    polarity: 'n',
    formatVersion: 2,
    params: [
      volt('VDD', 0.9),
      volt('VG', 0.85),
      { name: 'I', value: 1e-5, unit: 'A', class: 'independent' },
      {
        name: 'V_x',
        value: 0.2,
        unit: 'V',
        min: 0.05,
        max: 0.8,
        designConstraint: { lhs: 'V_x + m__vgs', rhs: 'VG' },
      },
    ],
    equations: [],
    checks: [],
    levels: { vdd: 'VDD', g: 'VG' },
    ports: ['b'],
    blocks: [
      {
        name: 'm',
        doc: leaf({ vsb: 'vs' }, [
          ['Id', 1e-5],
          ['vd', 0.7],
          ['vs', 0.2],
        ]),
        params: { Id: 'I', vd: 'VDD - V_x', vs: 'V_x' },
        nodes: { d: 'vdd', g: 'g', s: 'x', b: 'gnd' },
      },
      {
        name: 'sink',
        doc: leaf({ region: 'none' }, [
          ['Id', 1e-5],
          ['vd', 0.2],
        ]),
        params: { Id: 'I', vd: 'V_x' },
        nodes: { d: 'x', g: 'b', s: 'gnd', b: 'gnd' },
      },
    ],
    operatingRange: [{ name: 'low', set: { VG: '0.4' } }],
  };
}

// Only these sizes were checked, so a corner where they have no operating point makes the sheet
// non-compliant. Infeasible is the word for a proof that no sizes work.
test('sheet panel: a corner with no operating point makes the sheet non-compliant, and the line names it', async ({
  page,
}) => {
  await page.goto('/');
  await load(page, 'demo.mostab.csv');
  const sheet = followerSheet();
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'follower.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, sheet.title);
  await expect(sp.locator('[data-feasibility]')).toHaveText('✗ non-compliant');
  await expect(sp.locator('[data-compliance]')).toHaveText('Complies at 1 of 2 corners');
  await expect(sp.locator('[data-verdict-sentence] .slead')).toContainText(
    /^\s*Non-compliant at tt\s+✗\s+no operating point at VG\s=\s400\smV, range end low\s*$/,
  );
  const chip = sp.locator('.sedge[data-range-end]');
  await expect(chip).toHaveAttribute('data-verdict', 'no-operating-point');
  const why = sp.locator('[data-verdict-sentence] [data-why]');
  await why.locator('summary').click();
  await expect(why).toContainText('so no solution exists');
  await sp.screenshot({ path: `${SCREENS}/sheet-no-operating-point.png` });
});

test('sheet panel: a block card gives the worst verdict of its own block, not that of the sheet', async ({
  page,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await load(
    page,
    'demo.mostab.csv',
    'demo-ss.mostab.csv',
    'pmos-twin.mostab.csv',
    'pmos-twin-ss.mostab.csv',
  );
  await selectTable(page, 'nmos_demo', 'tt');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  // The design sized at tt, checked at ss alone.
  await sp.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  await sp.locator('[data-corner-condition="ss@-40"] input').check();
  await sp.locator('[data-corner-condition="tt"] input').uncheck();
  await expect(sp.locator('[data-badge-stamp]')).toHaveText('sized at tt, checked at ss · −40 °C', {
    timeout: 60_000,
  });
  const row = sp.locator('[data-corner-row="ss@-40"] .ccl');
  await expect(row).toHaveText('✗ non-compliant', { timeout: 60_000 });
  // The offset of the amplifier fails, and every requirement of the input pair's own holds.
  const card = sp.locator('.suse[data-block="in"]');
  await expect(card).toHaveAttribute('data-verdict', 'feasible');
  await card.locator('[data-block-toggle]').click();
  await expect(card.locator('[data-block-reason]')).toHaveCount(0);
  await card.scrollIntoViewIfNeeded();
  await sp.screenshot({ path: `${SCREENS}/sheet-checked-block-card.png` });
  expect(errors).toEqual([]);
});

test('sheet panel: the worker is sent the tables a job evaluates, and what the rest say of themselves', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  // Every job request the page posts to a sheet worker, with the ids of the tables that the worker got
  // for it since its last job, and of the tables that it carries without their values.
  await page.addInitScript(() => {
    const seen: { kind: string; keys: number; tables: string[]; headers: string[] }[] = [];
    (window as unknown as { __jobs: typeof seen }).__jobs = seen;
    const sent = new WeakMap<Worker, string[]>();
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: unknown, ...rest: never[]) {
      const m = msg as {
        table?: [string];
        job?: { kind: string; keys?: unknown[] };
        headers?: [string][];
      };
      const tables = sent.get(this) ?? [];
      if (m.table) sent.set(this, [...tables, m.table[0]]);
      if (m.job && m.headers) {
        seen.push({
          kind: m.job.kind,
          keys: m.job.keys?.length ?? 1,
          tables,
          headers: m.headers.map(([uid]) => uid),
        });
        sent.delete(this);
      }
      return post.call(this, msg, ...rest);
    } as typeof Worker.prototype.postMessage;
  });
  const runs = () =>
    page.evaluate(() =>
      (
        window as unknown as {
          __jobs: { kind: string; keys: number; tables: string[]; headers: string[] }[];
        }
      ).__jobs.filter((j) => j.kind === 'run'),
    );

  await page.goto('/');
  await load(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  await expect(conditionChips(page)).toHaveCount(2);
  await selectCondition(page, 'tt');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'NMOS cascode (gain-boosted output)');
  await expect(sp.locator('.scond')).toHaveText('at tt');
  await expect(sp.locator('[data-feasibility]')).toHaveText(/feasible|non-compliant/);

  // One condition asked: the worker gets that condition's table, and the job carries the other one
  // without its values, which is what projection reads of it.
  const [first] = await runs();
  expect(first.keys).toBe(1);
  expect(first.tables).toHaveLength(1);
  expect(first.headers).toHaveLength(1);
  expect(first.headers[0]).not.toBe(first.tables[0]);

  // Every condition asked: the worker gets the one table that it does not hold yet, and the verdicts at
  // both conditions are the ones the corner-mode test reads.
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  await expect(sp.locator('.scorntab tbody tr')).toHaveCount(2);
  await expect(sp.locator('[data-corner-row="tt"] .ccl')).toHaveText('✓ compliant');
  await expect(sp.locator('[data-corner-row="ss@-40"] .ccl')).toHaveText('✗ non-compliant');
  const all = (await runs()).find((j) => j.keys === 2);
  expect(all?.tables).toEqual(first.headers);
  expect(all?.headers).toEqual([]);

  expect(errors).toEqual([]);
});

test('sheet panel: a chosen condition that leaves is answered, not forgotten', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await load(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  await selectCondition(page, 'tt');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // Chosen starts from the base, and the other condition joins it.
  await sp.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  await expect(sp.locator('[data-corner-condition="tt"] input')).toBeChecked();
  await sp.locator('[data-corner-condition="ss@-40"] input').check();
  await expect(sp.locator('.scorntab tbody tr')).toHaveCount(2);

  // Removing the table behind a chosen condition leaves the choice standing: it is reported as
  // a condition that was not run, and it survives a reload that way.
  await removeTable(page, 'nmos_demo', 'ss · −40 °C');
  await expect(sp.locator('[data-corner-row="ss@-40"]')).toContainText('not calculated');
  await page.reload();
  const sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('[data-corner-row="ss@-40"]')).toContainText('not calculated');
  await expect(sp2.locator('[data-corner-condition="ss@-40"].absent')).toBeVisible();

  expect(errors).toEqual([]);
});

test('sheet panel: nominal mode refuses to substitute a condition nobody designated', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await load(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('.scond')).toHaveText('at tt'); // the auto designation

  // Designate ss, then delete it: the designation is unresolved, so "nominal" names nothing.
  await designateNominal(page, 'ss@-40');
  await selectCondition(page, 'tt');
  await removeTable(page, 'nmos_demo', 'ss · −40 °C');

  // The panel blocks and offers the designation, rather than evaluating at the active table and
  // calling the answer nominal.
  await expect(sp.locator('[data-blocked="nominal"]')).toBeVisible();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'not-calculated');
  await sp.locator('.snomctl button', { hasText: 'designate tt' }).click();
  await expect(sp.locator('[data-blocked="nominal"]')).toHaveCount(0);
  await expect(sp.locator('[data-feasibility]')).toHaveText(/feasible|non-compliant/);

  expect(errors).toEqual([]);
});

test('legacy binding: a device literally named "family:demo" still resolves', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await load(page, 'legacy-family-name.mostab.csv');
  await expect(deviceOptions(page)).toHaveCount(2);
  await selectTable(page, 'nmos_demo'); // demo sizes the parent

  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'NMOS cascode (gain-boosted output)');

  // A document saved before `family:` bindings existed stores the raw table uid in the child's
  // `device` — and that uid begins with the same word the `family:` form uses, which is exactly
  // the string a prefix test would swallow. Patch the persisted layout to that older shape.
  const patched = await page.evaluate(() => {
    const reg = JSON.parse(localStorage.getItem('gmid.tables') ?? '{}') as { order?: string[] };
    const uid = (reg.order ?? []).find((u) => u.startsWith('family:demo'));
    if (!uid) return null;
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{}') as {
      tabs: { panels: { render: string; sheet?: { blocks?: { device?: string }[] } }[] }[];
      sheets?: { render: string; sheet?: { blocks?: { device?: string }[] } }[];
    };
    for (const p of [...dash.tabs.flatMap((t) => t.panels), ...(dash.sheets ?? [])])
      if (p.render === 'sheet' && p.sheet?.blocks?.[0]) p.sheet.blocks[0].device = uid;
    localStorage.setItem('gmid.dash.v4', JSON.stringify(dash));
    return uid;
  });
  expect(patched).toContain('family:demo');

  await page.reload();
  const sp2 = page.locator('.grid .panel').last();
  const child = sp2.locator('.suse', { hasText: 'cs' });
  // It resolved: the run was not refused for want of a device, the block carries a verdict of
  // its own (whatever that verdict is on this small table) rather than the neutral state of a
  // block nothing evaluated, and the menu shows the device it names instead of "not loaded".
  await expect(child.locator('.susebind')).toBeVisible(); // it sized against that table
  await expect(sp2.locator('[data-not-evaluated]')).toHaveCount(0);
  await expect(sp2.locator('.pwarn', { hasText: /not loaded|not calculated/ })).toHaveCount(0);
  await expect(child.locator('.dsel')).not.toContainText('not loaded');
  await expect(child.locator('.dsel')).toContainText('family:demo');

  expect(errors).toEqual([]);
});

test('registry: a version-1 bench with a legacy pdk key restores, re-keys, and keeps its nominal', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // A bench as an older build left it: two conditions stored in IndexedDB under keys the
  // current uid algorithm no longer computes, their process namespace still sitting in the
  // preserved `extra` metadata, and a registry naming those old keys.
  await page.evaluate(async () => {
    const table = (corner: string, temp: number) => ({
      id: { device: 'seeded_dev', corner, temp },
      meta: { W: 1e-6, simulator: 'ngspice', extra: { pdk: 'legacyPdk' } },
      grid: {
        axes: [{ name: 'vgs', values: Float64Array.from([0.3, 0.5, 0.7]) }],
        shape: [3],
        quantities: new Map([
          ['vgs', Float64Array.from([0.3, 0.5, 0.7])],
          ['id', Float64Array.from([1e-6, 4e-6, 2e-5])],
          ['gm', Float64Array.from([1e-5, 2e-5, 3e-5])],
        ]),
      },
    });
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('gmid');
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('tables')) req.result.createObjectStore('tables');
      };
      req.onsuccess = () => {
        const tx = req.result.transaction('tables', 'readwrite');
        const store = tx.objectStore('tables');
        store.put(table('tt', 27), 'stale-key-tt');
        store.put(table('ss', -40), 'stale-key-ss');
        tx.oncomplete = () => {
          req.result.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
    localStorage.setItem(
      'gmid.devreg',
      JSON.stringify({
        order: ['stale-key-tt', 'stale-key-ss'],
        active: 0,
        // A designation written by a build that already had them, naming the stored key.
        nominalByFamily: { '["legacypdk","seeded_dev","unknown"]': 'stale-key-ss' },
      }),
    );
  });
  await page.reload();

  // Both conditions came back, in the stored order, as one device — the namespace is read from
  // the legacy metadata, so the restored bench is not split from a fresh import of the same file.
  await expect(conditionChips(page)).toHaveCount(2);
  await expect(deviceOptions(page)).toContainText('legacyPdk');
  // The designation was rewritten to the record's new key, so it still designates ss.
  await expect(conditionChip(page, 'ss@-40')).toHaveAttribute('data-nominal', 'designated');
  await expect(page.locator('.qa [data-rule="nominal-unresolved"]')).toHaveCount(0);

  // The registry is now the versioned shape, naming the re-keyed tables.
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('gmid.tables') ?? 'null'),
  );
  expect(saved.v).toBe(3); // the stamp a later migration reads to know what it is looking at
  expect(saved.order.some((u: string) => u.startsWith('stale-key'))).toBe(false);
  expect(Object.values(saved.nominalByFamily)).toEqual([{ corner: 'ss', temp: -40 }]);

  expect(errors).toEqual([]);
});

test('picker: the search names its condition and goes stale when the bench moves under it', async ({
  page,
}) => {
  // One click here evaluates library sheets on the main thread; the run is stopped early, but
  // the first sheet still has to land.
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await load(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  await selectCondition(page, 'tt');
  await page.locator('[data-view="picker"]').click();
  const pk = page.locator('aside.picker');
  // It says which condition it will answer about, rather than leaving it to be assumed.
  await expect(pk.locator('.pbtn')).toContainText('at tt');

  // A few rows are enough — this is about the snapshot the rows belong to, not the ranking, so
  // the run is stopped as soon as the table has something in it.
  await setPickerBound(page, 'evalBudget', '1');
  await pk.locator('.pbtn').click();
  await expect(pk.locator('tr.row').first()).toBeVisible({ timeout: 60_000 });
  await pk.locator('.pbtn').click(); // stop
  await expect(pk.locator('[data-progress]')).toContainText('stopped');
  await expect(pk.locator('[data-stale]')).toHaveCount(0);

  // Redesignating the nominal changes what a search would find — while the active table has not
  // moved at all. The rows on screen are answers about the old bench, and they say so.
  await designateNominal(page, 'ss@-40');
  await selectCondition(page, 'tt');
  await expect(pk.locator('[data-stale]')).toContainText('the devices have changed');

  expect(errors).toEqual([]);
});

test('sheet panel: the sweep chart is drawn at one condition — sized there, or the nominal design held there', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await load(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  await selectCondition(page, 'tt');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  const caption = sp.locator('[data-sweep-caption]');

  // At the nominal condition the design is re-sized there for each value.
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').first().selectOption('gm_id');
  await expect(caption).toHaveAttribute('data-sweep-design', 'sized');
  await expect(caption).toContainText('with the design re-sized at tt for each value');
  await expect(sp.locator('.feas')).toContainText('The sheet is feasible for gm/ID');

  // Several conditions: still one chart, at the condition picked beside the sweep — the one the
  // design is sized at until another is picked. No curve per condition, no condition legend.
  await sheetTab(sp, 'design');
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  await sheetTab(sp, 'sweep');
  await expect(sp.locator('[data-sweep-at]')).toHaveValue(/tt/);
  await expect(caption).toHaveAttribute('data-sweep-design', 'sized');
  await expect(sp.locator('.skey')).not.toContainText('ss · −40 °C');
  // Picked at the other condition, the nominal design is checked unchanged at ss.
  await sp.locator('[data-sweep-at]').selectOption({ label: 'ss · −40 °C, sized at tt' });
  await expect(caption).toHaveAttribute('data-sweep-design', 'checked', { timeout: 30_000 });
  await expect(caption).toContainText(
    'margin at ss · −40 °C for the hardware sized at tt, built once and kept as gm/ID changes',
  );
  await expect(sp.locator('.feas')).toContainText(
    'With the hardware sized at tt, the design is compliant for',
  );

  // One corner asked about alone and sized there: the chart re-sizes there too. Sized at the
  // nominal and held there, it is the held chart.
  await sheetTab(sp, 'design');
  await sp.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  await sp.locator('[data-corner-condition="ss@-40"] input').check();
  await sp.locator('[data-corner-condition="tt"] input').uncheck();
  await sp.locator('[data-corner-base]').selectOption({ label: 'ss · −40 °C' });
  await expect(sp.locator('[data-badge-stamp]')).toHaveText('sized at ss · −40 °C');
  await sheetTab(sp, 'sweep');
  await expect(caption).toHaveAttribute('data-sweep-design', 'sized', { timeout: 30_000 });
  await expect(caption).toContainText('with the design re-sized at ss · −40 °C for each value');
  await sheetTab(sp, 'design');
  await sp.locator('[data-corner-base]').selectOption({ index: 0 });
  await expect(sp.locator('[data-badge-stamp]')).toHaveText('sized at tt, checked at ss · −40 °C');
  await sheetTab(sp, 'sweep');
  await expect(caption).toHaveAttribute('data-sweep-design', 'checked', { timeout: 30_000 });
  await expect(caption).toContainText('margin at ss · −40 °C for the hardware sized at tt');

  // The selection is bench state: it survives a reload.
  await page.reload();
  await load(page, 'demo.mostab.csv', 'demo-ss.mostab.csv');
  await selectCondition(page, 'ss@-40');
  const sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('[data-corner-condition="ss@-40"] input')).toBeChecked();
  await expect(sp2.locator('[data-corner-base]')).toHaveValue('');
  await expect(sp2.locator('[data-badge-stamp]')).toHaveText('sized at tt, checked at ss · −40 °C');

  await sheetTab(sp2, 'sweep');
  await expect(sp2.locator('[data-sweep-caption]')).toHaveAttribute(
    'data-sweep-design',
    'checked',
    {
      timeout: 30_000,
    },
  );
  await sp2.locator('.pchart').scrollIntoViewIfNeeded();
  await sp2.screenshot({ path: `${SCREENS}/sweep-held.png` });
  expect(errors).toEqual([]);
});

test('solver settings: a changed setting is shown, marked on the panel, kept across a reload, and reset', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-feasibility]')).toHaveText(/feasible|non-compliant/);
  await expect(sp.locator('[data-solver-nondefault]')).toHaveCount(0);

  // The page lists every setting with its default; nothing is changed or stored yet.
  const open = () => openSettings(page, 'solver');
  await open();
  const pop = page.locator('[data-solver-settings]');
  // The engine's seven, then the picker's two bounds.
  await expect(pop.locator('[data-setting]')).toHaveCount(9);
  await expect(pop.locator('[data-setting="nearMiss"]')).toContainText('default 0.05');
  await expect(pop.locator('[data-changed]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('gmid.solver'))).toBeNull();

  // Widen the near-miss margin: the panel re-evaluates under it and says it is not the default.
  const field = pop.locator('[data-setting="nearMiss"] input');
  await field.fill('0.5');
  await field.press('Enter');
  await expect(pop.locator('[data-setting="nearMiss"] [data-changed]')).toBeVisible();
  await expect(sp.locator('[data-solver-nondefault]')).toBeVisible();
  await expect(sp.locator('[data-solver-nondefault]')).toHaveAttribute(
    'title',
    /near-miss margin: 0\.5 \(default 0\.05\)/,
  );
  // A value past its limit is refused with the limit, and the setting stays as it was.
  const sweeps = pop.locator('[data-setting="solveSweeps"] input');
  await sweeps.fill('99');
  await sweeps.press('Enter');
  await expect(sweeps).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('.field-reason')).toContainText('the highest value is 40');
  await expect(pop.locator('[data-changed]')).toHaveCount(1);
  await sweeps.fill('30');
  await sweeps.press('Enter');
  await expect(sweeps).not.toHaveAttribute('aria-invalid', 'true');
  await expect(pop.locator('[data-changed]')).toHaveCount(2);

  // Kept across a reload, and still marked.
  await page.reload();
  await loadDemo(page);
  const sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('[data-solver-nondefault]')).toBeVisible();
  await open();
  await expect(pop.locator('[data-setting="nearMiss"] input')).toHaveValue('0.5');
  await expect(pop.locator('[data-changed]')).toHaveCount(2);
  await page.screenshot({ path: `${SCREENS}/solver-settings.png`, fullPage: true });

  // Reset one, then all: the marker goes, and nothing is retained.
  await pop.locator('[data-setting="solveSweeps"] button.reset').click();
  await expect(pop.locator('[data-changed]')).toHaveCount(1);
  await expect(sp2.locator('[data-solver-nondefault]')).toBeVisible();
  await pop.locator('[data-reset-all]').click();
  await expect(pop.locator('[data-changed]')).toHaveCount(0);
  await expect(sp2.locator('[data-solver-nondefault]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('gmid.solver'))).toBeNull();

  // Clearing the bench clears them too.
  await field.fill('0.2');
  await field.press('Enter');
  await expect(sp2.locator('[data-solver-nondefault]')).toBeVisible();
  await (await openSettings(page, 'stored')).locator('[data-clear-tables]').click();
  await closeSettings(page);
  expect(await page.evaluate(() => localStorage.getItem('gmid.solver'))).toBeNull();
  await open();
  await expect(pop.locator('[data-changed]')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('a table with no # temp: header reads as an assumed 27 °C wherever it is shown', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // The demo device on its coarse grid, with its temperature header taken out.
  const csv = readFileSync(`${FIX}/demo-coarse.mostab.csv`, 'utf8').replace(/^# temp:.*\r?\n/m, '');
  expect(csv).not.toContain('# temp:');
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'demo-no-temp.mostab.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await confirmImport(page);

  // The QA line's identity, the device details and their noise line say the temperature was assumed,
  // and QA says so at import.
  const header = page.locator('[data-qa]');
  await expect(header.locator('[data-device]')).toHaveText('nmos_demo · tt · 27 °C (assumed)');
  const details = await deviceDetails(page);
  await expect(details.locator('[data-temp]')).toContainText('27\u00a0°C (assumed: no # temp:)');
  await expect(details.locator('[data-noise]')).toContainText('at 27\u00a0°C (assumed)');
  await expect(page.locator('.qa [data-rule="no-temp"]').first()).toBeAttached();

  // So does a sizing on it.
  await typeSizing(page, { gm_id: '15', id: '100u' });
  const fold = await openNoise(page);
  await expect(fold.locator('.noise .from').first()).toContainText('at 27\u00a0°C (assumed)');
  await expect(sizingFields(page).locator('.said', { hasText: 'no # temp: header' })).toBeVisible();

  // Beside a declared condition of the same device, its condition label carries the mark, and it
  // does not become the nominal condition by default: the device asks for one to be designated.
  await load(page, 'demo-ss-coarse.mostab.csv');
  // The shown name carries the mark.
  await expect(conditionChip(page, 'tt@27 °C (assumed)')).toHaveText('tt · 27\u00a0°C (assumed)');
  await expect(conditionChip(page, 'ss@-40')).toBeVisible();
  const qa = await qaList(page);
  await expect(qa.locator('[data-rule="nominal-none"]')).toBeVisible();
  // ...and says which table it set aside, and why.
  await expect(qa.locator('[data-rule="nominal-passed-over"]')).toContainText(
    'tt · 27\u00a0°C (assumed) is not chosen as nominal automatically',
  );

  expect(errors).toEqual([]);
});

test('bench: a stored table that cannot be restored is named, kept, and deletable', async ({
  page,
}) => {
  await page.goto('/');
  // A record the restore cannot read: an axis list with nothing in it.
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('gmid');
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('tables')) req.result.createObjectStore('tables');
      };
      req.onsuccess = () => {
        const tx = req.result.transaction('tables', 'readwrite');
        tx.objectStore('tables').put(
          {
            id: { device: 'broken_dev', corner: 'tt', temp: 27 },
            meta: {},
            grid: { axes: [], shape: [], quantities: new Map() },
          },
          'broken-key',
        );
        tx.oncomplete = () => {
          req.result.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  });
  await page.reload();
  const line = page.locator('[data-store-skipped]');
  await expect(line).toContainText('a stored table could not be restored');
  await expect(line).toContainText('broken_dev (not a readable table)');
  // Kept until the user deletes it, then gone for good.
  await page.reload();
  await expect(line).toBeVisible();
  await line.locator('[data-store-delete]').click();
  await expect(line).toHaveCount(0);
  // The delete is a store transaction that completes after the line disappears; a reload that
  // races it would find the record still there, so wait for the store itself.
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            new Promise<boolean>((resolve) => {
              const req = indexedDB.open('gmid');
              req.onsuccess = () => {
                const db = req.result;
                const get = db.transaction('tables').objectStore('tables').get('broken-key');
                get.onsuccess = () => {
                  db.close();
                  resolve(get.result === undefined);
                };
                get.onerror = () => {
                  db.close();
                  resolve(false);
                };
              };
              req.onerror = () => resolve(false);
            }),
        ),
      { timeout: 15_000 },
    )
    .toBe(true);
  await page.reload();
  await expect(page.locator('[data-store-skipped]')).toHaveCount(0);
});

test('corner table at 400 px: every row reads whole inside the panel, its detail on a line of its own', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 1000 });
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles([
      'e2e/fixtures/demo.mostab.csv',
      'e2e/fixtures/demo-ss.mostab.csv',
      'e2e/fixtures/pmos-twin.mostab.csv',
      'e2e/fixtures/pmos-twin-ss.mostab.csv',
    ]);
  await confirmImport(page);
  await selectCondition(page, 'tt');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await sheetSide(sp, 'result');
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  const rows = sp.locator('.scorntab tbody tr');
  await expect(rows).toHaveCount(2);

  // No control or cell reaches past the sheet's right edge, the sheet does not scroll sideways,
  // and neither does the page.
  const overflow = await sp.evaluate((panel) => {
    const sheet = panel.querySelector('.sheet') as HTMLElement;
    const edge = sheet.getBoundingClientRect().right;
    const past = [...sheet.querySelectorAll('td, th, input, select, button, label, summary')]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({
        what: `${el.tagName.toLowerCase()}.${(el as HTMLElement).className}`,
        by: Math.round(el.getBoundingClientRect().right - edge),
      }))
      .filter((x) => x.by > 1);
    return { past, scrolls: sheet.scrollWidth > sheet.clientWidth + 1 };
  });
  expect(overflow.past).toEqual([]);
  expect(overflow.scrolls).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);

  // The detail is readable: on a line of its own, not squeezed to a word per line or clipped.
  for (const row of await rows.all()) {
    const d = row.locator('.ccd');
    await expect(d).toBeVisible();
    await expect(d).not.toBeEmpty();
    const box = await d.evaluate((el) => ({
      width: el.getBoundingClientRect().width,
      clipped: el.scrollWidth > el.clientWidth + 1,
      below:
        el.getBoundingClientRect().top >=
        el.parentElement!.firstElementChild!.getBoundingClientRect().bottom - 1,
    }));
    expect(box.width).toBeGreaterThan(250);
    expect(box.clipped).toBe(false);
    expect(box.below).toBe(true);
    // A row is a few lines, not a column of single words.
    expect((await row.boundingBox())!.height).toBeLessThan(200);
  }
  // The narrow rows keep their table roles, for a browser that drops a restyled table's own.
  await expect(sp.locator('.scorntab')).toHaveAttribute('role', 'table');
  await expect(rows.first()).toHaveAttribute('role', 'row');
  await expect(rows.first().locator('td').first()).toHaveAttribute('role', 'cell');
  await expect(sp.locator('.srules')).toHaveAttribute('role', 'table');
  // An empty cell takes no place in the line.
  const gaps = await sp.evaluate((panel) =>
    [...panel.querySelectorAll('.scorntab td')]
      .filter((td) => td.textContent === '')
      .map((td) => getComputedStyle(td).display),
  );
  for (const d of gaps) expect(d).toBe('none');
  // With the column heads hidden, a row's corner count names the axes its heading names; the
  // condition reads with its temperature set off from the unit.
  const head = (await sp.locator('.scorntab [data-range-head]').textContent())!.trim();
  expect(head).toMatch(/ corners$/);
  const count = rows.first().locator('.ccv');
  const [mark, ok, , of] = (await count.innerText()).split(' ');
  expect(await count.innerText()).toBe(`${mark} ${ok} of ${of} ${head} comply`);
  expect(Number(of)).toBeGreaterThan(1);
  await expect(rows.first().locator('.ccond')).toHaveText(/\s·\s27\s°C$/);
  // Wide, the heading names them and the row does not repeat it. The table reads the width of
  // the result column, which is wide enough for the table's columns at 1920 px.
  await page.setViewportSize({ width: 1920, height: 900 });
  await expect
    .poll(() =>
      sp.locator('.scorntab [data-range-head]').evaluate((th) => th.getBoundingClientRect().width),
    )
    .toBeGreaterThan(20);
  expect(await count.innerText()).toMatch(/^\S+ \d+ of \d+ corners comply$/);
});
