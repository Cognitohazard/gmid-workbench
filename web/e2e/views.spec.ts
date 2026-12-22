import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { confirmImport, loadDemo, deviceDetails } from './helpers';

// The chrome above the content: the QA summary, the app's view tabs, and Load as a button.

test('the QA summary is one line that opens and closes on click', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  const qa = page.locator('[data-qa]');
  const toggle = qa.locator('[data-qa-toggle]');
  // The demo table has findings: the summary says so in its one line, and stays closed until it
  // is clicked.
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  // The table by device and condition (the demo declares no process), then its count by
  // severity; how the lengths fold is said in the open list.
  await expect(qa.locator('[data-device]')).toHaveText('nmos_demo\u00a0· tt');
  await expect(qa.locator('[data-qa-count]')).toHaveText('\u00a0— 1 note');
  // Its one finding is a note: the closed line carries the note's own mark, not a warning's.
  await expect(qa.locator('[data-qa-mark]')).toHaveAttribute('data-qa-mark', 'info');
  await expect(qa.locator('[data-qa-mark] .ic')).toHaveText('i');
  await expect(qa.locator('.qalist')).toBeHidden();
  // Closed, it is one line: the mock's QA row is about 30 px, and two lines would be far taller.
  expect((await qa.boundingBox())!.height).toBeLessThanOrEqual(30);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(qa.locator('[data-qa-checked]')).toHaveText('1 table checked');
  await expect(qa.locator('.qalist')).toBeVisible();
  // The count matches the list: the four lengths are one folded line.
  await expect(page.locator('[data-qa] .qalist [data-rule]')).toHaveCount(1);
  // The four findings, one per length, read as one line that lists the lengths, quantities
  // typeset and lengths in engineering notation; the rule's code is data, not words.
  const line = qa.locator('.qalist .w[data-rule="gds-never-falls"]');
  await expect(line).toHaveCount(1);
  await expect(line).toHaveText(
    'igds does not fall at any step of VDS at L = 180\u00a0nm, 500\u00a0nm, 1\u00a0µm, 2\u00a0µm. In a ' +
      'real transistor it falls, so the gds column is probably wrong. A simple model with a ' +
      'constant gds also gives this result. Check that the gds column holds the output conductance.',
  );
  await expect(line.locator('sub').first()).toHaveText('ds');
  await expect(qa.locator('.qalist')).not.toContainText('gds-never-falls');
  await expect(qa.locator('.qalist')).not.toContainText('e-7');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(qa.locator('.qalist')).toBeHidden();

  // The keyboard opens it again.
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(qa.locator('.qalist')).toBeVisible();
});

test('the QA line says the other tables with findings at the right; opened, it names each and its lines read from the left', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await loadDemo(page);
  // A second table with findings of its own, read now: the bench has warnings on both.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  const qa = page.locator('[data-qa]');
  const toggle = qa.locator('[data-qa-toggle]');
  await expect(qa.locator('[data-qa-checked]')).toHaveText('2 tables checked');
  // The other table is another device: the line says that one other table has findings, at the
  // right, and opens the list.
  const more = qa.locator('[data-qa-others]');
  await expect(more.locator('.long')).toHaveText('+1 table');
  await expect(more).toHaveAccessibleName('1 other table with findings: open the list');
  // Still one closed line: nothing pushes the views down until the reader asks.
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(qa.locator('.qalist')).toBeHidden();
  expect((await qa.boundingBox())!.height).toBeLessThanOrEqual(30);
  const row = (await qa.boundingBox())!;
  const mb = (await more.boundingBox())!;
  expect(row.x + row.width - (mb.x + mb.width)).toBeLessThan(24); // at the right
  const tabs = page.locator('.approw');
  const below = (await tabs.boundingBox())!.y;

  // Opened, the findings start at the list's left edge, and the table's provenance is not there.
  await more.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const lines = qa.locator('.qalist > .w');
  await expect(lines.first()).toBeVisible();
  const left = (await lines.first().boundingBox())!.x;
  for (const b of await lines.all())
    expect(Math.abs((await b.boundingBox())!.x - left)).toBeLessThan(2);
  await expect(qa.locator('[data-provenance]')).toHaveCount(0);
  // The other table is named in full there, with its count, and says how many were checked.
  const other = qa.locator('[data-qa-other]');
  await expect(other).toHaveText('nmos_demo · tt: 1 note (4 lengths)');
  await expect(qa.locator('[data-qa-checked]')).toHaveText('2 tables checked');
  // It moves the views down only while it is open.
  expect((await tabs.boundingBox())!.y).toBeGreaterThan(below);
  await toggle.click();
  await expect.poll(async () => (await tabs.boundingBox())!.y).toBe(below);

  // A click on the other table reads it.
  await toggle.click();
  await other.click();
  await expect(qa.locator('[data-device]')).toHaveText('nmos_demo\u00a0· tt');
});

