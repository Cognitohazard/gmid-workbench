import { readdirSync, readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { N, requirement, stage, table } from './circuit';
import { loadDemo, open, addSheet, openList, says } from './helpers';

// The verdict words live in one place, the core's VERDICT_WORDS. A file of the app that spells one
// as text it shows would be a second place, free to drift from the first. A literal that IS the
// word (`'compliant'`, a verdict's own value) and a key (`compliant:`) are code, not text.
test('verdict words: no file of the app writes a verdict word of its own', () => {
  const WORDS =
    /(?<![\w.$-])(non-compliant|compliant|undetermined|no operating point|not calculated)(?![\w-])/g;
  const strip = (s: string) =>
    s
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  const found: string[] = [];
  for (const f of readdirSync('src')) {
    if (!/\.(ts|svelte)$/.test(f) || f.endsWith('.test.ts')) continue;
    strip(readFileSync(`src/${f}`, 'utf8'))
      .split('\n')
      .forEach((line, i) => {
        for (const m of line.matchAll(WORDS)) {
          const before = line[m.index - 1];
          const after = line[m.index + m[0].length];
          if ((before === "'" && after === "'") || after === ':') continue;
          // "has not calculated" is a verb, not the state.
          if (m[0] === 'not calculated' && /has $/.test(line.slice(0, m.index))) continue;
          found.push(`${f}:${i + 1}: ${line.trim()}`);
        }
      });
  }
  expect(found).toEqual([]);
});

// Five verdicts, and a value that was not calculated: six looks a reader tells apart at a glance,
// without colour too — so each differs from every other by its glyph and by its border or fill.
// No one sheet gives them all, so this renders a made-up result of each kind from the app's own looks.
test('verdict looks: each verdict reads apart from the others without colour', async ({ page }) => {
  await page.goto('/');
  const looks = await page.evaluate(async () => {
    const m = await import('/src/verdict.ts');
    const kinds = [
      'compliant',
      'borderline',
      'non-compliant',
      'no-operating-point',
      'undetermined',
      null,
    ] as const;
    return kinds.map((v) => {
      const look = m.lookOf(v);
      const el = document.createElement('span');
      el.className = look.cls;
      el.textContent = `${look.glyph} x`;
      document.body.append(el);
      const cs = getComputedStyle(el);
      const shape = [
        look.glyph,
        cs.borderTopStyle,
        cs.borderTopWidth,
        cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? 'no fill' : 'fill',
        cs.fontStyle,
      ].join(' ');
      el.remove();
      return { v, shape, glyph: look.glyph };
    });
  });
  const shapes = looks.map((l) => l.shape);
  expect(new Set(shapes).size).toBe(shapes.length);
  expect(new Set(looks.map((l) => l.glyph)).size).toBe(looks.length);
  // The not-calculated look is an em dash, never a bare minus a reader takes for a number.
  expect(looks[5].glyph).toBe('—');
});

// A name in a reason that names a row the panel draws is a link to that row.
test('verdict reason: a name that names a row on the panel brings that row into view', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page, 'Single NMOS gm/ID sizing');
  const sp = page.locator('.grid .panel').last();
  // At its defaults the sheet is non-compliant: headroom fails, and the reason names it.
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  await sp.locator('[data-verdict-sentence] [data-ref="requirement::headroom"]').first().click();
  await expect(requirement(sp, 'headroom')).toHaveClass(/sflash/);
});

/** A table that has low drain voltages too. */
const FROM_ZERO = 'demo';

