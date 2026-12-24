// Converting a sheet of an earlier format: what the new file states, what the report names, and that
// each sheet of the library and each damaged sheet comes through.

import { describe, expect, it } from 'vitest';
import { REFS, libraryEntries } from '../library.fixtures';
import { linesOf, ownLine, type LinedSheet } from '../lines';
import { buildSheetRefIndex } from '../resolve';
import type { SheetDoc } from '../types';
import { convertSheet, OWN_NAMES, type ConvertOptions, type Given } from './convert';
import { example, numbersFrom } from './file.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';
import { writeSheet } from './write';

/** What the circuit of a sheet gives, where only the statements in `kept` are decisions. */
function givenBut(lines: LinedSheet, kept: readonly string[]): Pick<Given, 'repeated'> {
  const every = [
    ...lines.transistors.flatMap(({ name, states }) =>
      Object.keys(states).map((q) => (name ? `d:${name}.${q}` : `d:${q}`)),
    ),
    ...lines.params.map((p) => `p:${p.name}`),
  ];
  return { repeated: new Set(every.filter((x) => !kept.includes(x))) };
}

const entries = libraryEntries();

interface InLibrary extends Omit<Given, 'repeated'> {
  /** The statements that the circuit doesn't give. */
  readonly kept?: string[];
  /** The input that a loop drives, for each output that keeps its voltage at each condition. */
  readonly loops?: Record<string, string>;
  /** The outputs whose loop the circuit doesn't show. */
  readonly noLoops?: string[];
}

/** The library sheets that need a statement that their circuit doesn't give, or that lack one, or
 *  that keep an output voltage. In all the others, each typed voltage, each typed current and each
 *  search repeats the circuit. */
const LIBRARY: Readonly<Record<string, InLibrary>> = {
  'applications/gm-c-filter-pole': { tooMany: ['outn'], noLoops: ['outp', 'outn'] },
  'applications/ldo-pass-device-error-amp': { loops: { out: 'vg' } },
  'applications/sc-settling-to-ota-spec': { kept: ['p:beta'] },
  'mirrors-bias/nmos-mirror-output': { kept: ['d:vgs', 'd:vds'] },
  'mirrors-bias/pmos-bias-diode': { kept: ['d:id'], notSet: ['vdd'] },
  'mirrors-bias/pmos-bias-reference': { notSet: ['vdd'] },
  'mirrors-bias/pmos-cascode-bias': { notSet: ['vdd'] },
  'multistage/class-ab-output-monticelli': { kept: ['d:mn.id'], loops: { out: 'gn' } },
  'multistage/fd-telescopic-ota': { tooMany: ['outp'], noLoops: ['outn', 'outp'] },
  'multistage/fd-two-stage-ota': { tooMany: ['outn'], noLoops: ['outp', 'outn'] },
  'multistage/stage2-current-source-load': { kept: ['d:vgs'] },
  'multistage/two-stage-cascode-comp-ota': { loops: { out: 'vinn' } },
  'multistage/two-stage-miller-ota': { loops: { out: 'vinn' } },
  'otas/current-mirror-ota': { loops: { out: 'vinn' } },
  'otas/five-transistor-ota': { loops: { out: 'vinn' } },
  'otas/folded-cascode-ota': { loops: { out: 'vinn' } },
  'otas/gain-boosted-cascode-ota': {
    kept: ['d:boost.id'],
    tooMany: ['b'],
    noLoops: ['out', 'a', 'b'],
  },
  'otas/inverter-based-ota': { kept: ['d:n.id'], loops: { out: 'in' } },
  'otas/telescopic-cascode-ota': { loops: { out: 'vinn' } },
  'stages/cascode-cs-amp': { kept: ['d:in.id'], loops: { out: 'vbp' } },
  'stages/cmos-inverter-amp': { kept: ['d:n.id'], loops: { out: 'in' } },
  'stages/cs-amp-current-source-load': { loops: { out: 'in' } },
  'stages/common-gate': { kept: ['d:id'] },
  'stages/source-degenerated-cs-amp': { kept: ['d:id'] },
};
const pathOf = new Map(entries.map(({ path, doc }) => [doc.title, path]));
const inLibrary: ConvertOptions = {
  library: REFS,
  given: (sheet) => {
    const { kept = [], tooMany, notSet } = LIBRARY[pathOf.get(sheet.title) ?? ''] ?? {};
    return { ...givenBut(sheet, kept), tooMany, notSet };
  },
};

