// Shared fixture kit for the sheet-library vetting suites (library*.test.ts): the
// demo table every golden evaluates against, the JSON loaders, and the demo-model
// closed-form helpers. Lives outside the vitest glob (not *.test.ts) so importing it
// never re-registers another file's tests, and is NOT exported from the barrel, so
// node:fs stays unreachable from the web bundle.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { generateDemoDevice, VA_PER_L, BODY_FACTOR, COX, DRAIN_SHARES } from '../demo';
import { GAMMA_DEFAULT, PHYS, UT } from '../constants';
import { linesOfFile, withSheets as withSheetsOf, withTyped } from './file/file.fixtures';
import type { FileDesign, FileSheet } from './file';
import type { LinedSheet } from './lines';
import { gdsOf } from './library.math';
import { SOLVE_TOL_REL } from './index';
import {
  isHardCheck,
  nameIn,
  regionRequirement,
  withParams,
  type SheetBlockReport,
  type SheetResult,
  type SizingReport,
} from './types';
import type { DeviceTable } from '../types';

export { VA_PER_L, BODY_FACTOR };
// The demo model's closed forms live in library.math.ts, which has no import-time work; they
// are re-exported here so a suite already holding the fixtures needs no second import.
export { relErr, par, va, gdsOf, pelgromIrelRatio } from './library.math';

const SHEETS_DIR = fileURLToPath(new URL('../../sheets', import.meta.url));

export interface LibrarySheet {
  /** The path of the file, `group/name.json`. */
  file: string;
  /** What the file says. */
  source: FileSheet;
  /** The numbers of the example beside it. */
  design: FileDesign;
  /** The sheet with these numbers, as the engine reads it. */
  doc: LinedSheet;
}

const dataOf = (path: string): unknown => JSON.parse(readFileSync(join(SHEETS_DIR, path), 'utf8'));
const EXAMPLE = '.example.json';

