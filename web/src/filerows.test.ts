import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { example } from '../../src/sheet/file/file.fixtures';
import { ldoSheet } from '../../src/sheet/file/fromnetlist.fixtures';
import { htmlPlain } from './labels';
import {
  fileRows,
  itemLine,
  setByOptions,
  waitingFor,
  type FieldView,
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

  it('lists a value that only equations read', () => {
    const { file: more } = sheetFile.typeEquation(file, 'n = 3') as { file: FileSheet };
    expect(rowsOf(more).values.map((v) => [v.labelHtml, v.text])).toEqual([['n', '3']]);
  });
});

describe('the lines of the requirements and the equations', () => {
  /** The LDO after some lines are typed. A line with `>=` or `<=` is a requirement. */
  const lined = (...texts: string[]): FileSheet =>
    texts.reduce((now, line) => {
      const type = /[<>]=/.test(line) ? sheetFile.typeRequirement : sheetFile.typeEquation;
      const change = type(now, line);
      if ('refused' in change) throw new Error(change.refused);
      return change.file;
    }, complete);
  const equations = (rows: FileRows): string[] => rows.equations.map((r) => r.line.trim());

  it('has an empty line for each name that nothing defines, which counts as left to set', () => {
    const rows = rowsOf(lined('T0 >= 45 dB', 'err <= 15 mV', 'T0 = beta*A_ea', 'beta = R2/R1'));
    expect(equations(rows)).toEqual(['T0 = beta*A_ea', 'beta = R2/R1', 'A_ea =', 'err =']);
    expect(rows.left.map((item) => [inWords(item), item.to])).toEqual([
      ['Aea', 'equations.A_ea'],
      ['err', 'equations.err'],
    ]);
    // T0 waits for what its equation reads, and err for an equation.
    const [T0, err] = rows.requirements;
    expect([T0.waitsFor, err.waitsFor]).toEqual([['A_ea'], ['err']]);
    expect(waitingFor(err.of, err.waitsFor)).toEqual({ waitsFor: ['its equation'] });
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

  it('leaves the equation of a component in the field of that component', () => {
    const file = typed(lined('Rout = MP.ro'), [R1, '2*Rout']);
    expect(equations(rowsOf(file))).toEqual(['Rout = MP.ro']);
  });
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