const converted = (path: string) =>
  convertSheet(entries.find((e) => e.path === path)!.doc, { ...inLibrary, path });

/** The converted sheet of the library as far as the circuit goes, without its titles and notes. */
function circuitOf({ ports, imposed, required, feedback, transistors }: FileSheet) {
  const lines = transistors?.map((t) =>
    Object.entries(t)
      .filter(([k]) => !['name', 'label', 'note'].includes(k))
      .map(([k, v]) => `${k} ${v}`)
      .join(', '),
  );
  const names = transistors?.map((t) => t.name) ?? [];
  const lined = Object.fromEntries(names.map((name, i) => [name, lines?.[i]]));
  return { ports, imposed, required, feedback, transistors: lined };
}

describe('the sheets of the library', () => {
  it.each(entries.map((e) => e.path))('converts %s into a file without a finding', (path) => {
    const { file, report } = converted(path);
    const text = writeSheet(file!);
    const read = readSheet(JSON.parse(text));
    expect(read.findings).toEqual([]);
    expect(writeSheet(read.file!)).toBe(text);

    const { tooMany = [], notSet = [], loops, noLoops = [] } = LIBRARY[path] ?? {};
    expect(file!.feedback).toEqual(loops);
    const own = report.toSet.filter((t) => t.sheet === undefined);
    expect(own).toEqual([
      ...tooMany.map((node) => ({ what: `V(${node})`, why: 'too many' })),
      ...notSet.map((node) => ({ what: `V(${node})`, why: 'not set' })),
      ...noLoops.map((node) => ({ what: `feedback.${node}`, why: 'not set' })),
    ]);
    const said = JSON.stringify(file, (key, value: unknown) =>
      ['description', 'note', 'justification'].includes(key) ? undefined : value,
    );
    expect(said).not.toMatch(/__|pelgrom|"avt"|"abeta"/);
  });

  it('has a name for the own transistor of each sheet that has one', () => {
    const having = entries.filter(({ doc }) => ownLine(linesOf(doc))).map((e) => e.path);
    expect(Object.keys(OWN_NAMES).sort()).toEqual(having.sort());
  });

  it('states each decision of the five-transistor OTA once', () => {
    const { file, report } = converted('otas/five-transistor-ota');
    expect(circuitOf(file!)).toEqual({
      ports: ['vinp', 'vinn'],
      imposed: { vdd: 'VDD', vinp: 'CM_dc' },
      required: { 'V(out)': 'V_out_dc', 'in.id': 'tail.id*(1 + mir_err)/2' },
      feedback: { out: 'vinn' },
      transistors: {
        tail: 'type n, d tail, g vbn, s gnd, b gnd, L L_tail, W bias.ref.W',
        in: 'type n, d out, g vinn, s tail, b gnd, L L_in, gm_id gm_id_in',
        ldr: 'type p, d mir, g mir, s vdd, b vdd, L L_ld, gm_id gm_id_ld',
        inr: 'type n, d mir, g vinp, s tail, b gnd, L L_in, W in.W',
        ld: 'type p, d out, g mir, s vdd, b vdd, L L_ld, W ldr.W',
      },
    });
    const open = file!.params!.filter((p) => p.value === undefined);
    expect(open.map(({ name, owner, ...p }) => [name, owner, 'range' in p && p.range])).toEqual([
      ['mir_err', 'choice', { min: -0.98, max: 0.98 }],
    ]);
    expect(file!.equations).toContainEqual(
      expect.objectContaining({ name: 'CM_in', expr: 'V(tail) + inr.vgs' }),
    );
    expect(report.removed).toContainEqual({
      what: 'in.vds',
      is: 'V_out_dc - V(tail)',
      why: 'nodes',
    });
    expect(report.removed).toContainEqual({
      what: 'V(tail)',
      range: { min: 0.15, max: 0.8 },
      why: 'circuit',
    });
    expect(report.sweeps).toContainEqual({ choice: 'gm_id_in', min: 6, max: 18 });
  });

  it('imposes the ports that only take current, and requires the others', () => {
    const { file } = converted('stages/source-follower');
    expect(file!.imposed).toEqual({ vdd: 'VDD', in: 'V_in' });
    expect(converted('otas/inverter-based-ota').file!.required).toEqual({ 'V(out)': 'V_out_dc' });
  });

  it('puts the second placement of a pair on a line of its own', () => {
    const { transistors } = converted('applications/strongarm-comparator').file!;
    expect(transistors).toContainEqual({
      name: 'in_b',
      type: 'n',
      d: 'q',
      g: 'vinn',
      s: 'tail',
      b: 'gnd',
      placed: 'in',
    });
  });

  it('states the typed current of a diode as the current from outside, which a parent replaces', () => {
    expect(converted('mirrors-bias/pmos-bias-diode').file!.elements).toEqual([
      { name: 'i_vb', kind: 'I', between: ['vb', 'gnd'], value: 'I_d', testbench: true },
    ]);
    const { file, report } = converted('otas/folded-cascode-ota');
    const diode = file!.blocks!.find((b) => b.ref === 'mirrors-bias/pmos-bias-diode')!;
    expect(Object.keys(diode.params ?? {})).not.toContain('I_d');
    expect(report.removed.map((r) => r.what)).toContain(`${diode.name}.ref.id`);
  });
});

