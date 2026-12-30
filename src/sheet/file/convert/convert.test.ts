// Converting a sheet of an earlier format: what the new file states, what the report names, and that
// each sheet of the library and each damaged sheet comes through.

import { describe, expect, it } from 'vitest';
import { countStatements, type StatementCount } from '../../count';
import { versionOf } from '../compare';
import { convertSheet, OWN_NAMES, type ConvertOptions } from './convert';
import { numbersFrom } from '../file.fixtures';
import { FIND, type FileParam, type FileSheet, type FileSized } from '../form';
import { copyOf } from '../library';
import { OLDER_LIBRARY as LIBRARY } from './older.fixtures';
import { readSheet } from '../read';
import { writeSheet } from '../write';
import type { SheetCheck } from '../../types';

const entries = [...LIBRARY].map(([path, doc]) => ({ path, doc }));

/** The input that a loop drives, for each node of a library sheet that keeps its voltage at each condition. */
const LOOPS: Readonly<Record<string, Record<string, string>>> = {
  'applications/ldo-pass-device-error-amp': { out: 'vg' },
  'multistage/class-ab-output-monticelli': { out: 'gn' },
  'multistage/fd-telescopic-ota': { outn: 'vbp', outp: 'vbp' },
  'multistage/fd-two-stage-ota': { outp: 'vbp', outn: 'vbp' },
  'multistage/two-stage-cascode-comp-ota': { out: 'vinn' },
  'multistage/two-stage-miller-ota': { out: 'vinn' },
  'otas/current-mirror-ota': { out: 'vinn' },
  'otas/five-transistor-ota': { out: 'vinn' },
  'otas/folded-cascode-ota': { out: 'vinn' },
  'otas/gain-boosted-cascode-ota': { out: 'vinn', a: 'vgn', b: 'vgp' },
  'otas/inverter-based-ota': { out: 'in' },
  'otas/telescopic-cascode-ota': { out: 'vinn' },
  'stages/cascode-cs-amp': { out: 'vbp' },
  'stages/cmos-inverter-amp': { out: 'in' },
  'stages/cs-amp-current-source-load': { out: 'in' },
};

