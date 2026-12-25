import { readdirSync, readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { N, table } from './circuit';
import { DRAIN_BY_EQUATION, loadDemo, loadSheetFile, open, pickSheet, addSheet } from './helpers';

// The verdict words live in one place, the core's VERDICT_WORDS. A file of the app that spells one
// as text it shows would be a second place, free to drift from the first. A literal that IS the
// word (`'feasible'`, a verdict's own value) and a key (`feasible:`) are code, not text.
test('verdict words: no file of the app writes a verdict word of its own', () => {
  const WORDS =
    /(?<![\w.$-])(feasible|infeasible|non-compliant|compliant|undetermined|no operating point|not calculated)(?![\w-])/g;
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

// Four verdicts, and a value that was not calculated: five looks a reader tells apart at a glance,
// without colour too — so each differs from every other by its glyph and by its border or fill.
// No one sheet gives them all, so this renders a made-up result of each kind from the app's own looks.
test('verdict looks: each verdict reads apart from the others without colour', async ({ page }) => {
  await page.goto('/');
  const looks = await page.evaluate(async () => {
    const m = await import('/src/verdict.ts');
    const kinds = ['feasible', 'non-compliant', 'infeasible', 'undetermined', null] as const;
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
  expect(looks[4].glyph).toBe('—');
  // A sized-design verdict shares the look of the design verdict beside it.
  const held = await page.evaluate(async () => {
    const m = await import('/src/verdict.ts');
    return [
      m.LOOK.compliant.cls === m.LOOK.feasible.cls,
      m.LOOK['no-operating-point'].cls === m.LOOK.infeasible.cls,
    ];
  });
  expect(held).toEqual([true, true]);
});

// A name in a reason that names a row the panel draws is a link to that row.
test('verdict reason: a name that names a row on the panel brings that row into view', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Single NMOS gm/ID sizing');
  // At its defaults the sheet is non-compliant: headroom fails, and the reason names it.
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  const link = sp.locator('[data-verdict-reason] [data-ref="requirement::headroom"]').first();
  await expect(link).toBeVisible();
  await link.click();
  await expect(sp.locator('[data-item="requirement::headroom"]')).toHaveClass(/sflash/);
});

// One place for each fact: an item that failed inside a block is told in full in that block's
// card. Under the sheet's badge only the verdict line names it, and the name links to the card.
test('verdict reason: a failed item of a block is told in its card, and the badge links to it', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await loadSheetFile(page, DRAIN_BY_EQUATION);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, DRAIN_BY_EQUATION.title);
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'undetermined');
  // The verdict line names the item once.
  await expect(sp.locator('[data-verdict-reason] .slead .sl')).toHaveCount(1);
  const card = sp.locator('.suse[data-block="in"]');
  // The card holds the item's own lines, with what was asked and what the table holds.
  await expect(card.locator('[data-block-reason]')).toContainText('1.5\u00a0V');
  await expect(sp.locator('[data-verdict-reason]')).not.toContainText('1.5\u00a0V');
  await sp.locator('[data-verdict-reason] [data-ref="block:in"]').first().click();
  await expect(card).toHaveClass(/sflash/);
});

// A requirement that fails inside a block decides a non-compliant verdict, and the verdict line
// does not name it: the badge's reason is the first line of its own text, linked to the card.
test('verdict reason: a requirement that fails inside a block is named under the badge', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, 'Gain-boosted cascode OTA');
  const vdd = sp.locator('.svar[data-param="VDD"] .num');
  await vdd.fill('1.0');
  await vdd.blur();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant', {
    timeout: 30_000,
  });
  const reason = sp.locator('[data-verdict-reason]');
  await expect(reason).toContainText('cbn');
  const link = reason.locator('[data-ref="block:cbn"]').first();
  await link.click();
  await expect(sp.locator('.suse[data-block="cbn"]')).toHaveClass(/sflash/);
});

test('a device whose sheet states no region: the verdict says that saturation is the default', async ({
  page,
}) => {
  const params = [
    { name: 'L', value: 5e-7, unit: 'm' },
    { name: 'I_bias', value: 1e-5, unit: 'A' },
    { name: 'V_out', value: 0.1, unit: 'V', class: 'independent' },
  ];
  const givens = { L: 'L', id: 'I_bias', gm_id: '10', vds: 'V_out' };
  const nodes = { d: 'out', g: 'in', s: 'gnd', b: 'gnd' };
  const circuit = {
    polarity: 'n',
    formatVersion: 2,
    params,
    levels: { out: 'V_out' },
    ports: ['in'],
    equations: [],
    checks: [],
  };
  const own = { ...circuit, title: 'Own device in triode', givens, nodes };
  const inBlock = {
    ...circuit,
    title: 'Block device in triode',
    blocks: [
      {
        name: 'in1',
        params: { L: 'L', I_bias: 'I_bias', V_out: 'V_out' },
        nodes,
        doc: { title: 'device', polarity: 'n', params, givens, equations: [], checks: [] },
      },
    ],
  };
  await page.goto('/');
  await loadDemo(page);
  await page.locator('.load input[type=file]').setInputFiles(
    [own, inBlock].map((d) => ({
      name: `${d.title}.json`,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(d)),
    })),
  );
  await addSheet(page);
  const sheet = page.locator('.sheet').first();
  for (const [title, part] of [
    [inBlock.title, 'transistor in1'],
    [own.title, 'the device of this sheet'],
  ]) {
    await pickSheet(page, title);
    await expect(sheet.locator('[data-feasibility]')).toHaveAttribute(
      'data-verdict',
      'non-compliant',
    );
    const why = sheet.locator('[data-why]');
    await why.locator('summary').click();
    await expect(why).toContainText(
      `The sheet states no region for ${part}, so the tool requires saturation.`,
    );
    await expect(why).toContainText(`Set region of ${part} to triode or none`);
  }
  // The check of the sheet's own device has a row, and its note says the same.
  await sheet.locator('[data-note-toggle="region"]').click();
  await expect(sheet.locator('[data-note="region"]')).toContainText('The sheet states no region');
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
  await expect(badge).toHaveAttribute('data-verdict', 'feasible');
  // A source with enough voltage is not told.
  await expect(panel).not.toContainText('across');

  await type('V(vdd)', '1');
  await expect(badge).toHaveAttribute('data-verdict', 'infeasible');
  await expect(line).toHaveText(
    /^Infeasible\sat\stt:\sThe\ssource\siref\swould\sneed\sless\sthan\s0\sV\sacross\sit\.\s+why$/,
    { useInnerText: true },
  );
  await panel.locator('[data-verdict-reason] summary').first().click();
  const reason = panel.locator('[data-verdict-reason]');
  await expect(reason).toContainText(/M1\sneeds\sa\sV_GS\sof/);
  await expect(reason).toContainText(/Raise\sthe\s.*\sof\sM1\sor\sthe\s.*\sof\sM2/);
});