/** The small sheet of one transistor in a sheet of the earlier format. */
const small = (givens: Record<string, string>, polarity = 'n') => ({
  title: 'input',
  polarity,
  params: ['I_d', 'V_ds'].map((name) => ({ name, value: 1, role: 'spec' })),
  equations: [],
  checks: [],
  givens: { L: '1e-6', vds: 'V_ds', vsb: '0', ...givens },
});
/** A block that is one transistor. */
const part = (doc = small({ gm_id: '10', id: 'I_d' }), source = 'gnd') => ({
  name: 'm',
  doc,
  params: { I_d: 'I1', V_ds: 'V_out' },
  nodes: { d: 'out', g: 'in', s: source, b: source },
});
const old = (over: Record<string, unknown> = {}) => ({
  formatVersion: 2,
  title: 'amplifier',
  params: [
    { name: 'I1', value: 2e-5, unit: 'A', role: 'choice', min: 1e-6, max: 1e-4 },
    { name: 'V_out', value: 0.9, unit: 'V', role: 'spec' },
  ],
  equations: [{ name: 'A0', expr: 'm__gm/m__gds' }],
  checks: [],
  ports: ['in', 'out'],
  blocks: [part()],
  levels: { out: 'V_out' },
  ...over,
});
const convert = (
  sheet: unknown,
  kept: readonly string[] = [],
  options: Partial<ConvertOptions> = {},
) => convertSheet(sheet, { given: (s) => givenBut(s, kept), ...options });