const converted = (path: string) =>
  convertSheet(entries.find((e) => e.path === path)!.doc, { library: LIBRARY, path });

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

    expect(file!.feedback).toEqual(LOOPS[path]);
    expect(report.toSet).toEqual([]);
    const said = JSON.stringify(file, (key, value: unknown) =>
      ['description', 'note', 'justification'].includes(key) ? undefined : value,
    );
    expect(said).not.toMatch(/__/);
  });

  it('marks what the tool finds, and names each of these as empty without its mark', () => {
    const places: Record<string, string[]> = {};
    for (const { path } of entries) {
      const file = converted(path).file!;
      const { params = [], imposed = {} } = file;
      const { left } = countStatements(readSheet(file).lines!);
      const without = [
        ...params.flatMap((p) => {
          // A range alone is a limit where a requirement gives the value.
          const { value, range: _, ...empty } = p as FileParam & { range?: unknown };
          const list = params.map((x) => (x === p ? empty : x));
          return value === FIND ? [[p.name, { ...file, params: list }] as const] : [];
        }),
        ...Object.keys(imposed).flatMap((node) => {
          const { [node]: value, ...rest } = imposed;
          return value === FIND ? [[`V(${node})`, { ...file, imposed: rest }] as const] : [];
        }),
      ];
      for (const [name, sheet] of without) {
        (places[path] ??= []).push(name);
        const now = countStatements(readSheet(sheet).lines!).left;
        expect(now, `${path} ${name}`).toHaveLength(left.length + 1);
        const place = name.replace(/^V\((\w+)\)$/, '$1');
        expect(now.map(({ at }) => at.name)).toContain(place);
      }
    }
    expect(places).toEqual({
      'applications/sc-settling-to-ota-spec': ['beta'],
      'mirrors-bias/beta-multiplier-bias': ['mir_err'],
      'multistage/class-ab-output-monticelli': ['V(gp)'],
      'multistage/flipped-voltage-follower': ['V(vin)'],
      'multistage/super-source-follower': ['V(vin)'],
      'multistage/two-stage-cascode-comp-ota': ['out_share', 'V(vcas)'],
      'multistage/two-stage-miller-ota': ['out_share'],
      'otas/current-mirror-ota': ['out_share'],
      'otas/five-transistor-ota': ['mir_err'],
      'otas/folded-cascode-ota': ['out_share'],
      'otas/gain-boosted-cascode-ota': ['out_share', 'V(bi)'],
      'otas/telescopic-cascode-ota': ['out_share'],
      'stages/cascode-cs-amp': ['V(in)'],
      'stages/common-gate': ['V(vg)'],
      'stages/cs-amp-current-source-load': ['V(vbp)'],
      'stages/cs-amp-diode-load': ['V(in)'],
      'stages/cs-amp-resistive-load': ['V(in)'],
      'stages/source-degenerated-cs-amp': ['V(in)'],
    });
  });

  it('has the same count for every order of the entries in the file', () => {
    const random = numbersFrom(11);
    const shuffled = <T>(list: readonly T[]): T[] =>
      list
        .map((x) => [random(), x] as const)
        .sort(([a], [b]) => a - b)
        .map(([, x]) => x);
    /** The value with each list and each object in another order. The two ends of a component stay. */
    const mixed = (value: unknown, key = ''): unknown => {
      if (key === 'between' || typeof value !== 'object' || value === null) return value;
      return Array.isArray(value)
        ? shuffled(value.map((x: unknown) => mixed(x)))
        : Object.fromEntries(shuffled(Object.entries(value)).map(([k, v]) => [k, mixed(v, k)]));
    };
    const counted = (file: unknown): StatementCount => countStatements(readSheet(file).lines!);
    for (const { path } of entries) {
      const file = converted(path).file!;
      // Without one of its values, a sheet has an empty field and more than one place to set it.
      const { params = [] } = file;
      const i = Math.floor(random() * params.length);
      const { value: _, ...empty } = params[i] ?? {};
      const less = { ...file, params: params.map((p, k) => (k === i ? empty : p)) };
      for (const sheet of [file, less])
        for (let k = 0; k < 3; k++) expect(counted(mixed(sheet)), path).toEqual(counted(sheet));
    }
  });

  it('has a name for the own transistor of each sheet that has one', () => {
    const having = entries.filter(({ doc }) => doc.givens).map((e) => e.path);
    expect(Object.keys(OWN_NAMES).sort()).toEqual(having.sort());
  });

  it('requires the mean of the outputs of a fully differential OTA', () => {
    const nodes = { vdd: 'VDD', vinp: 'CM_dc', vinn: 'CM_dc' };
    const telescopic = converted('multistage/fd-telescopic-ota').file!;
    expect(telescopic.imposed).toEqual(nodes);
    expect(telescopic.required).toEqual({ '(V(outn) + V(outp))/2': 'V_out' });
    const twoStage = converted('multistage/fd-two-stage-ota').file!;
    expect(twoStage.imposed).toEqual(nodes);
    expect(twoStage.required).toEqual({ '(V(outp) + V(outn))/2': 'V_out2' });
  });

  it('leaves outputs that only ideal current sources join to a supply to the test bench', () => {
    const doc = LIBRARY.get('applications/gm-c-filter-pole')!;
    const { file, report } = convertSheet(doc);
    expect(file!.imposed).toMatchObject({ outp: 'CM_dc', outn: 'CM_dc' });
    expect(file!.required).toBeUndefined();
    expect(report.toSet).toEqual([]);
    // A resistor sets the level of an output, so the circuit has to reach its voltage.
    const loads = doc.elements!.map((e) =>
      /^iload/.test(e.name) ? { ...e, kind: 'R' as const, value: '1e5' } : e,
    );
    expect(convertSheet({ ...doc, elements: loads }).file!.imposed).not.toHaveProperty('outp');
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
    const open = file!.params!.filter((p) => p.value === FIND);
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
  });

  it('imposes the ports that only take current, and requires the others', () => {
    const { file } = converted('stages/source-follower');
    expect(file!.imposed).toEqual({ vdd: 'VDD', in: 'V_in' });
    expect(converted('otas/inverter-based-ota').file!.required).toEqual({ 'V(out)': 'V_out_dc' });
  });

  it('imposes nothing at a gate between capacitors, which a source would hold still', () => {
    const { imposed, ports } = converted('applications/sc-settling-to-ota-spec').file!;
    expect({ imposed, ports }).toEqual({ imposed: { out: 'V_out_dc' }, ports: ['x'] });
  });

  it('imposes the typed drain voltage of a mirror output, whose current has no other way', () => {
    const alone = converted('mirrors-bias/nmos-mirror-output').file!;
    expect(alone.imposed).toEqual({ vb: 'vgs_ref', out: 'vds' });
    // The mirrors of the library that type the voltage of this node get the same.
    expect(converted('mirrors-bias/simple-mirror').file!.imposed).toEqual({ out: 'V_out' });
  });

  it('has a port for each gate whose typed voltage the circuit gives', () => {
    const portsOf = (path: string) => converted(path).file!.ports;
    expect(portsOf('multistage/flipped-voltage-follower')).toEqual(['vin']);
    expect(portsOf('multistage/super-source-follower')).toEqual(['vin']);
    expect(portsOf('multistage/two-stage-cascode-comp-ota')).toEqual(['vinp', 'vinn', 'vcas']);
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
  provides: ['id'],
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
const convert = (sheet: unknown, options: ConvertOptions = {}) => convertSheet(sheet, options);

describe('the statements of a transistor', () => {
  it('leaves out what the nodes and the currents give, and names each with its old expression', () => {
    const elements = [{ name: 'Ib', kind: 'I', between: ['vdd', 'out'], value: 'I1' }];
    const { file, report } = convert(old({ elements }));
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
    // Without the source, nothing but the transistor states the current.
    expect(convert(old()).file!.transistors).toEqual([expect.objectContaining({ id: 'I1' })]);
  });

  it('leaves out that a gm/ID is below the most that the table reaches, which the tool says', () => {
    const checks = [
      { id: 'limit', kind: 'physical', lhs: 'm__gm_id', op: '<=', rhs: 'm__ceiling' },
      { id: 'room', kind: 'physical', lhs: 'm__ceiling', op: '>=', rhs: '20' },
    ];
    const { file, report } = convert(old({ checks }));
    expect(file!.checks!.map(({ id }) => id)).toEqual(['room']);
    expect(report.removed).toContainEqual({ what: 'm.gm_id', why: 'limit' });
    // The same with the name of the value that sets the gm/ID.
    const mirror = converted('mirrors-bias/nmos-bias-reference');
    expect(JSON.stringify(mirror.file!.checks ?? [])).not.toContain('ceiling');
  });

  it('keeps every typed voltage in a sheet that is not a circuit', () => {
    const { nodes: _, ...block } = part();
    const sheet = old({ ports: undefined, levels: undefined, blocks: [block] });
    const { file } = convert(sheet);
    expect(file!.transistors).toEqual([
      expect.objectContaining({ name: 'm', id: 'I1', vds: 'V_out', vsb: 0 }),
    ]);
  });

  it('names a supply that only the expressions of the old sheet have', () => {
    const elements = [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 'R' }];
    const block = { ...part(), params: { ...part().params, V_ds: '1.8 - I1*R' } };
    const params = [...old().params, { name: 'R', value: 5e4, unit: 'ohm', role: 'choice' }];
    const { report } = convert(old({ params, elements, blocks: [block], levels: undefined }));
    expect(report.toSet).toEqual([{ what: 'V(vdd)', why: 'not set' }]);
  });

  it('turns a typed gate voltage into the voltage of the gate node', () => {
    const blocks = [part(small({ W: '1e-5', vgs: '0.6' }))];
    const { file } = convert(old({ blocks }));
    expect(file!.imposed).toEqual({ out: 'V_out', in: 0.6 });
  });

  it('takes the size of a p-channel voltage without a sign, but not of one to the body', () => {
    const typed = (quantity: string, value: string) => {
      const [point, b] = quantity === 'vgs' ? [{}, 'vdd'] : [{ gm_id: '10' }, 'well'];
      const doc = small({ W: '1e-5', ...point, [quantity]: value }, 'p');
      const block = { ...part(doc, 'vdd'), nodes: { d: 'out', g: 'in', s: 'vdd', b } };
      const levels = { vdd: '1.8', out: 'V_out' };
      const ports = ['in', 'out', 'well'];
      const { file, report } = convert(old({ blocks: [block], levels, ports }));
      return { required: file!.required, toSet: report.toSet };
    };
    const gate = (is: unknown) => ({ required: { 'V(vdd) - V(in)': is }, toSet: [] });
    expect(typed('vgs', 'abs(V_ds)')).toEqual(gate('abs(V_out)'));
    expect(typed('vgs', 'V_ds')).toEqual(gate('abs(V_out)'));
    expect(typed('vgs', '-0.6')).toEqual(gate(0.6));
    expect(typed('vsb', '0')).toEqual({ required: { 'V(well) - V(vdd)': 0 }, toSet: [] });
    expect(typed('vsb', 'V_ds')).toEqual({
      required: undefined,
      toSet: [
        { what: 'm.vsb', is: 'V_out', why: 'no form' },
        { what: 'V(well)', why: 'not set' },
      ],
    });
  });
});

describe('the node voltages that a sheet types', () => {
  /** A transistor on the nodes `d g s`, with what it states beside its length and its voltages. */
  const on = (
    name: string,
    nodes: string,
    polarity = 'n',
    givens: Record<string, string | undefined> = { gm_id: '10', id: 'I_d' },
    current = 'I1',
  ) => {
    const [d, g, s] = nodes.split(' ');
    const doc = small(givens as Record<string, string>, polarity);
    const params = { I_d: current, V_ds: 'V_out' };
    return { ...part(doc), name, params, nodes: { d, g, s, b: s } };
  };
  const circuit = (blocks: unknown[], over: object = {}) => {
    const sheet = old({
      ports: ['in', 'vbp', 'out'],
      levels: { vdd: '1.8', out: 'V_out' },
      equations: [],
      blocks,
      ...over,
    });
    // A given that is undefined is not in the sheet.
    const { file, report } = convert(JSON.parse(JSON.stringify(sheet)));
    return { file: file!, toSet: report.toSet };
  };
  const load = on('load', 'out vbp vdd', 'p');

  it('stay at each condition through the input that lowers the node', () => {
    const stage = circuit([on('m', 'out in gnd'), load]).file;
    expect(stage.required).toEqual({ 'V(out)': 'V_out' });
    expect(stage.feedback).toEqual({ out: 'in' });
    // Through a second stage, a rise of the first gate raises the output, so it is not that gate.
    const first = [on('m1', 'x in gnd'), on('d1', 'x x vdd', 'p')];
    const second = on('m2', 'out x vdd', 'p', { W: '1e-5', id: 'I_d' });
    const { file, toSet } = circuit([...first, second, on('i2', 'out bias gnd')]);
    expect(file.feedback).toBeUndefined();
    // Nothing drives the last gate, and it is not a port.
    expect(toSet).toEqual(['feedback.out', 'V(bias)'].map((what) => ({ what, why: 'not set' })));
  });

  it('stay through the transistor of the sheet itself where a load has its gate equally near', () => {
    const over = { nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' }, polarity: 'n' };
    const givens = { L: '1e-6', gm_id: '10', id: 'I1', vds: 'V_out' };
    expect(circuit([load], { ...over, givens }).file.feedback).toEqual({ out: 'in' });
  });

  it('are stated once where the gate of a cascode in the sheet itself holds one', () => {
    const value = { name: 'V_x', value: 0.3, unit: 'V', role: 'choice', hold: 'V_x + vgs' };
    const input = on('m', 'x in gnd');
    const { file, toSet } = circuit([{ ...input, params: { I_d: 'I1', V_ds: 'V_x' } }], {
      params: [...old().params, value],
      ports: ['in'],
      polarity: 'n',
      nodes: { d: 'out', g: 'vcn', s: 'x', b: 'gnd' },
      givens: { L: '1e-6', gm_id: '10', id: 'm__id', vds: 'V_out - V_x', vsb: 'V_x' },
      levels: { out: 'V_out', vcn: 'V_x + vgs' },
    });
    expect(file.required).toEqual({ 'V(x)': 'V_x' });
    expect(file.imposed).toEqual({ out: 'V_out', in: FIND, vcn: FIND });
    expect(toSet).toEqual([]);
  });

  it('keep the input that the sheet names', () => {
    const { file } = circuit([on('m', 'out in gnd'), load], { feedback: { out: 'vbp' } });
    expect(file.feedback).toEqual({ out: 'vbp' });
  });

  it('leave the loops to the designer where two outputs share an input', () => {
    const same = { vgs: '0.6', id: 'I_d' };
    const { file, toSet } = circuit(
      [
        on('a', 'out in gnd'),
        on('b', 'x in gnd', 'n', same),
        load,
        on('c', 'x vbp vdd', 'p', same),
      ],
      { levels: { vdd: '1.8', out: 'V_out', x: 'V_out' } },
    );
    expect(file.feedback).toBeUndefined();
    expect(toSet.map((t) => t.what)).toEqual(['feedback.out', 'feedback.x']);
  });

  describe('at the outputs of two equal halves', () => {
    /** A pair with its loads, on two halves of one size. The inputs come from outside too. */
    const halves = (outn: string, over: object = {}) => {
      const both = (block: ReturnType<typeof on>, nodes: string) => {
        const [d, g, s] = nodes.split(' ');
        return { ...block, nodes: [block.nodes, { ...block.nodes, d, g, s }] };
      };
      const point = { gm_id: '10', id: 'I_d', vds: undefined };
      const pair = both(on('m', 'outn vinp tail', 'n', point), 'outp vinn tail');
      const loads = both(on('load', 'outn vbp vdd', 'p', point), 'outp vbp vdd');
      const tail = on('tail', 'tail vbn gnd', 'n', point, 'm__id*2');
      const levels = { vdd: '1.8', vbn: '0.6', outp: 'V_out', outn };
      const ports = ['vinp', 'vinn', 'vbn', 'vbp'];
      return circuit([pair, loads, tail], { ports, levels, ...over });
    };

    it('stay as their mean, through the gate that moves both the same way', () => {
      const { file, toSet } = halves('V_out');
      expect(file.required).toEqual({ '(V(outp) + V(outn))/2': 'V_out' });
      expect(file.feedback).toEqual({ outp: 'vbp', outn: 'vbp' });
      expect(toSet.filter(({ what }) => what.startsWith('feedback'))).toEqual([]);
    });

    it('stay apart where the sheet types two values', () => {
      const { file } = halves('1');
      expect(file.required).toEqual({ 'V(outp)': 'V_out', 'V(outn)': 1 });
      expect(file.feedback).toEqual({ outp: 'vinn', outn: 'vinp' });
    });

    it('stay apart where a transistor below the outputs differs', () => {
      const under = (gm_id: string) => {
        const both = (block: ReturnType<typeof on>, d: string, s: string) => ({
          ...block,
          nodes: [block.nodes, { ...block.nodes, d, s }],
        });
        const point = { gm_id: '10', id: 'I_d', vds: undefined };
        const cascodes = both(on('casc', 'outn vcn x', 'n', point), 'outp', 'y');
        const loads = both(on('load', 'outn vbp vdd', 'p', point), 'outp', 'vdd');
        const pair = [
          on('m', 'x vinp tail', 'n', point),
          on('m2', 'y vinn tail', 'n', { ...point, gm_id }),
        ];
        const tail = on('tail', 'tail vbn gnd', 'n', point, 'm__id + m2__id');
        const levels = { vdd: '1.8', vbn: '0.6', vcn: '1.2', outp: 'V_out', outn: 'V_out' };
        const ports = ['vinp', 'vinn', 'vbn', 'vbp'];
        return circuit([...pair, cascodes, loads, tail], { ports, levels }).file.required;
      };
      expect(under('12')).toEqual({ 'V(outp)': 'V_out', 'V(outn)': 'V_out' });
    });

    it('have no loop where no gate moves both the same way', () => {
      const levels = { vdd: '1.8', vbn: '0.6', vbp: '1', outp: 'V_out', outn: 'V_out' };
      const { file, toSet } = halves('V_out', { levels });
      expect(file.feedback).toBeUndefined();
      expect(toSet.slice(0, 2).map(({ what }) => what)).toEqual(['feedback.outp', 'feedback.outn']);
    });
  });

  it('stay as well where a transistor states one that the circuit does not give', () => {
    const levels = { vdd: '1.8' };
    const { file } = circuit([load, on('m', 'out in gnd')], { levels });
    expect(file.required).toEqual({ 'V(vdd) - V(out)': 'abs(V_out)' });
    expect(file.feedback).toEqual({ out: 'vbp' });
  });

  it('stay between two nodes where one of the two stays, and are still to set where none does', () => {
    const typed = (vds: string | undefined) => {
      const point = { gm_id: '10', id: 'I_d' };
      const cascode = on('casc', 'out vcn x', 'n', { ...point, vds: '0.5' });
      const input = on('m', 'x in gnd', 'n', { ...point, vds });
      const top = on('load', 'out vbp vdd', 'p', { ...point, vds: undefined });
      const over = { ports: ['in', 'vcn', 'vbp', 'out'], levels: { vdd: '1.8' } };
      return circuit([cascode, input, top], over);
    };
    const both = typed('0.3');
    expect(both.file.required).toEqual({ 'V(out) - V(x)': 0.5, 'V(x)': 0.3 });
    // An amplifier that holds the source of a cascode drives the gate of the cascode.
    expect(both.file.feedback).toEqual({ x: 'vcn', out: 'vbp' });
    expect(both.toSet).toEqual([]);
    const one = typed(undefined);
    expect(one.file.feedback).toBeUndefined();
    expect(one.toSet).toEqual([
      { what: 'V(out) - V(x)', why: 'not set' },
      { what: 'V(vcn)', why: 'not set' },
    ]);
  });

  it('stay for a gate-source voltage only where the width is typed', () => {
    const loop = (source: string, size: Record<string, string>) => {
      const pair = on('m', `out vinp ${source}`, 'n', { vds: undefined, vgs: '0.6', ...size });
      const point = { gm_id: '10', id: 'I_d' };
      const top = on('load', 'out vbp vdd', 'p', point, 'm__id');
      const tail = source === 't' ? [on('tail', 't vbn gnd', 'n', point, 'm__id')] : [];
      const levels = { vdd: '1.8', out: 'V_out', ...(source === 't' ? { vinp: '0.9' } : {}) };
      const over = { ports: ['vinp', 'vbn', 'vbp', 'out'], levels };
      const { file, toSet } = circuit([pair, ...tail, top], over);
      return { feedback: file.feedback?.t, toSet };
    };
    expect(loop('t', { W: '1e-5' })).toEqual({ feedback: 'vbn', toSet: [] });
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
  it('keeps a typed current where the condition of a searched voltage repeats a law', () => {
    const convertedWith = (lhs: string, rhs: string) => {
      const node = { name: 'V_s', value: 0.2, unit: 'V', min: 0.05, max: 1.7 };
      const block = { ...part(), nodes: { d: 'vdd', g: 'in', s: 's', b: 'gnd' } };
      const given = { ...block.params, V_ds: '1.8 - V_s' };
      const { file, report } = convert(
        old({
          params: [
            { name: 'I1', value: 2e-5, unit: 'A', role: 'choice' },
            { name: 'RS', value: 1e4, unit: 'Ω', role: 'choice' },
            { ...node, designConstraint: { lhs, rhs } },
          ],
          blocks: [{ ...block, params: given }],
          elements: [{ name: 'R1', kind: 'R', between: ['s', 'gnd'], value: 'RS' }],
          ports: ['in'],
          levels: { vdd: '1.8' },
        }),
      );
      expect(report.toSet).toEqual([]);
      return [(file!.transistors![0] as FileSized).id, file!.required];
    };
    for (const [lhs, rhs] of [
      ['V_s', 'm__id*RS'],
      ['V_s/RS', 'm__id'],
      ['1.8 - V_s', '1.8 - m__id*RS'],
    ])
      expect(convertedWith(lhs, rhs), lhs).toEqual(['I1', undefined]);
    // This one sets the current instead.
    expect(convertedWith('V_s', '0.3')).toEqual([undefined, { 'V(s)': 0.3 }]);
  });

  it('gives each result the bias of the circuit, and not the one that is typed for the design', () => {
    const saidIn = (path: string, name: string) => {
      const { equations = [], checks = [], transistors = [] } = converted(path).file!;
      const equation = equations.find((e) => e.name === name)?.expr;
      const check = checks.find((c) => c.id === name);
      return [equation ?? [check?.lhs, check?.rhs], transistors] as const;
    };
    // The current of the inverter changes with the conditions, and the statement of it stays typed.
    const [slew, inverter] = saidIn('otas/inverter-based-ota', 'SR');
    expect(slew).toBe('n.id/CL');
    expect(inverter[0]).toMatchObject({ name: 'n', id: 'I_bias' });
    const [headroom] = saidIn('multistage/flipped-voltage-follower', 'branch-headroom');
    expect(headroom).toContain('headroom + V(out)');
    const follower = LIBRARY.get('stages/source-follower')!;
    const least: SheetCheck = { id: 'least', kind: 'spec', lhs: 'gm_id', op: '>=', rhs: '5' };
    const { file } = convert({ ...follower, checks: [least] }, { library: LIBRARY });
    expect(file!.checks).toMatchObject([{ lhs: 'M1.gm_id', rhs: 5 }]);
    expect(file!.transistors![0]).toMatchObject({ name: 'M1', gm_id: 'gm_id' });
  });

  it('gives a result the bias of a transistor whose small sheet has a value of that name', () => {
    const doc = {
      ...small({ L: 'L', gm_id: 'gm_id', id: 'I_d' }),
      params: ['L', 'gm_id', 'I_d', 'V_ds'].map((name) => ({ name, value: 1, role: 'spec' })),
      provides: ['gm_id', 'L', 'I_d'],
    };
    const block = { ...part(doc), params: { L: '1e-6', gm_id: '12', I_d: 'I1', V_ds: 'V_out' } };
    const read = ['m__gm_id', 'm__L', 'm__I_d'];
    const equations = read.map((expr, i) => ({ name: `x${i}`, expr: `${expr}*2` }));
    const { file } = convert(old({ blocks: [block], equations }));
    // The current that is typed stays at each condition, and so does the length.
    expect(file!.equations!.map((e) => e.expr)).toEqual(['m.gm_id*2', '0.000001*2', 'I1*2']);
  });

  it('names a held value that a parent reads, because its name stands for the typed one', () => {
    const { doc } = entries.find((e) => e.path === 'multistage/flipped-voltage-follower')!;
    const provides = [...(doc.provides ?? []), 'V_out'];
    const { file, report } = convertSheet({ ...doc, provides }, { library: LIBRARY });
    expect(file!.provides).toContain('V_out');
    expect(report.toSet).toContainEqual({ what: 'V_out', is: 'V(out)', why: 'no form' });
  });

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

  it('keeps the ends of a slider as those of a sweep', () => {
    const { file } = convert(old());
    expect(file!.params![0]).toEqual({ name: 'I1', owner: 'choice', value: 2e-5, unit: 'A' });
    expect(file!.metadata).toEqual({ sweeps: { I1: { min: 1e-6, max: 1e-4 } } });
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
          found: { value: 4e-7, for: '1-abc' },
        })),
        levels: undefined,
        blocks: [],
      });
    const one = convert(open('L1'));
    expect(one.file!.goal).toEqual({ max: 'L1' });
    expect(one.file!.params).toEqual([
      { name: 'L1', owner: 'choice', value: FIND, unit: 'm', range: { min: 1e-7, max: 1e-6 } },
    ]);
    // What was found was found for the old sheet, so the tool looks for it again.
    expect(one.report.removed).toEqual([{ what: 'L1', is: 4e-7, why: 'unread' }]);
    const { file, report } = convert(open('L1', 'L2'));
    expect(file!.goal).toBeUndefined();
    expect(report.toSet.map((t) => t.what)).toEqual(['L1', 'L2']);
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
    const { file } = convert(old({ blocks: [bias('a'), bias('b')] }), { library: LIBRARY });
    expect(file!.sheets).toEqual([copyOf(REF, converted(REF).file!)]);
    expect(file!.blocks!.map((b) => b.ref)).toEqual([REF, REF]);
  });

  it('get two names where two blocks have different sheets under one name', () => {
    const blocks = [bias('a'), bias('b', { doc: changed })];
    const { file, report } = convert(old({ blocks }), { library: LIBRARY });
    expect(file!.blocks!.map((b) => b.ref)).toEqual([REF, `${REF}-2`]);
    expect(file!.sheets!.map((s) => [s.name, s.libraryVersion])).toEqual([
      [REF, versionOf(converted(REF).file!)],
      [`${REF}-2`, undefined],
    ]);
    expect(report.removed).toContainEqual({ what: 'b.ref', is: REF, why: 'other sheet' });
  });

  it('have the whole path of the library as their name, also where a block gives the last part', () => {
    const short = bias('a', { ref: 'nmos-bias-reference' });
    const { file } = convert(old({ blocks: [short, bias('b')] }), { library: LIBRARY });
    expect(file!.sheets!.map((s) => s.name)).toEqual([REF]);
    expect(file!.blocks!.map((b) => b.ref)).toEqual([REF, REF]);
    expect(file!.sheets![0].sheet.transistors!.map((t) => t.name)).toEqual(['ref']);
  });

  it('give the length and the width of a transistor by one name each', () => {
    const own = { params: [], blocks: undefined, givens: { L: '1e-6', gm_id: '12', id: '1e-5' } };
    const equations = [{ name: 'gate', expr: 'w*l' }];
    const inner = old({ ...own, equations, provides: ['l', 'w', 'gate'] });
    const read = [{ name: 'x', expr: '2*b__l + b__w + b__gate' }];
    const { file } = convert(
      old({ params: [], blocks: [{ name: 'b', doc: inner }], equations: read }),
    );
    const [{ sheet }] = file!.sheets!;
    expect(sheet.provides).toEqual(['M1.L', 'M1.W', 'gate']);
    expect(sheet.equations?.[0].expr).toBe('M1.W*M1.L');
    expect(file!.equations?.[0].expr).toBe('2*b.M1.L + b.M1.W + b.gate');
  });

  it('get each value under its new name, also one with the name of a key that holds text', () => {
    const params = { I_ref: 'I1', note: 'a__W', width: 'a__W' };
    const sheet = { ...changed, params: [...changed.params, { name: 'note', value: 1 }] };
    const blocks = [bias('a'), bias('b', { doc: sheet, params }), bias('c', { ref: 'x', params })];
    const { file } = convert(old({ blocks }), { library: LIBRARY });
    expect(file!.blocks!.map((b) => [b.params?.note, b.params?.width])).toEqual([
      [undefined, undefined],
      ['a.ref.W', undefined],
      ['a.ref.W', 'a.ref.W'],
    ]);
  });

  it('leave a port open that the old sheet of the block does not have', () => {
    const cascode = { name: 'ota', ref: 'multistage/two-stage-cascode-comp-ota' };
    const ports = { vinp: 'vdd', vinn: 'vdd' };
    const { file } = convert(old({ blocks: [{ ...cascode, ports }] }), { library: LIBRARY });
    expect(file!.blocks![0].ports).toEqual({ ...ports, vcas: null });
  });

  it('are still to find where neither the block nor the library has one', () => {
    const { file, report } = convert(old({ blocks: [bias('a')] }));
    expect(file!.sheets).toBeUndefined();
    expect(report.toSet).toEqual([{ what: 'a', is: REF, why: 'no sheet' }]);
  });
});