const PATHS = readdirSync(SHEETS_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((g) =>
    readdirSync(join(SHEETS_DIR, g.name))
      .filter((f) => f.endsWith('.json') && !f.endsWith(EXAMPLE))
      .sort()
      .map((f) => `${g.name}/${f}`),
  );

/** The library as the sheets by their paths without the extension, such as `otas/five-transistor-ota`.
 *  A block names its sheet by this path, the Picker reports it, and a sheet is opened with it. */
export const LIBRARY: ReadonlyMap<string, FileSheet> = new Map(
  PATHS.map((file) => [file.replace(/\.json$/, ''), fileOf(file)]),
);

/** The numbers of the example of a library sheet, by its path with or without the extension. A test can
 *  change the copy. */
export const designOf = (path: string): FileDesign =>
  dataOf(path.replace(/(\.json)?$/, EXAMPLE)) as FileDesign;

/** Each sheet of the library with its path. */
export const libraryEntries = (): { path: string; doc: FileSheet }[] =>
  [...LIBRARY].map(([path, doc]) => ({ path, doc }));

/** One sheet of the library as its file, by its `group/file.json` path. A test can change the copy. It has no
 *  number that a designer types (designOf). */
export function fileOf(path: string): FileSheet {
  return dataOf(path) as FileSheet;
}

/** The library with the numbers of the examples typed into the sheets. */
const TYPED: ReadonlyMap<string, FileSheet> = new Map(
  [...LIBRARY].map(([path, file]) => [path, withTyped(file, designOf(path))]),
);

/** A sheet file as the engine reads it. Each block gets its sheet from the library where the file has none. A
 *  file that comes without a design has its numbers in it, and so have the sheets of its blocks. A mistake in
 *  the sheet is a mistake of the test. */
export const linesWithLibrary = (sheet: FileSheet, design?: FileDesign): LinedSheet =>
  linesOfFile(withSheets(sheet, design ? LIBRARY : TYPED), design);

/** A sheet file with the sheet of each block in it, as a designer's file is. */
export const withSheets = (sheet: FileSheet, library = LIBRARY): FileSheet =>
  withSheetsOf(JSON.parse(JSON.stringify(sheet)) as FileSheet, library);

/** One sheet of the library by its path without the extension, as one file. It has the sheet of each block, and
 *  the numbers of its example. */
export const wholeFile = (path: string): FileSheet =>
  withTyped(withSheets(LIBRARY.get(path)!), designOf(path));

/** One sheet of the library with the numbers of its example as the engine reads it, by its `group/file.json`
 *  path. `change` alters it first, as one file that has the numbers in it. */
export const sheet = (path: string, change?: (file: FileSheet) => FileSheet): LinedSheet =>
  change
    ? linesWithLibrary(change(wholeFile(path.replace(/\.json$/, ''))))
    : linesWithLibrary(fileOf(path), designOf(path));

/** The name under which the calculation has the number at an address, such as `in.gm_id`. An address that has
 *  none is a mistake of the test. */
export function namedIn(doc: Pick<LinedSheet, 'params'>, address: string): string {
  const name = nameIn(doc, address);
  if (!doc.params.some((p) => p.name === name))
    throw new Error(`The sheet has no number at ${address}.`);
  return name;
}

/** The sheet with other numbers, by their addresses. */
export const withNumbers = (doc: LinedSheet, numbers: Record<string, number>): LinedSheet =>
  withParams(
    doc,
    Object.fromEntries(Object.entries(numbers).map(([at, x]) => [namedIn(doc, at), x])),
  );

/** Every sheet of the library. The examples are left out, because each of them shows one step and the
 *  conventions of the library do not hold for it. */
export const loadLibrary = (): LibrarySheet[] =>
  PATHS.filter((file) => !file.startsWith('examples/')).map((file) => ({
    file,
    source: fileOf(file),
    design: designOf(file),
    doc: sheet(file),
  }));

/** The sizes at which the tests work out their numbers for three OTA sheets. The shipped sizes
 *  follow the targets of each sheet on silicon, so they can change while these numbers stay. */
const HALF_MICRON = {
  'otas/five-transistor-ota.json': { 'in.gm_id': 12, gm_id_ld: 8, L_in: 0.5e-6, L_ld: 0.5e-6 },
  'otas/differential-pair-tail.json': { 'in.gm_id': 12, L_in: 0.5e-6 },
  'otas/telescopic-cascode-ota.json': { 'in.gm_id': 14, gm_id_casc: 10, L_in: 0.5e-6 },
} as const;

/** One of those three sheets at its half-micron sizes. */
export const atHalfMicron = (path: keyof typeof HALF_MICRON): LinedSheet =>
  withNumbers(sheet(path), HALF_MICRON[path]);

/** A library amplifier with 1 GΩ from one of its nodes to ground, as the example of node voltages that
 *  are found together on a netlist. The current of the resistor does not scale with the tail current,
 *  so no ratio of currents separates the node from the others. */
export const loadedAt = (node: string, file: FileSheet): FileSheet => ({
  ...file,
  elements: [
    ...(file.elements ?? []),
    { name: 'R_node', kind: 'R', between: [node, 'gnd'], value: 1e9 },
  ],
});

// The 4-D [l, vds, vsb, vgs] demo table shared by every golden; the 0.05 V vds step keeps
// declared operating points on-grid where goldens want to be tight.
//
// The body-bias sweep is there because the library uses it: a sheet that places a device's
// source above its body (an input pair on its tail node, a cascode on the node under it)
// declares that `vsb`, and a table without the axis would read the device body-grounded. The
// 0.05 V step raises the threshold by BODY_FACTOR × 0.05 V = 10 mV per slice, which is the vgs
// step, so each slice is the body-grounded one moved along vgs by whole grid steps. A body bias
// that falls ON a slice is therefore read to the grid's own precision, and most of the node
// levels the library types (0.3, 0.4, 0.45, 0.55 V) do. One between two slices — a tail node
// the engine solved — is read on a smooth curve between them. Both ranges reach past everything
// the library asks for, at its defaults and at every range end: the largest body bias is 0.76 V
// (the folded cascode's input pair at the top of its common-mode range) and the largest drain-
// source voltage 1.30 V (the StrongARM comparator's input pair, whose drains are 0.2 V below a
// 1.8 V supply at the end of the integration phase). A library test holds the table to that.
const LIBRARY_SWEEP = {
  vds: { min: 0, max: 1.5, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.05 },
  drainCapacitances: true,
};
export const table = generateDemoDevice(LIBRARY_SWEEP);

/** The same device characterized with one finger of 10 µm, for a test of the copies in a netlist. */
export const wideTable = (): DeviceTable => generateDemoDevice({ ...LIBRARY_SWEEP, W: 10e-6 });

/** The same device with drain voltages to 1.2 V only, for a test of a read beyond the table. */
export const shortTable = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.05 },
});