describe('the statements of a transistor', () => {
  it('leaves out what the nodes and the currents give, and names each with its old expression', () => {
    const { file, report } = convert(old());
    expect(file!.transistors).toEqual([
      expect.objectContaining({ name: 'm', type: 'n', d: 'out', g: 'in', L: 1e-6, gm_id: 10 }),
    ]);
    expect(Object.keys(file!.transistors![0])).not.toContain('vds');
    expect(report.removed).toEqual(
      expect.arrayContaining([
        { what: 'm.vds', is: 'V_out', why: 'nodes' },
        { what: 'm.vsb', is: 0, why: 'nodes' },
        { what: 'm.id', is: 'I1', why: 'current' },
      ]),
    );
    expect(file!.equations).toEqual([{ name: 'A0', expr: 'm.gm/m.gds' }]);
  });

  it('keeps every typed voltage in a sheet that is not a circuit', () => {
    const { nodes: _, ...block } = part();
    const sheet = old({ ports: undefined, levels: undefined, blocks: [block] });
    const { file } = convert(sheet);
    expect(file!.transistors).toEqual([
      expect.objectContaining({ name: 'm', id: 'I1', vds: 'V_out', vsb: 0 }),
    ]);
  });

  it('turns a typed gate voltage into the voltage of the gate node', () => {
    const blocks = [part(small({ W: '1e-5', vgs: '0.6' }))];
    const { file } = convert(old({ blocks }), ['d:m.vgs']);
    expect(file!.imposed).toEqual({ out: 'V_out', in: 0.6 });
  });

  it('takes the size of a p-channel voltage without a sign, but not of one to the body', () => {
    const typed = (quantity: string, value: string) => {
      const point: Record<string, string> = quantity === 'vgs' ? {} : { gm_id: '10' };
      const doc = small({ W: '1e-5', ...point, [quantity]: value }, 'p');
      const block = { ...part(doc, 'vdd'), nodes: { d: 'out', g: 'in', s: 'vdd', b: 'well' } };
      const levels = { vdd: '1.8', out: 'V_out' };
      const { file, report } = convert(old({ blocks: [block], levels }), [`d:m.${quantity}`]);
      return { required: file!.required, toSet: report.toSet };
    };
    const gate = (is: unknown) => ({ required: { 'V(vdd) - V(in)': is }, toSet: [] });
    expect(typed('vgs', 'abs(V_ds)')).toEqual(gate('abs((V_out))'));
    expect(typed('vgs', 'V_ds')).toEqual(gate('abs(V_out)'));
    expect(typed('vgs', '-0.6')).toEqual(gate(0.6));
    expect(typed('vsb', '0')).toEqual({ required: { 'V(well) - V(vdd)': 0 }, toSet: [] });
    expect(typed('vsb', 'V_ds')).toEqual({
      required: undefined,
      toSet: [{ what: 'm.vsb', is: 'V_out', why: 'no form' }],
    });
  });
});

