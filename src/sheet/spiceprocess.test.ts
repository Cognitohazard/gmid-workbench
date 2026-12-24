// How the export calls each open process: the transistor card with its units, the lines that load the
// models at a corner, and what the model names of the process stand for.

import { describe, expect, it } from 'vitest';
import {
  channelInName,
  processOfModel,
  sameSpiceTransistor,
  spiceModelFacts,
  spiceModelLines,
  spiceProcessCard,
  spiceProcessOf,
} from './spiceprocess';
import { sizedNetlist, spiceText, type NetlistDevice, type SizedNetlist } from './spice';
import { resolveSheetRefs, runSheet } from './index';
import { atHalfMicron, REFS, wideTable } from './library.fixtures';

const table = wideTable();

describe('the open processes', () => {
  const at = ['d', 'g', '0', 'b'] as const;

  it('write a transistor of sky130 in bare microns, and one of gf180mcu in microns with a u', () => {
    const [sky, gf] = [spiceProcessOf('sky130')!, spiceProcessOf('gf180mcu')!];
    expect(
      spiceProcessCard(sky.card, 'M1', at, 'sky130_fd_pr__nfet_01v8', 1e-6, 0.15e-6, 1).join(' '),
    ).toBe('XM1 d g 0 b sky130_fd_pr__nfet_01v8 L=0.15 W=1 nf=1 m=1');
    expect(spiceProcessCard(gf.card, 'M1', at, 'nfet_03v3', 10e-6, 0.28e-6, 4).join(' ')).toBe(
      'XM1 d g 0 b nfet_03v3 L=0.28u W=10u nf=1 m=4',
    );
  });

  it('load their models at each of their corners', () => {
    const sky = spiceProcessOf('sky130')!;
    expect(sky.corners).toEqual(['tt', 'ss', 'ff', 'sf', 'fs']);
    for (const corner of sky.corners)
      expect(spiceModelLines(sky, corner)).toEqual([
        '.param mc_mm_switch=0',
        '.param mc_pr_switch=0',
        `.include sky130A/libs.tech/ngspice/corners/${corner}.spice`,
      ]);
    const gf = spiceProcessOf('gf180mcuC')!;
    expect(gf.corners).toEqual(['typical', 'ss', 'ff', 'sf', 'fs']);
    for (const corner of gf.corners)
      expect(spiceModelLines(gf, corner)).toEqual([
        '.include gf180mcuC/libs.tech/ngspice/design.ngspice',
        `.lib 'gf180mcuC/libs.tech/ngspice/sm141064.ngspice' ${corner}`,
      ]);
  });

  it('reads a variant from the header, and knows no other process', () => {
    expect(spiceProcessOf('sky130')?.variant).toBe('sky130A');
    expect(spiceProcessOf('sky130B')?.variant).toBe('sky130B');
    expect(spiceProcessOf('gf180mcu')?.variant).toBe('gf180mcuD');
    expect(spiceProcessOf('gf180mcuC')?.variant).toBe('gf180mcuC');
    expect(spiceProcessOf('ihp-sg13g2')).toBeUndefined();
    expect(spiceProcessOf('')).toBeUndefined();
    expect(spiceProcessOf(undefined)).toBeUndefined();
  });
});