/** Output-device r_o of a width-mirrored leg, in closed form. The reference sets the saturation
 *  current idSat_ref = I_in/(1 + vds_ref/VA); the output device copies the same current density at
 *  K times the width, and gds = idSat/VA in the demo model, so the vds the OUTPUT device sits at
 *  cancels out entirely. For a diode reference vds_ref is its own solved drop, read from the
 *  result the way the mirror goldens read it. The tests size every mirror at L = 1 µm. */
export const roMirrored = (vdsRef: number, K: number, iIn: number): number =>
  1 / gdsOf(K * iIn, 1e-6, vdsRef);

/** An output node where a driver and its load carry the same current at the same L and the same
 *  |vds|: both gds are equal, so the node is half of one device's r_o. Pinning it alongside
 *  Av = gm·Rout says the interface equation added a name and no arithmetic. */
export const stage2Rout = (I: number, L: number, vds: number): number => 1 / (2 * gdsOf(I, L, vds));

/** γ-model input-referred thermal density sqrt(4kTγ·(gm + gmb))/gm at the demo's γ = GAMMA_DEFAULT
 *  and its gmb = BODY_FACTOR·gm: sqrt(4kTγ·(1 + BODY_FACTOR)/gm). */
export const vnthM = (gm: number): number =>
  Math.sqrt((4 * PHYS.k * PHYS.T * GAMMA_DEFAULT * (1 + BODY_FACTOR)) / gm);

/** Body transconductance of the demo model — exact at every point (see src/demo/index.ts). */
export const gmbOf = (gm: number): number => BODY_FACTOR * gm;

/** Output resistance looking into a cascode's drain, in the form the cascoded sheets write it:
 *  roCasc·(1 + gmEff·roBelow) + roBelow, where roBelow is the resistance under the cascode's
 *  source. The source moves with the current while the body does not, so the cascode answers
 *  through gm + gmb (gmbOf). A gain booster of gain `boost` driving the gate against the source
 *  multiplies the gate's share: gmEff = (1 + boost)·gm + gmb. */
export const cascodeRout = (roCasc: number, gmCasc: number, roBelow: number, boost = 0): number =>
  roCasc * (1 + ((1 + boost) * gmCasc + gmbOf(gmCasc)) * roBelow) + roBelow;

/** The share of a current at a cascode's source that the cascode passes on, in the form the
 *  cascoded sheets write it: its gm + gmb + 1/ro over the same sum with 1/roBelow added. The rest
 *  goes back through roBelow, the resistance under the source. */
export const cascodeShare = (roCasc: number, gmCasc: number, roBelow: number): number => {
  const g = gmCasc + gmbOf(gmCasc) + 1 / roCasc;
  return g / (g + 1 / roBelow);
};

/** Small-signal current gain of a mirror whose diode device also feels its own gds and the gds of
 *  the device that drives its node: `gmOut` of the output device over the conductance there. */
export const mirrorGain = (gmOut: number, gmDiode: number, gdsAtNode: number): number =>
  gmOut / (gmDiode + gdsAtNode);

/** Gate capacitance of the demo model at a sized width: cgg = W·L·Cox, exact at every
 *  operating point (the model gives cgg no bias dependence at all). The sized W is what the
 *  sizing lands on, so an input-capacitance golden pins the model relation and which device the
 *  equation reads — the width itself is the sizer's answer, like a solved vgs. */
export const cggOf = (W: number, L: number): number => W * L * COX;

/** Drain capacitance [F] of the same device, its share of the gate capacitance. */
export const cddOf = (W: number, L: number): number => DRAIN_SHARES.cdd * cggOf(W, L);

/** Capacitance [F] of the joined gate and drain of the same device, diode-connected: both totals less the
 *  two capacitances between them, which carry no current while the two terminals move together. */