describe('the node voltages that a sheet types', () => {
  /** A transistor on the nodes `d g s`. */
  const on = (name: string, nodes: string, polarity = 'n', givens = {}) => {
    const [d, g, s] = nodes.split(' ');
    const doc = small({ gm_id: '10', id: 'I_d', ...givens }, polarity);
    return { ...part(doc), name, nodes: { d, g, s, b: s } };
  };
  const circuit = (blocks: unknown[], over: object = {}, kept: readonly string[] = []) => {
    const sheet = old({
      ports: ['in', 'vbp', 'out'],
      levels: { vdd: '1.8', out: 'V_out' },
      equations: [],
      blocks,
      ...over,
    });
    const { file, report } = convert(sheet, kept);
    return { file: file!, toSet: report.toSet };
  };
  const load = on('load', 'out vbp vdd', 'p');

  it('stay at each condition through the input that lowers the node', () => {
    const stage = circuit([on('m', 'out in gnd'), load]).file;
    expect(stage.required).toEqual({ 'V(out)': 'V_out' });
    expect(stage.feedback).toEqual({ out: 'in' });
    // Through a second stage, a rise of the first gate raises the output, so it is not that gate.
    const second = [on('m1', 'x in gnd'), on('d1', 'x x vdd', 'p'), on('m2', 'out x vdd', 'p')];
    const { file, toSet } = circuit([...second, on('i2', 'out bias gnd')]);
    expect(file.feedback).toBeUndefined();
    expect(toSet).toEqual([{ what: 'feedback.out', why: 'not set' }]);
  });

  it('keep the input that the sheet names', () => {
    const { file } = circuit([on('m', 'out in gnd'), load], { feedback: { out: 'vbp' } });
    expect(file.feedback).toEqual({ out: 'vbp' });
  });

  it('leave the loops to the designer where two outputs share an input', () => {
    const { file, toSet } = circuit(
      [on('a', 'out in gnd'), on('b', 'x in gnd'), load, on('c', 'x vbp vdd', 'p')],
      { levels: { vdd: '1.8', out: 'V_out', x: 'V_out' } },
    );
    expect(file.feedback).toBeUndefined();
    expect(toSet.map((t) => t.what)).toEqual(['feedback.out', 'feedback.x']);
  });

  it('stay as well where a transistor states one that the circuit does not give', () => {
    const levels = { vdd: '1.8' };
    const { file } = circuit([on('m', 'out in gnd'), load], { levels }, ['d:load.vds']);
    expect(file.required).toEqual({ 'V(vdd) - V(out)': 'abs(V_out)' });
    expect(file.feedback).toEqual({ out: 'in' });
  });

  it('stay between two nodes where one of the two stays, and are still to set where none does', () => {
    const input = on('m', 'x in gnd', 'n', { vds: '0.3' });
    const cascode = on('casc', 'out vcn x', 'n', { vds: '0.5' });
    const typed = (blocks: unknown[], kept: string[]) =>
      circuit(blocks, { ports: ['in', 'vcn', 'vbp', 'out'], levels: { vdd: '1.8' } }, kept);
    const both = typed([cascode, input, load], ['d:m.vds', 'd:casc.vds']);
    expect(both.file.required).toEqual({ 'V(out) - V(x)': 0.5, 'V(x)': 0.3 });
    expect(both.file.feedback).toEqual({ x: 'in', out: 'vcn' });
    expect(both.toSet).toEqual([]);
    const one = typed([cascode, input, load], ['d:casc.vds']);
    expect(one.file.feedback).toBeUndefined();
    expect(one.toSet).toEqual([{ what: 'V(out) - V(x)', why: 'not set' }]);
  });

  it('stay for a gate-source voltage only where the width is typed', () => {
    const typed = (source: string, size: object) => {
      const doc = small({ vgs: '0.6', ...size });
      const pair = { ...part(doc), nodes: { d: 'out', g: 'vinp', s: source, b: 'gnd' } };
      const levels = { vdd: '1.8', vinp: '0.9' };
      const over = { ports: ['vinp', 'vbn', 'vbp', 'out'], levels };
      return circuit([pair, on('tail', 't vbn gnd'), load], over, ['d:m.vgs']);
    };
    const loop = (source: string, size: object) => {
      const { file, toSet } = typed(source, size);
      return { feedback: file.feedback, toSet };
    };
    expect(loop('t', { W: '1e-5' })).toEqual({ feedback: { t: 'vbn' }, toSet: [] });
    expect(loop('t', { id: 'I_d' })).toEqual({ feedback: undefined, toSet: [] });
    expect(loop('gnd', { W: '1e-5' })).toEqual({ feedback: undefined, toSet: [] });
    expect(loop('gnd', { id: 'I_d' })).toEqual({
      feedback: undefined,
      toSet: [{ what: 'm.vgs', is: 0.6, why: 'no form' }],
    });
  });

  it('come from a source at a supply of resistors, and not in the middle of a divider', () => {
    const elements = [
      { name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 1e3 },
      { name: 'R2', kind: 'R', between: ['out', 'gnd'], value: 1e3 },
    ];
    const { file } = circuit([], { elements });
    expect(file.imposed).toEqual({ vdd: 1.8 });
    expect(file.required).toEqual({ 'V(out)': 'V_out' });
  });
});

