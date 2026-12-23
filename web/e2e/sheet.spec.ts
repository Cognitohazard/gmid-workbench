import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import {
  loadDemo,
  loadDemoPair,
  loadDemoNoVsb,
  pickSheet,
  confirmImport,
  addSheet,
  dashMenu,
  tablesChecked,
  selectTable,
  removeTable,
  expectInLibrary,
  removeFromLibrary,
  openSettings,
  closeSettings,
  qaList,
  deviceDetails,
  splitAcrossLines,
  sheetTab,
  copyResults,
} from './helpers';

const SCREENS = 'e2e/__screens__';

test('design sheet: add, evaluate to a mix of pass/fail, recompute on edit, persist', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await expect(page.locator('.grid .panel')).toHaveCount(4); // canonical preset

  // Add a design sheet → a 5th panel, pre-loaded with the vetted single-device sizing example.
  await addSheet(page);
  await expect(page.locator('.grid .panel')).toHaveCount(5);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('.sheet')).toBeVisible();
  await expect(sp.locator('.shead')).toContainText('Single NMOS gm/ID sizing');

  // The device is sized: a width and operating point are reported, no error.
  await expect(sp.locator('.bind')).toContainText(/^W [\d.]+\u00a0[pnµm]?m · /);
  await expect(sp.locator('.perr')).toHaveCount(0);

  // Fields render engineering notation with the unit (2e-12 → "2 pF", 0.5e-6 → "500 nm"), and the description
  // carries inline math ($C_L$, $I_D/W$…) typeset with subscripts rather than raw prose.
  await expect(sp.locator('.svar[data-param="CL"] .num')).toHaveValue('2 p');
  await expect(sp.locator('.svar[data-param="L"] .num')).toHaveValue('500 n');
  await sheetTab(sp, 'details');
  await expect(sp.locator('.sdesc sub').first()).toBeVisible();

  // Constraints evaluate to a MIX: feasibility/noise pass; headroom fails at the default
  // gm/ID = 12 (V* ≈ 167 mV < the 200 mV floor) — the gm/ID trade made visible.
  await sheetTab(sp, 'design');
  await expect(sp.locator('.srules tr.st-pass').first()).toBeVisible();
  await expect(sp.locator('.srules tr.st-fail').first()).toBeVisible();
  const headroom = sp.locator('.srules tr[data-check="headroom"]');
  await expect(headroom).toHaveClass(/st-fail/);
  await page.screenshot({ path: `${SCREENS}/sheet.png`, fullPage: true });

  // Lower the efficiency knob (more headroom): gm/ID = 8 → V* ≈ 250 mV ≥ floor → headroom passes.
  const gmId = sp.locator('.svar[data-param="gm_id"]').locator('.num');
  await gmId.fill('8');
  await gmId.blur();
  await expect(headroom).toHaveClass(/st-pass/);

  // The edited sheet (and the panel) survive a reload through the dashboard sanitizer (the device
  // is not persisted, so re-load the demo; the saved layout — including the sheet — then restores).
  await page.reload();
  await loadDemo(page);
  const sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('.sheet')).toBeVisible();
  await expect(sp2.locator('.svar[data-param="gm_id"]').locator('.num')).toHaveValue('8');
  await expect(sp2.locator('.srules tr[data-check="headroom"]')).toHaveClass(/st-pass/);

  // An engineering-suffixed entry parses back to SI and normalizes on commit ("1u" → 1e-6 → "1u").
  const lNum = sp2.locator('.svar[data-param="L"]').locator('.num');
  await lNum.fill('1u');
  await lNum.blur();
  await expect(lNum).toHaveValue('1 µ');

  expect(errors).toEqual([]);
});

test('design sheet: sweep a parameter into a feasibility curve, persisted', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // Sweep the efficiency knob → a margin-vs-gm/ID chart and a feasibility-window readout appear.
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('gm_id');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await expect(sp.locator('.feas')).toContainText('feasible');
  await page.screenshot({ path: `${SCREENS}/sheet-sweep.png`, fullPage: true });

  // The sweep selection survives a reload through the dashboard sanitizer (re-load the demo, since
  // the device itself is not persisted; the saved layout then restores).
  await page.reload();
  await loadDemo(page);
  const sp2 = page.locator('.grid .panel').last();
  await sheetTab(sp2, 'sweep');
  await expect(sp2.locator('.swsel select')).toHaveValue('gm_id');
  await expect(sp2.locator('.pchart canvas')).toBeVisible();

  expect(errors).toEqual([]);
});

test('tab rename: inline edit commits on Enter and persists', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);

  // Double-click the active tab to edit its name in place (inline edit, keyboard-reachable). The
  // tabs are in the viewer row's chart menu.
  await dashMenu(page);
  const tab = page.locator('.tabs .tab').first();
  await expect(tab).toHaveText('Overview');
  await tab.dblclick();
  const edit = page.locator('.tabs .tabedit');
  await expect(edit).toBeFocused();
  await edit.fill('Bias sweep');
  await edit.press('Enter');

  // The edit box is gone and the tab shows the new name.
  await expect(page.locator('.tabs .tabedit')).toHaveCount(0);
  await expect(page.locator('.tabs .tab').first()).toHaveText('Bias sweep');

  // The rename lives in the persisted layout: reload, re-load the demo (the device is never
  // persisted), and the renamed tab restores.
  await page.reload();
  await loadDemo(page);
  await dashMenu(page);
  await expect(page.locator('.tabs .tab').first()).toHaveText('Bias sweep');
});

test('device swap preserves the user’s tabs (an authored sheet is not wiped)', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  await expect(page.locator('.grid .panel')).toHaveCount(5);

  // Swap the active device by loading a DIFFERENT device. The user's panels — including the
  // sheet — must survive the reseat; before the fix this re-seeded the canonical preset and
  // dropped them back to 4. The second device carries the bias sweeps the sheet states, so the
  // sheet that survives is still a working one: it is sized on the new device and gives its
  // verdict there.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-half.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText('nmos_half');
  await expect(page.locator('.grid .panel')).toHaveCount(5);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('.sheet')).toBeVisible();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    /^(feasible|non-compliant)$/,
  );
  await expect(sp.locator('.bind')).toContainText(/^W [\d.]+\u00a0[pnµm]?m · /);
});

test('device swap keeps an EDITED canonical panel (editing clears its auto marker)', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await expect(page.locator('.grid .panel')).toHaveCount(4);

  // Edit a canonical panel — flip the first one to a table. That makes it the user's own.
  await page
    .locator('.grid .panel')
    .first()
    .getByRole('button', { name: 'table', exact: true })
    .click();
  await expect(page.locator('.grid .ptable')).toHaveCount(1);

  // Swap the device (load a DIFFERENT one): the canonical charts regenerate, but the edited (now
  // user-owned) table survives. Before the fix it kept auto:true and was deleted with the preset.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('.grid .panel')).toHaveCount(5);
  await expect(page.locator('.grid .ptable')).toHaveCount(1);
});

test('device swap respects a deleted Overview tab (no canonical panels misplaced into a user tab)', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await expect(page.locator('.grid .panel')).toHaveCount(4);

  // Add a user tab, then delete the (active) Overview tab so no auto-marked tab remains.
  await (await dashMenu(page)).locator('.tab.add').click();
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await page.getByRole('button', { name: 'remove tab' }).click();

  // The surviving user tab is now at index 0. A device swap (load a DIFFERENT device) must NOT
  // inject the canonical panels into it (the old code assumed Overview was always tab 0).
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('.grid .panel')).toHaveCount(0);
});

test('design sheet: switching the example replaces the doc; a removed sheet is gone', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // The example picker offers the vetted sheets and (re)loads one without typing.
  await pickSheet(sp, 'Single NMOS gm/ID sizing');
  await expect(sp.locator('.srules tr')).not.toHaveCount(0);
  // The picker snaps back to the sheet shown, the one sheet open.
  await expect(sp.locator('.shead select.rm')).toHaveValue('open:0');

  // Removing the sheet panel drops it.
  await sp.locator('.shead .sclose').click();
  await expect(page.locator('.grid .panel')).toHaveCount(4);
});

test('design sheet: the noise & matching example evaluates and sweeps to a feasible window', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  await pickSheet(sp, 'NMOS noise & matching');
  // The integrated-noise and Pelgrom-offset constraints are present.
  await expect(sp.locator('.srules tr[data-check="noise-spec"]')).toBeVisible();
  await expect(sp.locator('.srules tr[data-check="offset-spec"]')).toBeVisible();

  // Sweep gm/ID → a margin chart and a bounded feasible window.
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('gm_id');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await expect(sp.locator('.feas')).toContainText('feasible');
});

test('design sheet: a composed cascode shows its block and composes feasibility, persisted', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // Switch to the composed (parent → child) cascode example.
  await pickSheet(sp, 'NMOS cascode (gain-boosted output)');

  // The embedded common-source child renders in the children summary and is feasible,
  // and the scalars it exposes (cs__av0 → typeset A_{v0,cs}, …) are shown.
  await expect(sp.locator('.suse')).toHaveCount(1);
  await expect(sp.locator('.suse', { hasText: 'cs' })).toHaveAttribute('data-verdict', 'feasible');
  await expect(sp.locator('.suse .prov')).toContainText('Av0,cs');
  // The parent's composed gain check evaluates over the child's provided scalars.
  await expect(sp.locator('.srules tr[data-check="gain-spec"]')).toBeVisible();

  // Sweep the shared knob → a feasibility curve over the WHOLE composition.
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('gm_id');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await expect(sp.locator('.feas')).toContainText('feasible');
  await page.screenshot({ path: `${SCREENS}/sheet-cascode.png`, fullPage: true });

  // The nested child doc survives a reload through the dashboard sanitizer (re-load the demo, since
  // the device is not persisted; the saved layout with the nested child then restores).
  await page.reload();
  await loadDemo(page);
  const sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('.suse', { hasText: 'cs' })).toBeVisible();
  await sheetTab(sp2, 'sweep');
  await expect(sp2.locator('.swsel select')).toHaveValue('gm_id');

  expect(errors).toEqual([]);
});

test('design sheet: a composed child sizes against a chosen loaded device (multi-device), persisted', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  // Load a second device so children have a choice — one that sweeps the drain and body bias
  // the cascode's devices state, so a child pointed at it is really sized on it. The import
  // accumulates and becomes active, so switch back to the demo (the cascode's defaults size
  // cleanly on it).
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-half.mostab.csv');
  await confirmImport(page);
  await tablesChecked(page, 2);
  await selectTable(page, 'nmos_demo'); // demo active
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');

  // Add a composed sheet (the cascode); its child gets a per-child device picker now that >1
  // device is loaded.
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'NMOS cascode (gain-boosted output)');
  const child = sp.locator('.suse', { hasText: 'cs' });
  await expect(child.locator('.dsel')).toBeVisible();

  // The child inherits the active (demo) device; point it at the imported device → a different
  // table re-sizes the block. That device carries half the current per unit width, so the same
  // 20 µA needs twice the width: the block still sizes, and its card shows different numbers.
  await expect(child).toHaveAttribute('data-verdict', 'feasible');
  const before = (await child.locator('.susebind').textContent())?.trim();
  await child.locator('.dsel').selectOption({ index: 2 }); // the imported nmos_half
  await expect
    .poll(async () => (await child.locator('.susebind').textContent())?.trim())
    .not.toBe(before);
  await expect(child).toHaveAttribute('data-verdict', 'feasible');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    /^(feasible|non-compliant)$/,
  ); // a verdict, on both devices

  // Both the choice AND the device survive a reload (tables restore from local storage),
  // so the child keeps sizing against the picked table.
  await page.reload();
  await tablesChecked(page, 2);
  const sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('.suse', { hasText: 'cs' }).locator('.dsel')).toHaveValue(/nmos_half/);
  await expect(sp2.locator('.pwarn', { hasText: 'nmos_half' })).toHaveCount(0);
  await expect(sp2.locator('.suse', { hasText: 'cs' })).toHaveAttribute('data-verdict', 'feasible');

  // Removing the chosen device leaves the choice set-but-absent: the design is sized around the
  // block and is undetermined, as a script reads it, and the panel says which device to load —
  // not a design that fails, and never a silent fallback to the active device. The block still
  // renders its device control, since that is the other way to fix it.
  await removeTable(page, 'nmos_half');
  await expect(sp2.locator('[data-load-prompt]')).toContainText('nmos_half');
  await expect(sp2.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sp2.locator('.suse', { hasText: 'cs' })).toHaveAttribute(
    'data-verdict',
    'undetermined',
  );
  await expect(sp2.locator('.suse', { hasText: 'cs' }).locator('.dsel')).toContainText(
    'not loaded',
  );
  await expect(sp2.locator('[data-feasibility]')).toContainText('Undetermined: load nmos_half');

  expect(errors).toEqual([]);
});

test('design sheet: two loaded devices sharing a label are each individually selectable (unique keys)', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  // Two DIFFERENT tables that share the same display label (device·corner·temp) with different
  // data — and EACH declaring its own process namespace, which is what keeps them two devices
  // rather than one device claiming the same condition twice. Declaring on one file alone would
  // not separate them: an undeclared namespace joins the sole declared candidate of the same
  // name (the re-export upgrade path), so a deliberate name collision must be declared on both.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample-fab.mostab.csv');
  await confirmImport(page);
  await tablesChecked(page, 2); // demo + first import
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample-alt.mostab.csv');
  await confirmImport(page);
  await tablesChecked(page, 3); // demo + two same-label nch_lvt
  await selectTable(page, 'nmos_demo'); // demo active (sizes the parent)

  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'NMOS cascode (gain-boosted output)');
  const dsel = sp.locator('.suse', { hasText: 'cs' }).locator('.dsel');

  // The two same-named devices appear as DISTINCT options, told apart by the process namespace
  // one of them declares — not collapsed into a single unselectable entry, and not merged into
  // one device because their display labels happen to match.
  const opts = dsel.locator('option');
  await expect(opts.filter({ hasText: 'nch_lvt' })).toHaveCount(2);
  await expect(opts.filter({ hasText: 'otherfab' })).toHaveCount(1);

  // Selecting the namespaced one takes effect AND the device RESOLVES (no "device … did not
  // resolve"; the binding named the right one). The child states a drain voltage and that
  // fixture sweeps only length and gate voltage, so the block is refused there — its card says
  // why, which it could only do having been asked on that table and not on the demo it inherits.
  const second = await opts.filter({ hasText: 'otherfab' }).getAttribute('value');
  await dsel.selectOption(second!);
  await expect(sp.locator('.suse', { hasText: 'cs' })).toHaveAttribute(
    'data-verdict',
    'undetermined',
  );
  // The block's card carries its device's own text, which names the sweep the table lacks.
  await expect(sp.locator('.suse', { hasText: 'cs' }).locator('[data-block-reason]')).toContainText(
    'drain-source voltage',
  );
  await expect(sp.locator('.pwarn', { hasText: 'device "' })).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('design sheet: a table that lacks a sweep the sheet uses refuses the device, with the reason and no verdict', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // The demo device characterized body-grounded only: it sweeps the drain voltage and has no
  // body-bias column. The import says what that rules out, as information beside the QA.
  await loadDemoNoVsb(page);
  // The QA summary is one line until opened; opened, the note is there.
  await expect((await qaList(page)).locator('.w.info[data-rule="no-vsb-sweep"]')).toBeVisible();
  await expect(page.locator('.qa [data-rule="no-vds-sweep"]')).toHaveCount(0);

  // A sheet whose device sits with its source at its body does not use the missing sweep: it
  // is sized on this table and gets its verdict.
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Single NMOS gm/ID sizing');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    /^(feasible|non-compliant)$/,
  );
  await expect(sp.locator('.sbindrow .bind')).toContainText(/^W [\d.]+\u00a0[pnµm]?m · /);
  await expect(sp.locator('[data-not-evaluated]')).toHaveCount(0);

  // The cascode stands its upper device on the node between the two, 0.3 V above its body.
  // This table cannot answer for that bias, so the device is not sized: no verdict and no
  // sized line — the reason instead, naming the given and the sweep the table lacks.
  await pickSheet(sp, 'NMOS cascode (gain-boosted output)');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sp.locator('[data-verdict-reason]')).toContainText('cannot be sized');
  await expect(sp.locator('.sbindrow .bind')).toHaveCount(0);
  await expect(sp.locator('[data-verdict-reason]')).toContainText('source-body voltage');
  // The block under it has its source at its body, and still sizes.
  await expect(sp.locator('.suse', { hasText: 'cs' })).toHaveAttribute('data-verdict', 'feasible');

  // A device whose givens leave the body bias out is sized at the default the table was taken
  // at, and the bias is marked as assumed, as it is on a table that sweeps it.
  await pickSheet(sp, 'Gm-C filter pole');
  await expect(sp.locator('.sbindrow .bind')).toContainText(/^W [\d.]+\u00a0[pnµm]?m · /);
  await expect(sp.locator('.sbindrow .sbias')).toContainText(/vsb 0\s*V\?/);

  expect(errors).toEqual([]);
});

