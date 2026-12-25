import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { example } from '../../src/sheet/file/file.fixtures';
import { ldoSheet, otaNetlist } from '../../src/sheet/file/fromnetlist.fixtures';
import { htmlPlain } from './labels';
import { idOf, type FieldView } from './filefields';
import {
  fileRows,
  itemLine,
  setByOptions,
  lineValue,
  type FileRows,
  type Item,
  type Opened,
} from './filerows';

type FileSheet = sheetFile.FileSheet;

/** The rows of a file. `last` is the place that was changed last. */
function rowsOf(file: FileSheet, opened?: Opened, last?: sheetFile.StatementPlace): FileRows {
  const { lines, findings } = sheetFile.readSheet(file);
  const count = sheetFile.countStatements(lines!, { last });
  return fileRows({ file, lines: lines!, findings, count }, opened);
}

/** The file after some texts are typed, each at its path. */
const typed = (file: FileSheet, ...texts: [sheetFile.EntryPath, string][]): FileSheet =>
  texts.reduce((now, [path, text]) => {
    const change = sheetFile.typeValue(now, path, text);
    if ('refused' in change) throw new Error(change.refused);
    return change.file;
  }, file);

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

const ldo = ldoSheet();
const GM_ID = [0, 2, 4, 8, 10].map((i): [sheetFile.EntryPath, string] => [
  ['transistors', i, 'gm_id'],
  '12',
]);
const R1 = ['elements', 0, 'value'];
const R2 = ['elements', 1, 'value'];
/** The LDO with everything typed. */
const complete = typed(ldo, ...GM_ID, [R1, '120k'], [R2, '180k']);