describe('the values of a sheet', () => {
  it('writes logic and the natural logarithm in words, and keeps resistances in parallel', () => {
    const said = (expr: string) =>
      convert(old({ equations: [{ name: 'x', expr }] })).file!.equations![0].expr;
    expect(said('log (2)*log10(m__gm)')).toBe('ln (2)*log10(m.gm)');
    expect(said('!m__gm && V_out > 1')).toBe('(not m.gm) and V_out > 1');
    expect(said('!(!V_out > I1)')).toBe('(not ((not V_out) > I1))');
    expect(said('V_out > 1 || I1 > 1 ? 1 : 2')).toBe('V_out > 1 or I1 > 1 ? 1 : 2');
    expect(said('(1/m__gds || V_out/I1)*2')).toBe('(1/m.gds || V_out/I1)*2');
    expect(said('(m__ro || Rout)*2')).toBe('(m.ro || Rout)*2');
  });

  it('keeps the ends of a slider as data, and offers them as a range', () => {
    const { file, report } = convert(old());
    expect(file!.params![0]).toEqual({ name: 'I1', owner: 'choice', value: 2e-5, unit: 'A' });
    expect(file!.metadata).toEqual({ sweeps: { I1: { min: 1e-6, max: 1e-4 } } });
    expect(report.sweeps).toEqual([{ choice: 'I1', min: 1e-6, max: 1e-4 }]);
  });

  it('asks for the longest value of the one length that is open', () => {
    const open = (...names: string[]) =>
      old({
        params: names.map((name) => ({
          name,
          value: 5e-7,
          unit: 'm',
          role: 'choice',
          range: { min: 1e-7, max: 1e-6 },
          prefer: 'max',
        })),
        levels: undefined,
        blocks: [],
      });
    expect(convert(open('L1')).file!.goal).toEqual({ max: 'L1' });
    const { file, report } = convert(open('L1', 'L2'));
    expect(file!.goal).toBeUndefined();
    expect(report.toSet.map((t) => t.what)).toEqual(['L1', 'L2']);
  });
});

describe('the mismatch of a transistor', () => {
  const coefficients = (avt: number) => [
    { name: 'avt', value: avt, unit: 'V*m', role: 'spec' },
    { name: 'abeta', value: 1e-8, unit: 'm', role: 'spec' },
  ];
  const vos = (args: string, avt = 5e-9) => {
    const sheet = old();
    return convert({
      ...sheet,
      params: [...sheet.params, ...coefficients(avt)],
      equations: [{ name: 'vos', expr: `2*pelgrom_vos(avt, abeta, ${args})` }],
    });
  };

  it('is a quantity of the transistor, whose table has the coefficients', () => {
    const { file, report } = vos('m__W, 1e-6, m__gm_id');
    expect(file!.equations).toEqual([{ name: 'vos', expr: '2*m.vos_mm' }]);
    expect(file!.params!.map((p) => p.name)).toEqual(['I1', 'V_out']);
    expect(report.removed).toContainEqual({ what: 'avt', is: 5e-9, why: 'table' });
  });

  it('keeps the equation where the coefficients are those of the designer', () => {
    const { file, report } = vos('m__W, 1e-6, m__gm_id', 3e-9);
    expect(file!.equations![0].expr).toBe('2*pelgrom_vos(avt, abeta, m.W, 1e-6, m.gm_id)');
    expect(report.toSet).toContainEqual({ what: 'avt', is: 3e-9, why: 'coefficient' });
  });

  it('keeps the equation where its size is not that of one transistor', () => {
    const { file, report } = vos('2*m__W, 1e-6, m__gm_id');
    expect(file!.equations![0].expr).toContain('pelgrom_vos(');
    expect(report.toSet.map((t) => t.what)).toEqual(['avt', 'abeta']);
  });
});

