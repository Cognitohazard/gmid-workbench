import { addressOf, sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { example } from '../../src/sheet/file/file.fixtures';
import { ldoPair, otaNetlist } from '../../src/sheet/file/fromnetlist.fixtures';
import { designOf, fileOf, LIBRARY } from '../../src/sheet/library.fixtures';
import { htmlPlain } from './labels';
import { idOf, type FieldView, type Item } from './filefields';
import { itemLine, passedHtml } from './fileitems';
import { linesOf, shown, switches, triodeTable, withSpaces } from './filevalues.fixtures';
import { countedOf, fileRows, lineValue, type FileRows, type Opened } from './filerows';
import { made, pairOf } from './pairs.fixtures';
import { setByOptions } from './setbyoptions';

type FileSheet = sheetFile.FileSheet;
type Pair = sheetFile.Pair;

/** A sheet with its design. One with numbers in it gets a design that holds them. */
const paired = (sheet: FileSheet | Pair): Pair => ('design' in sheet ? sheet : pairOf(sheet));

/** The rows of a sheet. `last` is the place that was changed last. */
const rowsOf = (
  sheet: FileSheet | Pair,
  opened?: Opened,
  last?: sheetFile.StatementPlace,
): FileRows => fileRows(countedOf(paired(sheet), last), opened);

/** The sheet after some texts are typed, each at its path. */
const typed = (sheet: FileSheet | Pair, ...texts: [sheetFile.EntryPath, string][]): Pair =>
  texts.reduce((now, [path, text]) => made(sheetFile.typeValue(now, path, text)), paired(sheet));

const inField = ({ text, unit }: FieldView): string => (text ? `${text} ${unit}`.trim() : 'empty');
const inWords = ({ quantityHtml, nameHtml }: Item): string =>
  htmlPlain(quantityHtml ? `${quantityHtml} of ${nameHtml}` : nameHtml);
/** Each transistor in one line: its length, its width where it is tied, and what sets it. */
const transistors = ({ groups }: FileRows): string[] =>
  groups.flatMap(({ kind, rows }) => [
    ...(kind ? [`${kind}:`] : []),
    ...rows.map(({ name, length, width, setBy }) =>
      [
        name,
        typeof length === 'string' ? `as ${length}` : inField(length),
        ...(width ? [`W is ${width.factor?.text ?? 1} x ${width.of}`] : []),
        ...setBy.map(({ quantity, field }) => `${quantity} ${inField(field)}`),
      ].join(', '),
    ),
  ]);

const ldo = ldoPair();
const GM_ID = [0, 2, 4, 8, 10].map((i): [sheetFile.EntryPath, string] => [
  ['transistors', i, 'gm_id'],
  '12',
]);
const R1 = ['elements', 0, 'value'];
const R2 = ['elements', 1, 'value'];
/** The LDO with everything typed. */
const complete = typed(ldo, ...GM_ID, [R1, '120k'], [R2, '180k']);

/** The complete LDO after some lines are typed. A line with `>=`, `<=` or `==` is a requirement. */
const lined = (...texts: string[]): Pair =>
  texts.reduce((now, line) => {
    const type = /[<>=]=/.test(line) ? sheetFile.typeRequirement : sheetFile.typeEquation;
    return made(type(now, line));
  }, complete);

describe('an LDO from its netlist', () => {
  const rows = rowsOf(ldo);

  it('has a row for each transistor, and the tied ones stand together', () => {
    expect(transistors(rows)).toEqual([
      'current mirror:',
      'M0, 1 µ m, gm_id empty',
      'M9, as M0, W is 4 x M0',
      'matched pair:',
      'M1, 500 n m, gm_id empty',
      'M2, as M1, W is 1 x M1',
      'current mirrors, matched:',
      'M3, 500 n m, gm_id empty',
      'M4, as M3, W is 1 x M3',
      'M5, as M3, W is 2 x M3',
      'M6, as M4, W is 2 x M4',
      'current mirror:',
      'M7, 500 n m, gm_id empty',
      'M8, as M7, W is 1 x M7',
      'MP, 150 n m, gm_id empty',
    ]);
    expect(rows.groups[1].rows[0].circuit).toBe(
      'n-channel, drain net2, gate VFB, source net1, body GND',
    );
  });

  it('has what stands outside the circuit, by its use', () => {
    expect(rows.outside.map((r) => [r.word, r.part, r.between, inField(r.field)])).toEqual([
      ['supply', undefined, 'VIN to GND', '1.8 V'],
      ['reference', undefined, 'VREF to GND', '900 m V'],
      ['bias current', 'Ibias', 'VIN to IB', '5 µ A'],
      ['load current', 'Iload', 'VOUT to GND', '10 m A'],
      ['output capacitor', 'C1', 'VOUT to net1_tb', '4.7 µ F'],
      ['ESR', 'R1_tb', 'net1_tb to GND', '20 m Ω'],
    ]);
    expect(rows.outside.every((r) => r.rangePath && !r.range)).toBe(true);
  });

  it('has the nodes of the circuit, and none that only the test bench has', () => {
    expect(rows.nodes.map(({ name }) => name)).toEqual([
      'VIN',
      'VREF',
      'VOUT',
      'IB',
      'net1',
      'net2',
      'VFB',
      'net3',
      'VG',
      'net4',
    ]);
    expect(rows.nodes[0].outside).toBe(rows.outside[0]);
    expect(rows.nodes[2]).toEqual({ name: 'VOUT', path: ['required', 'V(VOUT)'] });
  });

  it('says what is left to set, each with the id of its field', () => {
    expect(rows.left.map(inWords)).toEqual([
      ...['M0', 'M1', 'M3', 'M7', 'MP'].map((name) => `gm/ID of ${name}`),
      ...['R1', 'R2'],
    ]);
    expect(rows.left[1].to).toBe(rows.groups[1].rows[0].setBy[0].field.id);
    expect(rows.left[6].to).toBe(rows.components[1].field!.id);
    expect(rows.toCorrect).toEqual([]);
    expect(rowsOf(complete).left).toEqual([]);
  });

  it('has the next field that is left to set, also after one that is typed', () => {
    const [m0, m1, m3] = rows.left.map(({ to }) => to);
    expect([rows.nextLeft(m0), rows.nextLeft(rows.left[6].to)]).toEqual([m1, m0]);
    const now = rowsOf(typed(ldo, [['transistors', 2, 'gm_id'], '12']));
    expect(now.nextLeft(m1)).toBe(m3);
    expect(rowsOf(complete).nextLeft(m1)).toBeUndefined();
  });

  it('keeps a pair together while its length is empty or an expression', () => {
    for (const text of ['', 'M3.L']) {
      const file = typed(complete, [['transistors', 2, 'L'], text]);
      const after = rowsOf(file);
      expect(transistors(after)[5]).toBe('M2, as M1, W is 1 x M1');
      expect(after.left.map(inWords)).toEqual(text ? [] : ['L of M1']);
    }
  });

  it('names what is left to set in the order of the rows', () => {
    const renamed = made(sheetFile.rename(ldo, 'part', 'M1', 'Z1'));
    expect(rowsOf(renamed).left.map(inWords).slice(0, 3)).toEqual([
      ...['gm/ID of M0', 'gm/ID of Z1', 'gm/ID of M3'],
    ]);
  });

  it('shows the quantity that is picked for a transistor in place of the missing one', () => {
    const picked = rowsOf(ldo, { quantities: new Map([['M1', 'W']]) });
    expect(transistors(picked)[4]).toBe('M1, 500 n m, W empty');
    expect(inWords(picked.left[1])).toBe('W of M1');
    expect(picked.left[1].to).toBe('transistors.2.W');
  });

  it('opens the fields of a range and of a node voltage', () => {
    const places = new Set(['elements.3.value.operatingRange', 'required.V(VOUT)']);
    const { outside, nodes } = rowsOf(ldo, { places });
    const { min, max } = outside[3].range!;
    expect([min.state, max.state, min.unit]).toEqual(['empty', 'empty', 'A']);
    expect(nodes[2].field).toMatchObject({ state: 'empty', labelHtml: 'V(VOUT)', unit: 'V' });
    const ranged = rowsOf(typed(ldo, [min.path, '100u'])).outside[3].range!;
    expect([inField(ranged.min), inField(ranged.max)]).toEqual(['100 µ A', 'empty']);
  });

  it('shows the name of an outside part only where an equation reads it', () => {
    const pole = made(sheetFile.typeEquation(complete, 'p = 1/(2*pi*R1*C1)'));
    expect(rowsOf(pole).outside.map((r) => r.nameHtml)).toEqual([
      ...[undefined, undefined, undefined, undefined],
      ...['C1', undefined],
    ]);
  });
});

describe('a statement that is one too many', () => {
  const VOUT = { sheet: '', list: 'required', name: 'V(VOUT)' } as const;
  const over = typed(complete, [['required', 'V(VOUT)'], '1.5']);
  const rows = rowsOf(over, {}, VOUT);

  it('has its message at the field that was typed last', () => {
    expect(rows.toCorrect.map(inWords)).toEqual(['V(VOUT)']);
    expect(rows.nodes[2].field!.id).toBe(rows.toCorrect[0].to);
    expect(rows.messages.get(rows.toCorrect[0].to)!.html).toBe('KCL already gives V(VOUT).');
  });

  it('goes with its button', () => {
    const [{ html, change }] = rows.messages.get(rows.toCorrect[0].to)!.fixes;
    expect(html).toBe('clear');
    expect(change()).toMatchObject({ pair: complete });
  });

  it('names the node whose balance gives a current', () => {
    const id = typed(complete, [['transistors', 0, 'id'], '5u']);
    const { messages } = rowsOf(id, {}, { sheet: '', list: 'transistors', name: 'M0', key: 'id' });
    expect(htmlPlain(messages.get('transistors.0.id')!.html)).toBe(
      'KCL at node IB already gives ID of M0.',
    );
  });
});

it('keeps the field of a gm/ID that has a range and no number', () => {
  const M0 = ['transistors', 0, 'gm_id'];
  const ranged = typed(complete, [[...M0, 'range', 'min'], '6'], [[...M0, 'range', 'max'], '18']);
  const cleared = typed(ranged, [M0, '']);
  const { left, groups } = rowsOf(cleared);
  expect(left.map((item) => [inWords(item), item.to])).toEqual([
    ['gm/ID of M0', 'transistors.0.gm_id'],
  ]);
  const [{ quantity, field }] = groups[0].rows[0].setBy;
  expect([quantity, field.state, field.isLeft]).toEqual(['gm_id', 'empty', true]);
  expect(typed(cleared, [M0, '12'])).toEqual(ranged);
});

it('gives the reason for each quantity that the sheet has already', () => {
  const row = rowsOf(ldo).groups[0].rows[0];
  const options = setByOptions(ldo, row, 'gm_id', ['gm_id', 'vstar', 'ft', 'gm', 'W', 'id']);
  expect(options.map(({ quantity }) => quantity)).toEqual([
    'gm_id',
    'vstar',
    'ft',
    'gm',
    'W',
    'id',
  ]);
  expect(options.flatMap(({ givenHtml }) => (givenHtml ? [htmlPlain(givenHtml)] : []))).toEqual([
    'KCL at node IB already gives ID.',
  ]);
});

describe('a five-transistor OTA with its bias block', () => {
  const ota = pairOf(example('five-transistor-ota'));
  const rows = rowsOf(ota);

  it('shows the values of the block, the requirements and the equations', () => {
    // The length of the bias transistor is that of `tail`, so its field stands there.
    expect(
      rows.blocks.map(({ name, ports, fields }) => [name, ports, fields.map(inField)]),
    ).toEqual([['bias', 'vdd to vdd, vb to vbn', ['20 µ A', '10 S/A']]]);
    expect(
      rows.requirements.map((r) => [r.nameHtml, r.op, inField(r.field), r.kind?.isCritical]),
    ).toEqual([
      ['gain', '≥', '23.52 dB', true],
      ['GBW', '≥', '8 M Hz', true],
      ['phase margin', '≥', '60 °', true],
      ['slew rate', '≥', '5 V/µs', true],
      ['noise', '≤', '30 nV/√Hz', false],
      ['offset', '≤', '10 m V', true],
      ['headroom', '≥', '50 m V', false],
    ]);
    expect(rows.equations.map(({ name }) => name).slice(0, 3)).toEqual(['gm_pair', 'Rout', 'Av']);
    expect(rows.values).toEqual([]);
  });

  it('names a value of a transistor in the block by its quantity', () => {
    const file = fileOf('mirrors-bias/matched-mirror-bank.json');
    const [{ fields }] = rowsOf(pairOf(file)).blocks;
    const names = fields.map((f) => String(f.path[3]));
    expect(names).toContain('ref.gm_id');
    expect(htmlPlain(passedHtml('ref.gm_id'))).toBe('gm/ID of ref');
    expect(htmlPlain(passedHtml('ref.L'))).toBe('L of ref');
    expect(htmlPlain(passedHtml('I_ref'))).toBe('Iref');
    expect(fields.map((f) => htmlPlain(f.labelHtml))).toContain('gm/ID of unit.ref');
    // The line under the title names it in the same way while it is empty.
    const left = rowsOf({ sheet: file, design: {} as never }).left;
    expect(left.map((item) => htmlPlain(inWords(item)))).toContain('gm/ID of unit.ref');
  });

  it('keeps a number and an expression in a sentence as they are', () => {
    const texts = ['0.44 V', '1.5e-5', '0.5*in.gm', 'in.gm/in.id'];
    expect(texts.map((text) => rows.wordsFor(text))).toEqual(texts.map(() => undefined));
  });

  it('names a value and a voltage as their rows do', () => {
    const named = ['gm_id_in', 'in.gm_id', 'V(tail)'].map((name) => rows.itemFor(name));
    expect(named.map((item) => [inWords(item), item.to])).toEqual([
      ['gm/ID of in', 'transistors.1.gm_id'],
      ['gm/ID of in', 'transistors.1.gm_id'],
      ['V(tail)', 'node.tail'],
    ]);
    // Nothing is typed for its gm, so no field has it.
    const { to, ...gm } = rows.itemFor('in.gm');
    expect([htmlPlain(inWords({ ...gm, to })), to]).toEqual(['gm of in', '']);
  });

  it('lists a value that only equations read', () => {
    const more = made(sheetFile.typeEquation(ota, 'n = 3'));
    expect(rowsOf(more).values.map((v) => [v.labelHtml, v.text])).toEqual([['n', '3']]);
  });
});

describe('the lines of the requirements and the equations', () => {
  const equations = (rows: FileRows): string[] => rows.equations.map((r) => r.line.trim());

  it('has an empty line for each name that nothing defines, which counts as left to set', () => {
    const rows = rowsOf(lined('T0 >= 45 dB', 'err <= 15 mV', 'T0 = beta*A_ea', 'beta = R2/R1'));
    expect(equations(rows)).toEqual(['T0 = beta*A_ea', 'beta = R2/R1', 'A_ea =', 'err =']);
    expect(rows.left.map((item) => [inWords(item), item.to])).toEqual([
      ['Aea', 'equations.A_ea'],
      ['err', 'equations.err'],
    ]);
    // Enter in the last field goes on to them.
    expect(rows.nextLeft(idOf(R2))).toBe('equations.A_ea');
    // T0 waits for what its equation reads, and err for an equation.
    const [T0, err] = rows.requirements;
    expect([T0.waitsFor, err.waitsFor]).toEqual([['A_ea'], ['err']]);
    expect(lineValue(err.of, err.waitsFor, undefined)).toEqual({ waitsFor: ['its equation'] });
  });

  it('has the text of each requirement, and the row that gives its result', () => {
    const file = lined(
      'Rout = MP.ro',
      'Rout >= 1 kohm',
      'M9.headroom >= 100 mV',
      'MP.gm >= 2*M1.gm',
    );
    expect(rowsOf(file).requirements.map((r) => [r.of, r.line, r.givenBy])).toEqual([
      ['Rout', 'Rout >= 1 kohm', 'equations.0'],
      ['MP.gm', 'MP.gm >= 2*M1.gm', undefined],
      ['headroom', 'headroom >= 50 mV', undefined],
      ['M9.headroom', 'M9.headroom >= 100 mV', undefined],
    ]);
  });

  describe('with an exact limit', () => {
    const checks = ['checks', 0];
    const at = [...checks, 'tolPct'];
    const rowOf = (pair: FileSheet | Pair) => {
      const { op, line, sign, tolerance } = rowsOf(pair).requirements[0];
      const { field, hint, isStated } = tolerance ?? {};
      return { op, line, sign: sign?.op, ...{ typed: field?.text, hint, isStated } };
    };
    const exact = lined('Rout = MP.ro', 'Rout == 1 kohm');

    it('has a field for the tolerance, with the one that counts in grey', () => {
      const none = { op: '=', line: 'Rout = 1 kohm', sign: '==' };
      const HINT = '0.1\u00a0%';
      expect(rowOf(exact)).toEqual({ ...none, typed: '', hint: HINT, isStated: false });
      const within = typed(exact, [at, '1']);
      const line = 'Rout = 1 kohm ± 1 %';
      expect(rowOf(within)).toEqual({ ...none, line, typed: '1 %', hint: HINT, isStated: true });
      expect(rowOf(typed(within, [at, '']))).toEqual(rowOf(exact));
      expect(rowOf(lined('Rout = MP.ro', 'Rout == 1 kohm ± 1 %'))).toEqual(rowOf(within));
      // The tolerance of the sheet counts while the design states none.
      const ofSheet = { ...exact, sheet: sheetFile.withEntry(exact.sheet, at, 2) };
      expect(rowOf(ofSheet)).toEqual({ ...none, typed: '', hint: '2\u00a0%', isStated: true });
    });

    const listOf = (pair: FileSheet | Pair): string[] | undefined => {
      const list = rowsOf(pair).requirements[0].tolerance?.list;
      return list && linesOf(list);
    };
    const PASSES = 'A result between these two passes.';

    it('says which results pass, with the tolerance that counts', () => {
      const head = 'tolerance | of Rout';
      expect(listOf(exact)).toEqual([
        ...[`${head} | ± 0.1 %`, 'lowest | 999 Ω', 'highest | 1.001 kΩ', PASSES],
      ]);
      const ends = (pct: string) => listOf(typed(exact, [at, pct]))?.slice(0, 3);
      expect(ends('2')).toEqual([`${head} | ± 2 %`, 'lowest | 980 Ω', 'highest | 1.02 kΩ']);
      // Neither of them reads as the limit.
      expect(ends('0.01')?.slice(1)).toEqual(['lowest | 999.9 Ω', 'highest | 1.0001 kΩ']);
      const ofSheet = { ...exact, sheet: sheetFile.withEntry(exact.sheet, at, 2) };
      expect(listOf(ofSheet)?.[0]).toBe(`${head} | ± 2 %`);
    });

    it('gives the results that pass in the unit of the limit', () => {
      const gain = lined('Av = M1.gm*M1.ro', 'Av == 40 dB ± 1 %');
      expect(listOf(gain)?.slice(1)).toEqual(['lowest | 39.91 dB', 'highest | 40.09 dB', PASSES]);
      const near = lined('Av = M1.gm*M1.ro', 'Av == 40 dB ± 0.01 %');
      expect(listOf(near)?.slice(1, 3)).toEqual(['lowest | 39.999 dB', 'highest | 40.001 dB']);
      const level = lined('x = V(out) - 1', 'x == -0.5 V ± 10 %');
      expect(listOf(level)?.slice(1, 3)).toEqual(['lowest | −550 mV', 'highest | −450 mV']);
    });

    it('has no numbers for a limit that is an expression', () => {
      expect(listOf(lined('Rout = MP.ro', 'Rout == 2*M1.ro ± 1 %'))).toEqual([
        ...['tolerance | of Rout | ± 1 %', 'A result within 1 % of 2*M1.ro passes.'],
      ]);
    });

    it('has no tolerance around zero, and none with another sign', () => {
      expect(listOf(lined('Rout = MP.ro', 'Rout == 0'))).toBeUndefined();
      const least = made(sheetFile.setSign(typed(exact, [at, '1']), checks, '>='));
      expect(rowOf(least)).toEqual({ op: '≥', line: 'Rout >= 1 kohm', sign: '>=' });
      const headroom = rowsOf(exact).requirements.at(-1)!;
      expect([headroom.of, headroom.sign, headroom.tolerance]).toEqual([
        ...['headroom', undefined, undefined],
      ]);
    });

    it('has the limit with its unit for a button', () => {
      const [of] = rowsOf(lined('T0 == 45 dB', 'T0 = beta*A_ea')).requirements;
      expect(of.sign).toEqual({ op: '==', limit: '45\u00a0dB' });
      expect(rowsOf(lined('MP.gm == 2*M1.gm')).requirements[0].sign!.limit).toBe('2*M1.gm');
    });

    it('has a message at a tolerance that is no percentage', () => {
      const { sheet, design } = exact;
      const rows = rowsOf({
        sheet,
        design: { ...design, requirements: { Rout_equal: { tolPct: -1 } } },
      });
      expect(rows.toCorrect.map(({ to }) => to)).toEqual([idOf(at)]);
      expect(rows.messages.get(idOf(at))!.html).toContain('It takes a number of 0 or more.');
    });
  });

  it('counts a line with a mistake as to correct, and leaves the others', () => {
    const rows = rowsOf(lined('A = 2*M1_gm', 'B = 2*M1.gm', 'A >= 40'));
    expect(rows.equations.map((r) => r.isWrong)).toEqual([true, false]);
    expect(rows.toCorrect.map((item) => [inWords(item), item.to])).toEqual([['A', 'equations.0']]);
    expect(rows.left).toEqual([]);
    expect(rows.requirements[0].waitsFor).toEqual(['A']);
  });

  it('leaves the equation of a field in that field', () => {
    const file = typed(lined('Rout = MP.ro'), [R1, '2*Rout'], [['transistors', 2, 'L'], '2*L_x']);
    expect(sheetFile.at(file.sheet, R1)).toBe('2*Rout');
    expect(equations(rowsOf(file))).toEqual(['L_x =', 'Rout = MP.ro']);
  });

  it('counts equations that read each other once, at the first one', () => {
    const rows = rowsOf(lined('a1 = b1 + 1', 'b1 = 2*a1', 'c1 = 3*b1'));
    expect(rows.equations.map((r) => r.isWrong)).toEqual([true, true, false]);
    expect(rows.toCorrect.map((item) => [inWords(item), item.to])).toEqual([['a1', 'equations.0']]);
    expect(rows.equations[2].waitsFor).toEqual(['b1']);
  });

  it('counts them once where one of them stands in a field', () => {
    const file = typed(lined('x = R1 + 1'), [R1, '2*x']);
    const rows = rowsOf(file);
    expect(rows.toCorrect.map((item) => [inWords(item), item.to])).toEqual([['x', 'equations.0']]);
    // The field is red, and the message stands at the line of x.
    expect(rows.messages.get('elements.0.value')).toEqual({ html: '', fixes: [] });
  });

  it('writes a limit as the designer does, with the unit of its result', () => {
    const limit = (...texts: string[]): string[] => {
      const { field, line } = rowsOf(lined(...texts)).requirements[0];
      return [field.text, field.unit, line!];
    };
    expect(limit('GBW >= 10M')).toEqual(['10 M', '', 'GBW >= 10 M']);
    expect(limit('I_q <= 80u')).toEqual(['80 µ', '', 'I_q <= 80 µ']);
    expect(limit('beta >= 0.05')).toEqual(['0.05', '', 'beta >= 0.05']);
    const equation = 'GBW = M1.gm/(2*pi*C1)';
    expect(limit('GBW >= 10M', equation)).toEqual(['10 M', 'Hz', 'GBW >= 10 MHz']);
    // A ratio is a plain number.
    expect(limit('r >= 1500', 'r = M1.gm/M2.gm')).toEqual(['1500', '', 'r >= 1500']);
  });
});

describe('an expression in a field', () => {
  const VIN = ['imposed', 'VIN'];

  it('has its message at the field, with a button that corrects it', () => {
    const file = typed(complete, [VIN, '2*VOUT']);
    const { messages, toCorrect } = rowsOf(file);
    expect(toCorrect.map((item) => [inWords(item), item.to])).toEqual([['V(VIN)', 'imposed.VIN']]);
    const { html, fixes } = messages.get('imposed.VIN')!;
    expect([html, fixes[0].html]).toEqual(['VOUT is not defined.', 'use V(VOUT)']);
    const corrected = made(fixes[0].change());
    expect(corrected.sheet.imposed!.VIN).toBe('2*V(VOUT)');
    expect(rowsOf(corrected).toCorrect).toEqual([]);
  });

  it('counts by the quantity of its transistor', () => {
    const { messages, toCorrect } = rowsOf(typed(complete, [['transistors', 0, 'gm_id'], '2*']));
    expect(toCorrect.map(inWords)).toEqual(['gm/ID of M0']);
    expect(messages.get(toCorrect[0].to)!.html).toBe('Expected expression after *.');
  });

  it('has its message at the ratio of a width too', () => {
    const M5 = ldo.sheet.transistors!.findIndex((t) => t.name === 'M5');
    const withRatio = (text: string): FileRows =>
      rowsOf(made(sheetFile.typeFactor(lined('Rout = MP.ro'), M5, text)));
    const rows = withRatio('rout');
    const id = idOf(['transistors', M5, 'W']);
    expect(transistors(rows)).toContain('M5, as M3, W is rout x M3');
    expect(rows.toCorrect.map((item) => [inWords(item), item.to])).toEqual([['W of M5', id]]);
    const [{ html, change }] = rows.messages.get(id)!.fixes;
    expect(html).toBe('use Rout');
    expect(transistors(rowsOf(made(change())))).toContain('M5, as M3, W is Rout x M3');
    // A new name has its empty line.
    expect(withRatio('k9').equations.map((r) => r.line.trim())).toContain('k9 =');
  });

  it('opens an empty line for a name that nothing defines', () => {
    const rows = rowsOf(typed(complete, [VIN, 'V_sup']));
    expect(rows.equations.map((r) => r.line)).toEqual(['V_sup = ']);
    expect(rows.toCorrect).toEqual([]);
  });

  it('has the message of a limit on the line of its requirement alone', () => {
    const file = typed(lined('T0 >= 45 dB'), [['checks', 0, 'rhs'], '2*VOUT']);
    const rows = rowsOf(file);
    expect(rows.requirements[0].isWrong).toBe(true);
    expect(rows.toCorrect.map(inWords)).toEqual(['T0']);
    expect(rows.messages.size).toBe(0);
  });
});

describe('an empty field that nothing sets', () => {
  const { feedback: _, required: __, ...open } = example('five-transistor-ota');
  const VINN = ['imposed', 'vinn'];
  const vinnOf = ({ outside }: FileRows): FieldView =>
    outside.find(({ path }) => path[1] === 'vinn')!.field;
  const listOf = (rows: FileRows, field: FieldView): string[] | undefined => {
    const list = rows.offersAt(field);
    return list && [list.headingHtml!, ...list.offers.map((o) => o.nameHtml)].map(htmlPlain);
  };
  const rows = rowsOf(open);

  it('names a voltage and a current that would do the same', () => {
    expect(rows.left.map(inWords)).toEqual(['V(vinn)']);
    expect(vinnOf(rows)).toMatchObject({ state: 'empty', isLeft: true });
    expect(listOf(rows, vinnOf(rows))).toEqual([
      'Nothing sets V(vinn). Type it, or one of these:',
      ...['V(out)', 'ID of in', 'find'],
    ]);
  });

  it('names what gives its value already, and then only find', () => {
    const given = rowsOf({ ...open, required: { 'V(out)': 'V_out_dc' } });
    expect(given.left.map(inWords)).toEqual(['V(vinn)']);
    expect(listOf(given, vinnOf(given))).toEqual(['V(out) sets V(vinn).', 'find']);
  });

  it('names a block whose sheet the file does not have', () => {
    const { params, imposed } = open;
    const file: FileSheet = {
      ...open,
      sheets: undefined,
      params: [...params!, { name: 'V_b', owner: 'choice', unit: 'V' }],
      imposed: { ...imposed, vbn: 'V_b' },
    };
    const rows = rowsOf(file);
    const { field } = rows.outside.find(({ path }) => path[1] === 'vbn')!;
    expect(listOf(rows, field)).toEqual([
      'bias can set V(vbn), but its sheet is not in this file.',
      'find',
    ]);
  });

  it('gives its place to the field where the designer types instead', () => {
    const VOUT = ['required', 'V(VOUT)'];
    const found = typed(complete, [R1, 'find']);
    const turns = [{ from: R1, to: VOUT }];
    expect(rowsOf(found).left.map(inWords)).toEqual(['range of R1']);
    const turned = rowsOf(found, { turns });
    expect(turned.left).toEqual([{ nameHtml: 'V(VOUT)', to: idOf(VOUT) }]);
    expect(turned.nodes[2].field).toMatchObject({ state: 'empty', isLeft: true });
    expect(turned.components[0].field!.range).toBeUndefined();
    expect(rowsOf(typed(found, [VOUT, '1.5']), { turns }).left).toEqual([]);
  });

  it('has no list for a limit, or for a field that only the designer opened', () => {
    const limit = typed(open, [['checks', 0, 'rhs'], '']);
    const { requirements, nodes, offersAt } = rowsOf(limit, {
      places: new Set(['required.V(out)']),
    });
    expect(requirements[0].field).toMatchObject({ state: 'empty', isLeft: true });
    expect(offersAt(requirements[0].field)).toBeUndefined();
    const { field } = nodes.find(({ name }) => name === 'out')!;
    expect(field).toMatchObject({ state: 'empty', isLeft: false });
    expect(offersAt(field!)).toBeUndefined();
  });

  it('says that no result needs a supply that nothing reads', () => {
    const { outside, notes } = rowsOf({
      ...ldo,
      sheet: {
        ...ldo.sheet,
        ports: [...ldo.sheet.ports!, 'VSUB'],
        imposed: { ...ldo.sheet.imposed, VSUB: null },
      },
    });
    expect(outside.map((r) => notes.get(r.field.id)?.says)).toContain('no result needs it');
  });

  it('can leave the value to the tool, and says what sets it', () => {
    const file = typed({ ...open, required: { 'V(out)': 'V_out_dc' } }, [VINN, 'find']);
    const rows = rowsOf(file);
    expect(rows.left).toEqual([]);
    expect(vinnOf(rows)).toMatchObject({ state: 'find', isLeft: false, range: undefined });
    const { by, says } = rows.notes.get(vinnOf(rows).id)!;
    expect(`${inWords(by!)} ${says}`).toBe('V(out) sets it');
  });

  it('counts a value to find that nothing sets as an open choice', () => {
    const toFind = [0, 2].map((i): [sheetFile.EntryPath, string] => [
      ['transistors', i, 'gm_id'],
      'find',
    ]);
    const { left, choices } = rowsOf(typed(complete, ...toFind));
    expect(left).toEqual([]);
    expect([choices.count, ...choices.items.map(inWords)]).toEqual([
      2,
      'gm/ID of M0',
      'gm/ID of M1',
    ]);
    expect(rowsOf(complete).choices).toEqual({ count: 0, items: [] });
  });
});

describe('what stands outside the circuit', () => {
  const IBIAS = [
    'elements',
    ldo.sheet.elements!.findIndex(({ name }) => name === 'Ibias'),
    'value',
  ];
  const rowOf = (file: Pair, path: sheetFile.EntryPath) => {
    const { outside, left, offersAt } = rowsOf(file);
    const row = outside.find((r) => r.field.id === idOf(path))!;
    const list = offersAt(row.field);
    return { row, left, list: list && [list.headingHtml, ...list.offers.map((o) => o.nameHtml)] };
  };

  it('keeps its row in its place when the field is emptied', () => {
    const { outside } = rowsOf(typed(complete, [['imposed', 'VIN'], '']));
    expect(outside.map(({ between }) => between)).toEqual(
      rowsOf(complete).outside.map(({ between }) => between),
    );
  });

  it('can leave a bias current to the tool, between two values', () => {
    const empty = typed(complete, [IBIAS, '']);
    expect(rowOf(empty, IBIAS).list!.at(-1)).toBe('find');
    const { row, left } = rowOf(typed(empty, [IBIAS, 'find']), IBIAS);
    expect(row).toMatchObject({ rangePath: undefined, field: { state: 'find' } });
    expect(left).toEqual([{ nameHtml: 'range of bias current', to: row.field.range!.min.id }]);
  });

  it('has a list without an entry at a bias current that must work over a range', () => {
    const { rangePath } = rowOf(complete, IBIAS).row;
    const ranged = typed(complete, [[...rangePath!, 'max'], '8u'], [IBIAS, '']);
    const { row, list } = rowOf(ranged, IBIAS);
    expect(list).toEqual(['It must work over a range, so type it.']);
    expect(row.range!.max.text).toBe('8 µ');
  });

  it('offers a current at a bias port that has no source', () => {
    const elements = ldo.sheet.elements!.filter(({ name }) => name !== 'Ibias');
    const { list } = rowOf({ ...complete, sheet: { ...complete.sheet, elements } }, [
      'imposed',
      'IB',
    ]);
    expect(list!.slice(1)).toEqual(['a current into IB', 'find']);
  });

  it('has no list where the application sets the value', () => {
    for (const path of [
      ['imposed', 'VIN'],
      ['imposed', 'VREF'],
      ...ldo.sheet.elements!.flatMap(({ name }, i) =>
        ['Iload', 'C1'].includes(name) ? [['elements', i, 'value']] : [],
      ),
    ]) {
      const { row, list } = rowOf(typed(complete, [path, '']), path);
      expect([row.word, row.field.isLeft, list]).toEqual([row.word, true, undefined]);
    }
  });
});

describe('the two inputs of a pair', () => {
  const ota = (vinn?: string): Pair => sheetFile.sheetFromNetlist(otaNetlist('1.1', vinn)).pair!;
  const inputs = (file: Pair) =>
    rowsOf(file)
      .outside.filter(({ word }) => word === 'input')
      .map(({ between, field, param }) => [between, inField(field), addressOf(param!)]);

  it('have one row with one value, and two rows after they are untied', () => {
    expect(inputs(ota())).toEqual([['vinp and vinn to GND', '1.1 V', 'V(vinp)']]);
    expect(inputs(made(sheetFile.untieInputs(ota(), 'vinp')))).toEqual([
      ['vinp to GND', '1.1 V', 'V(vinp)'],
      ['vinn to GND', '1.1 V', 'V(vinn)'],
    ]);
    expect(inputs(ota('1.2'))).toHaveLength(2);
  });

  it('can take one value from the row of the second one', () => {
    const ties = (file: Pair) =>
      rowsOf(file).outside.flatMap(({ path, tieTo }) => (tieTo ? [[path[1], tieTo]] : []));
    expect(ties(ota('1.2'))).toEqual([['vinn', 'vinp']]);
    expect(ties(ota())).toEqual([]);
  });

  it('have one field, which a link to either input finds', () => {
    const { outside, nodes, nameOf } = rowsOf(ota());
    const nameAt = (name: string) => nameOf({ sheet: '', list: 'imposed', name });
    const row = outside.find(({ word }) => word === 'input')!;
    expect(row.nameHtml).toBeUndefined();
    expect(nameAt('vinn')).toEqual(nameAt('vinp'));
    for (const name of ['vinp', 'vinn'])
      expect(nodes.find((n) => n.name === name)!.outside).toBe(row);
  });

  it('are left to set once while their field is empty', () => {
    const { left, outside } = rowsOf(typed(ota(), [['imposed', 'vinp'], '']));
    const { field } = outside.find(({ word }) => word === 'input')!;
    expect(field.isLeft).toBe(true);
    expect(left.filter(({ to }) => to === field.id)).toHaveLength(1);
  });

  it('show the name of their value where something else reads it', () => {
    const path = ['imposed', 'vinp'];
    const named = made(sheetFile.typeWord(ota(), path, 'input'));
    const name = String(sheetFile.at(named.sheet, path));
    const read = made(sheetFile.typeEquation(named, `half = ${name}/2`));
    const { nameHtml } = rowsOf(read).outside.find(({ word }) => word === 'input')!;
    expect(htmlPlain(nameHtml!)).toBe(name.replace('_', ''));
  });
});

describe('a value to find that needs a range', () => {
  const file = typed(complete, [R1, 'find']);

  it('is left to set until it has one', () => {
    const { left, components } = rowsOf(file);
    const { state, isLeft, range } = components[0].field!;
    expect([state, isLeft, range!.min.isLeft, range!.max.isLeft]).toEqual([
      'find',
      false,
      true,
      true,
    ]);
    expect(left.map((item) => [inWords(item), item.to])).toEqual([['range of R1', range!.min.id]]);
    const half = rowsOf(typed(file, [range!.min.path, '10k']));
    expect(half.left.map((item) => [inWords(item), item.to])).toEqual([
      ['range of R1', range!.max.id],
    ]);
    const ranged = rowsOf(typed(file, [range!.min.path, '10k'], [range!.max.path, '1M']));
    expect(ranged.left).toEqual([]);
    expect(inField(ranged.components[0].field!.range!.max)).toBe('1 M Ω');
  });
});

describe('a mirror ratio to find', () => {
  const toFind = made(sheetFile.typeFactor(complete, 1, 'find'));
  const factorOf = (rows: FileRows): FieldView => rows.groups[0].rows[1].width!.factor!;

  it('has a field with the word, and a range that is left to set', () => {
    const rows = rowsOf(toFind);
    const { state, text, labelHtml, range } = factorOf(rows);
    expect([state, text, labelHtml]).toEqual(['find', 'find', 'width ratio of M9 to M0']);
    expect(rows.left).toEqual([
      { nameHtml: 'range of width ratio of M9 to M0', to: range!.min.id },
    ]);
    const ranged = rowsOf(typed(toFind, [range!.min.path, '1'], [range!.max.path, '8']));
    expect([ranged.left, factorOf(ranged).range!.max.text]).toEqual([[], '8']);
  });

  it('stays the ratio of a mirror when it is typed as a division', () => {
    const divided = made(sheetFile.typeFactor(complete, 1, '3/2'));
    const [kind, , m9] = transistors(rowsOf(divided));
    expect([kind, m9]).toEqual(['current mirror:', 'M9, as M0, W is 3/2 x M0']);
  });

  it('shows its number, and not its name', () => {
    const three = made(sheetFile.typeFactor(toFind, 1, '3'));
    expect(factorOf(rowsOf(three))).toMatchObject({ state: 'typed', text: '3', range: undefined });
  });
});

it('has a message at a range that can not be right', () => {
  const end = (key: string): sheetFile.EntryPath => ['imposed', 'VIN', 'operatingRange', key];
  const rows = rowsOf(typed(complete, [end('min'), '2.2'], [end('max'), '1']));
  expect(rows.toCorrect).toEqual([{ nameHtml: 'Lowest V(VIN)', to: idOf(end('min')) }]);
  expect(rows.messages.get(idOf(end('min')))!.html).toBe('The lowest value is above the highest.');
});

it('can find a value in place of a statement that is one too many', () => {
  const over = typed(complete, [['required', 'V(VOUT)'], '1.5']);
  const { messages, toCorrect } = rowsOf(
    over,
    {},
    { sheet: '', list: 'required', name: 'V(VOUT)' },
  );
  const { fixes } = messages.get(toCorrect[0].to)!;
  expect(fixes.map(({ html }) => html)).toEqual(['clear', 'find R1']);
  expect(rowsOf(made(fixes[1].change()))).toMatchObject({ left: [], toCorrect: [] });
});

it('says each quantity once in the line, and counts what it leaves out', () => {
  const { left } = rowsOf(ldo);
  const line = itemLine(left);
  expect(line.groups.map(({ items }) => items.length)).toEqual([5, 1, 1]);
  expect(line.more).toBe(0);
  const eight = [...left, { nameHtml: 'C1', to: 'x' }];
  expect(itemLine(eight)).toMatchObject({ more: 3 });
  expect(itemLine(eight, true).more).toBe(0);
});

it('has the transistors in a block, each with its table', () => {
  const ota = example('two-stage-ota');
  const { sheet, design } = pairOf({
    ...{ formatVersion: 3, title: 'two OTAs' },
    blocks: [
      { name: 'X1', ref: 'ota', ports: {} },
      { name: 'X2', placed: 'X1', ports: {} },
    ],
    sheets: [{ name: 'ota', sheet: ota }],
  });
  const tables = { 'X1.first.ldr': 'pch', 'X1.ld2': 'nch' };
  const { blocks } = rowsOf({ sheet, design: { ...design, tables } });
  expect(blocks.map((b) => b.tables.map((t) => `${t.way} ${t.type} ${t.device}`)))
    .toMatchInlineSnapshot(`
      [
        [
          "ld2 n nch",
          "s2 p ",
          "first.tail n ",
          "first.in n ",
          "first.inr n ",
          "first.ldr p pch",
          "first.ld p ",
        ],
        [],
      ]
    `);
  expect(rowsOf(ota).blocks[1].tables[0]).toEqual({ way: 'tail', type: 'n', device: '' });
});

describe('the range of a typed value', () => {
  const ends = (pair: Pair) =>
    rowsOf(pair).typedRanges.map(
      ({ row, param, ofHtml, min, max }) =>
        `${row} ${param}: ${ofHtml ? htmlPlain(ofHtml) : ''} ${[min, max].map((f) => f.text || '-').join(' to ')}`,
    );
  const LENGTH = 'M1.L';
  const ranged = (over: sheetFile.DesignValue): Pair => ({
    ...complete,
    design: sheetFile.withHeld(complete.design, LENGTH, {
      ...sheetFile.heldAt(complete.design, LENGTH),
      ...over,
    }),
  });
  /** The name that the calculation has for the length. */
  const param = sheetFile.statedAt(complete, ['transistors', 2, 'L']).name;

  it('stands once at the row with the field of the value, for a choice alone', () => {
    const lines = ends(ranged({ range: { min: 2e-7 } }));
    expect(lines).toContain(`transistors.2 ${param}: L 200 n to -`);
    const params = lines.map((line) => line.split(' ')[1].slice(0, -1));
    expect(new Set(params).size).toBe(params.length);
    const { outside } = rowsOf(complete);
    expect(params.filter((name) => outside.some((row) => row.param === name))).toEqual([]);
  });

  it('stands in the row itself while the tool looks for the value', () => {
    const pair = ranged({ value: 'find', range: { min: 2e-7, max: 1e-6 } });
    expect(ends(pair).join()).not.toContain(` ${param}:`);
    expect(rowsOf(pair).fieldFor(param)?.range?.max.text).toBe('1 µ');
  });
});

describe('what the author of a sheet wrote', () => {
  const noted = (file: FileSheet | Pair) =>
    Object.fromEntries(
      [...rowsOf(file).authorNotes].map(([id, notes]) => [
        id,
        notes.map(({ ofHtml, text }) => (ofHtml ? `${htmlPlain(ofHtml)}: ${text}` : text)),
      ]),
    );

  it('stands at the row of a part, with the notes of the values in its fields', () => {
    const sheet = structuredClone(complete.sheet);
    sheet.transistors![2].note = 'the pair';
    sheet.elements![0].note = 'the upper half';
    // The note of a number is in the design, as the number is.
    const design = Object.entries({
      'M1.L': 'longer lowers the offset',
      'M1.gm_id': 'low noise',
      'V(VIN)': 'a battery',
    }).reduce(
      (to, [address, note]) =>
        sheetFile.withHeld(to, address, { ...sheetFile.heldAt(to, address), note }),
      complete.design,
    );
    // The partner of the pair takes the length from it, and has no field for it.
    expect(noted({ sheet, design })).toEqual({
      'transistors.2': ['the pair', 'L: longer lowers the offset', 'gm/ID: low noise'],
      'elements.0': ['the upper half'],
      'imposed.VIN': ['a battery'],
    });
  });

  it('stands at a requirement with the note of its limit, and at a value under the equations', () => {
    const limit = { name: 'Av_min', owner: 'spec' as const, value: 100, note: 'for 1 %' };
    const n = { name: 'n_sigma', owner: 'choice' as const, value: 3, note: 'the yield' };
    const now: FileSheet = {
      ...{ formatVersion: 3, title: 'gain' },
      transistors: complete.sheet.transistors,
      params: [limit, n],
      equations: [{ name: 'Av', expr: 'n_sigma*M1.gm/M1.gds', note: 'open loop' }],
      checks: [
        { id: 'g', kind: 'critical', lhs: 'Av', op: '>=', rhs: 'Av_min', note: 'at DC' },
        { id: 'h', kind: 'critical', lhs: 'Av/2', op: '>=', rhs: 'Av_min' },
      ],
    };
    expect(noted(now)).toEqual({
      'checks.0': ['at DC', 'for 1 %'],
      'equations.0': ['open loop'],
      'params.1': ['the yield'],
    });
  });

  it('is nowhere else, so each note of the library stands at one row', () => {
    for (const path of LIBRARY.keys()) {
      const [doc, design] = [fileOf(`${path}.json`), designOf(path)];
      const lists = [doc.params, doc.transistors, doc.elements, doc.blocks, doc.equations];
      const written = [
        ...[...lists, doc.checks].flatMap((list) =>
          (list ?? []).flatMap((entry) => [
            ...(entry.note ? [entry.note] : []),
            ...('justification' in entry ? [entry.justification] : []),
          ]),
        ),
        ...Object.keys(design.values ?? {}).flatMap(
          (address) => sheetFile.heldAt(design, address).note ?? [],
        ),
      ];
      const shown = [...rowsOf({ sheet: doc, design }).authorNotes.values()]
        .flat()
        .map(({ text }) => text);
      expect(shown.sort(), path).toEqual(written.sort());
    }
  });
});

describe('a current against the drawing', () => {
  /** Each note as its row, its text and its buttons. */
  const notes = ({ directionNotes }: FileRows): string[] =>
    directionNotes.map(({ row, message }) =>
      withSpaces(
        [row, htmlPlain(message.html), ...message.fixes.map(({ html }) => `[${html}]`)].join(' '),
      ),
    );
  const [M1, M2] = ['transistors.0', 'transistors.1'];
  const untried = (from: string, to: string): string =>
    `Its current may also flow from ${from} to ${to}, and that was not tried.`;
  const known = (over: Partial<sheetFile.FileTransistor> = {}): FileSheet => {
    const { imposed, transistors, ...rest } = switches(0.45, over);
    return { ...rest, imposed: { ...imposed, out: 0.5 }, transistors: [transistors![0]] };
  };

  it('has its note at the transistor, with the other drawing and the mark as buttons', () => {
    const { rows, counted } = shown(known(), triodeTable);
    expect(notes(rows)).toEqual([
      `${M1} Its current flows from out to in, and the sheet draws it the other way. ` +
        '[swap drain and source] [mark as conducting both ways]',
    ]);
    const [swap, mark] = rows.directionNotes[0].message.fixes.map(({ change }) => made(change()));
    const [was] = counted.pair.sheet.transistors!;
    expect(swap.sheet.transistors).toEqual([{ ...was, d: 'out', s: 'in' }]);
    expect(mark.sheet.transistors).toEqual([{ ...was, bidirectional: true }]);
    // Each of them leaves the numbers of the design, and the calculation then has nothing to say.
    for (const after of [swap, mark]) {
      expect(after.design).toEqual(counted.pair.design);
      expect(shown(after, triodeTable).rows.directionNotes).toEqual([]);
    }
  });

  it('gives the mark together with triode where the transistor must be in saturation', () => {
    const { rows, counted } = shown(known({ region: undefined }), triodeTable);
    expect(notes(rows)[0]).toContain('[mark as conducting both ways, in triode]');
    const { change } = rows.directionNotes[0].message.fixes[1];
    expect(made(change()).sheet.transistors).toEqual([
      { ...counted.pair.sheet.transistors![0], region: 'triode', bidirectional: true },
    ]);
  });

  it('offers only the other drawing where the gate is on the drain or on the source', () => {
    for (const g of ['in', 'out']) {
      const { rows } = shown(known({ g, region: 'none' }), triodeTable);
      expect(notes(rows)).toEqual([
        `${M1} Its current flows from out to in, and the sheet draws it the other way. [swap drain and source]`,
      ]);
    }
  });

  it('has a note at each transistor whose other direction was not tried', () => {
    const meeting = switches(0.45, { second: 'ref ck out gnd' });
    const button = '[mark as conducting both ways]';
    expect(notes(shown(meeting, triodeTable).rows)).toEqual([
      `${M1} ${untried('out', 'in')} ${button}`,
      `${M2} ${untried('out', 'ref')} ${button}`,
    ]);
  });

  it('has a note without a button at a transistor in a block, whose sheet has the mark', () => {
    const { transistors, ...rest } = switches(0.45, { second: 'ref ck out gnd' });
    const inner = { formatVersion: 3, title: 'switch', ports: ['a', 'ck', 'y'] };
    const [first, second] = transistors!;
    const { rows } = shown(
      {
        ...{ ...rest, transistors: [second] },
        blocks: [{ name: 'sw', ref: 'switch', ports: { a: 'in', ck: 'ck', y: 'out' } }],
        sheets: [
          { name: 'switch', sheet: { ...inner, transistors: [{ ...first, d: 'a', s: 'y' }] } },
        ],
      } as FileSheet,
      triodeTable,
    );
    expect(notes(rows)).toContain(
      `blocks.0 ${untried('out', 'in').replace('Its current', 'The current of sw.M1')}`,
    );
    // The line under the title has the same name for it, and not `M1 of sw` as for a value.
    expect(rows.wordsFor('sw.M1')).toBeUndefined();
    expect(htmlPlain(rows.wordsFor('sw.gm')!)).toBe('gm of sw');
  });

  it('has no note of an earlier calculation after the change', () => {
    const before = shown(known(), triodeTable);
    const [swap, mark] = before.rows.directionNotes[0].message.fixes;
    const directions = [
      {
        device: 'M1',
        says: [{ kind: 'text' as const, text: 'Its current flows from out to in.' }],
        flows: { from: 'out', to: 'in' },
        helps: ['swap' as const, 'mark' as const],
      },
    ];
    const rowsAt = (pair: Pair) => fileRows(countedOf(pair), {}, { directions });
    expect(rowsAt(before.counted.pair).directionNotes).toHaveLength(1);
    for (const { change } of [swap, mark])
      expect(rowsAt(made(change())).directionNotes).toEqual([]);
  });

  it('says in the title of the row that the transistor conducts both ways', () => {
    const circuits = (over: Partial<sheetFile.FileTransistor>) =>
      rowsOf(switches(0.6, over)).groups.flatMap((g) => g.rows.map((r) => r.circuit));
    expect(circuits({})[0]).not.toContain('both ways');
    expect(circuits({ bidirectional: true })[0]).toMatch(/, conducts both ways$/);
  });

  it('corrects a mark that does not go with saturation by either of the two', () => {
    const rows = rowsOf(switches(0.6, { region: undefined, bidirectional: true }));
    expect(rows.toCorrect.map(({ to }) => to)).toEqual([M1, M2]);
    const { fixes } = rows.messages.get(M1)!;
    expect(fixes.map(({ html }) => html)).toEqual(['require triode', 'remove the mark']);
    for (const { change } of fixes)
      expect(rowsOf(made(change())).toCorrect.map(({ to }) => to)).toEqual([M2]);
  });

  it('offers no other region where the gate is on one of the ends', () => {
    const onDrain = switches(0.6, { first: 'in in out gnd', bidirectional: true });
    const { fixes } = rowsOf(onDrain).messages.get(M1)!;
    expect(fixes.map(({ html }) => html)).toEqual(['remove the mark']);
  });
});

it('names each part that is not supported, with its row where the sheet has one', () => {
  const part = (name: string) => ({
    ...{ name, kind: 'unsupported' as const, nodes: { a: 'out', b: 'gnd' } },
  });
  const { sheet, design } = complete;
  const copy = { ...sheet, title: 'inner', elements: [...sheet.elements!, part('Q1')] };
  const { unsupported } = rowsOf({
    sheet: {
      ...sheet,
      elements: [...sheet.elements!, part('XA')],
      blocks: [{ name: 'X1', ref: 'inner', ports: {} }],
      sheets: [{ name: 'inner', sheet: copy }],
    },
    design,
  });
  expect(unsupported.map((item) => [inWords(item), item.to])).toMatchInlineSnapshot(`
    [
      [
        "XA",
        "elements.6",
      ],
      [
        "X1.Q1",
        "blocks.0",
      ],
    ]
  `);
});

describe('a file that is wrong in one place', () => {
  const file = example('five-transistor-ota');
  const broken: Record<string, FileSheet> = Object.fromEntries(
    Object.entries({
      'a list with nothing in it': { params: [null] },
      'a value without a name': { params: [{ value: 5 }] },
      'ports that are not a list': { ports: 5 },
      'a component without its nodes': { elements: [{ name: 'CL', kind: 'C', value: 'CL' }] },
      'a component of no kind': {
        elements: [
          { name: 'CL', kind: null, between: ['out', 'gnd'], value: 'CL', testbench: true },
        ],
      },
      'a label that is not a text': {
        checks: [{ id: 'a', kind: 'critical', lhs: 'Av', op: '>=', rhs: 5, label: 5 }],
      },
    }).map(([what, wrong]) => [what, { ...file, ...wrong } as unknown as FileSheet]),
  );

  it.each(Object.keys(broken))('shows its other rows, and names %s', (what) => {
    const rows = rowsOf(broken[what]);
    expect(rows.groups.flatMap((g) => g.rows).length).toBe(5);
    expect(rows.toCorrect.length).toBeGreaterThan(0);
  });
});