describe('a library that is in the new format', () => {
  const library = new Map(entries.map(({ path }) => [path, converted(path).file!]));

  it.each(entries.filter((e) => e.doc.blocks?.length).map((e) => e.path))(
    'gives the file of %s that the old library gives',
    (path) => {
      const { doc } = entries.find((e) => e.path === path)!;
      const { file, report } = convertSheet(doc, { library, path });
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
      { library: new Map([[REF, file]]) },
    );
  const bias = library.get(REF)!;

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
  it('refuses what is not a sheet, with the reason', () => {
    for (const raw of [undefined, null, 5, 'sheet', {}, { formatVersion: 9, title: 't' }]) {
      const { file, refused } = convert(raw);
      expect(file).toBeUndefined();
      expect(refused).toMatch(/\.$/);
    }
  });

  it('names each part of a damaged sheet that it leaves out', () => {
    const { file, report } = convert(old({ equations: [{ name: 'A0' }, 7] }));
    expect(file).toBeDefined();
    expect(report.toSet.some((t) => t.why === 'damaged')).toBe(true);
    const notes = { params: [{ name: 'I1', value: 2e-5, note: 5 }], description: 5 };
    const { toSet } = convert(old(notes)).report;
    // A damaged note is named by the entry that it is about.
    const damaged = toSet.filter((t) => t.why === 'damaged').map((t) => t.what);
    expect(damaged).toEqual(['I1.note', 'description']);
  });

  it('names an end that moved several values, and the nodes of a block, which have no place', () => {
    const operatingRange = [{ name: 'cm_lo', set: { I1: '1e-5', V_out: '0.8' } }];
    const { toSet } = convert(old({ operatingRange })).report;
    expect(toSet).toContainEqual({ what: 'cm_lo', why: 'not checked' });
    const doc = { title: 'inner', params: [], equations: [], checks: [], ports: ['a'] };
    const inner = { name: 'x', doc, ports: { a: 'out' }, nodes: { d: 'out' } };
    const { report } = convert(old({ blocks: [part(), inner] }));
    expect(report.toSet).toContainEqual({ what: 'x.nodes', why: 'no form' });
  });

  const VALUES = [null, 0, -1, '', 'nosuch', '1/0', '+* 2', '((', 'a__b__c', {}, [null], true];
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
        const { file, refused } = convertSheet(sheet, { library: LIBRARY, path });
        expect(file === undefined).toBe(refused !== undefined);
        if (file) expect(() => readSheet(JSON.parse(writeSheet(file)))).not.toThrow();
      }
    },
  );
});
