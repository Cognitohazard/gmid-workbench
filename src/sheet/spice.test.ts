// The sized netlist read back from an evaluated sheet: the devices a simulator is given, on the
// wires the DC walk names, with the widths, levels and element values the run produced. Every
// expected number is the run's own (its sizing, its values, its wiring report) — the export adds no
// arithmetic, so the tests pin what it reads and how it names it.

import { describe, it, expect } from 'vitest';
import { resolveSheetRefs, runSheet, validateSheet } from './index';
import {
  sizedNetlist,
  spiceElement,
  spiceInstance,
  spiceNameClashes,
  spiceModelName,
  spiceNode,
  spiceText,
} from './spice';
import { withColumns } from '../demo';
import { parseEng } from '../units';
import { widthCopies } from '../device';
import { notACircuit, REFS, sheet, table } from './library.fixtures';
import type { SheetDoc, SheetResult } from './types';
import type { NetlistDevice } from './spice';

const run = (path: string): { doc: SheetDoc; res: SheetResult } => {
  const doc = resolveSheetRefs(sheet(path), REFS).doc;
  return { doc, res: runSheet(doc, table) };
};

/** A sized device whose sheet says that it is not a circuit, with one figure. */
const NOT_A_CIRCUIT: SheetDoc = notACircuit({
  title: 'one device in no circuit',
  polarity: 'n',
  params: [],
  givens: { L: '0.5e-6', id: '10e-6', gm_id: '12', vds: '0.6' },
  equations: [{ name: 'A0', expr: 'gm/gds' }],
  checks: [],
});