test('design sheet: a missed advisory requirement is marked as a miss, and only a critical miss tints its row', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // At the default gm/ID = 12 and a noise target of 5 nV/√Hz, two checks fail: headroom, a physical
  // limit, and the noise, which is advisory. A physical limit always decides, so it has no box.
  const vn = sp.locator('.svar[data-param="vn_target"]').locator('.num');
  await vn.fill('5');
  await vn.blur();
  const headroom = sp.locator('.srules tr[data-check="headroom"]');
  const noise = sp.locator('.srules tr[data-check="noise-spec"]');
  const box = noise.getByRole('checkbox', { name: /is critical$/ });
  await expect(box).not.toBeChecked();
  await expect(headroom).toHaveClass(/st-fail/);
  await expect(headroom).toHaveClass(/hl/);
  await expect(headroom.locator('[data-critical]')).toHaveCount(0);
  await expect(noise).toHaveClass(/st-fail/);
  await expect(noise).not.toHaveClass(/hl/);
  await expect(noise.locator('.g')).toHaveText('✗');
  await expect(noise.locator('.rmar')).toHaveClass(/neg/);

  // At a lower gm/ID the headroom holds. The missed noise target leaves the design feasible, and the
  // headline names it.
  const gmId = sp.locator('.svar[data-param="gm_id"]').locator('.num');
  await gmId.fill('8');
  await gmId.blur();
  const badge = sp.locator('[data-feasibility]');
  await expect(badge).toHaveAttribute('data-verdict', 'feasible');
  await expect(noise).toHaveClass(/st-fail/);
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    /^\s*Feasible at tt\s+✗ noise [\d.]+\u00a0nV\/√Hz \/ 5\u00a0nV\/√Hz, advisory\s*$/,
  );

  // As a critical requirement, the same miss decides the verdict. The row keeps its place.
  const place = await noise.evaluate((e) => [...e.parentElement!.children].indexOf(e));
  await box.check();
  await expect(badge).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(noise).toHaveClass(/hl/);
  expect(await noise.evaluate((e) => [...e.parentElement!.children].indexOf(e))).toBe(place);
});

test('design sheet: a second sweep param renders a 2-D feasibility heatmap, persisted', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // First sweep param → the 1-D margin chart.
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('gm_id');
  await expect(sp.locator('.pchart canvas')).toBeVisible();

  // Add the second (×) param → the heatmap replaces the 1-D chart, with a caption that names what
  // limits the region.
  await sp.locator('.swsel2 select').selectOption('L');
  const canvas = sp.locator('.smapc');
  await expect(canvas).toBeVisible();
  await expect(sp.locator('.pchart')).toHaveCount(0);
  await expect(sp.locator('[data-sweep-map]')).toContainText('Each cell is one design');

  // The heatmap canvas has a real (nonzero) size.
  const box = await canvas.boundingBox();
  expect(box!.width).toBeGreaterThan(0);
  expect(box!.height).toBeGreaterThan(0);
  // The canvas stays inside its box, so it never covers the axis label and caption below it.
  const frame = await sp.locator('.smap').boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(frame!.y + frame!.height);

  // The second param survives a reload through the dashboard sanitizer.
  await page.reload();
  await loadDemo(page);
  const sp2 = page.locator('.grid .panel').last();
  await sheetTab(sp2, 'sweep');
  await expect(sp2.locator('.swsel2 select')).toHaveValue('L');
  await expect(sp2.locator('.smapc')).toBeVisible();

  expect(errors).toEqual([]);
});

test('design sheet: a param note surfaces as a title tooltip', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // The CL spec param carries a note. It opens from the parameter's name, on click only, with
  // the scripting name beside it.
  await expect(sp.locator('.svar[data-param="CL"]')).not.toHaveAttribute('title');
  await sp.locator('[data-note-toggle="CL"]').click();
  await expect(sp.locator('[data-note="CL"]')).toContainText('it sets the gm');
  await expect(sp.locator('[data-note="CL"]')).toContainText('scripting name CL');
});

test('design sheet: a check reads by its label, in its display unit, and its scripting name opens on click', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');

  // The library sheet names its checks in the designer's words and states their display units:
  // gain in dB, offset in mV, on both sides of the value.
  const gain = sp.locator('.srules tr[data-check="gain-spec"]');
  await expect(gain.locator('[data-note-toggle="gain-spec"]')).toHaveText('gain');
  await expect(gain.locator('.rnum')).toHaveText(/^[-−]?[\d.]+\u00a0dB \/ [\d.]+\u00a0dB$/);
  const offset = sp.locator('.srules tr[data-check="offset-spec"]');
  await expect(offset.locator('[data-note-toggle="offset-spec"]')).toHaveText('offset');
  await expect(offset.locator('.rnum')).toHaveText(/^[\d.]+\u00a0mV \/ [\d.]+\u00a0mV$/);

  // The scripting name is not under the pointer; a click on the label opens it.
  await expect(offset.locator('[data-note-toggle="offset-spec"]')).not.toHaveAttribute('title');
  await expect(sp.locator('[data-note="offset-spec"]')).toHaveCount(0);
  await offset.locator('[data-note-toggle="offset-spec"]').click();
  await expect(sp.locator('[data-note="offset-spec"]')).toContainText('scripting name offset-spec');
});

test('design sheet: library topologies load from the grouped picker and evaluate', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // The picker groups examples and the curated library; load a Stages topology by title.
  await pickSheet(sp, 'CS amp, current-source load');
  await expect(sp.locator('.shead')).toContainText('CS amp, current-source load');

  // The input device is a block sized from the bandwidth spec, and the load is a second block
  // that reads its current; both cards show the sized width and the stated operating point, and
  // the sheet is feasible at defaults (the core golden pins the same numbers).
  const input = sp.locator('.suse', { hasText: 'input device' });
  await expect(input.locator('.susebind')).toContainText('W ');
  await expect(input.locator('.sbias')).toContainText('vds');
  await expect(sp.locator('.suse', { hasText: 'load' })).toBeVisible();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');

  // The targets it opens with are an example specification, labelled as one: a plausible number
  // for the class, to be replaced by the design's own.
  const example = sp.locator('[data-param-group="Targets"]');
  await expect(example.locator('.glabel')).toHaveText('Targets');
  await expect(example.locator('.gh')).toContainText('example values: replace with your design’s');
  await expect(example.locator('.glabel')).toHaveAttribute('title', /not a requirement/);
  await expect(example.locator('.svar[data-param="GBW_target"]')).toBeVisible();

  // Each block owns its operating point: a per-block bias control shows the vds axis, typeset
  // (V_DS). The curated sheet drives vds from a param, so the block links to it read-only rather
  // than borrowing the (now retired) shared dashboard slider.
  await expect(input.locator('.sbiasctl .bx sub').first()).toHaveText('DS'); // V_DS
  // The block's detail opens from its row.
  await expect(input.locator('.sbiasctl .bx.ro').first()).toBeHidden();
  await input.locator('.btoggle').click();
  await expect(input.locator('.sbiasctl .bx.ro').first()).toBeVisible();

  // Equations render (not raw source) and the author notes are shown in place, so a
  // designer can read what each equation computes and why without opening the JSON.
  const gainRow = sp.locator('.srow', { hasText: 'Av' }).first();
  await expect(gainRow.locator('.seq msub')).not.toHaveCount(0); // subscripted g_m/g_ds, not "gm"
  // The values open from their disclosure, with each note in place.
  await sheetTab(sp, 'details');
  await sp.locator('[data-values] > summary').click();
  await expect(sp.locator('.srows .snote').first()).toBeVisible();
  // A check's physical-meaning note opens from its name, in a row under it.
  await sheetTab(sp, 'design');
  await sp.locator('.srules [data-note-toggle]').first().click();
  await expect(sp.locator('.srules .snote').first()).toBeVisible();

  // Authored names typeset instead of showing raw underscores: a composed provide renders the
  // quantity with the block as a subscript (load__gm → g_{m,load}), and check operators prettify.
  await expect(sp.locator('.suse .prov code sub').first()).not.toHaveCount(0);
  await expect(sp.locator('.srules')).toContainText('≥');

  // The picker offers titles ONLY: a verdict at a sheet's shipped defaults would read as a
  // recommendation while saying nothing about whether that topology can meet the user's spec.
  const options = sp.locator('.shead select.rm option:not([value=""])');
  await expect(options.first()).not.toHaveText(/^[✓✗]/);

  // A composed multi-child library sheet (no parent givens) loads from another group.
  await pickSheet(sp, '5T OTA');
  await expect(sp.locator('.shead')).toContainText('5T OTA');
  // Six blocks: the bias reference and the tail device that mirrors it, the two transistors of
  // the input pair, and the two sides of the mirror load.
  await expect(sp.locator('.suse')).toHaveCount(6);
  // Only the panel box scrolls: the hidden verdict word on each block row never makes the page
  // taller than the window.
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight),
  ).toBe(true);
  await expect(sp.locator('.srules tr').first()).toBeVisible();
  // Each composed block explains itself: the author's description of what the device IS in the
  // topology, typeset (the 5T's blocks all carry $V_{GS}$-style math in that prose).
  await sp.locator('.suse .btoggle').first().click();
  await expect(sp.locator('.suse .sudesc').first()).toBeVisible();
  await expect(sp.locator('.suse .sudesc sub').first()).not.toHaveCount(0);
  // A non-compliant verdict names the failed requirement under the badge.
  const badge = sp.locator('.shead [data-feasibility]');
  if ((await badge.getAttribute('data-verdict')) === 'non-compliant')
    await expect(sp.locator('[data-verdict-sentence] [data-missed]')).toContainText('✗');

  expect(errors).toEqual([]);
});

test('design sheet: a by-reference child resolves live, flattens to a frozen export, detaches to a local copy', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // The Miller OTA's stage-2 load is included BY REFERENCE from the curated library:
  // the child card resolves, sizes, and wears the library id as a provenance badge.
  await pickSheet(sp, 'Two-stage Miller OTA');
  await expect(sp.locator('.shead')).toContainText('Two-stage Miller OTA');
  const ld2 = sp.locator('.suse', { hasText: 'ld2' });
  await expect(ld2.locator('.refb')).toContainText('multistage/stage2-current-source-load');
  await expect(ld2.locator('.susebind')).toContainText('W ');
  await expect(sp.locator('.pwarn', { hasText: 'ref' })).toHaveCount(0);
  await page.screenshot({ path: `${SCREENS}/sheet-ref.png`, fullPage: true });

  // Flatten export: the download inlines the referenced block — no `ref` keys survive,
  // the child doc is embedded, and the file is named after the sheet.
  const dlPromise = page.waitForEvent('download');
  await sp.locator('.sexpmenu summary').click();
  await sp.locator('.sexppop button', { hasText: 'flattened' }).click();
  const dl = await dlPromise;
  expect(dl.suggestedFilename()).toBe('two-stage-miller-ota.json');
  const flatText = readFileSync((await dl.path()) as string, 'utf8');
  expect(flatText).not.toContain('"ref"');
  expect(flatText).toContain('Stage-2 current-source load');

  // Detach: the reference becomes an embedded local copy — badge gone, sizing intact,
  // and the block's operating point is now shown by the local bias control (read-only
  // here: the block drives vds from a param). Survives a reload via the sanitizer.
  await ld2.locator('.detach').click();
  await expect(ld2.locator('.refb')).toHaveCount(0);
  await expect(ld2.locator('.susebind')).toContainText('W ');
  await ld2.locator('.btoggle').click();
  await expect(ld2.locator('.sbiasctl .bx.ro')).toBeVisible();
  await page.reload();
  await loadDemo(page);
  const sp2 = page.locator('.grid .panel').last();
  await expect(sp2.locator('.suse', { hasText: 'ld2' }).locator('.refb')).toHaveCount(0);
  await expect(sp2.locator('.suse', { hasText: 'ld2' }).locator('.susebind')).toContainText('W ');

  expect(errors).toEqual([]);
});

test('design sheet: a nested block inherits its parent block’s device, and is rebound from its own menu once local', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  // A second device the leaf really sizes on, at half the current per unit width — the same
  // current needs twice the width there, so which device a block reads shows in its own numbers.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-half.mostab.csv');
  await confirmImport(page);
  await tablesChecked(page, 2);
  await selectTable(page, 'nmos_demo'); // demo active
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');

  // A sub-sheet whose device is a block of its own, and a sheet that includes it by reference.
  const sheetFile = (name: string, doc: object) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await page.locator('.load input[type=file]').setInputFiles(
    sheetFile('nested-stage.json', {
      title: 'Nested stage',
      formatVersion: 2,
      params: [],
      equations: [],
      checks: [],
      // The leaf names no wires of its own, so the block that composes it does.
      levels: { out: '0.6' },
      ports: ['in'],
      blocks: [
        {
          name: 'cs',
          nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
          doc: {
            title: 'Leaf',
            polarity: 'n',
            params: [
              { name: 'L', value: 5e-7 },
              { name: 'Ib', value: 2e-5 },
            ],
            givens: { L: 'L', gm_id: '12', id: 'Ib', vds: '0.6' },
            equations: [],
            checks: [],
          },
        },
      ],
    }),
  );
  await page.locator('.load input[type=file]').setInputFiles(
    sheetFile('nested-outer.json', {
      title: 'Nested outer',
      // The stage wires itself, so this sheet states wiring too: it connects the stage through
      // the block's port map, its one port left open.
      formatVersion: 2,
      params: [],
      equations: [],
      checks: [],
      blocks: [{ name: 'st', ref: 'user/nested-stage', ports: { in: null } }],
    }),
  );

  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Nested outer');
  const st = sp.locator('.suse').first();
  const stMenu = st.locator('.suseh').first().locator('.dsel');
  const cs = sp.locator('.suse .suse');
  const width = async () => (await cs.locator('.susebind').textContent())?.trim();
  await expect(cs).toHaveCount(1);
  await expect(cs).toHaveAttribute('data-verdict', 'feasible');
  const onDemo = await width();

  // Inside the reference the leaf belongs to the library sheet: no menu of its own. It names no
  // device, so it reads whatever its parent block does — rebinding `st` moves it.
  await expect(cs.locator('.dsel')).toHaveCount(0);
  await stMenu.selectOption({ label: 'nmos_half' });
  await expect.poll(width).not.toBe(onDemo);
  const onHalf = await width();
  await stMenu.selectOption({ index: 0 }); // back to the active device
  await expect.poll(width).toBe(onDemo);

  // Detached, the leaf's entry is part of this sheet, so it gets a menu — inheriting from the
  // enclosing block, not from the active device — and a binding of its own.
  await st.locator('.detach').click();
  const csMenu = cs.locator('.dsel');
  await expect(csMenu).toBeVisible();
  await expect(csMenu.locator('option').first()).toHaveText('↳ parent block’s device');
  await csMenu.selectOption({ label: 'nmos_half' });
  await expect.poll(width).toBe(onHalf);
  await expect(cs).toHaveAttribute('data-verdict', 'feasible');
  await expect(stMenu).toHaveValue(''); // only the leaf moved

  // The binding is written into the sheet, so it survives a reload.
  await page.reload();
  await tablesChecked(page, 2);
  const cs2 = page.locator('.grid .panel').last().locator('.suse .suse');
  await expect(cs2.locator('.dsel')).toHaveValue(/nmos_half/);
  await expect(cs2.locator('.susebind')).toHaveText(onHalf as string);

  expect(errors).toEqual([]);
});

