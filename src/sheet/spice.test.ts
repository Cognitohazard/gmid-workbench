// The sized netlist read back from an evaluated sheet: the devices a simulator is given, on the
// wires the DC walk names, with the widths, levels and element values the run produced. Every
// expected number is the run's own (its sizing, its values, its wiring report) — the export adds no
// arithmetic, so the tests pin what it reads and how it names it.

import { describe, it, expect } from 'vitest';
import { resolveSheetRefs, runSheet } from './index';
import {
  sizedNetlist,
  spiceElement,
  spiceInstance,
  spiceNameClashes,
  spiceModelName,
  spiceNode,
  spiceText,
} from './spice';
import { parseEng } from '../units';
import { REFS, sheet, table } from './library.fixtures';
import type { SheetDoc, SheetResult } from './types';

const run = (path: string): { doc: SheetDoc; res: SheetResult } => {
  const doc = resolveSheetRefs(sheet(path), REFS).doc;
  return { doc, res: runSheet(doc, table) };
};

describe('sizedNetlist', () => {
  it('lists every device of a composed sheet on the top sheet’s wires, with the sizing’s geometry', () => {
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
    // The child's element, prefixed so it is unique across the tree, at the value the run gave it.
    expect(net.elements).toEqual([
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

  it('carries the held levels, the ports at the level the walk derives, and the figures by name', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    expect(net.levels.map((l) => [l.wire, l.value])).toEqual([
      ['vdd', res.values.VDD],
      ['out', res.values.V_out_dc],
    ]);
    expect(net.ports).toEqual([
      { wire: 'vinp', level: res.nodes!.levels.vinp.level },
      { wire: 'vinn', level: res.nodes!.levels.vinn.level },
    ]);
    expect(net.wires.tail).toEqual({ level: res.nodes!.levels.tail.level, held: false });
    expect(net.wires.out.held).toBe(true);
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

  it('names a grandchild’s internal wire behind both block names, and places a list once per member', () => {
    const { doc, res } = run('otas/telescopic-cascode-ota.json');
    const net = sizedNetlist(doc, res);
    const base = net.devices.find((d) => d.path === 'cbn.base')!;
    expect(base.placements).toEqual([{ d: 'cbn__m', g: 'cbn__m', s: 'gnd', b: 'gnd' }]);
    expect(net.wires).toHaveProperty('cbn__m');

    const pair = run('otas/differential-pair-tail.json');
    const inp = sizedNetlist(pair.doc, pair.res).devices.find((d) => d.path === 'in')!;
    expect(inp.placements.map((p) => p.d)).toEqual(['outn', 'outp']);
  });

  it('finds wires whose names differ only in letter case', () => {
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
    const { doc, res } = run('applications/gm-c-filter-pole.json');
    const net = sizedNetlist(doc, res);
    expect(net.circuit).toBe(false);
    expect(net.devices).toEqual([]);
    expect(net.figures.length).toBe(doc.equations.length);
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
    const header = (d: SheetDoc): [boolean, string] => {
      const res = runSheet(d, table, undefined, REFS);
      return [res.feasible, sizedNetlist(d, res).verdict];
    };
    expect(header(doc)).toEqual([false, 'non-compliant']);
    expect(header(soft)).toEqual([true, 'feasible']);
    // Feasible today, undetermined by its verdict: an equation reads a name no entry declares.
    expect(header(ghost)).toEqual([true, 'undetermined']);
  });
});

/** The cards of a SPICE text: every line that is not a comment, split into fields. */
const cards = (text: string): string[][] =>
  text
    .split('\n')
    .filter((l) => l.trim() !== '' && !l.startsWith('*'))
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

describe('spiceText', () => {
  it('writes the 5T OTA so that every card reads back to the record it was written from', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    const text = spiceText(net, {
      condition: 'tt',
      // A reader's text joins a value to its unit with a no-break space; the netlist writes a space.
      summary:
        'offset-spec fails: vos 15.9\u00a0mV against at most 10\u00a0mV, margin −59.3\u00a0%',
      notes: ['rests on: something the document did not state'],
    });
    // Four header lines before the first card, in ASCII; the notes after the cards.
    expect(text.split('\n').slice(0, 5)).toEqual([
      '* 5T OTA, sized on characterization tables',
      '* condition tt',
      `* verdict: ${net.verdict}`,
      '* offset-spec fails: vos 15.9 mV against at most 10 mV, margin -59.3 %',
      text.split('\n')[4],
    ]);
    expect(text.split('\n')[4]).toMatch(/^Mbias /);
    expect(text.indexOf('* rests on:')).toBeGreaterThan(text.lastIndexOf('\nV'));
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
    expect(mLines.every((l) => / W=[\d.]+u +L=[\d.]+u$/.test(l))).toBe(true);
    expect(text).toMatch(/^Iiref +vdd +vbn +20u$/m);
    const cs = cards(text);

    // One M card per placement of each device, with its nodes, model, W and L.
    const ms = cs.filter((c) => c[0].startsWith('M'));
    expect(ms).toHaveLength(net.devices.reduce((n, d) => n + d.placements.length, 0));
    for (const d of net.devices)
      d.placements.forEach((p, i) => {
        const c = ms.find((m) => m[0] === spiceInstance(d, i))!;
        expect(c.slice(1, 5)).toEqual([p.d, p.g, p.s, p.b].map(spiceNode));
        expect(c[5]).toBe(d.polarity === 'p' ? 'pmos' : 'nmos');
        expect(close(valueOf(c[6]), d.W!)).toBe(true);
        expect(close(valueOf(c[7]), d.L!)).toBe(true);
      });

    // Each element as drawn, at its value.
    for (const el of net.elements) {
      const c = cs.find((x) => x[0] === spiceElement(el))!;
      expect(c.slice(1, 3)).toEqual(el.between.map(spiceNode));
      expect(close(valueOf(c[3]), el.value!)).toBe(true);
    }

    // The supply and the input ports are held at their levels; the output, which the two drains
    // drive from both sides, is left to the circuit and said in a comment.
    const v = (w: string) => cs.find((c) => c[0] === `V${w}`);
    expect(close(valueOf(v('vdd')![3]), net.levels.find((l) => l.wire === 'vdd')!.value!)).toBe(
      true,
    );
    for (const p of net.ports) {
      expect(v(p.wire)!.slice(1, 3)).toEqual([p.wire, '0']);
      expect(close(valueOf(v(p.wire)![3]), p.level!)).toBe(true);
    }
    expect(v('out')).toBeUndefined();
    expect(text).toMatch(
      /^\* out is held by the sheet \(V_out_dc\) at 900 mV; the circuit balances its$/m,
    );
    // Nothing else: every card is a device, an element or a source.
    expect(cs).toHaveLength(ms.length + net.elements.length + 1 + net.ports.length);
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

  it('names every card once, without case, and writes the run’s errors in the header', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    // An element whose card name a held wire's source would take.
    const clash = {
      ...net,
      elements: [...net.elements, { ...net.elements[0], name: 'VDD', kind: 'V' as const }],
      errors: ['a made-up error'],
    };
    const text = spiceText(clash);
    const names = cards(text).map((c) => c[0].toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    // The element is written first and keeps its name; the supply's source takes a suffix.
    expect(names).toContain('vvdd');
    expect(names).toContain('vvdd_2');
    expect(text).toContain('* error: a made-up error');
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

  it('names each device by the model it is given, and keeps every note a comment', () => {
    const { doc, res } = run('otas/five-transistor-ota.json');
    const net = sizedNetlist(doc, res);
    const text = spiceText(net, {
      model: (d) => (d.polarity === 'p' ? 'pmos_demo' : 'nmos_demo'),
      notes: ['offset fails\nMbogus 1 2 3 4 nmos W=1u L=1u'],
    });
    expect(text).toContain('* offset fails\n* Mbogus 1 2 3 4');
    expect(cards(text).filter((c) => c[0] === 'Mbogus')).toEqual([]);
    expect(cards(text).find((c) => c[0] === 'Mld')![5]).toBe('pmos_demo');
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

    const filter = run('applications/gm-c-filter-pole.json');
    const flat = spiceText(sizedNetlist(filter.doc, filter.res));
    expect(cards(flat)).toEqual([]);
    expect(flat).toContain('not a circuit');
  });
});