export const diodeCapOf = (W: number, L: number): number =>
  (1 + DRAIN_SHARES.cdd + DRAIN_SHARES.cgd + DRAIN_SHARES.cdg) * cggOf(W, L);

/** The frequency at which a gain of `dc` falls to 1, with these poles and zeros, by bisection. */
export const unityCrossing = (
  dc: number,
  poles: readonly number[],
  zeros: readonly number[] = [],
): number => {
  const lift = (f: number, corners: readonly number[]): number =>
    corners.reduce((m, c) => m * Math.hypot(1, f / c), 1);
  let [lo, hi] = [0, dc * Math.min(...poles)];
  for (let i = 0; i < 100; i++) {
    const f = (lo + hi) / 2;
    if ((dc * lift(f, zeros)) / lift(f, poles) > 1) lo = f;
    else hi = f;
  }
  return lo;
};

/** The phase [deg] that a pole at `corner` takes at `f`, or a zero there gives. */
export const lagAt = (f: number, corner: number): number => (Math.atan(f / corner) * 180) / Math.PI;

// The gate-source voltage the demo model needs for a given gm/ID at L = 0.5 µm, from the EKV
// inversion gm/ID = sigmoid(x)/(n·UT·softplus(x)) with n = 1.3. Shared because a NODE LEVEL a
// sheet derives from one device's gate — rather than typing it — lands on exactly these
// numbers, so several goldens now hinge on the same few. The demo's gm/ID is independent of
// vds, so one constant per gm/ID is the whole story for a device whose source is at its body.
// One whose source sits above it needs BODY_FACTOR·vsb more — see vgsAtBody, and
// sourceNodeUnder for a node that is solved from such a gate.
export const VGS_GMID8_L05 = 0.668042;
export const VGS_GMID10_L05 = 0.610063;
export const VGS_GMID12_L05 = 0.567023;
export const VGS_GMID14_L05 = 0.532095;

/** Gate-source voltage of a device whose source sits `vsb` above its body, from the value the
 *  same inversion level needs body-grounded. The demo model's threshold rises BODY_FACTOR·vsb and
 *  nothing else moves, so the whole vgs curve shifts by exactly that. */
export const vgsAtBody = (vgs0: number, vsb: number): number => vgs0 + BODY_FACTOR * vsb;

/** Where a node lands when it is solved to put a device's gate at `gate` and that node is the
 *  device's own source, body at ground: the node is then the body bias as well, so
 *  gate = V + vgs0 + BODY_FACTOR·V, and V = (gate − vgs0)/(1 + BODY_FACTOR). `vgs0` is the
 *  body-grounded gate-source voltage of the inversion level the device is sized at. */
export const sourceNodeUnder = (gate: number, vgs0: number): number =>
  (gate - vgs0) / (1 + BODY_FACTOR);

// The demo model's current law, for the goldens where two devices of one width carry different
// currents: id = ispec·softplus(x)²·(1 + vds/VA) with x = (vgs − vth)/(2·n·UT) (src/demo/index.ts).
// A device's inversion level fixes x, so the gate-source voltage it needs follows from the current
// it carries without re-running the engine. The slope factor and the threshold are the model's.
const N_SLOPE = 1.3;
const softplus = (x: number): number => Math.log1p(Math.exp(x));

/** Threshold of the demo model at length `L`, body at the source: 0.4 V plus a term that grows
 *  with length, 0.02·ln(L/0.18 µm + 1) (src/demo/index.ts). Length moves nothing else on the gm/ID
 *  curve, so this is what carries a gate-source voltage from one length to another and what turns
 *  one into an overdrive. */
export const vthDemo = (L: number): number => 0.4 + 0.02 * Math.log(L / 0.18e-6 + 1);

/** Saturation voltage the demo model reports at gate-source voltage `vgs` and length `L`: a 2·UT
 *  floor plus the overdrive, none below threshold. It depends on the overdrive vgs − vth alone and
 *  not on the drain voltage, so a device on another's gate reports its reference's. A source above
 *  the body raises the gate-source voltage and the threshold by the same BODY_FACTOR·vsb, so for a
 *  device at any body bias this takes the BODY-GROUNDED vgs of its inversion level. */