describe('the sheets of the blocks', () => {
  const REF = 'mirrors-bias/nmos-bias-reference';
  const bias = (name: string, over: Record<string, unknown> = {}) => ({
    name,
    ref: REF,
    ports: { vdd: 'vdd', vb: name },
    params: { I_ref: 'I1' },
    ...over,
  });
  const changed = { ...entries.find((e) => e.path === REF)!.doc, title: 'changed reference' };

  it('come with the file, and one from the library keeps its version', () => {
    const options = { library: REFS, versionOf: () => '1-abc' };
    const { file } = convert(old({ blocks: [bias('a'), bias('b')] }), [], options);
    expect(file!.sheets).toEqual([
      { name: REF, libraryVersion: '1-abc', sheet: expect.objectContaining({ formatVersion: 3 }) },
    ]);
    expect(file!.blocks!.map((b) => b.ref)).toEqual([REF, REF]);
  });

  it('get two names where two blocks have different sheets under one name', () => {
    const blocks = [bias('a'), bias('b', { doc: changed })];
    const { file, report } = convert(old({ blocks }), [], {
      library: REFS,
      versionOf: () => '1-abc',
    });
    expect(file!.blocks!.map((b) => b.ref)).toEqual([REF, `${REF}-2`]);
    expect(file!.sheets!.map((s) => [s.name, s.libraryVersion])).toEqual([
      [REF, '1-abc'],
      [`${REF}-2`, undefined],
    ]);
    expect(report.removed).toContainEqual({ what: 'b.ref', is: REF, why: 'other sheet' });
  });

  it('have the whole path of the library as their name, also where a block gives the last part', () => {
    const short = bias('a', { ref: 'nmos-bias-reference' });
    const { file } = convert(old({ blocks: [short, bias('b')] }), [], { library: REFS });
    expect(file!.sheets!.map((s) => s.name)).toEqual([REF]);
    expect(file!.blocks!.map((b) => b.ref)).toEqual([REF, REF]);
    expect(file!.sheets![0].sheet.transistors!.map((t) => t.name)).toEqual(['ref']);
  });

  it('get each value under its new name, also one with the name of a key that holds text', () => {
    const params = { I_ref: 'I1', note: 'a__W', width: 'a__W' };
    const sheet = { ...changed, params: [...changed.params, { name: 'note', value: 1 }] };
    const blocks = [bias('a'), bias('b', { doc: sheet, params }), bias('c', { ref: 'x', params })];
    const { file } = convert(old({ blocks }), [], { library: REFS });
    expect(file!.blocks!.map((b) => [b.params?.note, b.params?.width])).toEqual([
      [undefined, undefined],
      ['a.ref.W', undefined],
      ['a.ref.W', 'a.ref.W'],
    ]);
  });

  it('are still to find where neither the block nor the library has one', () => {
    const { file, report } = convert(old({ blocks: [bias('a')] }));
    expect(file!.sheets).toBeUndefined();
    expect(report.toSet).toEqual([{ what: 'a', is: REF, why: 'no sheet' }]);
  });
});