/** The complete LDO after some lines are typed. A line with `>=` or `<=` is a requirement. */
const lined = (...texts: string[]): FileSheet =>
  texts.reduce((now, line) => {
    const type = /[<>]=/.test(line) ? sheetFile.typeRequirement : sheetFile.typeEquation;
    const change = type(now, line);
    if ('refused' in change) throw new Error(change.refused);
    return change.file;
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
    const { file } = sheetFile.rename(ldo, 'part', 'M1', 'Z1') as { file: FileSheet };
    expect(rowsOf(file).left.map(inWords).slice(0, 3)).toEqual([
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
    const places = new Set(['params.5.operatingRange', 'required.V(VOUT)']);
    const { outside, nodes } = rowsOf(ldo, { places });
    const { min, max } = outside[3].range!;
    expect([min.state, max.state, min.unit]).toEqual(['empty', 'empty', 'A']);
    expect(nodes[2].field).toMatchObject({ state: 'empty', labelHtml: 'V(VOUT)', unit: 'V' });
    const ranged = rowsOf(typed(ldo, [min.path, '100u'])).outside[3].range!;
    expect([inField(ranged.min), inField(ranged.max)]).toEqual(['100 µ A', 'empty']);
  });

  it('shows the name of an outside part only where an equation reads it', () => {
    const pole = sheetFile.typeEquation(complete, 'p = 1/(2*pi*R1*C1)') as { file: FileSheet };
    expect(rowsOf(pole.file).outside.map((r) => r.nameHtml)).toEqual([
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
    expect(change()).toMatchObject({ file: complete });
  });

  it('names the node whose balance gives a current', () => {
    const id = typed(complete, [['transistors', 0, 'id'], '5u']);
    const { messages } = rowsOf(id, {}, { sheet: '', list: 'transistors', name: 'M0', key: 'id' });
    expect(htmlPlain(messages.get('transistors.0.id')!.html)).toBe(
      'KCL at IB already gives ID of M0.',
    );
  });
});

it('gives the reason for each quantity that the sheet has already', () => {
  const row = rowsOf(ldo).groups[0].rows[0];
  const options = setByOptions(ldo, row, 'gm_id');
  expect(options.map(({ quantity }) => quantity)).toEqual([
    'gm_id',
    'vstar',
    'ft',
    'gm',
    'W',
    'id',
  ]);
  expect(options.flatMap(({ givenHtml }) => (givenHtml ? [htmlPlain(givenHtml)] : []))).toEqual([
    'KCL at IB already gives ID.',
  ]);
});

describe('a five-transistor OTA with its bias block', () => {
  const file = example('five-transistor-ota');
  const rows = rowsOf(file);

  it('shows the values of the block, the requirements and the equations', () => {
    expect(
      rows.blocks.map(({ name, ports, fields }) => [name, ports, fields.map(inField)]),
    ).toEqual([['bias', 'vdd to vdd, vb to vbn', ['20 µ A', '500 n m', '10 S/A']]]);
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

  it('names a value and a voltage as their rows do', () => {
    const named = ['gm_id_in', 'in.gm_id', 'V(tail)'].map((name) => rows.itemFor(name));
    expect(named.map((item) => [inWords(item), item.to])).toEqual([
      ['gm/ID of in', 'transistors.1.gm_id'],
      ['gm/ID of in', 'transistors.1.gm_id'],
      ['V(tail)', 'node.tail'],
    ]);
    // Nothing is typed for its gm.
    expect(rows.itemFor('in.gm').quantityHtml).toBeUndefined();
  });

  it('lists a value that only equations read', () => {
    const { file: more } = sheetFile.typeEquation(file, 'n = 3') as { file: FileSheet };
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

  it('counts a line with a mistake as to correct, and leaves the others', () => {
    const rows = rowsOf(lined('A = 2*M1_gm', 'B = 2*M1.gm', 'A >= 40'));
    expect(rows.equations.map((r) => r.isWrong)).toEqual([true, false]);
    expect(rows.toCorrect.map((item) => [inWords(item), item.to])).toEqual([['A', 'equations.0']]);
    expect(rows.left).toEqual([]);
    expect(rows.requirements[0].waitsFor).toEqual(['A']);
  });

  it('leaves the equation of a field in that field', () => {
    const file = typed(lined('Rout = MP.ro'), [R1, '2*Rout'], [['transistors', 2, 'L'], '2*L_x']);
    expect(file.equations!.map((e) => e.name)).toContain('R1');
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
    const change = fixes[0].change();
    if ('refused' in change) throw new Error(change.refused);
    expect(change.file.imposed!.VIN).toBe('2*V(VOUT)');
    expect(rowsOf(change.file).toCorrect).toEqual([]);
  });

  it('counts by the quantity of its transistor', () => {
    const { messages, toCorrect } = rowsOf(typed(complete, [['transistors', 0, 'gm_id'], '2*']));
    expect(toCorrect.map(inWords)).toEqual(['gm/ID of M0']);
    expect(messages.get(toCorrect[0].to)!.html).toBe('Expected expression after *.');
  });

  it('has its message at the ratio of a width too', () => {
    const M5 = ldo.transistors!.findIndex((t) => t.name === 'M5');
    const withRatio = (text: string): FileRows => {
      const change = sheetFile.typeFactor(lined('Rout = MP.ro'), M5, text);
      if ('refused' in change) throw new Error(change.refused);
      return rowsOf(change.file);
    };
    const rows = withRatio('rout');
    const id = idOf(['transistors', M5, 'W']);
    expect(transistors(rows)).toContain('M5, as M3, W is rout x M3');
    expect(rows.toCorrect.map((item) => [inWords(item), item.to])).toEqual([['W of M5', id]]);
    const [{ html, change }] = rows.messages.get(id)!.fixes;
    expect(html).toBe('use Rout');
    const made = change();
    expect('file' in made && transistors(rowsOf(made.file))).toContain('M5, as M3, W is Rout x M3');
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
    return list && [list.headingHtml, ...list.offers.map((o) => o.nameHtml)].map(htmlPlain);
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
      ports: [...ldo.ports!, 'VSUB'],
      imposed: { ...ldo.imposed, VSUB: '' },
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
  const IBIAS = ['elements', ldo.elements!.findIndex(({ name }) => name === 'Ibias'), 'value'];
  const rowOf = (file: FileSheet, path: sheetFile.EntryPath) => {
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
    const elements = ldo.elements!.filter(({ name }) => name !== 'Ibias');
    const { list } = rowOf({ ...complete, elements }, ['imposed', 'IB']);
    expect(list!.slice(1)).toEqual(['a current into IB', 'find']);
  });

  it('has no list where the application sets the value', () => {
    for (const path of [
      ['imposed', 'VIN'],
      ['imposed', 'VREF'],
      ...ldo.elements!.flatMap(({ name }, i) =>
        ['Iload', 'C1'].includes(name) ? [['elements', i, 'value']] : [],
      ),
    ]) {
      const { row, list } = rowOf(typed(complete, [path, '']), path);
      expect([row.word, row.field.isLeft, list]).toEqual([row.word, true, undefined]);
    }
  });
});

describe('the two inputs of a pair', () => {
  const ota = (vinn?: string): FileSheet =>
    sheetFile.sheetFromNetlist(otaNetlist('1.1', vinn)).file!;
  const inputs = (file: FileSheet) =>
    rowsOf(file)
      .outside.filter(({ word }) => word === 'input')
      .map(({ between, field, param }) => [between, inField(field), param]);

  it('have one row with one value, and two rows after they are untied', () => {
    expect(inputs(ota())).toEqual([['vinp and vinn to GND', '1.1 V', 'V2']]);
    const change = sheetFile.untieInputs(ota(), 'vinp');
    expect(inputs((change as { file: FileSheet }).file)).toEqual([
      ['vinp to GND', '1.1 V', 'V2'],
      ['vinn to GND', '1.1 V', 'V_vinn'],
    ]);
    expect(inputs(ota('1.2'))).toHaveLength(2);
  });

  it('can take one value from the row of the second one', () => {
    const ties = (file: FileSheet) =>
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
    const file = typed(ota());
    const read = { ...file, equations: [{ name: 'half', expr: 'V2/2' }] } as FileSheet;
    const { nameHtml } = rowsOf(read).outside.find(({ word }) => word === 'input')!;
    expect(htmlPlain(nameHtml!)).toBe('V2');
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
  const change = sheetFile.typeFactor(complete, 1, 'find') as { file: FileSheet };
  const factorOf = (rows: FileRows): FieldView => rows.groups[0].rows[1].width!.factor!;

  it('has a field with the word, and a range that is left to set', () => {
    const rows = rowsOf(change.file);
    const { state, text, labelHtml, range } = factorOf(rows);
    expect([state, text, labelHtml]).toEqual(['find', 'find', 'width ratio of M9 to M0']);
    expect(rows.left).toEqual([
      { nameHtml: 'range of width ratio of M9 to M0', to: range!.min.id },
    ]);
    const ranged = rowsOf(typed(change.file, [range!.min.path, '1'], [range!.max.path, '8']));
    expect([ranged.left, factorOf(ranged).range!.max.text]).toEqual([[], '8']);
  });

  it('stays the ratio of a mirror when it is typed as a division', () => {
    const { file } = sheetFile.typeFactor(complete, 1, '3/2') as { file: FileSheet };
    const [kind, , m9] = transistors(rowsOf(file));
    expect([kind, m9]).toEqual(['current mirror:', 'M9, as M0, W is 3/2 x M0']);
  });

  it('shows its number, and not its name', () => {
    const { file } = sheetFile.typeFactor(change.file, 1, '3') as { file: FileSheet };
    expect(factorOf(rowsOf(file))).toMatchObject({ state: 'typed', text: '3', range: undefined });
  });
});

it('has a message at a range that can not be right', () => {
  const VDD = complete.params!.findIndex(({ name }) => name === complete.imposed!.VIN);
  const end = (key: string): sheetFile.EntryPath => ['params', VDD, 'operatingRange', key];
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
  const { file } = fixes[1].change() as { file: FileSheet };
  expect(rowsOf(file)).toMatchObject({ left: [], toCorrect: [] });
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

it('names each part that is not supported, with its row where the sheet has one', () => {
  const part = (name: string) => ({
    ...{ name, kind: 'unsupported' as const, nodes: { a: 'out', b: 'gnd' } },
  });
  const copy = { ...complete, title: 'inner', elements: [...complete.elements!, part('Q1')] };
  const { unsupported } = rowsOf({
    ...complete,
    elements: [...complete.elements!, part('XA')],
    blocks: [{ name: 'X1', ref: 'inner', ports: {} }],
    sheets: [{ name: 'inner', sheet: copy }],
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
