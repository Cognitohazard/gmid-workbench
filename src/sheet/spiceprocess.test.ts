// How the export calls each open process, held against the deck builder the tables are generated
// with (tools/gmid_decks.py): the same transistor card, in the same units, and the same lines that
// load the models at a corner. The builder's card goes on with the drain and source areas its tables
// are made with, which the export leaves out. The builder's self-test asserts its cards and its source states its
// model lines; both are read from the file here, so the two cannot drift apart unnoticed.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  channelInName,
  processOfModel,
  sameSpiceTransistor,
  spiceModelFacts,
  spiceProcessCard,
  spiceProcessOf,
} from './spiceprocess';
import { sizedNetlist, spiceText, type NetlistDevice, type SizedNetlist } from './spice';
import { resolveSheetRefs, runSheet } from './index';
import { atHalfMicron, REFS, table } from './library.fixtures';

const DECKS = readFileSync(
  fileURLToPath(new URL('../../tools/gmid_decks.py', import.meta.url)),
  'utf8',
);

describe('the process forms match the deck builder', () => {
  it('names the processes the generator stamps in a table’s # pdk: header', () => {
    for (const name of ['sky130', 'gf180mcu']) {
      expect(DECKS).toContain(`name="${name}"`);
      expect(spiceProcessOf(name)?.name).toBe(name);
    }
  });

  it('writes the transistor card the builder’s self-test asserts, sky130 in bare microns', () => {
    const sky = spiceProcessOf('sky130')!;
    const card = spiceProcessCard(
      sky,
      'M1',
      ['d', 'g', '0', 'b'],
      'sky130_fd_pr__nfet_01v8',
      1e-6,
      0.15e-6,
      1,
    );
    expect(card.join(' ')).toBe('XM1 d g 0 b sky130_fd_pr__nfet_01v8 L=0.15 W=1 nf=1 m=1');
    expect(DECKS).toContain(`"${card.slice(0, -1).join(' ')} ad=`);
  });

  it('writes the transistor card the builder’s self-test asserts, gf180mcu in u-suffixed microns', () => {
    const gf = spiceProcessOf('gf180mcu')!;
    const card = spiceProcessCard(gf, 'M1', ['d', 'g', '0', 'b'], 'nfet_03v3', 10e-6, 0.28e-6, 1);
    expect(card.join(' ')).toBe('XM1 d g 0 b nfet_03v3 L=0.28u W=10u nf=1 m=1');
    expect(DECKS).toContain(`"${card.slice(0, -1).join(' ')} ad=`);
  });

  it('loads the models with the lines the builder writes, under the same directory', () => {
    // The builder's model directories, relative to its PDK_ROOT.
    const dir = (v: string): string =>
      DECKS.match(new RegExp(`${v} = f"\\{_PDK_ROOT\\}/([^"]+)"`))![1];
    const sky = spiceProcessOf('sky130')!;
    expect(dir('_SKY_NG')).toBe(`${sky.variant}/libs.tech/ngspice`);
    // Each line, with the directory and the corner put back as the builder's template spells them.
    const template = (line: string, ng: string, corner: string): string =>
      line
        .replace(`${ng}`, ng === dir('_SKY_NG') ? '{_SKY_NG}' : '{_GF_NG}')
        .replace(` ${corner}`, ' {c}')
        .replace(`/${corner}.`, '/{c}.');
    const [mm, pr, inc] = sky.library('tt');
    expect([mm, pr]).toEqual(['.param mc_mm_switch=0', '.param mc_pr_switch=0']);
    expect(DECKS).toContain('pre_params=("mc_mm_switch=0", "mc_pr_switch=0")');
    expect(DECKS).toContain(`f"${template(inc, dir('_SKY_NG'), 'tt')}"`);
    const gf = spiceProcessOf('gf180mcu')!;
    expect(dir('_GF_NG')).toBe(`${gf.variant}/libs.tech/ngspice`);
    for (const line of gf.library('typical'))
      expect(DECKS).toContain(`f"${template(line, dir('_GF_NG'), 'typical')}"`);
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

  it('keeps the generic form where the tables do not name one known process, and says why', () => {
    const head = (pdk: (d: NetlistDevice) => string | undefined): string => {
      const text = spiceText(net, { model, pdk, corner: 'tt' });
      expect(text).toMatch(/^Mtail /m);
      expect(text).not.toMatch(/^\.(lib|include)/m);
      return lines(text)
        .filter((l) => l.startsWith('*'))
        .slice(2)
        .map((l) => l.replace(/^\*\s*/, ''))
        .join(' ');
    };
    expect(head(() => undefined)).toContain('process: the tables declare none (no # pdk: header)');
    expect(head((d) => (d.polarity === 'p' ? undefined : 'sky130'))).toContain(
      'process: not every device has a loaded table that declares one',
    );
    expect(head(() => 'ihp-sg13g2')).toContain(
      'process: the tables declare ihp-sg13g2, which this export does not know how to call',
    );
    expect(head((d) => (d.polarity === 'p' ? 'gf180mcu' : 'sky130'))).toContain(
      'process: the tables declare more than one (sky130A, gf180mcuD)',
    );
  });
});

describe('each transistor as copies of its table’s width', () => {
  // Three widths on one table width: the table width, ten times it, and 7.3 times it, which is not
  // a whole multiple and is written as 7 copies of 1.0429 times the table width.
  const doc = resolveSheetRefs(atHalfMicron('otas/five-transistor-ota.json'), REFS).doc;
  const five = sizedNetlist(doc, runSheet(doc, table));
  const on = (W0: number, W0known = true): SizedNetlist => ({
    ...five,
    devices: five.devices.slice(0, 3).map((d, i) => ({
      ...d,
      W: [1, 10, 7.3][i] * W0,
      ...(W0known ? { W0 } : { W0: undefined }),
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

  it('writes sky130 cards in bare microns with m copies of the 1 um table width', () => {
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
      '* widths: each transistor is m copies in parallel (m=). The table (# W:) scales',
    );
  });

  it('writes gf180mcu cards in u-suffixed microns with m copies of the 10 um table width', () => {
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

  it('writes one device of the full width where the table width is not known, and says so', () => {
    const text = spiceText(on(1e-6, false));
    expect(cardLines(text)).toEqual([
      'Mbias vbn vbn 0 0 nmos W=1u L=0.5u m=1',
      'Mtail tail vbn 0 0 nmos W=10u L=0.5u m=1',
      'Min out vinn tail 0 nmos W=7.3u L=0.5u m=1',
    ]);
    expect(text).toContain('* the table width of bias, tail, in is not known, so each is one');
  });

  it('writes one narrow copy below the table width, and rounds at half a table width', () => {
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

  it('carries the width the run sized against from the table', () => {
    expect(five.devices.every((d) => d.W0 === table.meta.W)).toBe(true);
  });
});