export const vdsatDemo = (vgs: number, L: number): number => 2 * UT + Math.max(vgs - vthDemo(L), 0);

/** The gate-source voltage at which a device of the demo model carries `ratio` times the
 *  saturation current it carries at `vgs0`, at the same width, length and body bias: softplus(x)
 *  scales by the square root of the current. Both voltages are body-grounded; a body bias moves
 *  them by the same BODY_FACTOR·vsb (see vgsAtBody). */
export const vgsForCurrentRatio = (vgs0: number, ratio: number, L = 0.5e-6): number => {
  const k = 2 * N_SLOPE * UT;
  const s = softplus((vgs0 - vthDemo(L)) / k) * Math.sqrt(ratio);
  return vthDemo(L) + k * Math.log(Math.expm1(s));
};

/** gm/ID of the demo model at body-grounded gate-source voltage `vgs`: sigmoid(x)/(n·UT·softplus(x)).
 *  It does not depend on the drain voltage, so a device read at another drain keeps it. */
export const gmIdDemo = (vgs: number, L = 0.5e-6): number => {
  const x = (vgs - vthDemo(L)) / (2 * N_SLOPE * UT);
  return 1 / (1 + Math.exp(-x)) / (N_SLOPE * UT * softplus(x));
};

/** The body-grounded gate-source voltage the demo model needs for a gm/ID at length `L`: gm/ID
 *  falls monotonically with vgs, so bisection on gmIdDemo finds it to the last bit. */
export const vgsAtGmId = (gmId: number, L = 0.5e-6): number => {
  let [lo, hi] = [0, 1.8];
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (gmIdDemo(mid, L) > gmId) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};

/** What a run says of a transistor or a block, by its path, such as `tail` or `bias.ref`. */
export const partOf = (r: Pick<SheetResult, 'blocks'>, path: string): SheetBlockReport => {
  const [name, ...rest] = path.split('.');
  const part = r.blocks!.find((b) => b.name === name)!;
  return rest.length ? partOf(part, rest.join('.')) : part;
};

/** The sizing report of a transistor, by its path. */
export const block = (r: Pick<SheetResult, 'blocks'>, path: string): SizingReport =>
  partOf(r, path).sizing!;

/** The check that a transistor is in the region that it is held to, by its path. */
export const regionOf = (
  r: Pick<SheetResult, 'blocks'>,
  path: string,
): SheetResult['checks'][number] => partOf(r, path).checks.find((c) => c.id === 'region')!;

/** The voltage of a node, by its name. */
export const levelOf = (r: Pick<SheetResult, 'nodes'>, node: string): number =>
  r.nodes!.levels[node].level;

/** How far apart the currents of two transistors in series can be, relative to them, where the voltage of
 *  the node between them is searched for. The search ends within SOLVE_TOL_REL of the range of the node,
 *  which is at most the 1.8 V supply, and that voltage moves the current of a transistor with its source
 *  on the node by gm + gmb. */
export const seriesTol = (gmId: number): number => (1 + BODY_FACTOR) * gmId * 1.8 * SOLVE_TOL_REL;

/** Every hard check that fails anywhere in an evaluation, the sheet's own by id and a block's
 *  as `block.id`. */
export const hardFailsIn = (r: Pick<SheetResult, 'checks' | 'blocks'>): string[] => [
  ...r.checks.filter((c) => isHardCheck(c.kind) && c.status === 'fail').map((c) => c.id),
  ...(r.blocks ?? []).flatMap((b) =>
    b.checks
      .filter((c) => isHardCheck(c.kind) && c.status === 'fail')
      .map((c) => `${b.name}.${c.id}`),
  ),
];

/** The region that the engine holds each transistor of a sheet to, by the name of the transistor: the one
 *  that the sheet states, else saturation. A diode-connected transistor has none, because its drain is
 *  its gate. */
export const regionsIn = (sheet: LinedSheet): Record<string, 'saturation' | 'triode'> =>
  Object.fromEntries(
    sheet.transistors.flatMap((t) => {
      const held = regionRequirement(t);
      return held ? [[t.name, held.region]] : [];
    }),
  );