test("composed sheet: a signed-PMOS child whose sheet types its sign as +1 reads the table's sign", async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  await loadDemo(page);
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/pmos-demo.mostab.csv');
  await confirmImport(page);
  await selectTable(page, 'nmos_demo'); // NMOS active

  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  // The diode-load stage used to carry this hint; declaring the connection retired its sign
  // param, because the vds = vgs diagonal follows whichever convention the table itself uses.
  // The hint still matters wherever a child's vds is an AUTHORED expression, as here.
  await pickSheet(sp, '5T OTA');

  // The p-channel load devices name no device and declare polarity p; the one p-channel device
  // loaded is the signed PMOS, so both are bound to it for the run, and each block's device menu
  // says so. They are never sized on the active NMOS table.
  for (const name of ['ldr', 'ld'])
    await expect(sp.locator(`.suse[data-block="${name}"] .dsel option:checked`)).toContainText(
      'the one p-channel device',
      { timeout: 30_000 },
    );
  await expect(sp.locator('.pwarn', { hasText: 'names no device, so it is sized on' })).toHaveCount(
    0,
  );

  // Bind both sides of the mirror load to the signed PMOS table — they share a gate, so they
  // are read from one table. Only the output side's vds is authored, through ld_sign, which the
  // sheet types +1: the engine reads it from the table instead, so there is no hint to flip it,
  // and the field shows the table's sign with where it comes from.
  for (const name of ['ldr', 'ld']) {
    const block = sp.locator('.suse', {
      has: page.locator('.suseh b', { hasText: new RegExp(`^${name}$`) }),
    });
    await block.locator('.dsel').selectOption({ index: 2 });
  }
  await expect(sp.locator('.pwarn', { hasText: 'names no device, so it is sized on' })).toHaveCount(
    0,
  ); // bound to a p-channel table: nothing to compare
  const sign = sp.locator('.svar[data-param="ld_sign"] .num');
  await expect(sign).toHaveValue('−1');
  await expect(sign).toHaveAttribute('readonly', '');
  await expect(sp.locator('[data-selector="ld_sign"]')).toHaveAttribute(
    'data-selector-from',
    'table',
  );
  await expect(sp.locator('.pwarn', { hasText: 'set ld_sign = -1' })).toHaveCount(0);
});

test('design sheet: an imported fT given survives import and reload (not silently stripped)', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // A sheet that states a speed spec directly. Every save/restore path runs the document
  // through the same sanitizer, so a given quantity it does not recognise is deleted — which
  // turns these legal two-quantity givens into "needs exactly two" on the next reload.
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'speed-spec.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Speed spec',
        polarity: 'n',
        formatVersion: 2,
        params: [
          { name: 'L', value: 5e-7 },
          { name: 'ft_target', value: 2e9 },
          { name: 'Ib', value: 2e-5 },
        ],
        givens: { L: 'L', ft: 'ft_target', id: 'Ib', vds: '0.9' },
        nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        levels: { out: '0.9' },
        ports: ['in'],
        equations: [{ name: 'speed', expr: 'ft' }],
        checks: [],
      }),
    ),
  });

  await addSheet(page);
  await pickSheet(page, 'Speed spec');
  const sheet = page.locator('.sheet').first();
  await expect(sheet).toContainText('speed');
  await expect(sheet).not.toContainText('exactly two');

  // And again after a reload, which restores the sheet from persisted state.
  await page.reload();
  const after = page.locator('.sheet').first();
  await expect(after).toContainText('speed');
  await expect(after).not.toContainText('exactly two');

  expect(errors).toEqual([]);
});

test('design sheet: an imported solveFor survives import and reload (not silently stripped)', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // `vstar_est` is solved: it drives gm/ID, and solves for the vstar that results, searched in
  // its [min, max]. Its authored value of 0.3 deliberately FAILS the physical check; the root
  // (~0.22) passes it. So the check chip reports whether the loop was actually closed — and if the
  // sanitizer drops solveFor on the way in or out of storage, the sheet silently reverts to the
  // stale value and this check fails.
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'solved-loop.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Solved bias loop',
        polarity: 'n',
        formatVersion: 2,
        params: [
          { name: 'L', value: 5e-7 },
          { name: 'Ib', value: 1e-5 },
          { name: 'vstar_est', value: 0.3, min: 0.05, max: 0.6, solveFor: 'vstar_actual' },
        ],
        givens: { L: 'L', id: 'Ib', gm_id: '8 + 5*vstar_est', vds: '0.9' },
        nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        levels: { out: '0.9' },
        ports: ['in'],
        equations: [{ name: 'vstar_actual', expr: 'vstar' }],
        checks: [{ id: 'loop-closed', kind: 'physical', lhs: 'vstar_est', op: '<=', rhs: '0.25' }],
      }),
    ),
  });

  await addSheet(page);
  await pickSheet(page, 'Solved bias loop');
  const sheet = page.locator('.sheet').first();
  await expect(sheet.locator('.srules tr.st-pass[data-check="loop-closed"]')).toHaveCount(1);
  await expect(sheet.locator('.srules tr.st-fail')).toHaveCount(0);

  // And again after a reload, which restores the sheet from persisted state.
  await page.reload();
  const after = page.locator('.sheet').first();
  await expect(after.locator('.srules tr.st-pass[data-check="loop-closed"]')).toHaveCount(1);
  await expect(after.locator('.srules tr.st-fail')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('design sheet: a sweep reads its param in the unit its field shows', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  // A gain target held as a ratio and shown in dB, with a range so it sweeps.
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'gain-in-db.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Gain target in dB',
        polarity: 'n',
        formatVersion: 2,
        params: [
          { name: 'L', value: 5e-7 },
          { name: 'Ib', value: 1e-5, min: 2e-6, max: 5e-5, unit: 'A' },
          {
            name: 'Av_target',
            value: 30,
            min: 10,
            max: 100,
            unit: 'V/V',
            displayUnit: 'dB',
            role: 'spec',
          },
        ],
        givens: { L: 'L', id: 'Ib', gm_id: '12', vds: '0.9' },
        nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        levels: { out: '0.9' },
        ports: ['in'],
        equations: [{ name: 'Av', expr: 'gm_gds' }],
        checks: [{ id: 'gain', kind: 'spec', lhs: 'Av', op: '>=', rhs: 'Av_target' }],
      }),
    ),
  });
  await addSheet(page);
  await pickSheet(page, 'Gain target in dB');
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('.svar[data-param="Av_target"] .num')).toHaveValue(/^29\.5/);
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').first().selectOption('Av_target');
  await expect(sp.locator('.pchart canvas')).toBeVisible({ timeout: 60_000 });
  // The axis and the caption read dB, as the field does, never the ratio's V/V.
  await expect(sp.locator('[data-axis-title="x"]')).toContainText('(dB)');
  // And it is drawn along that axis: 10 to 100 V/V is 20 to 40 dB.
  await expect(sp.locator('.pchart')).toHaveAttribute('data-x-range', /^20\.?\d*–40\.?\d*$/);
  const window = sp.locator('[data-sweep-window]');
  await expect(window).toContainText(' dB');
  await expect(window).not.toContainText('V/V');
  // Plotting a result, the caption names the swept param's unit as the field does.
  await sp.locator('[data-plot]').selectOption('Av');
  const caption = sp.locator('[data-sweep-caption][data-plot-curve="Av"]');
  await expect(caption).toContainText('against Av_target in dB', { timeout: 60_000 });

  // On the map the gain target reads dB too: its title says so, and its ticks are round in dB,
  // placed where those dB values fall among cells spaced evenly in the ratio.
  await sp.locator('.swsel2 select').selectOption('Ib');
  const map = sp.locator('[data-sweep-map]');
  await expect(map.locator('.smapc[data-map-verdicts]')).toBeVisible({ timeout: 120_000 });
  await expect(map.locator('[data-axis-title="x"]')).toContainText('Av_target (dB)');
  const xt = map.locator('.xticks span');
  const texts = await xt.allInnerTexts();
  expect(texts.length).toBeGreaterThan(1);
  for (const t of texts) expect(Number(t) % 5, `${t} is a round dB value`).toBe(0);
  const at = await xt.evaluateAll((els) =>
    els.map((e) => parseFloat((e as HTMLElement).style.left)),
  );
  // 20 dB is the first cell's centre and 40 dB the last's; 30 dB (31.6 V/V) lies a quarter of the
  // way across in the ratio, not halfway.
  const i30 = texts.indexOf('30');
  expect(i30).toBeGreaterThanOrEqual(0);
  expect(at[i30]).toBeLessThan(40);
  // A click sets the field to the cell's value, read back in dB.
  await map.locator('.smapc').click({ position: { x: 4, y: 4 } });
  await expect(sp.locator('[data-map-set]')).toContainText('Av_target\u00a0=\u00a020');
});

test('design sheet: an imported diode connection survives import and reload (not silently stripped)', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // The connection is a BOOLEAN in givens whose other members are all expression strings, so a
  // sanitizer that type-checks every member as a string deletes it — leaving the device with no
  // vds at all. The check below reads the drop the diagonal produced: on the demo device a diode
  // sits well above 0.2 V, and a stripped connection makes the sizing fail outright rather than
  // report a smaller number, so the chip catches either outcome. The wires state the same
  // connection — the gate on the drain wire — and the flag agrees with them.
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'diode-block.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Diode connection',
        polarity: 'n',
        formatVersion: 2,
        params: [
          { name: 'L', value: 5e-7 },
          { name: 'Ib', value: 1e-5 },
        ],
        givens: { L: 'L', id: 'Ib', gm_id: '10', diode: true },
        nodes: { d: 'd', g: 'd', s: 'gnd', b: 'gnd' },
        ports: ['d'],
        equations: [{ name: 'drop', expr: 'vgs' }],
        checks: [{ id: 'diode-drop', kind: 'physical', lhs: 'drop', op: '>=', rhs: '0.2' }],
      }),
    ),
  });

  await addSheet(page);
  await pickSheet(page, 'Diode connection');
  const sheet = page.locator('.sheet').first();
  await expect(sheet.locator('.srules tr.st-pass')).toHaveCount(1);
  await expect(sheet.locator('.srules tr.st-fail')).toHaveCount(0);
  // The imported copy keeps both statements of the connection: the flag and the wires.
  const stored = await page.evaluate(() => localStorage.getItem('gmid.sheets.v2') ?? '');
  expect(stored).toContain('"diode":true');
  expect(stored).toContain('"nodes":{"d":"d","g":"d","s":"gnd","b":"gnd"}');

  await page.reload();
  const after = page.locator('.sheet').first();
  await expect(after.locator('.srules tr.st-pass')).toHaveCount(1);
  await expect(after.locator('.srules tr.st-fail')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('design sheet: a sheet written with the earlier key names still imports and runs', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // Every renamed key at once: rows, rules and their kinds, a pin, and a child under uses that
  // publishes through provide. The check passes only at the constrained root (x = 0.25, so y = 0.5
  // and z = c__w + y = 1.5), so a key dropped on the way in would show as a missing or failing
  // check.
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'earlier-keys.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Earlier keys',
        polarity: 'n',
        params: [{ name: 'x', value: 0.3, min: 0, max: 1, pin: { lhs: 'y', rhs: '0.5' } }],
        uses: [
          {
            name: 'c',
            doc: {
              title: 'child',
              polarity: 'n',
              params: [{ name: 'k', value: 1 }],
              rows: [{ name: 'w', expr: 'k' }],
              rules: [],
              provide: ['w'],
            },
          },
        ],
        rows: [
          { name: 'y', expr: '2*x' },
          { name: 'z', expr: 'c__w + y' },
        ],
        rules: [{ id: 'at-root', kind: 'invariant', lhs: 'abs(z - 1.5)', op: '<=', rhs: '0.001' }],
      }),
    ),
  });
  await addSheet(page);
  await pickSheet(page, 'Earlier keys');
  const sheet = page.locator('.sheet').first();
  await expect(sheet.locator('.srules tr.st-pass')).toHaveCount(1);
  await expect(sheet.locator('.srules tr.st-fail')).toHaveCount(0);

  // What is kept is the current spelling only: the stored copy carries no earlier key.
  const stored = await page.evaluate(() => localStorage.getItem('gmid.sheets.v2') ?? '');
  expect(stored).toContain('"equations"');
  expect(stored).toContain('"designConstraint"');
  expect(stored).toContain('"physical"');
  for (const old of ['"rows"', '"rules"', '"uses"', '"provide"', '"pin"', '"invariant"'])
    expect(stored).not.toContain(old);

  // A key written in both spellings is ambiguous, and is refused rather than merged.
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'two-spellings.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Two spellings',
        polarity: 'n',
        params: [],
        rows: [{ name: 'y', expr: '1' }],
        equations: [{ name: 'y', expr: '2' }],
        checks: [],
      }),
    ),
  });
  await expect(page.locator('.qa.error')).toContainText(
    'The sheet has both rows and equations, which are two names of one key. Keep one of them.',
  );

  expect(errors).toEqual([]);
});

test('design sheet: an imported hold survives import and reload, and its gate bias is shown', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // A hold changes nothing at the design point, so a loader that dropped it would leave every
  // check and value as they were. The readout is what shows it is still there: the held
  // expression and what it came to, X + B = 0.2 + 0.1.
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'held-node.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Node under a gate',
        polarity: 'n',
        params: [
          { name: 'X', value: 0.2, min: 0, max: 1, hold: 'X + B' },
          { name: 'B', value: 0.1 },
        ],
        equations: [],
        checks: [{ id: 'ok', kind: 'physical', lhs: 'X', op: '>=', rhs: '0' }],
      }),
    ),
  });

  await addSheet(page);
  await pickSheet(page, 'Node under a gate');
  const held = page.locator('.sheet').first().locator('[data-hold-values]');
  await expect(held).toContainText('holds X + B at 0.3');

  await page.reload();
  await expect(page.locator('.sheet').first().locator('[data-hold-values]')).toContainText(
    'holds X + B at 0.3',
  );

  expect(errors).toEqual([]);
});

test('design sheet: an imported design constraint survives import and reload (not silently stripped)', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // The design constraint is an OBJECT on a param whose siblings are scalars, so a sanitizer that
  // only carries known scalar fields deletes it — and the param then silently reverts to its stored
  // default. The check below passes only at the solved root (x = 0.25), never at the default (0.3).
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'constrained-node.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Constrained node',
        polarity: 'n',
        params: [
          { name: 'x', value: 0.3, min: 0, max: 1, designConstraint: { lhs: 'y', rhs: '0.5' } },
        ],
        equations: [{ name: 'y', expr: '2*x' }],
        checks: [{ id: 'at-root', kind: 'physical', lhs: 'abs(x - 0.25)', op: '<=', rhs: '0.001' }],
      }),
    ),
  });

  await addSheet(page);
  await pickSheet(page, 'Constrained node');
  const sheet = page.locator('.sheet').first();
  await expect(sheet.locator('.srules tr.st-pass')).toHaveCount(1);
  await expect(sheet.locator('.srules tr.st-fail')).toHaveCount(0);

  await page.reload();
  const after = page.locator('.sheet').first();
  await expect(after.locator('.srules tr.st-pass')).toHaveCount(1);
  await expect(after.locator('.srules tr.st-fail')).toHaveCount(0);

  expect(errors).toEqual([]);
});

/** A one-device sheet whose drain bias is the voltage param `V_d`, given DC-level class `cls`
 *  (none when omitted). The drain wire is a port rather than an imposed wire: a level an assumed
 *  param states may not hold a wire, and the drain bias here is the assumption under test. */
const vdSheet = (title: string, cls?: string) => ({
  title,
  polarity: 'n',
  formatVersion: 2,
  params: [
    { name: 'L', value: 5e-7 },
    { name: 'Ib', value: 1e-5 },
    { name: 'V_d', value: 0.6, unit: 'V', ...(cls === undefined ? {} : { class: cls }) },
  ],
  givens: { L: 'L', id: 'Ib', gm_id: '10', vds: 'V_d' },
  nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
  ports: ['in', 'out'],
  equations: [],
  checks: [],
});