test('at 400 px the QA strip is one line, and the tables it names never read alike', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await page.goto('/');
  // Five tables: one device and its p-channel twin in each of two processes, and a second
  // condition of the first. Each table has a finding of its own.
  await page
    .locator('.load input[type=file]')
    .setInputFiles(
      ['proc-a-nmos', 'proc-a-pmos', 'proc-b-nmos', 'proc-b-pmos', 'proc-a-nmos-ss'].map(
        (f) => `e2e/fixtures/${f}.mostab.csv`,
      ),
    );
  await confirmImport(page);
  const qa = page.locator('[data-qa]');
  const row = qa.locator('.qarow');
  const oneLine = async () => {
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(30);
    // What tells the tables apart, the count and the others' mark read whole; only the device
    // name may give way.
    for (const el of [
      qa.locator('[data-device] .drest'),
      qa.locator('[data-qa-count]'),
      qa.locator('[data-qa-others]'),
    ])
      expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  };
  // The table read now by device, process and condition, as the mock has it; the others at the
  // right as a count.
  await expect(qa.locator('[data-device]')).toHaveText('nmos_demo\u00a0· demo_a · tt');
  await expect(qa.locator('[data-qa-others]')).toHaveText(/\+4$/);
  await expect(qa.locator('[data-qa-count]')).toHaveText('\u00a0— 1 note');
  await oneLine();

  // Opened, each other table is named by device, process and condition: no two read alike.
  await qa.locator('[data-qa-others]').click();
  const others = qa.locator('[data-qa-other]');
  await expect(others).toHaveCount(4);
  const names = await others.allInnerTexts();
  expect(new Set(names).size).toBe(names.length);
  expect(names.slice(0, 3)).toEqual([
    'pmos_demo · demo_a · tt: 1 note (4 lengths)',
    'nmos_demo · demo_b · tt: 1 note (4 lengths)',
    'pmos_demo · demo_b · tt: 1 note (4 lengths)',
  ]);
  expect(names[3]).toMatch(/^nmos_demo\s·\sdemo_a\s·\sss\s·\s−40\s°C: 1 note \(4 lengths\)$/);

  // The longest name on the bench, a condition with its temperature, still takes one line.
  await others.nth(3).click();
  await qa.locator('[data-qa-toggle]').click();
  await expect(qa.locator('[data-device]')).toHaveText(
    'nmos_demo\u00a0· demo_a · ss · −40\u00a0°C',
  );
  await oneLine();
  await qa.screenshot({ path: 'e2e/__screens__/qa-strip-400.png' });
});

test('the closed QA line never hides a worse finding in another table behind a note', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await loadDemo(page);
  // A second table with a warning; read the demo, which has only a note.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  const qa = page.locator('[data-qa]');
  await qa.locator('[data-qa-toggle]').click();
  await qa.locator('[data-qa-other]').click();
  await qa.locator('[data-qa-toggle]').click();
  await expect(qa.locator('[data-device]')).toHaveText('nmos_demo\u00a0· tt');
  await expect(qa.locator('[data-qa-count]')).toHaveText('\u00a0— 1 note');
  // The other table's warning is said in words on the closed line, not only as a colour.
  const more = qa.locator('[data-qa-others]');
  await expect(more.locator('.long')).toHaveText('+1 table · 2 warnings');
  await expect(more).toHaveAccessibleName(/2 warnings/);
  // On a phone too, in the short form.
  await page.setViewportSize({ width: 400, height: 800 });
  await expect(more.locator('.short')).toBeVisible();
  await expect(more.locator('.short')).toHaveText('+1 · 2 warnings');
  expect((await qa.locator('.qarow').boundingBox())!.height).toBeLessThanOrEqual(30);
});