describe('what a model name of a netlist stands for', () => {
  const mos = (polarity: 'n' | 'p', unit: number) => ({
    kind: 'mos',
    polarity,
    unit,
    width: 'all-fingers',
  });

  it('is a transistor with its channel type and the unit of its sizes', () => {
    for (const [name, polarity] of [
      ['sky130_fd_pr__nfet_01v8', 'n'],
      ['sky130_fd_pr__nfet_01v8_lvt', 'n'],
      ['sky130_fd_pr__nfet_03v3_nvt', 'n'],
      ['SKY130_FD_PR__PFET_01V8_HVT', 'p'],
      ['sky130_fd_pr__pfet_g5v0d10v5', 'p'],
      ['sky130_fd_pr__special_nfet_01v8', 'n'],
    ] as const)
      expect(spiceModelFacts(name), name).toEqual(mos(polarity, 1e-6));
    for (const [name, polarity] of [
      ['nfet_03v3', 'n'],
      ['pfet_03v3_dss', 'p'],
      ['nfet_06v0_nvt', 'n'],
      ['pmos_3p3', 'p'],
      ['nmos_6p0_nat', 'n'],
    ] as const)
      expect(spiceModelFacts(name), name).toEqual(mos(polarity, 1));
  });

  it('is a capacitor or a resistor, by the names of the process', () => {
    for (const name of ['sky130_fd_pr__cap_mim_m3_1', 'cap_mim_2f0_m4m5_noshield', 'cap_nmos_03v3'])
      expect(spiceModelFacts(name), name).toEqual({ kind: 'C' });
    for (const name of ['sky130_fd_pr__res_high_po_0p35', 'ppolyf_u_1k', 'nplus_u', 'rm1', 'tm6k'])
      expect(spiceModelFacts(name), name).toEqual({ kind: 'R' });
  });

  it('is unknown for another process, and for a transistor with other nodes or another unit', () => {
    for (const name of [
      'sg13_lv_nmos',
      'nch',
      'nmos',
      'sky130_fd_pr__rf_pfet_01v8_aF02W1p68L0p15',
      'sky130_fd_pr__nfet_20v0',
      'sky130_fd_pr__pnp_05v5_W0p68L0p68',
      'npn_10p00x10p00',
      'sky130_fd_sc_hd__inv_1',
    ])
      expect(spiceModelFacts(name), name).toBeUndefined();
  });
});

describe('the channel type in the name of a model', () => {
  it.each([
    ['n', 'nmos NCH nfet nch_lvt nch_lvt_mac lvtnfet hvnmos N_nch.1 sky130_fd_pr__nfet_01v8_lvt'],
    ['n', 'sky130_fd_pr__esd_nfet_01v8 nfet_03v3 nmos_6p0_nat sg13_lv_nmos sg13_hv_rfnmos'],
    ['p', 'pmos pch_25 PFET ulvtpfet sky130_fd_pr__pfet_g5v0d10v5 pfet_06v0 sg13_hv_pmos'],
    [undefined, 'n18 p18 nlvt plvt power_sw sw_up launch_sw opamp1 enhance core_n nmos_or_pmos'],
  ])('is %s', (type, names) => {
    for (const name of names.split(' ')) expect([name, channelInName(name)]).toEqual([name, type]);
  });
});

it('names the process that a transistor belongs to', () => {
  const names = ['sky130_fd_pr__nfet_01v8_lvt', 'pmos_3p3', 'nch', 'sky130_fd_pr__cap_mim_m3_1'];
  expect(names.map(processOfModel)).toEqual(['sky130', 'gf180mcu', undefined, undefined]);
});

describe('two names of transistors', () => {
  it('are one device where they are equal, and two where one process has both', () => {
    const N = 'sky130_fd_pr__nfet_01v8';
    expect(sameSpiceTransistor(N, N.toUpperCase())).toBe(true);
    expect(sameSpiceTransistor('nch_mac', 'NCH_MAC')).toBe(true);
    expect(sameSpiceTransistor(N, `${N}_lvt`)).toBe(false);
    expect(sameSpiceTransistor('nfet_03v3', 'nfet_06v0')).toBe(false);
    expect(sameSpiceTransistor(N, 'nfet_03v3')).toBe(false);
  });

  it('are not told apart where the process names one device in two ways, or is not known', () => {
    expect(sameSpiceTransistor('nfet_03v3', 'nmos_3p3')).toBeUndefined();
    expect(sameSpiceTransistor('nch_lvt', 'nch_lvt_mac')).toBeUndefined();
    expect(sameSpiceTransistor('my nmos', 'sky130_fd_pr__nfet_01v8')).toBeUndefined();
  });
});