test('design sheet: a DC-level class survives import and reload, and the assumption is listed', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // `V_d` is a voltage the device is biased from, so it must carry a class. A sanitizer that
  // drops the field turns it back into an unclassified DC input, which is a validation error —
  // the verdict would flip to infeasible and the assumption line would vanish.
  const load = (name: string, cls: string) =>
    page.locator('.load input[type=file]').setInputFiles({
      name,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(vdSheet(`Classed level ${cls}`, cls))),
    });
  await load('classed-level.json', 'assumed');

  await addSheet(page);
  await pickSheet(page, 'Classed level assumed');
  const sheet = page.locator('.sheet').first();
  // A design sized under an assumed level is not determined by the sheet: the verdict is
  // undetermined, and the reason names the level.
  await expect(sheet.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sheet.locator('[data-verdict-reason]')).toContainText('V_d');
  await expect(sheet.locator('.sassume')).toHaveText('sized under 1 assumption: V_d');

  await page.reload();
  const after = page.locator('.sheet').first();
  await expect(after.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  await expect(after.locator('.sassume')).toHaveText('sized under 1 assumption: V_d');

  // "solved" is derived from designConstraint/solveFor, never written — an import carrying it is
  // refused by name rather than silently losing the class.
  await load('solved-level.json', 'solved');
  await expect(page.locator('.qa.error')).toContainText(
    'cannot read params[2].class. A sheet has no such key, or its value is of the wrong kind.',
  );

  expect(errors).toEqual([]);
});

test('design sheet: a stored sheet from before DC-input classes is kept, and says what it needs', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // A sheet persisted before classes existed: its voltage bias carries none. It must survive the
  // boot that follows — dropping it would delete the user's work without a word — and the reason
  // it no longer validates must show when it is opened: a sheet that does not validate is not
  // evaluated, and the refusal names what is missing.
  await page.evaluate(
    (doc) => localStorage.setItem('gmid.sheets', JSON.stringify([{ name: 'old-sheet', doc }])),
    vdSheet('Stored before classes'),
  );
  await page.reload();
  await loadDemo(page);
  await expectInLibrary(page, 'old-sheet');

  await addSheet(page);
  await pickSheet(page, 'Stored before classes');
  const sheet = page.locator('.sheet').first();
  await expect(sheet.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    'not-calculated',
  );
  await expect(
    sheet.locator('.sissue', {
      hasText: 'The sheet does not mark V_d as independent or assumed.',
    }),
  ).toHaveCount(1);

  expect(errors).toEqual([]);
});

test('design sheet: a stored sheet that fails validation is kept, opens with its error unevaluated, and can be removed', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // Two checks share an id, which validation refuses (`sheet-check`): results are keyed by check
  // id. The stored sheet stays in the library across boots; the user, not the loader, removes it.
  const doc = {
    ...vdSheet('Stored with a duplicate check id', 'independent'),
    checks: [
      { id: 'ib-range', kind: 'spec', lhs: 'Ib', op: '>=', rhs: '1e-6' },
      { id: 'ib-range', kind: 'spec', lhs: 'Ib', op: '<=', rhs: '1e-4' },
    ],
  };
  await page.evaluate(
    (d) => localStorage.setItem('gmid.sheets.v2', JSON.stringify([{ name: 'dup-check', doc: d }])),
    doc,
  );
  await page.reload();
  await loadDemo(page);
  await expectInLibrary(page, 'dup-check');

  await addSheet(page);
  await pickSheet(page, 'Stored with a duplicate check id');
  const sheet = page.locator('.sheet').first();
  await expect(sheet.locator('.svar[data-param="V_d"]')).toBeVisible();
  await expect(sheet.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    'not-calculated',
  );
  await expect(
    sheet.locator('.sissue', { hasText: 'Two checks have the scripting name ib-range.' }),
  ).toHaveCount(1);

  await removeFromLibrary(page, 'dup-check');
  const stored = await page.evaluate(() => localStorage.getItem('gmid.sheets.v2'));
  expect(JSON.parse(stored ?? '[]')).toEqual([]);

  expect(errors).toEqual([]);
});

test('design sheet: imported sheets join the library — pickable, referenceable, removable, persistent', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // Import two sheets through the same load control as a CSV: a block with no givens, and a
  // top sheet that includes it BY REFERENCE (user sheets resolve like curated ones).
  const asFile = (name: string, doc: object) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  const input = page.locator('.load input[type=file]');
  await input.setInputFiles(
    asFile('my-block.json', {
      title: 'My block',
      polarity: 'n',
      params: [{ name: 'x', value: 2 }],
      equations: [{ name: 'y', expr: '2*x' }],
      checks: [],
      provides: ['y'],
    }),
  );
  await expectInLibrary(page, 'my-block');

  // An absurdly large "sheet" is refused before parse/persist (a real sheet is a few
  // KB) — otherwise it would be saved to localStorage and re-hang every future load.
  await input.setInputFiles({
    name: 'huge.json',
    mimeType: 'application/json',
    buffer: Buffer.from(`{"title":"x","pad":"${'x'.repeat(2_100_000)}"}`),
  });
  await expect(page.locator('.qa.error')).toContainText('The file is larger than 2 MB');
  await expectInLibrary(page, 'huge', false);

  // A sheet whose check is malformed (mistyped op) is REJECTED, not imported with the
  // check silently dropped — a dropped check would read feasible without the requirement.
  await input.setInputFiles(
    asFile('bad-check.json', {
      title: 'Bad check',
      polarity: 'n',
      params: [{ name: 'x', value: 2 }],
      equations: [{ name: 'y', expr: '2*x' }],
      checks: [{ id: 'y-max', kind: 'spec', lhs: 'y', op: '=<', rhs: '10' }],
    }),
  );
  await expect(page.locator('.qa.error')).toContainText(
    'cannot read checks[0]. A sheet has no such key, or its value is of the wrong kind.',
  );
  await expectInLibrary(page, 'bad-check', false);

  // Same for a malformed FIELD inside a kept entry: a non-string device binding
  // would silently inherit the parent's table — reject, do not repair.
  await input.setInputFiles(
    asFile('bad-device.json', {
      title: 'Bad device',
      polarity: 'n',
      params: [{ name: 'x', value: 2 }],
      equations: [{ name: 'y', expr: '2*x' }],
      checks: [],
      blocks: [{ name: 'b', ref: 'my-block', device: 7 }],
    }),
  );
  await expect(page.locator('.qa.error')).toContainText(
    'cannot read blocks[0].device. A sheet has no such key, or its value is of the wrong kind.',
  );
  await expectInLibrary(page, 'bad-device', false);

  // A key the core does not know is rejected on the same footing: the sanitizer rebuilds each
  // container field by field, so an unrecognized one is dropped as surely as a malformed one —
  // silently, until it is recorded. That silence is how a legal fT given and a legal design
  // constraint were lost.
  await input.setInputFiles(
    asFile('unknown-key.json', {
      title: 'Unknown key',
      polarity: 'n',
      params: [{ name: 'x', value: 2, sweep: true }],
      equations: [{ name: 'y', expr: '2*x' }],
      checks: [],
    }),
  );
  await expect(page.locator('.qa.error')).toContainText(
    'cannot read params[0].sweep. A sheet has no such key, or its value is of the wrong kind.',
  );
  await expectInLibrary(page, 'unknown-key', false);

  // Two equations of one name give the name two values, so the sheet is refused. The message gives
  // the name and both places.
  await input.setInputFiles(
    asFile('twice.json', {
      title: 'Declared twice',
      polarity: 'n',
      params: [{ name: 'x', value: 2 }],
      equations: [
        { name: 'y', expr: '2*x' },
        { name: 'y', expr: '3*x' },
      ],
      checks: [],
    }),
  );
  await expect(page.locator('.qa.error')).toContainText(
    'The equations list declares y twice, at positions 1 and 2',
  );
  await expectInLibrary(page, 'twice', false);

  await input.setInputFiles(
    asFile('my-top.json', {
      title: 'My top',
      polarity: 'n',
      params: [{ name: 'x_top', value: 3 }],
      equations: [{ name: 'z', expr: 'b__y + 1' }],
      checks: [{ id: 'z-min', kind: 'spec', lhs: 'z', op: '>=', rhs: '1' }],
      blocks: [{ name: 'b', ref: 'my-block', params: { x: 'x_top' } }],
    }),
  );

  // Both appear in the picker's "Your sheets" group; the top sheet resolves its user ref:
  // the child card carries the badge, the provide flows (y = 2·3 = 6 → z = 7), feasible.
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'My top');
  await expect(sp.locator('.shead')).toContainText('My top');
  await expect(sp.locator('.suse .refb')).toContainText('my-block');
  await expect(sp.locator('.suse .prov')).toContainText('6');
  await expect(sp.locator('.srow', { hasText: 'z' })).toContainText('7');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');

  // Imported sheets persist across a reload (the runtime stand-in for the sheets/ folder).
  await page.reload();
  await loadDemo(page);
  await expectInLibrary(page, 'my-top');
  const sp3 = page.locator('.grid .panel').last();
  await expect(sp3.locator('.suse .refb')).toContainText('my-block');
  await expect(sp3.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');

  // Removing the referenced sheet fails closed: the document no longer assembles, so it is not
  // evaluated at all — an error naming the missing ref, never a silent fallback and never a
  // verdict about a design that could not be built.
  await removeFromLibrary(page, 'my-block');
  await expect(sp3.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'not-calculated');
  await expect(sp3.locator('.pwarn', { hasText: 'my-block' }).first()).toBeVisible();

  expect(errors).toEqual([]);
});

test('discoverability: device bar counts from the first import, child picker labeled, provenance popover', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  // The bench counts its tables from the FIRST import — a second import must read as
  // "accumulates", not "replaces".
  await tablesChecked(page, 1);

  // A composed sheet's child offers its labeled device picker even with one device loaded.
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'NMOS cascode (gain-boosted output)');
  const child = sp.locator('.suse', { hasText: 'cs' });
  await expect(child.locator('.dsl').first()).toHaveText('device');
  await expect(child.locator('.dsel').first()).toBeVisible();

  // The active-device label opens a provenance readout with the table's identity.
  // The provenance is under "details" beside the viewer's device select, one click open.
  const details = await deviceDetails(page);
  await expect(details).toBeVisible();
  await expect(details).toContainText('device');
  await expect(details).toContainText('nmos_demo');
});

test('operating range: chips report each range end; an end the solve cannot reach is undetermined, with the reason', async ({
  page,
}) => {
  // The sweep below evaluates the sheet and both range ends at every sample, and the 5T now
  // solves how its tail current splits between the pair's two transistors inside each of those
  // evaluations, so the sweep takes several times as long as the rest of this suite's steps.
  test.slow();
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');

  // The 5T claims a CM range; the engine checks both ends on every evaluation and the
  // panel reports one chip per range end. (Whether they read ✓ or ✗ on the demo device is the
  // demo's business — budgets are tuned for real tables — the report SHAPE is the contract.)
  const chips = sp.locator('.sedge[data-range-end]');
  await expect(chips).toHaveCount(2);
  // The design point is listed first, as the third corner the compliance count includes.
  await expect(sp.locator('.sedge')).toHaveCount(3);
  await expect(sp.locator('.sedge').first()).toHaveAttribute('data-design-point', '');
  // Each end is named as the corner it is, by the value the axis takes there, never the bare name
  // alone; the two ends read apart.
  await expect(chips.nth(0)).toHaveAttribute('data-range-end', 'CM_dc=lo');
  await expect(chips.nth(0)).toContainText(/CM_dc\u00a0=\u00a0[\d.]+\u00a0m?V/);
  await expect(chips.nth(1)).toContainText(/CM_dc\u00a0=\u00a0[\d.]+\u00a0m?V/);
  await expect(chips.nth(0)).toHaveAttribute(
    'title',
    /^corner at CM_dc\u00a0=\u00a0[\d.]+\u00a0m?V/,
  );
  await expect(chips.nth(1)).toHaveAttribute(
    'title',
    /^corner at CM_dc\u00a0=\u00a0[\d.]+\u00a0m?V/,
  );
  const [t0, t1] = await Promise.all([0, 1].map((i) => chips.nth(i).getAttribute('title')));
  expect(t0!.split('\n')[0]).not.toBe(t1!.split('\n')[0]);

  // The strip and the sweep legend both name the QUESTION a range end answers. A chip says
  // whether the sized design complies at that end; the curve says by how much. Locked here
  // because the words are the whole point of keeping the two questions apart, and prose drifts
  // silently.
  await expect(sp.locator('.sedges .glabel')).toHaveText('corners');
  // The second question has its own badge, a count of points: the centre and the two ends.
  // On the demo device the design misses its offset target where it is sized and at both ends.
  await expect(sp.locator('[data-compliance]')).toHaveText(
    'Complies at 0 of 3 corners · 3 non-compliant',
  );
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sp.locator('[data-verdict-reason]')).toContainText(
    /✗ offset [\d.]+\u00a0mV \/ 10\u00a0mV −\d+\u00a0%/,
  );
  await expect(chips.nth(0)).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(chips.nth(1)).toHaveAttribute('data-verdict', 'non-compliant');
  // The three failing corners the count names are the three the list shows.
  const dp = sp.locator('.sedge[data-design-point]');
  await expect(dp).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(dp).toContainText(/design point, CM_dc\u00a0=\u00a0[\d.]+\u00a0m?V \S/);
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('CM_dc');
  // The range ends join the sweep only with its range-points switch on.
  await sp.locator('[data-sweep-range]').check();
  // The sweep runs in the background and the chart lands when it is done.
  await expect(sp.locator('.pchart canvas')).toBeVisible({ timeout: 60_000 });
  await expect(sp.locator('.skey')).toContainText('worst margin at CM_dc = ', { timeout: 60_000 });
  await expect(sp.locator('[data-sweep-caption]')).toContainText(
    'a corner line is each design’s worst margin',
  );
  // With a range there is more than one point to read, so every check row says where it is
  // tightest — at this one condition, its own operating point or a named range end.
  await expect(sp.locator('[data-worst-at="offset-spec"]')).toContainText(/^worst .+ at tt/);
  // An advisory requirement that holds at the design point and fails at a range end reads by its
  // worst case: the failing mark and its worst margin in red, with no tint on the row.
  await sheetTab(sp, 'design');
  const sat = sp.locator('.srules tr[data-check="input-sat-margin"]');
  await sat.locator('[data-critical]').uncheck();
  await expect(sat).not.toHaveClass(/hl/);
  await expect(sat.locator('.rmar')).toHaveText(/^\+/);
  const satWorst = sp.locator('[data-check-sub="input-sat-margin"] [data-worst-at]');
  await expect(satWorst).toHaveText(/^worst −\d+\u00a0% at /);
  await expect(satWorst).toHaveClass(/neg/);
  await expect(sat.locator('.g')).toHaveAttribute('data-mark', 'fail');
  await expect(sat.locator('.g')).toHaveText('✗');

  // Make the low end unreachable: no tail-node position produces CM_in = 0.3 (the demo
  // table's diode drop alone exceeds it). Nothing was measured there, so the chip is neither
  // red nor green — it is an open question, and it carries the solver's reason.
  const lo = sp.locator('.svar[data-param="CM_lo"] .num');
  await lo.fill('0.3');
  await lo.blur();
  await expect(chips.nth(0)).toHaveAttribute('data-verdict', 'undetermined');
  await expect(chips.nth(0)).toContainText('? undetermined');
  // The solver's reason, without a second "the verdict is undetermined" beside the chip's word.
  await expect(chips.nth(0)).toContainText('No value of V_tail makes CM_in equal to CM_dc');
  await expect(chips.nth(0)).not.toContainText('The verdict is');
  await expect(sp.locator('[data-compliance]')).toHaveText(
    'Complies at 0 of 3 corners · 2 non-compliant · 1 undetermined',
  );
});