test('between a phone and a desktop the QA strip stays one line, and a long device name gives way before what tells the tables apart', async ({
  page,
}) => {
  // Device and process names as long as a real PDK's.
  const named = (file: string, device: string) => ({
    name: file,
    mimeType: 'text/csv',
    buffer: Buffer.from(
      readFileSync(`e2e/fixtures/${file}`, 'utf8')
        .replace(/^# pdk: .*$/m, '# pdk: sky130A')
        .replace(/^# device: .*$/m, `# device: ${device}`),
    ),
  });
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles([
      named('proc-a-nmos-ss.mostab.csv', 'sky130_fd_pr__nfet_01v8_lvt'),
      named('proc-a-nmos.mostab.csv', 'sky130_fd_pr__nfet_01v8_lvt'),
      named('proc-a-pmos.mostab.csv', 'sky130_fd_pr__pfet_01v8_lvt'),
    ]);
  await confirmImport(page);
  const qa = page.locator('[data-qa]');
  const whole = (sel: string) =>
    qa.locator(sel).evaluate((e) => e.scrollWidth <= e.clientWidth + 1);
  for (const width of [1280, 1024, 820]) {
    await page.setViewportSize({ width, height: 800 });
    expect((await qa.locator('.qarow').boundingBox())!.height, `${width} px`).toBeLessThanOrEqual(
      30,
    );
    expect(await whole('[data-device] .dname'), `${width} px`).toBe(true);
    expect(await whole('[data-device] .drest'), `${width} px`).toBe(true);
  }
  // Narrower, down to a phone, the line still holds: the device name gives way, never the
  // process and the condition, nor the count.
  for (const width of [700, 601, 400]) {
    await page.setViewportSize({ width, height: 800 });
    expect((await qa.locator('.qarow').boundingBox())!.height, `${width} px`).toBeLessThanOrEqual(
      30,
    );
    await expect(qa.locator('[data-device] .drest')).toHaveText(/sky130A\s·\sss\s·\s/);
    expect(await whole('[data-device] .drest'), `${width} px`).toBe(true);
    expect(await whole('[data-qa-count]'), `${width} px`).toBe(true);
    // And the name never runs into the count.
    const rest = (await qa.locator('[data-device] .drest').boundingBox())!;
    const count = (await qa.locator('[data-qa-count]').boundingBox())!;
    expect(rest.x + rest.width, `${width} px`).toBeLessThanOrEqual(count.x + 0.5);
  }
  // The cut name is whole in its title and in the line's accessible name.
  await expect(qa.locator('[data-device]')).toHaveAttribute(
    'title',
    /^sky130_fd_pr__nfet_01v8_lvt\s·\ssky130A\s·\sss\s·\s/,
  );
  await expect(qa.locator('[data-qa-toggle]')).toHaveAccessibleName(
    /sky130_fd_pr__nfet_01v8_lvt\s*·\ssky130A\s·\sss\s·\s/,
  );
  await qa.screenshot({ path: 'e2e/__screens__/qa-strip-400-long-name.png' });
});

test('the views are 32 px tabs; the sizer and the picker each take the full width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await loadDemo(page);
  const tabs = page.locator('[role="tablist"][aria-label="views"]');
  await expect(tabs.getByRole('tab')).toHaveText(['Viewer', 'Sizer', 'Sheets', 'Picker']);
  expect((await tabs.boundingBox())!.height).toBe(32);
  await expect(page.locator('[data-view="viewer"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#pane-viewer')).toBeVisible();

  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  await expect(sizer).toBeVisible();
  await expect(page.locator('#pane-viewer')).toBeHidden();
  // Full width: the sizer spans the window, not a drawer beside the charts.
  expect((await sizer.boundingBox())!.width).toBeGreaterThan(1200);
  // Its header names the device beside L. The viewer's row is not shown: the sizer's own Bias
  // fields are the bias it reads, once.
  await expect(sizer.locator('[data-sizer-device]')).toHaveText('nmos_demo · tt · 27 °C');
  await expect(page.locator('[data-viewbar]')).toHaveCount(0);
  await expect(sizer.locator('.bax input').first()).toBeVisible();

  // Arrow keys move between views, and focus follows.
  await page.locator('[data-view="sizer"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-view="sheets"]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-view="picker"]')).toBeFocused();
  await expect(page.locator('[data-view="picker"]')).toHaveAttribute('aria-selected', 'true');
  const picker = page.locator('aside.picker');
  await expect(picker).toBeVisible();
  expect((await picker.boundingBox())!.width).toBeGreaterThan(1200);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-view="viewer"]')).toBeFocused();
  await expect(page.locator('#pane-viewer')).toBeVisible();

  // What a view holds survives a look at another: a typed sizing is still there (the sizer keeps
  // its problem in this browser while its view is not shown).
  await page.locator('[data-view="sizer"]').click();
  await sizer.getByPlaceholder('1/V').fill('15');
  await page.locator('[data-view="viewer"]').click();
  await page.locator('[data-view="sizer"]').click();
  await expect(sizer.getByPlaceholder('1/V')).toHaveValue('15');
});