describe('sizedNetlist', () => {
  it('lists every device of a composed sheet on the top sheet’s nodes, with the sizing’s geometry', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    expect(net.circuit).toBe(true);
    // In the order the sheet draws them: its blocks in block order.
    expect(net.devices.map((d) => d.path)).toEqual(doc.blocks!.map((b) => b.name));
    // The bias reference wires itself; its port vb is the parent's vbn through the port map.
    const bias = net.devices.find((d) => d.path === 'bias')!;
    expect(bias.placements).toEqual([{ d: 'vbn', g: 'vbn', s: 'gnd', b: 'gnd' }]);
    const tail = net.devices.find((d) => d.path === 'tail')!;
    const tailReport = res.blocks!.find((b) => b.name === 'tail')!.sizing!;
    expect(tail).toMatchObject({ polarity: 'n', sized: true, W: tailReport.W, L: tailReport.L });
    expect(tail.point.id).toBe(tailReport.id);
    expect(tail.point.vds).toBe(tailReport.bias?.vds);
    expect(net.devices.find((d) => d.path === 'ld')!.polarity).toBe('p');
    // The sheet's own load capacitance, then the child's element, prefixed so it is unique across
    // the tree, each at the value the run gave it.
    expect(net.elements).toEqual([
      {
        name: 'CL',
        kind: 'C',
        between: ['out', 'gnd'],
        value: res.values.CL,
        expr: 'CL',
        sheet: '',
      },
      {
        name: 'bias__iref',
        kind: 'I',
        between: ['vdd', 'vbn'],
        value: res.values.I_tail,
        expr: 'I_ref',
        sheet: 'bias',
      },
    ]);
  });

  it('carries the imposed levels, the ports at the level the walk derives, and the figures by name', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    expect(net.levels.map((l) => [l.wire, l.value])).toEqual([
      ['vdd', res.values.VDD],
      ['vinp', res.values.CM_dc],
      ['out', res.values.V_out_dc],
    ]);
    expect(net.ports).toEqual([
      { wire: 'vinp', level: res.nodes!.levels.vinp.level },
      { wire: 'vinn', level: res.nodes!.levels.vinn.level },
    ]);
    expect(net.wires.tail).toEqual({ level: res.nodes!.levels.tail.level, imposed: false });
    expect(net.wires.out.imposed).toBe(true);
    // The feedback the sheet says holds its output, through the inverting input.
    expect(net.feedback).toEqual([{ wire: 'out', input: 'vinn' }]);
    const fig = (n: string) => net.figures.find((f) => f.name === n);
    expect(fig('Av')).toEqual({
      name: 'Av',
      value: res.values.Av,
      expr: 'gm_pair*Rout',
      unit: 'V/V',
    });
    expect(fig('V_tail')).toMatchObject({ value: res.values.V_tail, solved: true });
    expect(net.params.CL).toBe(res.values.CL);
    expect(net.wiring?.state).toBe(res.nodes!.state);
  });

  it('names a grandchild’s internal node behind both block names, and places a list once per member', () => {
    const { doc, res } = run('otas/telescopic-cascode-ota.json');
    const net = sizedNetlist(doc, res);
    const base = net.devices.find((d) => d.path === 'cbn.base')!;
    expect(base.placements).toEqual([{ d: 'cbn__m', g: 'cbn__m', s: 'gnd', b: 'gnd' }]);
    expect(net.wires).toHaveProperty('cbn__m');

    const pair = run('otas/differential-pair-tail.json');
    const inp = sizedNetlist(pair.doc, pair.res).devices.find((d) => d.path === 'in')!;
    expect(inp.placements.map((p) => p.d)).toEqual(['outn', 'outp']);
  });

  it('finds nodes whose names differ only in letter case', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    expect(spiceNameClashes(net)).toEqual([]);
    const renamed = {
      ...net,
      ports: [...net.ports, { wire: 'Out', level: 0.9 }],
    };
    expect(spiceNameClashes(renamed)).toEqual([['Out', 'out']]);
  });

  it('gives a sheet that is not a circuit its figures and nothing else', () => {
    const res = runSheet(NOT_A_CIRCUIT, table);
    const net = sizedNetlist(NOT_A_CIRCUIT, res);
    expect(net.circuit).toBe(false);
    expect(net.noCircuit).toBe(
      'The sheet is declared as not a circuit (nodes: none). Give its nodes to ' +
        'write a netlist.',
    );
    expect(net.devices).toEqual([]);
    expect(net.figures).toEqual([{ name: 'A0', value: res.values.A0, expr: 'gm/gds' }]);
    expect(res.values.A0).toBeGreaterThan(0);
  });

  it('marks a device that did not size, with no geometry to give a simulator', () => {
    const doc: SheetDoc = {
      title: 'one device',
      formatVersion: 2,
      polarity: 'n',
      params: [{ name: 'VDD', value: 1.8, class: 'independent' }],
      givens: { L: '0.5e-6', id: '10e-6', gm_id: '999', diode: true },
      nodes: { d: 'x', g: 'x', s: 'gnd', b: 'gnd' },
      levels: { vdd: 'VDD' },
      elements: [{ name: 'ib', kind: 'I', between: ['vdd', 'x'], value: 10e-6 }],
      equations: [],
      checks: [],
    };
    const net = sizedNetlist(doc, runSheet(doc, table));
    expect(net.devices).toHaveLength(1);
    expect(net.devices[0]).toMatchObject({ path: '', sized: false, point: {} });
    expect(net.devices[0]).not.toHaveProperty('W');
    expect(net.devices[0].error).toBeTruthy();
  });
});

describe('the header of a sized netlist', () => {
  it('gives the verdict of the run it is written from', () => {
    const doc = sheet('otas/five-transistor-ota.json');
    const soft = { ...doc, checks: doc.checks.map((c) => ({ ...c, kind: 'advisory' as const })) };
    const ghost = {
      ...soft,
      equations: [...soft.equations, { name: 'ghost', expr: 'undeclared_name * 2' }],
    };
    const header = (d: SheetDoc): string =>
      sizedNetlist(d, runSheet(d, table, undefined, REFS)).verdict;
    expect(header(doc)).toBe('non-compliant');
    expect(header(soft)).toBe('feasible');
    // An equation reads a name no entry declares, and every requirement holds.
    expect(header(ghost)).toBe('undetermined');
  });
});

/** The cards of a SPICE text: every line that is not a comment, split into fields. */
/** The cards: every line before the analyses that is not a comment or a dot line. */
const cards = (text: string): string[][] =>
  text
    .slice(0, text.indexOf('\n.op\n'))
    .split('\n')
    .filter((l) => l.trim() !== '' && !l.startsWith('*') && !l.startsWith('.'))
    .map((l) => l.trim().split(/\s+/));