describe('a netlist written in a process’s form', () => {
  const doc = resolveSheetRefs(atHalfMicron('otas/five-transistor-ota.json'), REFS).doc;
  const net = sizedNetlist(doc, runSheet(doc, table));
  const model = (d: NetlistDevice): string =>
    d.polarity === 'p' ? 'sky130_fd_pr__pfet_01v8' : 'sky130_fd_pr__nfet_01v8';
  const lines = (text: string): string[] => text.split('\n');

  it('loads the corner’s models, states the temperature, and calls every transistor as the process does', () => {
    const text = spiceText(net, { model, pdk: () => 'sky130', corner: 'ss', temp: -40 });
    const at = lines(text).indexOf('.include sky130A/libs.tech/ngspice/corners/ss.spice');
    expect(at).toBeGreaterThan(0);
    expect(lines(text).slice(at - 2, at + 2)).toEqual([
      '.param mc_mm_switch=0',
      '.param mc_pr_switch=0',
      '.include sky130A/libs.tech/ngspice/corners/ss.spice',
      '.temp -40',
    ]);
    expect(text).toContain('*   set sourcepath = ( /path/to/PDK_ROOT )');
    const xs = lines(text).filter((l) => l.startsWith('X'));
    expect(xs).toHaveLength(net.devices.reduce((n, d) => n + d.placements.length, 0));
    for (const d of net.devices) {
      const x = xs.find((l) => l.startsWith(`XM${d.path} `))!.split(/\s+/);
      expect(x.slice(5)).toEqual([
        model(d),
        `L=${Number((d.L! * 1e6).toPrecision(6))}`,
        `W=${Number((d.W! * 1e6).toPrecision(6))}`,
        'nf=1',
        'm=1',
      ]);
    }
    expect(text).not.toMatch(/^M/m);
    expect(text).not.toContain('* process:');
    expect(text).not.toContain('ngbehavior');
  });

  it('asks gf180mcu’s .spiceinit for the mode its sectioned library needs', () => {
    const text = spiceText(net, { model, pdk: () => 'gf180mcu', corner: 'typical' });
    const at = lines(text).indexOf('*   set sourcepath = ( /path/to/PDK_ROOT )');
    expect(lines(text).slice(at, at + 4)).toEqual([
      '*   set sourcepath = ( /path/to/PDK_ROOT )',
      '*   set ngbehavior=hsa',
      '.include gf180mcuD/libs.tech/ngspice/design.ngspice',
      ".lib 'gf180mcuD/libs.tech/ngspice/sm141064.ngspice' typical",
    ]);
  });

  it('loads no models at a corner the library does not have, or with none named, and says so', () => {
    const odd = spiceText(net, { model, pdk: () => 'gf180mcu', corner: 'tt' });
    expect(odd).not.toMatch(/^\.(lib|include)/m);
    expect(odd).toContain(
      '* no models are loaded: the gf180mcu library has no corner tt (it loads',
    );
    expect(odd).toMatch(/^XMtail /m);
    // A corner is matched whatever its case, and written as the library spells it.
    expect(spiceText(net, { model, pdk: () => 'sky130', corner: 'TT' })).toContain(
      '.include sky130A/libs.tech/ngspice/corners/tt.spice',
    );
    const none = spiceText(net, { model, pdk: () => 'gf180mcu' });
    expect(none).not.toMatch(/^\.(lib|include)/m);
    expect(none).toContain('* no models are loaded: the condition names no corner.');
  });

  it('keeps the name of the table where that names no single known process, and says why', () => {
    const head = (pdk: (d: NetlistDevice) => string | undefined): string => {
      const text = spiceText(net, { model, pdk, corner: 'tt' });
      expect(text).toMatch(/^Mld /m);
      return lines(text)
        .filter((l) => l.startsWith('*'))
        .slice(2)
        .map((l) => l.replace(/^\*\s*/, ''))
        .join(' ');
    };
    const bare =
      'names these transistors, so each has the name of its table, and no models are loaded';
    expect(head(() => undefined)).toContain(
      `process: the tables declare none (no # pdk: header), and no line ${bare}`,
    );
    expect(head(() => 'ihp-sg13g2')).toContain(`process: no line of ihp-sg13g2 ${bare}`);
    expect(head((d) => (d.polarity === 'p' ? 'gf180mcu' : 'sky130'))).toContain(
      `process: the tables declare more than one (sky130A, gf180mcuD), and no line ${bare}`,
    );
  });

  it('writes the transistors of a known process beside those of an unknown one', () => {
    const pdk = (d: NetlistDevice): string => (d.polarity === 'p' ? 'ihp-sg13g2' : 'sky130');
    const text = spiceText(net, { model, pdk, corner: 'tt' });
    const said = text.replace(/\n\*\s+/g, ' ');
    expect(text).toMatch(/^XMtail .* nf=1 m=\d+$/m);
    expect(text).toMatch(/^Mld .* W=[\d.]+u +L=0\.5u +m=\d+$/m);
    expect(text).toContain('.include sky130A/libs.tech/ngspice/corners/tt.spice');
    expect(said).toContain(
      'process: no line of ihp-sg13g2 names ldr, ld, so each has the name of its table',
    );
    expect(said).toContain('no models are loaded for ldr, ld, because no line that loads them is');
  });

  it('uses the data of a known process for ngspice only', () => {
    for (const simulator of ['hspice', 'spectre'] as const) {
      const text = spiceText(net, { model, pdk: () => 'sky130', corner: 'tt', simulator });
      expect(text).toContain('no line of sky130 names these transistors, so each has the name of');
      expect(text).not.toMatch(/PDK_ROOT|spiceinit|^X/m);
    }
  });
});