test('design sheet: evaluation runs off the page — it stays responsive, says so, and cancels a superseded sweep', async ({
  page,
}) => {
  // The 5T claims an operating range, so each sweep sample is three evaluations of the whole
  // sheet: seconds of work, which used to freeze the page until it was done.
  test.slow();
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  let workers = 0;
  page.on('worker', () => (workers += 1));

  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sp.locator('[data-busy]')).toHaveCount(0);

  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('CM_dc');
  await expect(sp.locator('[data-busy]')).toHaveText('sweeping…');
  await expect(sp.locator('[data-sweeping]')).toHaveText('sweeping input CM…');
  // The page answers while the sweep runs: nothing is evaluating on its thread.
  const t0 = Date.now();
  await page.evaluate(() => 0);
  expect(Date.now() - t0).toBeLessThan(1000);

  // Asking for another sweep before the first is done cancels it: the worker running it is
  // stopped, and a fresh one takes the sweep now asked for.
  const before = workers;
  await sp.locator('.swsel select').selectOption('gm_id_in');
  await expect(sp.locator('[data-sweeping]')).toHaveText('sweeping gm/ID of in…');
  await expect.poll(() => workers).toBeGreaterThan(before);
  await expect(sp.locator('.pchart canvas')).toBeVisible({ timeout: 60_000 });
  await expect(sp.locator('[data-axis-title="x"]')).toContainText('gm/ID of in');
  await expect(sp.locator('[data-busy]')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('design sheet: picking another sheet of the same title does not show the first one’s verdict while it is evaluated', async ({
  page,
}) => {
  // A verdict belongs to the sheet it answers, and two sheets can share a title. Picking the
  // second must clear the first one's verdict until its own arrives — while an edit to the same
  // sheet keeps the last verdict on screen.
  test.slow();
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  const asFile = (name: string, doc: object) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  const input = page.locator('.load input[type=file]');
  // A sheet with nothing to size, which answers at once, and the folded cascode OTA, which takes
  // seconds — both titled "Twin", imported in that order.
  await input.setInputFiles(
    asFile('twin-light.json', {
      title: 'Twin',
      polarity: 'n',
      formatVersion: 2,
      nodes: 'none',
      params: [{ name: 'x', value: 2 }],
      equations: [{ name: 'y', expr: '2*x' }],
      checks: [{ id: 'y-max', kind: 'spec', lhs: 'y', op: '<=', rhs: '10' }],
    }),
  );
  await expectInLibrary(page, 'twin-light');
  const folded = JSON.parse(readFileSync('../sheets/otas/folded-cascode-ota.json', 'utf8'));
  await input.setInputFiles(asFile('twin-heavy.json', { ...folded, title: 'Twin' }));
  await expectInLibrary(page, 'twin-heavy');

  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  const sel = sp.locator('.shead select.rm');
  const twins = await sel
    .locator('option', { hasText: 'Twin' })
    .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  expect(twins).toHaveLength(2);

  await sel.selectOption(twins[0]);
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');
  await sel.selectOption(twins[1]);
  // The light sheet's verdict is gone at once, though the title is the same.
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'none');
  await expect(sp.locator('[data-busy]')).toHaveCount(0, { timeout: 60_000 });
  await expect(sp.locator('[data-feasibility]')).not.toHaveAttribute('data-verdict', 'none');

  expect(errors).toEqual([]);
});

test('design sheet: where no worker can be started, the sheet is evaluated on the page instead', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    // A browser that offers no workers to this page.
    (window as unknown as { Worker: unknown }).Worker = undefined;
  });

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    /^(feasible|non-compliant)$/,
  );
  await expect(sp.locator('.bind')).toContainText(/^W [\d.]+\u00a0[pnµm]?m · /);
  await expect(sp.locator('[data-busy]')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('design sheet: a sweep that stops on an error is named, and the message goes when it runs', async ({
  page,
}) => {
  await page.addInitScript(() => {
    // Every sweep of gm/ID stops the worker it is sent to, as running out of memory does.
    const Real = window.Worker;
    let asked = 0;
    Object.assign(window, { sweepsAsked: () => asked });
    window.Worker = class extends Real {
      postMessage(m: unknown, ...rest: unknown[]): void {
        const { job } = m as { job?: { kind?: string; param?: string } };
        if (job?.kind === 'sweep' && job.param === 'gm_id_in' && ++asked)
          setTimeout(() =>
            this.dispatchEvent(new ErrorEvent('error', { message: 'out of memory' })),
          );
        else (super.postMessage as (...a: unknown[]) => void)(m, ...rest);
      }
    };
  });

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', /./);
  await expect(sp.locator('[data-busy]')).toHaveCount(0);
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('gm_id_in');
  // A calculation that stopped is an error of its own, apart from the warnings of the sheet.
  const said = sp.locator('.banner.err[data-stopped]');
  await expect(said).toHaveText(
    /The sweep stopped on an error in the app: “out of memory”\. Change a value or reload the page to run it again\.$/,
  );
  // The load prompt tells what this sheet waits on, so the sheet can have no warnings at all.
  await expect(sp.locator('[data-warnings]', { hasText: 'stopped on an error' })).toHaveCount(0);
  await expect(sp.locator('[data-sweeping]')).toHaveCount(0);
  await expect(sp.locator('[data-busy]')).toHaveCount(0);
  // It is asked for once: the failure does not start it again.
  expect(
    await page.evaluate(() => (window as unknown as { sweepsAsked: () => number }).sweepsAsked()),
  ).toBe(1);
  // The verdict is another job's answer, and stands.
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', /./);

  await sp.locator('.swsel select').selectOption('CM_dc');
  await expect(sp.locator('.pchart canvas')).toBeVisible({ timeout: 60_000 });
  await expect(said).toHaveCount(0);
});

test('operating range: a range end that was not run reads as a question nobody asked, not a failure', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  const chips = sp.locator('.sedge[data-range-end]');
  await expect(chips).toHaveCount(2);

  // Push the CENTRE past what the tail node can produce (still inside the sliders, so this is
  // a point the sweep and the picker both visit). The pair's source is the tail node, so the
  // node carries the pair's body effect and the common mode it produces rises 1.2 V per volt of
  // node. The tail is searched over the whole range its wiring allows, up to the output wire
  // at 0.9 V, once the author's range finds no root; with the input pair at the top of ITS
  // slider (gm/ID 18, the least gate drive) the most that range produces is 0.9 V plus that
  // pair's gate-source voltage there, under 1.6 V on this table, against a CM_dc of 1.6 V.
  // The tail is one member of a solved set, and a set member that finds no root is "no
  // answer", never a verdict. There is now no design at all here, so neither range end has a
  // design to hold — and the whole reason the engine reports that as its own outcome is that
  // showing it as a failure would answer a question it never asked. A red "cm-lo" beside an
  // empty design is a statement about the claimed range that nothing measured.
  // At the default centre the low end IS run and reads red, so the strip starting from a state
  // this test would fail on is what makes the transition below mean something. It is still run
  // once the pair has moved, which is the state the centre is pushed out of.
  await expect(chips.nth(0)).toHaveAttribute('data-verdict', 'non-compliant');
  const gmId = sp.locator('.svar[data-param="gm_id_in"] .num');
  await gmId.fill('18');
  await gmId.blur();
  await expect(chips.nth(0)).not.toHaveAttribute('data-verdict', 'not-calculated');

  const cm = sp.locator('.svar[data-param="CM_dc"] .num');
  await cm.fill('1.6');
  await cm.blur();

  for (const i of [0, 1]) {
    await expect(chips.nth(i)).toHaveAttribute('data-verdict', 'not-calculated');
    // Said once, in the chip's sentence, after the mark.
    await expect(chips.nth(i)).toContainText('—');
    // The chip names its end once, in the readable form it opens with.
    await expect(chips.nth(i)).toContainText('range end is not calculated');
    await expect(chips.nth(i)).not.toContainText('non-compliant');
    await expect(chips.nth(i)).not.toContainText('✗');
  }
  // The centre's own solve did not land: feasibility has no answer, and the badge names no
  // check — a margin read where the solve stopped is not a cause. The count keeps the centre
  // (asked, unanswered) apart from the two ends (never asked).
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sp.locator('[data-compliance]')).toHaveText(
    '0 of 3 corners decided · 1 undetermined · 2 not calculated',
  );
  await expect(sp.locator('[data-not-evaluated]')).toContainText('The run is not complete.');

  // Recentre: the same two ends go back to being answerable, so the neutral state is a
  // property of the point and not a latch.
  await cm.fill('1.1');
  await cm.blur();
  await expect(chips.nth(0)).not.toHaveAttribute('data-verdict', 'not-calculated');
});