/** A SPICE value read back: the suffix ladder parseEng reads, `key=` stripped. */
const valueOf = (field: string): number => parseEng(field.replace(/^[A-Za-z]+=/, ''));
const close = (a: number, b: number): boolean => Math.abs(a - b) <= 5e-6 * Math.abs(b);

describe('spiceModelName', () => {
  it('keeps a model name SPICE reads, and writes any other as one', () => {
    expect(spiceModelName('pmos_demo')).toBe('pmos_demo');
    expect(spiceModelName('pmos_demo · demo_c')).toBe('pmos_demo_demo_c');
    // A stored identity key a reader should never meet reads as plain words.
    expect(spiceModelName('family:["demo_c","pmos_demo","p"]')).toBe('family_demo_c_pmos_demo_p');
    expect(spiceModelName('3v3 nch')).toBe('m_3v3_nch');
    expect(spiceModelName(' · ')).toBe('model');
  });
});

// A capacitor carries no DC current, so what its value reads cannot move the operating point: it may
// read any result of the sheet, where a resistor or a source reads only what the designer states.
describe('the value of a capacitor', () => {
  const errors = (doc: SheetDoc) =>
    validateSheet(doc)
      .filter((w) => w.severity === 'error')
      .map((w) => w.message);
  /** `doc`, resolved, with the value of its load capacitor written as `value`. */
  const loaded = (path: string, value: string, kind: 'C' | 'R' = 'C'): SheetDoc => {
    const doc = resolveSheetRefs(sheet(path), REFS).doc;
    return {
      ...doc,
      elements: doc.elements!.map((e) => (e.name === 'CL' ? { ...e, kind, value } : e)),
    };
  };
  const drawn = (doc: SheetDoc, name: string, t = table) => {
    const res = runSheet(doc, t);
    return { res, value: sizedNetlist(doc, res).elements.find((e) => e.name === name)!.value };
  };

  it('reads a quantity of a device, a solved param and a param with no class', () => {
    const ota = 'otas/five-transistor-ota.json';
    const sum = loaded(ota, 'CL + in__cgg');
    expect(errors(sum)).toEqual([]);
    const { res, value } = drawn(sum, 'CL');
    expect(value).toBe(res.values.CL + res.values.in__cgg);
    // Nothing else moves: the run is the one with the capacitor at its typed value.
    expect(res.values).toEqual(run(ota).res.values);
    expect(errors(loaded(ota, 'CL*V_tail'))).toEqual([]);
    // The device of the sheet itself.
    const cg = loaded('stages/common-gate.json', 'CL + cgg');
    expect(errors(cg)).toEqual([]);
    const own = drawn(cg, 'CL');
    expect(own.value).toBe(own.res.values.CL + own.res.values.cgg);
  });

  it('reads a table column that a block provides, which the sheet of the block does not define', () => {
    const doc = loaded('otas/five-transistor-ota.json', 'CL + in__cpar');
    const pair = doc.blocks!.find((b) => b.name === 'in')!;
    pair.doc = { ...pair.doc!, provides: [...pair.doc!.provides!, 'cpar'] };
    expect(errors(doc)).toEqual([]);
    const own = withColumns(table, { cpar: table.grid.quantities.get('cgg')! });
    const { res, value } = drawn(doc, 'CL', own);
    expect(res.values.in__cpar).toBeGreaterThan(0);
    expect(value).toBe(res.values.CL + res.values.in__cpar);
  });

  it('follows what a parent passes to a block: its own value, or a quantity of another block', () => {
    const next: SheetDoc = {
      title: 'next stage',
      polarity: 'n',
      params: [],
      givens: { L: '0.5e-6', id: '10e-6', gm_id: '12', vds: '0.9' },
      equations: [],
      checks: [],
      provides: ['cgg'],
    };
    for (const child of ['otas/five-transistor-ota', 'multistage/two-stage-miller-ota'])
      for (const CL of ['C_load', 'nxt__cgg', 'C_load + nxt__cgg']) {
        const doc = resolveSheetRefs(
          {
            title: 'an amplifier and the stage it drives',
            formatVersion: 2,
            params: [{ name: 'C_load', value: 1e-12, unit: 'F', role: 'spec' }],
            blocks: [
              { name: 'nxt', doc: next, nodes: { d: 'nd', g: 'ng', s: 'gnd', b: 'gnd' } },
              { name: 'amp', ref: child, params: { CL }, ports: { vinp: 'vinp', vinn: 'vinn' } },
            ],
            levels: { nd: '0.9', ng: '0.6' },
            ports: ['vinp', 'vinn'],
            equations: [],
            checks: [],
          },
          REFS,
        ).doc;
        expect([child, CL, errors(doc)]).toEqual([child, CL, []]);
        const { res, value } = drawn(doc, 'amp__CL');
        const cgg = res.values.nxt__cgg;
        expect(value).toBe({ C_load: 1e-12, nxt__cgg: cgg }[CL] ?? 1e-12 + cgg);
      }
  });

  it('is refused for a name nothing defines and for an analysis, and a resistor keeps the full rule', () => {
    const ota = 'otas/five-transistor-ota.json';
    expect(errors(loaded(ota, 'CL + C_wire'))).toEqual([
      expect.stringContaining('it reads "C_wire", which names nothing on the sheet'),
    ]);
    const analysis: SheetDoc = {
      ...loaded(ota, 'CL*G'),
      analyses: [{ name: 'G', kind: 'gain', in: { vinp: 1 }, out: { out: 1 }, at: 1 }],
    };
    expect(errors(analysis)).toEqual([expect.stringContaining('it reads analysis "G"')]);
    expect(errors(loaded(ota, '1e6*in__cgg/CL', 'R')).join()).toContain(
      'it reads a quantity of "in"',
    );
  });

  it('holds for a resistor in series with a capacitor: the nulling resistor is written at 1/gm2', () => {
    for (const [path, pairs] of [
      ['multistage/two-stage-miller-ota.json', [['Rz', 'Cc', 'o1', 'out']]],
      [
        'multistage/fd-two-stage-ota.json',
        [
          ['Rz_p', 'Cc_p', 'o1n', 'outp'],
          ['Rz_n', 'Cc_n', 'o1p', 'outn'],
        ],
      ],
    ] as const) {
      const { doc, res } = run(path);
      const net = sizedNetlist(doc, res);
      const at = (name: string) => net.elements.find((e) => e.name === name)!;
      for (const [r, c, from, to] of pairs) {
        expect(at(r).value).toBe(1 / res.values.gm2);
        expect(at(r).between[0]).toBe(from);
        // The only other component on the middle node is the capacitor.
        expect(at(c).between).toEqual([at(r).between[1], to]);
      }
      const text = spiceText(net);
      expect(text.split('\n').filter((l) => /^RRz/.test(l))).toHaveLength(pairs.length);
    }
  });
});