describe('a library that is in the new format', () => {
  const files = entries.map(({ path, doc }) => ({
    path,
    doc: convertSheet(doc, { ...inLibrary, path }).file as unknown as SheetDoc,
  }));
  const library = buildSheetRefIndex(files);

  it.each(entries.filter((e) => e.doc.blocks?.length).map((e) => e.path))(
    'gives the file of %s that the old library gives',
    (path) => {
      const { doc } = entries.find((e) => e.path === path)!;
      const { file, report } = convertSheet(doc, { ...inLibrary, library, path });
      expect(file).toEqual(converted(path).file);
      expect(report.toSet).toEqual(converted(path).report.toSet.filter((t) => !t.sheet));
    },
  );

  const REF = 'mirrors-bias/nmos-bias-reference';
  const withBias = (file: unknown) =>
    convert(
      old({
        blocks: [
          { name: 'a', ref: REF, ports: { vdd: 'vdd', vb: 'a' }, params: { I_ref: 'I1', x: '2' } },
        ],
        equations: [{ name: 'y', expr: 'a__W' }],
      }),
      [],
      { library: buildSheetRefIndex([{ path: REF, doc: file as SheetDoc }]) },
    );
  const bias = files.find((f) => f.path === REF)!.doc as unknown as FileSheet;

  it('passes a value that any key of the block reads, and names one that the block does not have', () => {
    const { file, report } = withBias(bias);
    expect(file!.blocks![0].params).toEqual({ I_ref: 'I1' });
    expect(file!.equations).toEqual([{ name: 'y', expr: 'a.ref.W' }]);
    expect(report.removed).toContainEqual({ what: 'a.x', is: 2, why: 'unread' });

    const x = { name: 'x', owner: 'spec', value: 0.05 };
    const own = { ...bias, params: [...bias.params!, x], imposed: { vdd: 'x' } };
    const passed = (over: object) => withBias({ ...own, ...over }).file!.blocks![0].params?.x;
    expect(passed({})).toBeUndefined();
    expect(passed({ headroom: { min: 'x', kind: 'advisory' } })).toBe(2);
    // The goal of a sheet is not there where the sheet is a block.
    expect(passed({ goal: { min: 'x*ref.W' } })).toBeUndefined();
  });

  it('lists a block whose file has a mistake in it as one without a sheet', () => {
    const { report } = withBias({ ...bias, params: 5 });
    expect(report.toSet).toContainEqual({ what: 'a', is: REF, why: 'no sheet' });
  });
});

describe('what comes in', () => {
  it('gives a file of this format back as it is', () => {
    const sheet = example('five-transistor-ota');
    expect(convert(sheet)).toEqual({ file: sheet, report: { removed: [], toSet: [], sweeps: [] } });
  });

  it('refuses what is not a sheet, with the reason', () => {
    for (const raw of [undefined, null, 5, 'sheet', [], {}, { formatVersion: 9, title: 't' }]) {
      const { file, refused } = convert(raw);
      expect(file).toBeUndefined();
      expect(refused).toMatch(/\.$/);
    }
  });

  it('names each part of a damaged sheet that it leaves out', () => {
    const { file, report } = convert(old({ equations: [{ name: 'A0' }, 7] }));
    expect(file).toBeDefined();
    expect(report.toSet.some((t) => t.why === 'damaged')).toBe(true);
  });

  const VALUES = [null, 0, -1, '', 'nosuch', '1/0', '+* 2', '((', 'a__b__c', [], {}, [null], true];
  const holders = (x: unknown): Record<string, unknown>[] =>
    typeof x === 'object' && x !== null && Object.keys(x).length
      ? [x as Record<string, unknown>, ...Object.values(x).flatMap(holders)]
      : [];

  it.each([1, 2, 3, 4])(
    'gives a file or a reason for a random change of a sheet, set %i',
    (seed) => {
      const next = numbersFrom(seed);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
      for (let i = 0; i < 150; i++) {
        const { path, doc } = pick(entries);
        const sheet = structuredClone(doc) as unknown as Record<string, unknown>;
        for (let n = 0; n < 1 + 2 * next(); n++) {
          const holder = pick(holders(sheet));
          const key = pick(Object.keys(holder));
          const how = next();
          if (how < 0.4) holder[key] = structuredClone(pick(VALUES));
          else if (how < 0.7 && !Array.isArray(holder)) delete holder[key];
          else if (how < 0.85) holder[key] = structuredClone(pick(holders(sheet)));
          else holder[key] = `${String(holder[key])} + nosuch`;
        }
        const share = next();
        const given = (s: LinedSheet): Given => ({
          repeated: new Set([...givenBut(s, []).repeated].filter(() => next() < share)),
        });
        const { file, refused } = convertSheet(sheet, { given, library: REFS, path });
        expect(file === undefined).toBe(refused !== undefined);
        if (file) expect(() => readSheet(JSON.parse(writeSheet(file)))).not.toThrow();
      }
    },
  );
});