test('design sheet: an undetermined verdict withholds the sensitivity readout, and says why', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  // The drain voltage is a typed guess classed assumed, so the design rests on it and the verdict
  // is undetermined, though every value is evaluated.
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'assumed.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Gain at an assumed drain',
        formatVersion: 2,
        nodes: 'none',
        polarity: 'n',
        params: [
          { name: 'L', value: 5e-7, min: 1.8e-7, max: 2e-6, unit: 'm', role: 'choice' },
          { name: 'gm_id', value: 12, min: 6, max: 18, unit: '1/V', role: 'choice' },
          { name: 'V_d', value: 0.5, unit: 'V', class: 'assumed' },
        ],
        givens: { L: 'L', gm_id: 'gm_id', id: '2e-5', vds: 'V_d' },
        equations: [{ name: 'A', expr: 'gm_gds' }],
        checks: [{ id: 'gain', kind: 'spec', lhs: 'A', op: '>=', rhs: '10' }],
      }),
    ),
  });
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Gain at an assumed drain');
  await expect(sp.locator('[data-feasibility]').first()).toHaveAttribute(
    'data-verdict',
    'undetermined',
  );

  // Both tools say why they do not run, and a click takes no ranking.
  await sheetTab(sp, 'sensitivity');
  const why =
    'The verdict is undetermined, so no design stands to measure here. The lines under the verdict say why, and what to change.';
  for (const b of ['.sensb', '.propb']) {
    await expect(sp.locator(b)).toHaveAttribute('aria-disabled', 'true');
    await expect(sp.locator(b)).toHaveAttribute('title', why);
  }
  await sp.locator('.sensb').click({ force: true });
  await expect(sp.locator('[data-sensitivity-view]')).toHaveCount(0);
  await page.screenshot({ path: `${SCREENS}/sheet-sensitivity-undetermined.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test('design sheet: the sensitivity readout ranks the choices that move the binding check', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // Nothing is computed until asked: every knob costs two full re-evaluations, so the readout
  // must never ride along with the badge.
  await expect(sp.locator('[data-sensitivity-view]')).toHaveCount(0);

  await sheetTab(sp, 'sensitivity');
  await sp.locator('.sensb').click();
  const sens = sp.locator('[data-sensitivity-view]');
  await expect(sens).toBeVisible();
  // The default example fails `headroom` at gm/ID = 12 (V* ≈ 167 mV under a 200 mV floor), so
  // that is the check the knobs are ranked against — the same one the badge names.
  await expect(sens.locator('.cap')).toContainText('headroom');

  // One row per design knob, ranked by how far it moves that margin over a common fractional
  // step. V* = 2/(gm/ID) depends on the efficiency knob and not at all on L or on the over-design
  // of GBW, so gm_id leads, and L's cell for headroom reads a faint zero rather than an empty one.
  const rows = sens.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toHaveAttribute('data-knob', 'gm_id');
  await expect(rows.first().locator('[data-helps]')).toHaveText(/^[↑↓] (raise|lower)$/);
  await expect(rows.first().locator('[data-margin-step]')).toHaveText(/^[+−]/);
  // The limiting requirement leads the requirement columns, after the Probe column and the knob's
  // own three; which way to turn the knob closes the row.
  await expect(sens.locator('thead th').first()).toHaveText('Probe');
  await expect(sens.locator('thead th').nth(4)).toContainText('headroom');
  await expect(sens.locator('thead th').last()).toHaveText('Helps the limit');
  // Ranked by the size of the limiting margin's change for the step up, largest first.
  const steps = await sens
    .locator('[data-margin-step]')
    .evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-margin-step'))));
  expect(steps).toEqual([...steps].sort((a, b) => b - a));
  // It fails here, so its columns are tinted as failing; L does nothing to headroom, and says so
  // with a faint zero rather than an empty cell.
  await expect(sens).toHaveClass(/failing/);
  await expect(sens.locator('tr[data-knob="L"] td.zero').first()).toHaveText('0.00');

  // The Probe column chooses the knobs: every knob is ticked, an unticked one keeps its row as
  // not probed and the probe is taken again without it, and ticking it brings its numbers back.
  await expect(sens.locator('[data-probe]')).toHaveCount(3);
  await expect(sens.locator('[data-probe="L"]')).toBeChecked();
  await sens.locator('[data-probe="L"]').uncheck();
  const off = sens.locator('tr[data-knob="L"][data-unprobed]');
  await expect(off).toContainText('not probed', { timeout: 30_000 });
  await expect(sens.locator('tr[data-knob="gm_id"] [data-margin-step]')).toHaveText(/^[+−]/);
  await sens.locator('[data-probe="L"]').check();
  await expect(sens.locator('tr[data-knob="L"] td.zero').first()).toHaveText('0.00', {
    timeout: 30_000,
  });
  await expect(off).toHaveCount(0);
  // Closing the readout while a probe is being taken stops it: the table does not come back.
  await sens.locator('[data-probe="L"]').uncheck();
  await sp.locator('.sensb').click();
  await expect(sens).toHaveCount(0);
  await expect(sp.locator('.sensb')).toHaveText('sensitivities');
  await expect(sens).toHaveCount(0);
  await page.screenshot({ path: `${SCREENS}/sheet-sensitivity.png`, fullPage: true });

  // It is a snapshot of one operating point: moving the design retires it rather than letting a
  // stale ranking describe a sheet that has changed underneath it.
  await sheetTab(sp, 'design');
  const gmId = sp.locator('.svar[data-param="gm_id"] .num');
  await gmId.fill('8');
  await gmId.blur();
  await expect(sp.locator('[data-sensitivity-view]')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('design sheet: an imported netlist survives import and reload (still checked)', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // A block's `nodes` is an OBJECT on a block whose siblings are strings, so a sanitizer that
  // rebuilds the block field by field deletes it — and the wiring check goes quiet on the next
  // reload without anything on screen saying so. Here the sheet holds the device's gate wire at
  // 0 V, which contradicts the block's own sized V_GS by hundreds of millivolts, so a live check
  // must say so out loud: the loop through the gate does not close.
  const wiredSheet = (nodes: unknown): string =>
    JSON.stringify({
      title: 'Wired gate',
      polarity: 'n',
      formatVersion: 2,
      params: [{ name: 'V_g', value: 0, class: 'independent' }],
      equations: [],
      checks: [],
      blocks: [
        {
          name: 'n1',
          doc: {
            title: 'input device',
            polarity: 'n',
            params: [
              { name: 'L', value: 5e-7 },
              { name: 'Ib', value: 1e-5 },
            ],
            givens: { L: 'L', id: 'Ib', gm_id: '10', vds: '0.9' },
            equations: [],
            checks: [],
          },
          nodes,
        },
      ],
      levels: { g: 'V_g', out: '0.9' },
    });
  const load = page.locator('.load input[type=file]');
  await load.setInputFiles({
    name: 'wired-gate.json',
    mimeType: 'application/json',
    buffer: Buffer.from(wiredSheet({ d: 'out', g: 'g', s: 'gnd', b: 'gnd' })),
  });

  await addSheet(page);
  await pickSheet(page, 'Wired gate');
  // The ideal bias and the device's typed gm/ID set the gate wire twice: the structure gate says so
  // before evaluation, and the wiring check reports the loop it reads at the design.
  await expect(
    page.locator('.sheet .pwarn', { hasText: 'The wiring sets a node voltage' }),
  ).toHaveCount(1);
  const warn = page.locator('.sheet .pwarn', { hasText: 'The wiring does not close' });
  await expect(warn).toContainText('does not close');
  // The wiring check's verdict sits beside the feasibility badge: one finding, the loop.
  await expect(page.locator('.sheet [data-wiring]')).toHaveText('1 wiring finding');
  // The finding IS the two claims and the residual of the loop, so the line has to survive to its
  // last word — captured at panel scope, where a clipped one would show.
  await warn.scrollIntoViewIfNeeded();
  await page
    .locator('.grid .panel')
    .last()
    .screenshot({ path: `${SCREENS}/sheet-wiring.png` });

  // A placement of the wrong shape — a bare string where the four wires belong — is the same hole
  // from the other side: carried as written it would be refused by the core, and dropped it would
  // leave the sheet reading CLEANER than the core reads it. Fail closed at the door, naming the
  // field.
  await load.setInputFiles({
    name: 'empty-wiring.json',
    mimeType: 'application/json',
    buffer: Buffer.from(wiredSheet('out')),
  });
  await expect(page.locator('.qa.error')).toContainText(
    'cannot read blocks[0].nodes. A sheet has no such key, or its value is of the wrong kind.',
  );
  await expectInLibrary(page, 'empty-wiring', false);

  // A wire on a node that nothing else reaches is an error of the wiring. The import refuses the
  // sheet with the problem and what to change, in the words that the sheet panel uses.
  await load.setInputFiles({
    name: 'misspelt-node.json',
    mimeType: 'application/json',
    buffer: Buffer.from(wiredSheet({ d: 'out', g: 'g', s: 'gnd', b: 'gnd2' })),
  });
  await expect(page.locator('.qa.error')).toContainText(
    'is not imported. Only one terminal names node gnd2.',
  );
  await expect(page.locator('.qa.error')).toContainText(
    'Correct the name gnd2, or connect a second terminal to the node.',
  );
  await expectInLibrary(page, 'misspelt-node', false);

  // And again after a reload, which restores the sheet through the same sanitizer.
  await page.reload();
  await expect(page.locator('.sheet .pwarn', { hasText: 'The wiring does not close' })).toHaveCount(
    1,
  );

  expect(errors).toEqual([]);
});

test('design sheet: the wiring line says when a comparison is left out, and the banner leaves out what the verdict tells', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await loadDemo(page);

  // One device in two placements on a pair, with every node a port or held by the levels given.
  const pair = (title: string, more: object): string =>
    JSON.stringify({
      title,
      polarity: 'n',
      formatVersion: 2,
      params: [
        { name: 'V_cm', value: 1, class: 'independent' },
        { name: 'V_o', value: 1.3, class: 'independent' },
        { name: 'V_o2', value: 1, class: 'independent' },
      ],
      equations: [],
      checks: [],
      blocks: [
        {
          name: 'm',
          doc: {
            title: 'half',
            polarity: 'n',
            params: [],
            givens: { L: '1e-6', id: '1e-5', gm_id: '12', vds: '0.9', vsb: '0.4' },
            equations: [],
            checks: [],
          },
          nodes: [
            { d: 'o1', g: 'i1', s: 't', b: 'b' },
            { d: 'o2', g: 'i2', s: 't', b: 'b' },
          ],
        },
      ],
      ...more,
    });
  const load = page.locator('.load input[type=file]');
  const file = (name: string, text: string) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
  await load.setInputFiles(
    file('open-pair.json', pair('Open pair', { ports: ['o1', 'o2', 'i1', 'i2', 't', 'b'] })),
  );
  await addSheet(page);
  await pickSheet(page, 'Open pair');
  // No node has a voltage, so the two placements are not compared: the line is not green.
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-wiring]')).toHaveText('wiring partly checked');
  await expect(sp.locator('[data-wiring]')).toHaveClass(/\bskip\b/);
  await sp.getByRole('tab', { name: /Details/ }).click();
  await sp.locator('summary', { hasText: /^notes/ }).click();
  await expect(sp.getByText(/does not compare the placements of transistor m/)).toBeVisible();

  // With the two drains held apart, the wiring sets a node voltage twice. The verdict's "why" tells
  // that in full, so the banner holds only what the verdict does not tell.
  const half = {
    title: 'half',
    polarity: 'n',
    params: [
      { name: 'vd', value: 0.6 },
      { name: 'vs', value: 0.4 },
    ],
    givens: { L: '1e-6', id: '1e-5', gm_id: '12', vds: 'vd', vsb: 'vs' },
    equations: [],
    checks: [],
    provides: ['vgs'],
  };
  const { params } = JSON.parse(pair('', {}));
  await load.setInputFiles(
    file(
      'pair-apart.json',
      pair('Pair apart', {
        params: [
          ...params,
          { name: 'm_vgs_cm', value: 0.5, solveFor: 'm__vgs', min: 0.2, max: 1.5 },
        ],
        blocks: [
          {
            name: 'm',
            doc: half,
            params: { vd: 'V_o - V_cm + m_vgs_cm', vs: 'V_cm - m_vgs_cm' },
            nodes: [
              { d: 'o1', g: 'i1', s: 't', b: 'gnd' },
              { d: 'o2', g: 'i2', s: 't', b: 'gnd' },
            ],
          },
        ],
        levels: { i1: 'V_cm', i2: 'V_cm', o1: 'V_o', o2: 'V_o2' },
      }),
    ),
  );
  await pickSheet(sp, 'Pair apart');
  const banner = sp.locator('[data-warnings]');
  await expect(banner).toContainText('The wiring does not close');
  await expect(banner).not.toContainText('The wiring sets a node voltage');
  await expect(sp.locator('[data-verdict-sentence]')).toContainText('do not determine one design');

  // The copied text has no "why", so it lists that finding too.
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await copyResults(sp);
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('# warning: The wiring sets a node voltage');
  expect(text).toContain('# warning: The wiring does not close');
});

test('design sheet: a format this app does not read is refused at import, and a stored copy opens with the refusal alone', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // A document a later build wrote: its JSON is fine, so the refusal says what is wrong with it —
  // the format — and nothing about malformed content or a stored copy that an import never made.
  const future = {
    title: 'From a later build',
    polarity: 'n',
    formatVersion: 3,
    params: [],
    equations: [],
    checks: [],
    wires3: { x: 1 },
  };
  const load = page.locator('.load input[type=file]');
  const file = (name: string, doc: object) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  const sentence =
    'has format version 3. This app reads format version 2 and sheets with no version. Save the ' +
    'sheet in format version 2, or use a version of the app that reads it.';
  await load.setInputFiles(file('future.json', future));
  const refusal = page.locator('.qa.error');
  await expect(refusal).toContainText(`is not imported. The sheet ${sentence}`);
  await expect(refusal).not.toContainText('cannot read');
  await expect(refusal).not.toContainText('stored copy');

  // A child in that format, embedded in a sheet this app reads, refuses the whole import alike.
  await load.setInputFiles(
    file('nested-future.json', {
      title: 'Parent of a later child',
      polarity: 'n',
      formatVersion: 2,
      nodes: 'none',
      params: [],
      equations: [],
      checks: [],
      blocks: [{ name: 'a', doc: future }],
    }),
  );
  await expect(refusal).toContainText(`is not imported. Block a ${sentence}`);
  await expect(refusal).not.toContainText('cannot read');
  await openSettings(page, 'stored');
  await expect(page.locator('[data-stored-import]')).toHaveCount(0);
  await closeSettings(page);

  // A copy a later build stored is kept as stored. Its menu entry names its format, not its title,
  // and the panel opened on it shows the refusal and reads nothing else from it.
  await page.evaluate(
    (doc) => localStorage.setItem('gmid.sheets.v2', JSON.stringify([{ name: 'future', doc }])),
    future,
  );
  await page.reload();
  await loadDemo(page);
  await expectInLibrary(page, 'future');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  const stored =
    'format version 3 is not one this app reads (it reads documents with no format version, and ' +
    'format version 2)';
  await expect(sp.locator('.shead select.rm option', { hasText: stored })).toHaveCount(1);
  await expect(
    sp.locator('.shead select.rm option', { hasText: 'From a later build' }),
  ).toHaveCount(0);
  await pickSheet(sp, stored);
  const shown = sp.locator('[data-refused]');
  await expect(shown).toContainText(stored);
  await expect(shown).toContainText('a stored copy is kept as it was stored');
  await expect(sp.locator('[data-feasibility]')).toHaveCount(0);
  await expect(sp.locator('.sheet strong')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('design sheet: a stored panel restored without a check gives no verdict until the user evaluates without it', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  type StoredPanel = {
    render: string;
    sheet?: { checks: { id: string; kind: string; note?: unknown }[] };
  };
  type StoredDash = { tabs: { panels: StoredPanel[] }[]; sheets?: StoredPanel[] };
  /** The stored sheet panel's checks, as localStorage holds them. */
  const storedChecks = () =>
    page.evaluate(() => {
      const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{"tabs":[]}') as StoredDash;
      const p = [...dash.tabs.flatMap((t) => t.panels), ...(dash.sheets ?? [])].find(
        (x) => x.render === 'sheet',
      );
      return (p?.sheet?.checks ?? []).map((c) => `${c.id}:${c.kind}`);
    });

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('.shead strong')).toHaveText('Single NMOS gm/ID sizing');
  // At its defaults the headroom check fails, so the design reads infeasible.
  await expect(sp.locator('.srules tr[data-check="headroom"]')).toHaveClass(/st-fail/);
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sp.locator('[data-refused]')).toHaveCount(0);

  // The stored copy as a later build might write it: the headroom check under a kind this build
  // does not read. Restored without that check the design would read feasible, so the panel gives
  // no verdict at all — no badge, no rows — names the check, and saves nothing over the stored copy.
  await page.evaluate(() => {
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{}') as StoredDash;
    for (const p of [...dash.tabs.flatMap((t) => t.panels), ...(dash.sheets ?? [])])
      if (p.render === 'sheet' && p.sheet)
        for (const c of p.sheet.checks) if (c.id === 'headroom') c.kind = 'contract';
    localStorage.setItem('gmid.dash.v4', JSON.stringify(dash));
  });
  await page.reload();
  await loadDemo(page);
  const sp2 = page.locator('.grid .panel').last();
  const refused = sp2.locator('[data-refused]');
  await expect(refused).toContainText('could not be read whole');
  await expect(refused).toContainText('checks[1]');
  await expect(sp2.locator('[data-feasibility]')).toHaveCount(0);
  await expect(sp2.locator('.srules')).toHaveCount(0);
  await expect(sp2.locator('.shead strong')).toHaveCount(0);
  await expect.poll(storedChecks).toContain('headroom:contract');

  // A reload restores from the same stored copy, so it is refused again rather than having
  // become the document.
  await page.reload();
  await loadDemo(page);
  const sp3 = page.locator('.grid .panel').last();
  await expect(sp3.locator('[data-refused]')).toContainText('checks[1]');
  await expect(sp3.locator('[data-feasibility]')).toHaveCount(0);
  await expect.poll(storedChecks).toContain('headroom:contract');

  // Evaluating without the check is the user's choice, and it makes the restored sheet their
  // document: it is evaluated — without headroom, so it now reads feasible — and that is what is
  // saved from then on.
  await sp3.locator('[data-restore-accept]').click();
  await expect(sp3.locator('[data-refused]')).toHaveCount(0);
  await expect(sp3.locator('.shead strong')).toHaveText('Single NMOS gm/ID sizing');
  await expect(sp3.locator('[data-feasibility]')).toBeVisible();
  await expect(sp3.locator('.srules tr[data-check="headroom"]')).toHaveCount(0);
  await expect.poll(storedChecks).not.toContain('headroom:contract');

  expect(errors).toEqual([]);
});

test('design sheet: a stored panel restored without prose only is evaluated, says so, and keeps the stored copy', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  type StoredDash = {
    tabs: { panels: { render: string; sheet?: { checks: { note?: unknown }[] } }[] }[];
    sheets?: { render: string; sheet?: { checks: { note?: unknown }[] } }[];
  };
  const storedNote = () =>
    page.evaluate(() => {
      const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{"tabs":[]}') as StoredDash;
      const p = [...dash.tabs.flatMap((t) => t.panels), ...(dash.sheets ?? [])].find(
        (x) => x.render === 'sheet',
      );
      return p?.sheet?.checks[0]?.note;
    });

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  await expect(page.locator('.grid .panel').last().locator('.shead strong')).toHaveText(
    'Single NMOS gm/ID sizing',
  );
  // A note this build cannot read (a number where it reads text): prose, which no verdict reads.
  await page.evaluate(() => {
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{}') as StoredDash;
    for (const p of [...dash.tabs.flatMap((t) => t.panels), ...(dash.sheets ?? [])])
      if (p.render === 'sheet' && p.sheet) p.sheet.checks[0].note = 42;
    localStorage.setItem('gmid.dash.v4', JSON.stringify(dash));
  });
  await page.reload();
  await loadDemo(page);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('[data-refused]')).toHaveCount(0);
  await expect(sp.locator('[data-restore-lost]')).toContainText('checks[0].note');
  await expect(sp.locator('[data-feasibility]')).toBeVisible();
  // The restored numbers are not offered for copying while the stored copy is kept.
  await expect(sp.locator('.sexp button', { hasText: 'copy results' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect.poll(storedNote).toBe(42);

  expect(errors).toEqual([]);
});

test('dashboard: a saved layout the loader cannot read whole is kept, not saved over, until the user keeps it', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  type StoredDash = { tabs: { panels: { xExpr: unknown }[] }[] };
  /** The stored first tab's panel count and its fifth panel's X axis (the one the user added). */
  const stored = () =>
    page.evaluate(() => {
      const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{"tabs":[]}') as StoredDash;
      const panels = dash.tabs[0]?.panels ?? [];
      return { count: panels.length, x4: panels[4]?.xExpr };
    });

  await page.goto('/');
  await loadDemo(page);
  // A panel of the user's own (the canonical ones are regenerated for every device anyway).
  await (await dashMenu(page)).getByRole('button', { name: '+ panel', exact: true }).click();
  await expect(page.locator('.grid .panel')).toHaveCount(5);
  await expect.poll(async () => (await stored()).count).toBe(5);
  // Its axis written in a shape this build does not read.
  await page.evaluate(() => {
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{}') as StoredDash;
    dash.tabs[0].panels[4].xExpr = { expr: '' };
    localStorage.setItem('gmid.dash.v4', JSON.stringify(dash));
  });
  await page.reload();
  await loadDemo(page);
  const line = page.locator('[data-layout-lost]');
  await expect(line).toContainText('tabs[0].panels[4]');
  await expect(page.locator('.grid .panel')).toHaveCount(4);
  // A change on the dashboard is not saved while the stored layout is held.
  await (await dashMenu(page)).getByRole('button', { name: '+ panel', exact: true }).click();
  await expect(page.locator('.grid .panel')).toHaveCount(5);
  await expect.poll(stored).toEqual({ count: 5, x4: { expr: '' } });

  // Keeping the layout saves it as it is now.
  await line.locator('[data-layout-keep]').click();
  await expect(line).toHaveCount(0);
  await expect.poll(stored).toEqual({ count: 5, x4: 'gm_id' });

  expect(errors).toEqual([]);
});

test('design sheet: a stored panel whose sheet cannot be read at all opens refused, keeps it, and is not replaced', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  type StoredDash = {
    tabs: { panels: { render: string; sheet?: unknown }[] }[];
    sheets?: { render: string; sheet?: unknown }[];
  };
  const storedSheet = () =>
    page.evaluate(() => {
      const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{"tabs":[]}') as StoredDash;
      return [...dash.tabs.flatMap((t) => t.panels), ...(dash.sheets ?? [])].find(
        (x) => x.render === 'sheet',
      )?.sheet;
    });

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  await expect(page.locator('.grid .panel').last().locator('.shead strong')).toHaveText(
    'Single NMOS gm/ID sizing',
  );
  await page.evaluate(() => {
    const dash = JSON.parse(localStorage.getItem('gmid.dash.v4') ?? '{}') as StoredDash;
    for (const p of [...dash.tabs.flatMap((t) => t.panels), ...(dash.sheets ?? [])])
      if (p.render === 'sheet') p.sheet = 'not a sheet';
    localStorage.setItem('gmid.dash.v4', JSON.stringify(dash));
  });
  await page.reload();
  await loadDemo(page);
  const sp = page.locator('.grid .panel').last();
  // Refused with the reason, evaluating nothing — never another sheet in its place.
  await expect(sp.locator('[data-refused]')).toContainText('could not be restored');
  await expect(sp.locator('[data-feasibility]')).toHaveCount(0);
  await expect(sp.locator('.shead strong')).toHaveCount(0);
  await expect.poll(storedSheet).toBe('not a sheet');

  // Picking a sheet replaces it, and that is what is stored.
  await pickSheet(sp, 'NMOS noise & matching');
  await expect(sp.locator('.shead strong')).toHaveText('NMOS noise & matching');
  await expect
    .poll(async () => ((await storedSheet()) as { title?: string } | undefined)?.title)
    .toBe('NMOS noise & matching');

  expect(errors).toEqual([]);
});

test('copy results: the pasted numbers carry the verdict and what they rest on', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  // Its device leaves the body bias to the default, which the result records as assumed.
  await pickSheet(sp, 'Gm-C filter pole');
  await expect(sp.locator('.sbindrow .bind')).toContainText(/^W [\d.]+\u00a0[pnµm]?m · /);
  await copyResults(sp);
  const text = await page.evaluate(() => navigator.clipboard.readText());
  const lines = text.split('\n');
  expect(lines[0]).toBe('# Gm-C filter pole');
  expect(lines[1]).toMatch(/^# (in)?feasible/);
  expect(lines).toContain("# rests on: vsb left at its default: this sheet's own device");
  // The values follow the comment lines, one name and value per line.
  const values = lines.filter((l) => !l.startsWith('#'));
  expect(values.length).toBeGreaterThan(5);
  expect(values.every((l) => l.split('\t').length === 2)).toBe(true);
});

// `x` is searched in [0, 1] for 2x + 1 to reach 50: there is no crossing. `y` and `z` read it,
// and so does the check `zcap`; `u` and the check `upos` read neither. `goal` and `Ib` are given
// ranges so they can be swept: below a goal of 3 the search lands.
const FAILED_SEARCH = {
  title: 'Failed search',
  polarity: 'n',
  formatVersion: 2,
  params: [
    { name: 'L', value: 5e-7 },
    { name: 'Ib', value: 1e-5, min: 1e-6, max: 1e-4 },
    { name: 'goal', value: 50, min: 1, max: 60 },
    { name: 'x', value: 0.5, min: 0, max: 1, designConstraint: { lhs: 'y', rhs: 'goal' } },
    // The drain's level, one decision read by the hold and the given alike.
    { name: 'V_d', value: 0.9, unit: 'V', class: 'independent' },
  ],
  givens: { L: 'L', id: 'Ib', gm_id: '10', vds: 'V_d' },
  nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
  levels: { out: 'V_d' },
  ports: ['in'],
  equations: [
    { name: 'y', expr: '2*x + 1' },
    { name: 'z', expr: 'y*3' },
    { name: 'u', expr: 'Ib*2' },
  ],
  checks: [
    { id: 'zcap', kind: 'spec', lhs: 'z', op: '<=', rhs: '1000' },
    { id: 'upos', kind: 'spec', lhs: 'u', op: '>=', rhs: '0' },
  ],
};

/** Loads the failed-search sheet into a new panel and returns the panel. */
async function failedSearchPanel(page: Page) {
  await page.goto('/');
  await loadDemo(page);
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'failed-search.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(FAILED_SEARCH)),
  });
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Failed search');
  return sp;
}

test('design sheet: a solved param whose search fails shows no number, nor does what reads it', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  await page.locator('.load input[type=file]').setInputFiles({
    name: 'failed-search.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(FAILED_SEARCH)),
  });

  await addSheet(page);
  await pickSheet(page, 'Failed search');
  const sheet = page.locator('.sheet').first();
  // The check that reads nothing withheld is evaluated, and so is the region check that the engine
  // adds to the device; the one that reads z is neither pass nor fail.
  await expect(sheet.locator('.srules tr.st-pass[data-check="upos"]')).toHaveCount(1);
  await expect(sheet.locator('.srules tr.st-pass[data-check="region"]')).toHaveCount(1);
  await expect(sheet.locator('.srules tr.st-fail')).toHaveCount(0);
  await expect(sheet.locator('.srules tr.st-na')).toHaveCount(1);
  // The solved field shows no number, and neither do the equations that read it: they read
  // "not calculated", with the item's own text as the title.
  await expect(sheet.locator('[data-param="x"] input.num')).toHaveValue('—');
  await sheetTab(sheet, 'details');
  await sheet.locator('[data-values] > summary').click();
  const rows = sheet.locator('.srows .srow .sval');
  await expect(rows).toHaveText(['— not calculated', '— not calculated', /^\d/]);
  await expect(rows.first()).toHaveAttribute('title', /^y is not calculated, because /);

  expect(errors).toEqual([]);
});

test('design sheet: a run whose own search failed is still swept and mapped, each sample its own design', async ({
  page,
}) => {
  const sp = await failedSearchPanel(page);
  await expect(sp.locator('[data-param="x"] input.num')).toHaveValue('—');
  // Each sample sizes its own design, so the failed search at the design point does not stop
  // the sweep: the chart is drawn, and nothing says there is nothing to sweep.
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('goal');
  await expect(sp.locator('.pchart canvas')).toBeVisible({ timeout: 30_000 });
  await expect(sp.getByText('no design to sweep')).toHaveCount(0);
  // The same for the map of two params.
  await sp.locator('.swsel2 select').selectOption('Ib');
  const map = sp.locator('.smapc');
  await expect(map).toBeVisible({ timeout: 30_000 });
  // Beyond a goal of 3 the search finds no root: those cells have no answer, so they read
  // undetermined, never as a failed requirement; below it every requirement holds.
  await expect(map).toHaveAttribute('data-map-verdicts', /^feasible:\d+ undetermined:\d+$/);
  // The caption and the legend say the same as the cells: no cell with a design fails a
  // requirement, and the others are counted with their reason.
  const caption = sp.locator('[data-map-caption]');
  await expect(caption).toHaveText(
    /^No critical requirement fails in a cell that has a design\. In \d+ of the 441 cells, x has no solution in its search range\. why/,
  );
  // "why" opens the text of one of those cells, which it names, with the fix.
  await caption.locator('[data-stop-why] summary').click();
  await expect(caption.locator('[data-stop-why] p').first()).toHaveText(
    /^This is the reason at goal\s=\s\S+ and Ib\s=\s.+\.$/,
  );
  await expect(caption.locator('[data-stop-why] p').last()).toHaveText(
    'Widen the search range of x.',
  );
  await expect(sp.locator('[data-map-legend] [data-legend]')).toHaveText([
    /margin 0 to \+60\u00a0%, faint to strong$/,
    /non-compliant$/,
    /infeasible$/,
    /undetermined$/,
    /the design as set$/,
  ]);
  // Under the pointer, an undetermined cell says why and what to change.
  const box = (await map.boundingBox())!;
  await map.hover({ position: { x: box.width - 3, y: box.height / 2 } });
  await expect(map).toHaveAttribute(
    'title',
    /: undetermined\nx has no solution in its search range\.\nWiden the search range of x\.$/i,
  );
});

test('design sheet: a sweep across the end of the table says where the table ends, on the line and on the map', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  // One device whose drain voltage is a knob ranging past the demo table's 1.2 V (it holds 0 to
  // 1.2 V).
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'edge.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Edge',
        polarity: 'n',
        formatVersion: 2,
        nodes: 'none',
        params: [
          {
            name: 'VD',
            value: 0.6,
            unit: 'V',
            min: 0.4,
            max: 1.5,
            role: 'choice',
            class: 'independent',
          },
          { name: 'gm_id', value: 12, min: 6, max: 18, role: 'choice' },
        ],
        givens: { L: '0.5u', gm_id: 'gm_id', id: '20u', vds: 'VD', vsb: '0' },
        equations: [{ name: 'gain', expr: 'gm/gds' }],
        checks: [{ id: 'gain-spec', kind: 'spec', lhs: 'gain', op: '>=', rhs: '10' }],
      }),
    ),
  });
  await expectInLibrary(page, 'edge');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  const sel = sp.locator('.shead select.rm');
  const edge = await sel
    .locator('option', { hasText: 'Edge' })
    .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  await sel.selectOption(edge[0]);
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');

  // The stretch that passes up to the table's end ends there — not where a requirement fails —
  // and the line under the chart says so.
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('VD');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  const ends = sp.locator('[data-sweep-window]');
  await expect(ends).toContainText(
    'Above 1.2\u00a0V, the device of this sheet is outside its table.',
  );
  await ends.locator('[data-stop-why] summary').click();
  await expect(ends).toContainText(
    'The table holds drain-source voltages from 0\u00a0V to 1.2\u00a0V.',
  );

  // On the map, the cells past the table's end have no answer, and say why under the pointer.
  await sp.locator('.swsel2 select').selectOption('gm_id');
  const canvas = sp.locator('.smapc');
  await expect(canvas).toBeVisible();
  await expect(sp.locator('[data-map-legend]')).toContainText('undetermined');
  const box = (await canvas.boundingBox())!;
  await canvas.hover({ position: { x: box.width - 3, y: box.height / 2 } });
  // The cell's place and verdict, then its reason and what to change.
  await expect(canvas).toHaveAttribute(
    'title',
    /^VD = [^\n]+: undetermined\nThe device of this sheet is outside its table\.\nChange VD, or load a table /,
  );
  await canvas.hover({ position: { x: 3, y: box.height / 2 } });
  await expect(canvas).toHaveAttribute(
    'title',
    /^VD = [^\n]+: feasible, saturation limits at \+\d+\u00a0mV/,
  );

  expect(errors).toEqual([]);
});

test('design sheet: a drain voltage beyond the table is not sized, and says what the table holds', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('.bind')).toContainText(/^W [\d.]+\u00a0[pnµm]?m · /);

  // The demo table sweeps the drain to 1.2 V; ask for 1.5 V. The device is not sized there: the
  // panel says what was asked and what the table holds, read from the result's record, and the
  // point has no answer rather than a verdict read at the table's edge.
  const vds = sp.locator('.svar[data-param="V_ds"]').locator('.num');
  await vds.fill('1.5');
  await vds.blur();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sp.locator('.sbindrow .bind')).toHaveCount(0);
  // The reason is the device's own text: what was asked and what the table holds.
  const reason = sp.locator('[data-verdict-reason]');
  await expect(reason).toContainText('1.5\u00a0V');
  await expect(reason).toContainText('1.2\u00a0V');
  // What reads the device is shown as withheld, not as a number from another bias.
  // The values sit behind their own disclosure.
  await sheetTab(sp, 'details');
  await sp.locator('[data-values] > summary').click();
  await expect(sp.locator('.sval.v-none').first()).toBeVisible();

  // Back on the table, the device sizes again.
  await sheetTab(sp, 'design');
  await vds.fill('0.6');
  await vds.blur();
  await expect(sp.locator('.sbindrow .bind')).toContainText(/^W [\d.]+\u00a0[pnµm]?m · /);
  await expect(sp.locator('[data-verdict-reason]')).not.toContainText('1.5\u00a0V');

  expect(errors).toEqual([]);
});

test('design sheet: each device’s operating point, the current at each imposed voltage, the node voltages and where each solved value was searched', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // A sheet that sizes one device of its own: its full operating point, collapsed until opened.
  await pickSheet(sp, 'Single NMOS gm/ID sizing');
  await sheetTab(sp, 'details');
  const own = sp.locator('[data-op-point=""]');
  await expect(own).toHaveCount(1);
  await own.locator('summary').click();
  await expect(own.locator('.sopgrid')).toContainText('S');
  await expect(own.locator('.sopq', { hasText: /^gds$/ })).toHaveCount(1);
  await own.screenshot({ path: `${SCREENS}/operating-point.png` });

  // A composed sheet: every block that sized carries its own point, listed by its name in the
  // Details tab.
  await pickSheet(sp, '5T OTA');
  const points = sp.locator('[data-op-points] [data-op-point]:not([data-op-point=""])');
  await expect(points).toHaveCount(6);
  await expect(sp.locator('[data-op-points]')).toContainText(/Operating points\s*·\s*6 devices/);
  const pair = points.first();
  await pair.locator('summary').click();
  await expect(pair.locator('.sopv').first()).toBeVisible();
  await sheetTab(sp, 'design');

  // The current the source at each imposed wire delivers, read from the current balance: what
  // enters at vdd leaves at ground. Listed per wire, not added up.
  const delivered = sp.locator('[data-delivered]');
  await expect(delivered).toContainText(
    /^current delivered at each imposed voltage: .*gnd\u00a0−[\d.]+\u00a0µA.*vdd\u00a0[\d.]+\u00a0µA/,
  );
  // On a narrow window each wire stays on one line with its current, and each current with its
  // unit: the readout wraps only between the pairs.
  await page.setViewportSize({ width: 400, height: 900 });
  expect(await splitAcrossLines(delivered, /\w+\s[-\u2212]?[\d.]+\s[pnµm]?A/g)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });

  // Every wire's voltage and how it was found: an imposed wire, or the devices it was reached through.
  await sheetTab(sp, 'details');
  const wires = sp.locator('[data-wires]');
  await wires.locator('> summary').click();
  await expect(wires.locator('[data-wire="gnd"]')).toContainText('ground');
  await expect(wires.locator('[data-wire="tail"] .wvia')).toContainText(/^from /);
  await expect(wires.locator('[data-wire="tail"] .wlevel')).toContainText(/\u00a0m?V$/);
  await wires.screenshot({ path: `${SCREENS}/node-voltages.png` });

  // A solved value says where it was searched: the tail voltage between the wires around it.
  await sheetTab(sp, 'design');
  const search = sp.locator('[data-search="V_tail"]');
  await expect(search).toContainText(
    /^searched .* to .*: between gnd and \S+, your range .* first/,
  );
  await sp.locator('[data-param="V_tail"]').screenshot({ path: `${SCREENS}/search-range.png` });
  await delivered.screenshot({ path: `${SCREENS}/delivered-current.png` });

  expect(errors).toEqual([]);
});

test('design sheet: a sweep plots a named result of the sheet, as a curve and across the map', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();

  // Margins by default; one of the sheet's equations on request, as one curve on its own scale.
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('gm_id');
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  await expect(sp.locator('[data-plot]')).toHaveValue('');
  await sp.locator('[data-plot]').selectOption('GBW');
  const caption = sp.locator('[data-plot-curve="GBW"]');
  await expect(caption).toContainText(/^The curve is GBW\sin Hz against gm\/ID\sin 1\/V at tt, /);
  await expect(sp.locator('.skey .kitem')).toHaveCount(1);
  await expect(sp.locator('.pchart canvas')).toBeVisible();
  // The chart is rebuilt for the result's own scale, and still fills its box.
  await expect
    .poll(() =>
      sp
        .locator('.pchart')
        .evaluate(
          (e) => (e.querySelector('canvas') as HTMLCanvasElement).clientHeight - e.clientHeight,
        ),
    )
    .toBe(0);
  await sp.locator('.pchart').screenshot({ path: `${SCREENS}/sweep-named-result.png` });

  // With a second param, each cell of the map is coloured by the same result.
  await sp.locator('.swsel2 select').selectOption('L');
  const mapCaption = sp.locator('[data-map-value="GBW"]');
  await expect(mapCaption).toContainText(/^Each cell is coloured by GBW, from\s/);
  await expect(sp.locator('.smapc')).toBeVisible();
  await sp.locator('.smap').screenshot({ path: `${SCREENS}/map-named-result.png` });

  // Back to margins: the feasibility map returns.
  await sp.locator('[data-plot]').selectOption('');
  await expect(sp.locator('[data-map-value]')).toHaveCount(0);
  await expect(sp.locator('[data-map-legend]')).toBeVisible();

  // A value the engine solves for is a named result too: the 5T OTA's tail voltage is a curve.
  await sp.locator('.swsel2 select').selectOption('');
  await pickSheet(sp, '5T OTA');
  await sp.locator('.swsel select').selectOption('I_tail');
  // The list follows the sweep's own names, so it carries the tail voltage once the sweep answers.
  await expect(sp.locator('[data-plot] option[value="V_tail"]')).toHaveCount(1, {
    timeout: 30_000,
  });
  await sp.locator('[data-plot]').selectOption('V_tail');
  await expect(sp.locator('[data-plot-curve="V_tail"]')).toContainText(/^The curve is V_tail/);
  await expect(sp.locator('.pchart canvas')).toBeVisible();

  expect(errors).toEqual([]);
});

test('design sheet: results by decision and by device property, each taken on request', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await expect(sp.locator('.bind')).toContainText(/^W [\d.]+\u00a0[pnµm]?m · /);

  // Neither view is computed until it is asked for.
  await expect(sp.locator('[data-decisions-view]')).toHaveCount(0);
  await expect(sp.locator('[data-properties-view]')).toHaveCount(0);

  // The decisions view: a row per result, a column per decision, each cell a signed number with
  // the sentence behind it under the pointer.
  await sheetTab(sp, 'sensitivity');
  await sp.getByRole('button', { name: 'sensitivities' }).click();
  const decisions = sp.locator('[data-decisions-view]');
  await expect(decisions).toBeVisible();
  await expect(decisions.locator('thead th', { hasText: 'gm/ID' })).toBeVisible();
  const filled = decisions.locator('td:not(.none)').first();
  await expect(filled).toHaveText(/^(?:[+\u2212]\d+\.\d\d|0\.00)$/);
  await expect(filled).toHaveAttribute(
    'title',
    /moves (?:[+\u2212]\d+\.\d\d|0\.00)\u00a0% for 1\u00a0% of .+\.$/,
  );

  // The device-property view says what it is, beside the table, not only under the pointer.
  await sp.locator('[data-properties-button]').click();
  const props = sp.locator('[data-properties-view]');
  await expect(props).toBeVisible();
  await expect(props.locator('[data-properties-statement]')).toContainText(
    'It does not size or solve the circuit again, so it is not what the hardware does when a property changes',
  );
  await expect(props.locator('thead th', { hasText: 'gm' }).first()).toBeVisible();
  await expect(props.locator('td:not(.none):not(.zero)').first()).toHaveText(/^[+\u2212]\d+\.\d\d/);
  await page.screenshot({ path: `${SCREENS}/sheet-sensitivity-views.png`, fullPage: true });

  // A change to the design retires both readouts.
  await sheetTab(sp, 'design');
  const gm = sp.locator('.svar[data-param="gm_id"]').locator('.num');
  await gm.fill('13');
  await gm.blur();
  await expect(sp.locator('[data-decisions-view]')).toHaveCount(0);
  await expect(sp.locator('[data-properties-view]')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('design sheet: decisions read two decimals and readable names, and an empty cell opens its reason on a click', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  // A sheet with one decision and three results: one that moves with it, one that does not move at
  // all (its slope is float noise), and one that is zero at the design, which has no relative
  // change and so no number.
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'zero-result.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Zero result',
        polarity: 'n',
        params: [{ name: 'x', value: 2, min: 1, max: 3, role: 'choice', label: 'the choice' }],
        equations: [
          { name: 'y', expr: '2*x' },
          { name: 'gm_in', expr: '3 - x' },
          { name: 'flat', expr: '0.1*x/x + 1' },
          { name: 'z', expr: 'x - x' },
        ],
        checks: [{ id: 'z-max', kind: 'spec', lhs: 'z', op: '<=', rhs: '1' }],
      }),
    ),
  });
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Zero result');
  await sheetTab(sp, 'sensitivity');
  await sp.getByRole('button', { name: 'sensitivities' }).click();
  const decisions = sp.locator('[data-decisions-view]');
  await expect(decisions).toBeVisible();

  const row = (name: string) =>
    decisions.locator('tr', { has: page.locator(`th[data-result="${name}"]`) });

  // Numbers read to two decimals with their sign, a negative one with the true minus.
  await expect(row('y').locator('td')).toHaveText('+1.00');
  await expect(row('gm_in').locator('td')).toHaveText('\u22122.00');
  // Its title names the result by its symbol, as the row does.
  await expect(row('gm_in').locator('td')).toHaveAttribute(
    'title',
    /^gm,in moves \u22122\.00\u00a0% /,
  );
  // A result that does not move reads a faint 0.00, never float noise such as -6.5e-8.
  await expect(row('flat').locator('td')).toHaveText('0.00');
  await expect(row('flat').locator('td')).toHaveClass(/\bzero\b/);

  // Rows and columns are named as the sheet panel names them: a result by its symbol, a decision
  // by its label. A click shows the scripting names.
  await expect(decisions.locator('th[data-result="gm_in"] sub')).toHaveText('m,in');
  await expect(decisions.locator('th[data-knob="x"]')).toHaveText('the choice');
  await decisions.locator('[data-show-names]').click();
  await expect(decisions.locator('th[data-result="gm_in"]')).toHaveText('gm_in');
  await expect(decisions.locator('th[data-knob="x"]')).toHaveText('x');
  await decisions.locator('[data-show-names]').click();

  // The empty cell's reason opens on a click, not only under the pointer.
  const empty = row('z').locator('[data-empty-cell]');
  const reason = empty.locator('details p');
  // The marker says what its reason is for, so it is not a bare "why" to a screen reader.
  await expect(empty.locator('summary')).toHaveAttribute(
    'aria-label',
    'why is z empty for the choice',
  );
  await expect(reason).toBeHidden();
  await empty.getByText('why').click();
  await expect(reason).toBeVisible();
  await expect(reason).toContainText(/^z is zero at the design/);
  // And by keyboard: the summary takes focus and toggles.
  await empty.locator('summary').press('Enter');
  await expect(reason).toBeHidden();

  // So does an empty cell of the sensitivity table: z is zero at the design, so its check has no
  // relative change.
  const sens = sp.locator('[data-sensitivity-view]');
  const sensEmpty = sens.locator('tr[data-knob="x"] [data-empty-cell]').first();
  await expect(sensEmpty.locator('details p')).toBeHidden();
  await sensEmpty.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(sensEmpty.locator('details p')).toBeVisible();
  await expect(sensEmpty.locator('details p')).not.toBeEmpty();

  expect(errors).toEqual([]);
});

test('sheet panel: the verdict sentence leads, checks are grouped, and long texts open one at a time', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  // The 5T OTA's p-channel loads are bound to the one p-channel device loaded.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/pmos-twin.mostab.csv');
  await confirmImport(page);
  await selectTable(page, 'nmos_demo');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');

  // The verdict sentence is the first thing after the head: the word, where it was asked, and
  // the core's reason. It stands above the tabs, and the Design tab holds the inputs and the
  // blocks in the design column, with the checks beside them in the result column.
  const sentence = sp.locator('[data-verdict-sentence]');
  // The failing requirement leads in one line, in its label and display unit, with its margin.
  await expect(sentence.locator('.slead')).toContainText(
    /^\s*Non-compliant at tt\s+✗ offset [\d.]+\u00a0mV \/ 10\u00a0mV −\d+\u00a0%/,
  );
  const order = await sp.evaluate((el) =>
    ['[data-verdict-sentence]', '.stabs', '.sgroup', '.suses'].map(
      (q) => el.querySelector(q)?.getBoundingClientRect().top ?? -1,
    ),
  );
  expect(order.every((t) => t >= 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  await expect(sp.locator('[data-column="design"] .suses')).toBeVisible();
  await expect(sp.locator('[data-column="result"] .srules')).toBeVisible();
  // The checks stand to the right of the inputs, from their top.
  const [design, result] = await Promise.all(
    ['[data-column="design"]', '[data-column="result"]'].map((q) =>
      sp.locator(q).evaluate((e) => e.getBoundingClientRect()),
    ),
  );
  expect(result.left).toBeGreaterThanOrEqual(design.right);
  expect(Math.abs(result.top - design.top)).toBeLessThan(2);
  // The simplification follows the spec in the design column.
  await expect(
    sp.locator('[data-column="design"] [data-slot="simplification"] [data-sheet-simplification]'),
  ).toHaveValue('none');

  // Checks are grouped: the requirements, critical and advisory, then the physical limits.
  await expect(sp.locator('.srules tr.grp > td:first-child')).toHaveText([
    'Requirements',
    'Physical limits',
  ]);
  await expect(sp.locator('.srules tr.req[data-check="offset-spec"]')).toHaveClass(/hl/);
  await expect(sp.locator('.srules tr.req[data-check="gbw-spec"]')).toBeVisible();
  await expect(sp.locator('.srules tr.req[data-check="noise-spec"]')).toBeVisible();

  // The description, in the Details tab, shows one line and opens on click; a parameter's note
  // and a check's note are hidden and open from their names. Each opens on its own, by mouse or
  // keyboard.
  const desc = sp.locator('[data-clamp="desc"]');
  const noteBtn = sp.locator('[data-note-toggle="CM_lo"]');
  const checkBtn = sp.locator('[data-note-toggle="noise-spec"]');
  const lineHeight = async (l: typeof desc) => (await l.boundingBox())?.height ?? 0;
  await sheetTab(sp, 'details');
  const closed = await lineHeight(desc);
  await expect(desc).toHaveAttribute('aria-expanded', 'false');
  await expect(sp.locator('[data-note="CM_lo"]')).toHaveCount(0);
  await expect(sp.locator('[data-note="noise-spec"]')).toHaveCount(0);
  await desc.click();
  await expect(desc).toHaveAttribute('aria-expanded', 'true');
  expect(await lineHeight(desc)).toBeGreaterThan(closed * 2);
  await sheetTab(sp, 'design');
  await expect(noteBtn).toHaveAttribute('aria-expanded', 'false');
  await noteBtn.focus();
  await page.keyboard.press('Enter');
  await expect(sp.locator('[data-note="CM_lo"]')).toBeVisible();
  await expect(checkBtn).toHaveAttribute('aria-expanded', 'false');
  await checkBtn.click();
  await expect(sp.locator('[data-note="noise-spec"]')).toBeVisible();
  await expect(desc).toHaveAttribute('aria-expanded', 'true');
  await noteBtn.focus();
  await page.keyboard.press('Enter');
  await expect(sp.locator('[data-note="CM_lo"]')).toHaveCount(0);
  // Only a solved field shows a line under it: where it was searched.
  await expect(sp.locator('[data-search="V_tail"]')).toBeVisible();

  // A typed parameter with a range says what its slider spans. A range of a decade or more,
  // above zero, moves in equal ratios: the middle of the tail current's slider is the geometric
  // mean of its ends. A narrower range moves in equal steps.
  await expect(sp.locator('[data-sweep-note="gm_id_in"]')).toHaveText('sweep 6 to 18');
  await expect(sp.locator('[data-sweep-note="I_tail"]')).toHaveText(
    'sweep 2\u00a0µA to 200\u00a0µA',
  );
  const slide = async (name: string, v: number) =>
    sp.locator(`.svar[data-param="${name}"] .sld`).evaluate((el, v) => {
      const i = el as HTMLInputElement;
      i.value = String(v);
      i.dispatchEvent(new Event('input', { bubbles: true }));
    }, v);
  const itail = sp.locator('.svar[data-param="I_tail"] .sld');
  await expect(itail).toHaveAttribute('data-scale', 'log');
  await slide('I_tail', (Math.log10(2e-6) + Math.log10(2e-4)) / 2);
  await expect(sp.locator('.svar[data-param="I_tail"] .num')).toHaveValue('20 µ');
  const gmid = sp.locator('.svar[data-param="gm_id_in"] .sld');
  await expect(gmid).toHaveAttribute('data-scale', 'lin');
  await slide('gm_id_in', 12);
  await expect(sp.locator('.svar[data-param="gm_id_in"] .num')).toHaveValue('12');
  // A typed value outside the slider's span is kept, and the row says so.
  const gmidNum = sp.locator('.svar[data-param="gm_id_in"] .num');
  await gmidNum.fill('20');
  await gmidNum.press('Enter');
  await expect(sp.locator('[data-sweep-outside="gm_id_in"]')).toHaveText(
    'gm/ID of in = 20 lies outside its sweep range 6 to 18',
  );
  await expect(gmidNum).toHaveValue('20');
  await gmidNum.fill('12');
  await gmidNum.press('Enter');

  // A value changed in this session reads as changed.
  const vos = sp.locator('.svar[data-param="vos_target"]');
  await expect(vos).not.toHaveClass(/changed/);
  await vos.locator('.num').fill('20m');
  await vos.locator('.num').press('Enter');
  await expect(vos).toHaveClass(/changed/);
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');
  await expect(sentence.locator('.slead')).toContainText(/^\s*Feasible at tt/);

  // An undetermined verdict leads with its word and the condition once, then the engine's
  // reason, without the engine's own "The verdict is undetermined" lead.
  const cm = sp.locator('.svar[data-param="CM_dc"] .num');
  await cm.fill('1.7');
  await cm.press('Enter');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  await expect(sentence.locator('.slead b.vw')).toHaveText('Undetermined');
  await expect(sentence.locator('.slead')).toContainText(
    /^Undetermined at tt: No value of V_tail /,
  );
  expect((await sentence.locator('.slead').innerText()).match(/undetermined/gi)).toHaveLength(1);
  await expect(sentence).not.toContainText('The verdict is');
  // The pair under the tail is searched as a search inside a search, which the reason says once.
  // A pair needs no simplification to separate it, so no declaration is offered.
  await sentence.locator('[data-why] summary').click();
  const why = await sentence.innerText();
  expect(why.match(/it searched for mir_err\./g) ?? []).toHaveLength(1);
  expect(why.match(/^Declare /gm) ?? []).toHaveLength(0);

  expect(errors).toEqual([]);
});

test('design sheet: a value field that cannot be read is marked invalid and keeps the value in force', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  const cl = sp.locator('.svar[data-param="CL"] .num');
  await expect(cl).toHaveValue('2 p');

  await cl.fill('3 pf'); // "f" is femto, and a prefix may not follow a prefix
  await cl.blur();
  await expect(cl).toHaveAttribute('aria-invalid', 'true');
  expect(await cl.evaluate((el) => (el as HTMLInputElement).validationMessage)).toContain(
    'still 2\u00a0pF',
  );

  // Nothing was set: the sheet still holds 2 pF after a reload.
  await page.reload();
  await expect(
    page.locator('.grid .panel').last().locator('.svar[data-param="CL"] .num'),
  ).toHaveValue('2 p');
});

test('a margin under half a percent keeps its sign and first digit', async ({ page }) => {
  await page.goto('/');
  // The one formatter every margin goes through, read from the page's own module.
  const shown = await page.evaluate(async (path) => {
    const { pct } = (await import(path)) as { pct: (v: number) => string };
    return [
      pct(-0.0022),
      pct(-0.00022),
      pct(0.004),
      pct(0.00096),
      pct(-0.123),
      pct(0),
      pct(-2e-16),
    ];
  }, '/src/eng.ts');
  expect(shown).toEqual([
    '−0.2\u00a0%',
    '−0.02\u00a0%',
    '+0.4\u00a0%',
    '+0.1\u00a0%',
    '−12\u00a0%',
    '+0\u00a0%',
    '−<0.0001\u00a0%',
  ]);
});

test('design sheet: units that do not agree give one line, and missing units one note', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'units.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        title: 'Units',
        polarity: 'n',
        params: [
          { name: 'g_out', value: 1e-6, unit: 'S' },
          { name: 'C_L', value: 1e-12, unit: 'F' },
          { name: 'C_x', value: 1e-12 },
        ],
        equations: [
          { name: 'p_out', expr: 'g_out/(2*pi)', unit: 'Hz' },
          { name: 'tau', expr: '1/(2*pi*p_out)', unit: 's' },
          { name: 'p_x', expr: 'g_out/(2*pi*(C_L + C_x))', unit: 'Hz' },
        ],
        checks: [{ id: 'pole', kind: 'spec', lhs: 'g_out', op: '>=', rhs: '1e-7' }],
      }),
    ),
  });
  await expectInLibrary(page, 'units');
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Units');

  // The faulty equation has a line, and the one that reads it has none. The verdict stays.
  await expect(sp.locator('[data-units]')).toHaveText(['pout is in S, declared Hz']);
  await expect(sp.locator('[data-units] sub')).toHaveText(['out']);
  await expect(sp.locator('.shead')).toContainText('feasible');

  await sheetTab(sp, 'details');
  await sp.locator('[data-range-notes] summary').click();
  await expect(sp.locator('[data-units-note]')).toHaveText('Cx has no unit · px not checked');

  await copyResults(sp);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('# warning: p_out is in S, declared Hz');
  expect(copied).toContain('# note: C_x has no unit · p_x not checked');
});