test('verdict reason: a transistor past the end of its table is named, and its name opens its row', async ({
  page,
}) => {
  const { panel, row } = await open(page, stage('Drain at twice a typed voltage', 3), [table(N)]);
  await expect(panel.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  const reason = panel.locator('[data-verdict-sentence]');
  await expect(reason).toContainText('M1');
  await reason.locator('[data-ref="transistor::M1"]').first().click();
  await expect(row('transistors.0')).toHaveClass(/sflash/);
});

// A requirement that fails inside a block decides a non-compliant verdict, and the verdict line
// does not name it: the badge's reason is the first line of its own text, linked to the row.
test('verdict reason: a requirement that fails inside a block is named under the badge', async ({
  page,
}) => {
  const { panel, row } = await open(
    page,
    {
      ...{ formatVersion: 3, title: 'A block in triode' },
      ports: ['in'],
      imposed: { in: 'find', out: 0.2 },
      blocks: [{ name: 'X1', ref: 'stage', ports: { in: 'in', out: 'out' } }],
      sheets: [{ name: 'stage', sheet: stage('Stage', 0.2) }],
    },
    [table(FROM_ZERO)],
  );
  await expect(panel.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    'non-compliant',
  );
  const reason = panel.locator('[data-verdict-sentence]');
  await expect(reason).toContainText('X1');
  await reason.getByRole('button', { name: 'X1' }).first().click();
  await expect(row('blocks.0')).toHaveClass(/sflash/);
});

test('a transistor whose sheet states no region: the verdict says that saturation is the default', async ({
  page,
}) => {
  const { panel } = await open(page, stage('A transistor in triode', 0.2), [table(FROM_ZERO)]);
  await expect(panel.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    'non-compliant',
  );
  const why = panel.locator('[data-why]');
  await why.locator('summary').click();
  await expect(why).toContainText(
    'The sheet states no region for transistor M1, so the tool requires saturation.',
  );
  await expect(why).toContainText('Set region of transistor M1 to triode or none');
});

// The check of an ideal current source has no row, so the line under the badge says what it is about.
test('a current source below 0 V: the verdict says so, and its reason names the transistors', async ({
  page,
}) => {
  const diode = (name: string, d: string, s: string) => {
    return { name, type: 'n', d, g: d, s, b: 'gnd', L: 5e-7, gm_id: 8 };
  };
  const stack = {
    formatVersion: 3,
    title: 'Two diodes in series',
    ports: ['vdd'],
    imposed: { vdd: 1.8 },
    transistors: [diode('M1', 'g1', 'gnd'), diode('M2', 'g2', 'g1')],
    elements: [{ name: 'iref', kind: 'I', between: ['vdd', 'g2'], value: 2e-5 }],
  };
  const { panel, line, type } = await open(page, stack, [table(N)]);
  const badge = panel.locator('[data-feasibility]');
  await expect(badge).toHaveAttribute('data-verdict', 'compliant');
  // A source with enough voltage is not told.
  await expect(panel).not.toContainText('across');

  await type('V(vdd)', '1');
  await expect(badge).toHaveAttribute('data-verdict', 'no-operating-point');
  await says(
    line,
    /^at tt: No operating point \| voltage across iref: ✗ −\d+ mV \| lowest it can take: 0 V \| raise: gm\/ID of M1 or gm\/ID of M2/,
  );
  await line.getByRole('button', { name: /^why: / }).click();
  await expect(openList(page)).toContainText(/VGS of M1[^V]*\d+(\.\d+)?\smV/);
});

test('a node voltage that only the regions rule out: the verdict names the transistor, and the list its voltages', async ({
  page,
}) => {
  const { panel, line, row } = await open(
    page,
    {
      ...{ formatVersion: 3, title: 'A transistor under a small current' },
      ports: ['vdd', 'in'],
      imposed: { vdd: 1.8, in: 0.8 },
      transistors: [
        { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7, W: 1e-5 },
      ],
      elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: 1e-5 }],
    },
    [table(N)],
  );
  await expect(panel.locator('[data-feasibility]')).toHaveAttribute(
    'data-verdict',
    'non-compliant',
  );
  const out = 'M1 is out of saturation at every V(out) that meets KCL at node out';
  await says(line, `at tt: Non-compliant | ${out} | why`);
  await line.getByRole('button', { name: /^why: / }).click();
  const list = openList(page);
  await expect(list).toContainText(`${out}.`);
  await expect(list).toContainText(/for example at V\(out\)[^V]*\d+(\.\d+)?\s[mµ]?V/);
  await expect(list).toContainText(/VDSAT of M1\s*\d+(\.\d+)?\smV/);
  await page.keyboard.press('Escape');
  await line.locator('[data-ref="transistor::M1"]').first().click();
  await expect(row('transistors.0')).toHaveClass(/sflash/);
});