describe('each transistor as fingers of the width of its table', () => {
  // Three widths on one finger width: that width, ten times it, and 7.3 times it, which is not a whole
  // multiple and is written as 7 copies of 1.0429 times the finger width.
  const doc = resolveSheetRefs(atHalfMicron('otas/five-transistor-ota.json'), REFS).doc;
  const five = sizedNetlist(doc, runSheet(doc, table));
  const on = (Wf: number, isKnown = true): SizedNetlist => ({
    ...five,
    devices: five.devices.slice(0, 3).map((d, i) => ({
      ...d,
      W: [1, 10, 7.3][i] * Wf,
      ...(isKnown ? { Wf } : { Wf: undefined }),
    })),
    elements: [],
    levels: [],
    ports: [],
    feedback: [],
  });
  const cardLines = (text: string): string[] =>
    text
      .split('\n')
      .filter((l) => /^[XM]/.test(l))
      .map((l) => l.split(/\s+/).join(' '));

  it('writes sky130 cards in bare microns with m copies of a 1 um finger', () => {
    const text = spiceText(on(1e-6), {
      model: () => 'sky130_fd_pr__nfet_01v8',
      pdk: () => 'sky130',
    });
    expect(cardLines(text)).toEqual([
      'XMbias vbn vbn 0 0 sky130_fd_pr__nfet_01v8 L=0.5 W=1 nf=1 m=1',
      'XMtail tail vbn 0 0 sky130_fd_pr__nfet_01v8 L=0.5 W=1 nf=1 m=10',
      'XMin out vinn tail 0 sky130_fd_pr__nfet_01v8 L=0.5 W=1.04286 nf=1 m=7',
    ]);
    expect(text).toContain(
      '* widths: each transistor is m copies in parallel (m=), and each copy is one',
    );
  });

  it('writes gf180mcu cards in u-suffixed microns with m copies of a 10 um finger', () => {
    const text = spiceText(on(10e-6), { model: () => 'nfet_03v3', pdk: () => 'gf180mcu' });
    expect(cardLines(text)).toEqual([
      'XMbias vbn vbn 0 0 nfet_03v3 L=0.5u W=10u nf=1 m=1',
      'XMtail tail vbn 0 0 nfet_03v3 L=0.5u W=10u nf=1 m=10',
      'XMin out vinn tail 0 nfet_03v3 L=0.5u W=10.4286u nf=1 m=7',
    ]);
  });

  it('writes generic M cards with m for a process the export does not know', () => {
    expect(cardLines(spiceText(on(2e-6)))).toEqual([
      'Mbias vbn vbn 0 0 nmos W=2u L=0.5u m=1',
      'Mtail tail vbn 0 0 nmos W=2u L=0.5u m=10',
      'Min out vinn tail 0 nmos W=2.08571u L=0.5u m=7',
    ]);
  });

  it('writes no copy below the smallest width of the table, and says so', () => {
    const smallest = 1.2e-6;
    const limited = { ...table, meta: { ...table.meta, minWidth: smallest } };
    const net = sizedNetlist(doc, runSheet(doc, limited));
    expect(net.devices.map((d) => d.minWidth)).toEqual(net.devices.map(() => smallest));

    const wide = on(1e-6);
    const text = spiceText({
      ...wide,
      devices: wide.devices.map((d) => ({ ...d, minWidth: smallest })),
    });
    // The first is too narrow in itself. The others have 8 and 6 copies in place of 10 and 7.
    expect(cardLines(text)).toEqual([
      'Mbias vbn vbn 0 0 nmos W=1u L=0.5u m=1',
      'Mtail tail vbn 0 0 nmos W=1.25u L=0.5u m=8',
      'Min out vinn tail 0 nmos W=1.21667u L=0.5u m=6',
    ]);
    const said = (t: string): string => t.replace(/\n\*\s+/g, ' ');
    const rule = 'm is never so large that a copy is below the smallest width of its table';
    expect(said(text)).toContain(rule);
    expect(said(spiceText(wide))).not.toContain(rule);
  });

  it('writes one device of the full width where the finger width is not known, and says so', () => {
    const text = spiceText(on(1e-6, false));
    expect(cardLines(text)).toEqual([
      'Mbias vbn vbn 0 0 nmos W=1u L=0.5u m=1',
      'Mtail tail vbn 0 0 nmos W=10u L=0.5u m=1',
      'Min out vinn tail 0 nmos W=7.3u L=0.5u m=1',
    ]);
    expect(text).toContain('* the finger width of bias, tail, in is not known, so each is one');
  });

  it('writes one narrow copy below the finger width, and rounds at half a finger', () => {
    const net = on(1e-6);
    const ws = [0.3e-6, 1.49e-6, 1.5e-6];
    // Three lengths, so that no two of them match and each one is rounded alone.
    const ls = [0.5e-6, 0.6e-6, 0.7e-6];
    const devices = net.devices.map((d, i) => ({ ...d, W: ws[i], L: ls[i] }));
    const text = spiceText({ ...net, devices });
    expect(cardLines(text)).toEqual([
      'Mbias vbn vbn 0 0 nmos W=0.3u L=0.5u m=1',
      'Mtail tail vbn 0 0 nmos W=1.49u L=0.6u m=1',
      'Min out vinn tail 0 nmos W=0.75u L=0.7u m=2',
    ]);
  });

  it('takes the finger width from the table, also where that has several fingers', () => {
    expect(five.devices.map((d) => d.Wf)).toEqual(five.devices.map(() => table.meta.W));
    const extra = { ...table.meta.extra, finger_width: '2e-6' };
    const several = { ...table, meta: { ...table.meta, extra } };
    const net = sizedNetlist(doc, runSheet(doc, several));
    expect(net.devices.map(({ W, Wf }) => [W, Wf])).toEqual(five.devices.map(({ W }) => [W, 2e-6]));
  });
});