test('Load is a button in the tab order that opens the file chooser', async ({ page }) => {
  // Start waiting for the chooser before the page loads. Playwright turns on file-chooser
  // interception only when the first listener is added, and does not wait for the browser to
  // confirm it; a listener added just before the key press can lose that race on a busy page,
  // and the chooser the press opens is then never reported.
  const chooser = page.waitForEvent('filechooser');
  await page.goto('/');
  const load = page.locator('[data-load]');
  await expect(load).toHaveText('Load tables');
  // Reached by the keyboard from the top of the page.
  await page.locator('body').press('Tab');
  for (let i = 0; i < 10 && !(await load.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press('Tab');
  await expect(load).toBeFocused();
  await page.keyboard.press('Enter');
  await (await chooser).setFiles('e2e/fixtures/demo-coarse.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
  await expect(page.locator('.load input[type=file]')).toHaveAttribute(
    'aria-label',
    /mostab \.csv tables/,
  );
});

test('the QA summary counts the device’s findings and opens to another table’s', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  // A second table claiming the same condition: each table validates on its own, and the device
  // reports the duplicate. The summary counts it and does not read clean.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-tt-alt.mostab.csv');
  await confirmImport(page);
  const qa = page.locator('[data-qa]');
  await expect(qa.locator('[data-qa-checked]')).toHaveText('2 tables checked');
  await expect(qa.locator('.qalist')).toContainText('2 loaded tables claim "nmos_demo" at tt');
  // The two tables claim the same device and condition, so each name adds its place on the bench:
  // the table read now and the other, one click from being read, never read alike.
  await expect(qa.locator('[data-device]')).toHaveText('nmos_demo\u00a0· tt · table 2');
  // At the right, the other by what tells it from this one: its condition and its place.
  await expect(qa.locator('[data-qa-others] .long')).toHaveText('tt · table 1: 1 note (4 lengths)');
  const other = qa.locator('[data-qa-other]');
  await expect(other).toHaveCount(1);
  await expect(other).toHaveText('nmos_demo · tt · table 1: 1 note (4 lengths)');
});

test('a table QA finds nothing in reads clean, closed, and opens to its provenance', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-clean.mostab.csv');
  await confirmImport(page);
  const qa = page.locator('[data-qa]');
  const toggle = qa.locator('[data-qa-toggle]');
  await expect(qa.locator('[data-device]')).toHaveText('nmos_clean\u00a0· tt');
  await expect(qa.locator('[data-qa-count]')).toHaveText('\u00a0— no warnings');
  await expect(qa.locator('[data-qa-checked]')).toHaveText('1 table checked');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(qa.locator('.qalist')).toBeHidden();
  await expect(qa.locator('.g').first()).toHaveText('✓');
  // Open, it says there is no finding; where the table came from is under the viewer's details.
  await toggle.click();
  await expect(qa.locator('.qalist [data-rule]')).toHaveCount(0);
  await expect(qa.locator('[data-qa-none]')).toBeVisible();
  await expect(qa.locator('[data-provenance]')).toHaveCount(0);
  // Closed until clicked, beside the device select.
  await expect(page.locator('[data-device-details]')).not.toHaveAttribute('open');
  await expect(page.locator('[data-device-details] [data-provenance]')).toBeHidden();
  await expect(await deviceDetails(page)).toContainText('nmos_clean');
});

test('closed, the QA summary marks an error as an error, counts each severity, and a phone shows the count whole', async ({
  page,
}) => {
  // The gate-voltage column written in millivolts: the data check reports an error, not a
  // warning.
  const lines = readFileSync('e2e/fixtures/demo-coarse.mostab.csv', 'utf8')
    .split('\n')
    .map((l) => {
      if (!/^[\d.]/.test(l)) return l;
      const cells = l.split(',');
      cells[3] = String(Number(cells[3]) * 1000);
      return cells.join(',');
    });
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles({
    name: 'demo-mv.mostab.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(lines.join('\n')),
  });
  await confirmImport(page);
  const qa = page.locator('[data-qa]');
  const toggle = qa.locator('[data-qa-toggle]');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(qa.locator('[data-qa-mark]')).toHaveAttribute('data-qa-mark', 'error');
  await expect(qa.locator('[data-qa-mark]')).toHaveText('✗');
  // Each severity under its own word: the error, the warnings, and the note.
  await expect(qa.locator('[data-qa-count]')).toHaveText('\u00a0— 1 error, 2 warnings, 1 note');
  await expect(toggle).toHaveAttribute(
    'title',
    /1 error, 2 warnings, 1 note \(10 findings across lengths\)/,
  );
  await expect(toggle).toHaveAccessibleName(/1 error/);

  // Opened, the most severe first, each with its own mark: never a severity by colour alone.
  await toggle.click();
  const marks = await qa
    .locator('.qalist > .w[data-rule]')
    .evaluateAll((ws) => ws.map((w) => [w.classList[1], w.querySelector('.g')?.textContent]));
  expect(marks).toEqual([
    ['error', '✗'],
    ['warning', '!'],
    ['warning', '!'],
    ['info', 'i'],
  ]);
  // The marks share one column: each centred at the same place, whatever its glyph.
  const centres = await qa.locator('.qalist > .w[data-rule] > .g').evaluateAll((gs) =>
    gs.map((g) => {
      const r = document.createRange();
      r.selectNodeContents(g.querySelector('.ic') ?? g);
      const b = r.getBoundingClientRect();
      return b.x + b.width / 2;
    }),
  );
  for (const c of centres) expect(Math.abs(c - centres[0])).toBeLessThan(1);
  await toggle.click();

  // On a phone the line stays one line, and the count is shown whole; its detail is in the list.
  await page.setViewportSize({ width: 400, height: 800 });
  const count = qa.locator('[data-qa-count]');
  await expect(count).toHaveText('\u00a0— 1 error, 2 warnings, 1 note');
  expect((await qa.locator('.qarow').boundingBox())!.height).toBeLessThanOrEqual(30);
  const c = (await count.boundingBox())!;
  expect(c.x + c.width).toBeLessThanOrEqual(401);
  expect(await count.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

  // Opened on a phone, a finding that wraps continues under its text, never under the marks.
  await toggle.click();
  const hang = await qa.locator('.qalist > .w[data-rule]').evaluateAll((ws) =>
    ws.map((w) => {
      const g = w.querySelector('.g')!;
      const r = document.createRange();
      r.setStartAfter(g);
      r.setEndAfter(w.lastChild!);
      const rects = [...r.getClientRects()].filter((x) => x.width > 0);
      return {
        lines: new Set(rects.map((x) => Math.round(x.y))).size,
        clear: Math.min(...rects.map((x) => x.x)) >= g.getBoundingClientRect().right - 0.5,
      };
    }),
  );
  expect(hang.some((h) => h.lines > 1)).toBe(true);
  for (const h of hang) expect(h.clear).toBe(true);
});