describe('spiceText', () => {
  it('writes the 5T OTA so that every card reads back to the record it was written from', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    // The p-channel blocks on a table of their own, as when they are bound to a p device.
    const tableOf = (d: NetlistDevice): string => (d.polarity === 'p' ? 'pmos_demo' : 'nmos_demo');
    const text = spiceText(net, { condition: 'tt', table: tableOf });
    // The header: the title, the condition, the verdict, every table read with the blocks it
    // sizes, and why the cards take no process's form.
    expect(text.split('\n').slice(0, 6)).toEqual([
      '* 5T OTA, sized on characterization tables',
      '* condition tt',
      `* verdict: ${net.verdict}`,
      '* tables: nmos_demo (bias, tail, in, inr); pmos_demo (ldr, ld)',
      '* process: the tables declare none (no # pdk: header), and no line names these',
      '*   transistors, so each has the generic name nmos or pmos, and no models are',
    ]);
    expect(text.split('\n').slice(6, 8)).toEqual([
      '*   loaded',
      expect.stringMatching(/^\* widths: /),
    ]);
    expect(text.split('\n').find((l) => !l.startsWith('*'))).toMatch(/^Mbias /);
    // Every table a device reads is named, one table or several.
    expect(spiceText(net, { table: () => 'nmos_demo' })).toContain(
      '* tables: nmos_demo (bias, tail, in, ldr, inr, ld)',
    );
    expect(text).toMatch(/^[\x20-\x7e\n]*$/);
    expect(
      Math.max(
        ...text
          .split('\n')
          .filter((l) => l.startsWith('*'))
          .map((l) => l.length),
      ),
    ).toBeLessThanOrEqual(80);
    // The cards in the sheet's block order, padded into columns; W and L in micrometres.
    expect(
      cards(text)
        .map((c) => c[0])
        .slice(0, 6),
    ).toEqual(doc.blocks!.map((b) => `M${b.name}`));
    const mLines = text.split('\n').filter((l) => l.startsWith('M'));
    expect(new Set(mLines.map((l) => l.indexOf(' W=')))).toHaveProperty('size', 1);
    expect(mLines.every((l) => / W=[\d.]+u +L=[\d.]+u +m=\d+$/.test(l))).toBe(true);
    expect(text).toMatch(/^Iiref +vdd +vbn +20u$/m);
    expect(text).toMatch(/^CCL +out +0 +2p$/m);
    const cs = cards(text);

    // One M card per placement of each device, with its nodes, model, W and L.
    const ms = cs.filter((c) => c[0].startsWith('M'));
    expect(ms).toHaveLength(net.devices.reduce((n, d) => n + d.placements.length, 0));
    for (const d of net.devices)
      d.placements.forEach((p, i) => {
        const c = ms.find((m) => m[0] === spiceInstance(d, i))!;
        expect(c.slice(1, 5)).toEqual([p.d, p.g, p.s, p.b].map(spiceNode));
        expect(c[5]).toBe(d.polarity === 'p' ? 'pmos' : 'nmos');
        // m copies of the sized width over m, so the total is the sized width.
        const [m] = widthCopies([d.W!], d.Wf!);
        expect(valueOf(c[8])).toBe(m);
        expect(close(valueOf(c[6]) * m, d.W!)).toBe(true);
        expect(close(valueOf(c[7]), d.L!)).toBe(true);
      });

    // Each element as drawn, at its value.
    for (const el of net.elements) {
      const c = cs.find((x) => x[0] === spiceElement(el))!;
      expect(c.slice(1, 3)).toEqual(el.between.map(spiceNode));
      expect(close(valueOf(c[3]), el.value!)).toBe(true);
    }

    // The supply is held at its level, and the non-inverting input at its level, driven at AC.
    const v = (w: string) => cs.find((c) => c[0] === `V${w}`);
    expect(close(valueOf(v('vdd')![3]), net.levels.find((l) => l.wire === 'vdd')!.value!)).toBe(
      true,
    );
    const vinp = net.ports.find((p) => p.wire === 'vinp')!;
    expect(v('vinp')!.slice(1, 3)).toEqual(['vinp', '0']);
    expect(close(valueOf(v('vinp')![3]), vinp.level!)).toBe(true);
    expect(v('vinp')!.slice(4)).toEqual(['AC', '1']);

    // The output has no source: the loop the sheet declares holds it, through vinn, which sits at
    // its own level plus the loop's correction, read through a filter that is open at AC.
    expect(v('out')).toBeUndefined();
    const vinn = net.ports.find((p) => p.wire === 'vinn')!;
    const loop = (name: string) => cs.find((c) => c[0] === name)!;
    expect(loop('Vloop_out').slice(1, 3)).toEqual(['out_ref', '0']);
    expect(close(valueOf(loop('Vloop_out')[3]), res.values.V_out_dc)).toBe(true);
    expect(loop('Lloop_out')).toEqual(['Lloop_out', 'out', 'out_loop', '1t']);
    expect(loop('Cloop_out')).toEqual(['Cloop_out', 'out_loop', '0', '1t']);
    expect(loop('Vvinn').slice(1, 3)).toEqual(['vinn_dc', '0']);
    expect(close(valueOf(loop('Vvinn')[3]), vinn.level!)).toBe(true);
    expect(loop('Eloop_out')).toEqual([
      'Eloop_out',
      'vinn',
      'vinn_dc',
      'out_loop',
      'out_ref',
      '1k',
    ]);
    expect(text).toMatch(
      /^\* out is held at 900 mV by feedback outside the sheet, through vinn: the sheet's$/m,
    );
    // Nothing else: every card is a device, an element, a source or the loop.
    expect(cs).toHaveLength(ms.length + net.elements.length + 2 + 5);

    // The analyses: the operating point and an AC sweep, run once in batch, with the loop's gain
    // and unity-gain frequency measured at the output it holds.
    expect(text.slice(text.indexOf('\n.op\n') + 1)).toBe(
      [
        '.op',
        '.ac dec 20 1 10G',
        '.control',
        'run',
        'setplot op1',
        'print all',
        'setplot ac1',
        'meas ac av_db find vdb(out) at=1',
        'meas ac f_unity when vdb(out)=0',
        'quit',
        '.endc',
        '.end',
        '',
      ].join('\n'),
    );
  });

  it('says a held output needs a loop where the sheet names none, and drives no input it cannot pick', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = { ...sizedNetlist(doc, res), feedback: [] };
    const text = spiceText(net);
    const cs = cards(text);
    expect(cs.find((c) => c[0] === 'Vout')).toBeUndefined();
    expect(cs.some((c) => c[0].includes('loop'))).toBe(false);
    expect(text).toContain(
      '* out is imposed by the sheet (V_out_dc) at 900 mV; the circuit balances its\n' +
        '*   current, so no source is written. Where feedback outside the sheet holds it,\n' +
        '*   the run needs that loop, and the sheet does not say which input closes it\n' +
        '*   (feedback)',
    );
    // Both inputs are held at their levels, and neither is driven at AC.
    expect(cs.filter((c) => c[0] === 'Vvinp' || c[0] === 'Vvinn').map((c) => c.length)).toEqual([
      4, 4,
    ]);
    expect(text).toContain(
      '* no AC source is written: the sheet does not say which of its ports (vinp,\n' +
        '*   vinn) is the input; add AC 1 to the source that drives it',
    );
    expect(text).not.toContain('meas ac');
  });

  it('holds a supply a resistor hangs from, and a single drain’s port, with a source', () => {
    // A resistor carries current either way, but the balance shows the supply delivers current.
    const rl = run('stages/cs-amp-resistive-load.json');
    const cs = cards(spiceText(sizedNetlist(rl.doc, rl.res)));
    expect(cs.find((c) => c[0] === 'Vvdd')).toBeTruthy();
    // A mirror's output, one drain on it, is held by what the sheet leaves to its parent.
    const m = run('mirrors-bias/nmos-mirror-output.json');
    expect(cards(spiceText(sizedNetlist(m.doc, m.res))).find((c) => c[0] === 'Vout')).toBeTruthy();
  });

  it('names every card once, without case', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    // An element whose card name an imposed wire's source would take.
    const clash = {
      ...net,
      elements: [...net.elements, { ...net.elements[0], name: 'VDD', kind: 'V' as const }],
    };
    const text = spiceText(clash);
    const names = cards(text).map((c) => c[0].toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    // The element is written first and keeps its name; the supply's source takes a suffix.
    expect(names).toContain('vvdd');
    expect(names).toContain('vvdd_2');
  });

  it('writes the operating point as comments only when asked, at the record’s values', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    expect(spiceText(net)).not.toMatch(/operating point/);
    const text = spiceText(net, { operatingPoint: true });
    const tail = net.devices.find((d) => d.path === 'tail')!;
    const line = text.split('\n').find((l) => l.startsWith('* Mtail operating point:'))!;
    const read = Object.fromEntries(
      line
        .split(': ')[1]
        .split(' ')
        .map((f) => [f.split('=')[0], valueOf(f)]),
    );
    expect(close(read.id, tail.point.id!)).toBe(true);
    expect(close(read.vgs, tail.point.vgs!)).toBe(true);
    expect(close(read.vds, tail.point.vds!)).toBe(true);
    // The comments add no card.
    expect(cards(text)).toEqual(cards(spiceText(net)));
  });

  it('names each device by the model it is given', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    const text = spiceText(net, {
      model: (d) => (d.polarity === 'p' ? 'pmos_demo' : 'nmos_demo'),
    });
    expect(cards(text).find((c) => c[0] === 'Mld')![5]).toBe('pmos_demo');
  });

  describe('gives matched transistors copies of one width', () => {
    /** The copies on the card of each device, for a table characterized at 1 µm. The devices that
     *  `change` returns something for are changed. */
    const drawn = (
      path: string,
      change: (d: NetlistDevice) => Partial<NetlistDevice> = () => ({}),
      model?: (d: NetlistDevice) => string,
    ): { text: string; m: (at: string) => number; each: (at: string) => number } => {
      const { doc, res } = run(path);
      const net = sizedNetlist(doc, res);
      const devices = net.devices.map((d) => ({ ...d, Wf: 1e-6, ...change(d) }));
      const text = spiceText({ ...net, devices }, model ? { model } : {});
      const card = (at: string): string[] =>
        cards(text).find(
          (c) =>
            c[0] ===
            spiceInstance(
              devices.find((d) => d.path === at)!,
              0,
            ),
        )!;
      return { text, m: (at) => valueOf(card(at)[8]), each: (at) => valueOf(card(at)[6]) };
    };

    it.each([
      ['a mirror of one sheet', 'otas/current-mirror-ota.json', 'mload', 'moutp', 2],
      [
        'a bias and an output in two blocks',
        'multistage/two-stage-miller-ota.json',
        'bias',
        'ld2',
        3,
      ],
      ['an output with two placements', 'multistage/fd-two-stage-ota.json', 'bias', 'ld2', 3],
      ['a resistor at one source', 'mirrors-bias/beta-multiplier-bias.json', 'm1', '', 4],
      ['a bank of unit transistors', 'mirrors-bias/matched-mirror-bank.json', 'unit', '', 8],
    ])('%s', (_, path, a, b, ratio) => {
      const { text, m, each } = drawn(path);
      expect(m(b)).toBe(ratio * m(a));
      expect(each(b) / each(a)).toBeCloseTo(1, 5);
      expect(text).toContain('* matched transistors: ');
      expect(text).not.toContain('* the copies of ');
    });

    it('names those whose copies still differ', () => {
      const [narrow, wide] = [0.6e-6, 0.8e-6];
      const sizes: Record<string, number> = {
        mload: narrow,
        mload_f: narrow,
        moutp: wide,
        mfold: wide,
      };
      const { text, m } = drawn('otas/current-mirror-ota.json', (d) => ({
        minWidth: 0.42e-6,
        ...(d.path in sizes ? { W: sizes[d.path] } : {}),
      }));
      expect([m('mload'), m('moutp')]).toEqual([1, 1]);
      expect(text.replace(/\n\* {3}/g, ' ')).toContain(
        '* the copies of mload, mload_f, moutp, mfold are 0.6u to 0.8u wide, because no m near',
      );
    });

    it('leaves a transistor of another model or another length on its own copies', () => {
      const size = (d: NetlistDevice): Partial<NetlistDevice> =>
        d.path === 'mload' ? { W: 4.38e-6 } : d.path === 'moutp' ? { W: 8.76e-6 } : { W: 30e-6 };
      const path = 'otas/current-mirror-ota.json';
      expect(drawn(path, size).m('moutp')).toBe(8);
      const other = (d: NetlistDevice): string => (d.path === 'moutp' ? 'plvt' : d.polarity);
      expect(drawn(path, size, other).m('moutp')).toBe(9);
      const longer = drawn(path, (d) => ({
        ...size(d),
        ...(d.path === 'moutp' ? { L: d.L! * 1.5 } : {}),
      }));
      expect(longer.m('moutp')).toBe(9);
    });

    it('says nothing of matched transistors where there are none', () => {
      expect(drawn('stages/cs-amp-resistive-load.json').text).not.toContain('matched transistors');
    });
  });

  it('writes a device that did not size as a comment, and a sheet that is not a circuit with no cards', () => {
    const doc: SheetDoc = {
      title: 'one device',
      formatVersion: 2,
      polarity: 'n',
      params: [{ name: 'VDD', value: 1.8, class: 'independent' }],
      givens: { L: '0.5e-6', id: '10e-6', gm_id: '999', diode: true },
      nodes: { d: 'x', g: 'x', s: 'gnd', b: 'gnd' },
      levels: { vdd: 'VDD' },
      elements: [{ name: 'ib', kind: 'I', between: ['vdd', 'x'], value: 10e-6 }],
      equations: [],
      checks: [],
    };
    const text = spiceText(sizedNetlist(doc, runSheet(doc, table)));
    expect(text).toMatch(/^\* Mself is not sized: /m);
    expect(cards(text).map((c) => c[0])).toEqual(['Iib', 'Vvdd']);

    const flat = spiceText(sizedNetlist(NOT_A_CIRCUIT, runSheet(NOT_A_CIRCUIT, table)));
    expect(cards(flat)).toEqual([]);
    expect(flat).toContain('not a circuit');
  });
});
