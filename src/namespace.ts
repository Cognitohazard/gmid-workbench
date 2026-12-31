import type { BaseQuantity, DerivedQuantity, GridHeader } from './types';
import { CONSTANTS, FLICKER_SLOPE_DEFAULT, GAMMA_DEFAULT_LABEL } from './constants';

/**
 * The canonical base quantities — the stored vocabulary. This is the *namespace*
 * the expression engine binds to, NOT the menu of plottable charts.
 */
export const BASE_QUANTITIES: readonly BaseQuantity[] = [
  // sweep axes
  { key: 'vgs', label: 'Gate–source voltage', unit: 'V', required: true, axis: true },
  { key: 'l', label: 'Channel length', unit: 'm', required: false, axis: true },
  { key: 'vds', label: 'Drain–source voltage', unit: 'V', required: false, axis: true },
  // body-grounded default
  {
    key: 'vsb',
    label: 'Source–body voltage',
    unit: 'V',
    required: false,
    axis: true,
    defaultBias: 0,
  },
  // required operating-point quantities
  {
    key: 'id',
    label: 'Drain current',
    unit: 'A',
    required: true,
    perWidth: true,
    zeroAtRest: true,
    magnitude: true,
  },
  {
    key: 'gm',
    label: 'Transconductance',
    unit: 'S',
    required: true,
    perWidth: true,
    zeroAtRest: true,
    magnitude: true,
  },
  // The slope of gm along vgs, and the slope of that slope, which distortion follows from. A stored
  // column wins. A table without one gives them from its points of gm and id (SLOPES_OF_GM).
  {
    key: 'dgm',
    label: 'Slope of gm along VGS',
    unit: 'S/V',
    required: false,
    perWidth: true,
    zeroAtRest: true,
  },
  {
    key: 'd2gm',
    label: 'Second slope of gm along VGS',
    unit: 'S/V^2',
    required: false,
    perWidth: true,
    zeroAtRest: true,
  },
  // recommended / optional
  {
    key: 'gds',
    label: 'Output conductance',
    unit: 'S',
    required: false,
    perWidth: true,
    magnitude: true,
  },
  {
    key: 'gmb',
    label: 'Body transconductance',
    unit: 'S',
    required: false,
    perWidth: true,
    zeroAtRest: true,
    magnitude: true,
  },
  // Capacitances, named c<i><j> for terminals g, d, s, b. C_ii = ∂Q_i/∂V_i is the total
  // self-capacitance of node i, a magnitude. C_ij for i ≠ j is a transcapacitance: not
  // reciprocal (cgd is not cdg), and its sign depends on the exporter's convention (BSIM's
  // −∂Q_i/∂V_j or the plain ∂Q_i/∂V_j) and on the region, so it is kept as exported. Gate row
  // first (as the format has always listed it), then drain, source, body.
  {
    key: 'cgg',
    label: 'Gate capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    magnitude: true,
  },
  {
    key: 'cgs',
    label: 'Gate–source capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    otherEnd: 'cgd',
  },
  {
    key: 'cgd',
    label: 'Gate–drain capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    otherEnd: 'cgs',
  },
  { key: 'cgb', label: 'Gate–body capacitance', unit: 'F', required: false, perWidth: true },
  {
    key: 'cdb',
    label: 'Drain–body capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    otherEnd: 'csb',
  },
  {
    key: 'csb',
    label: 'Source–body capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    otherEnd: 'cdb',
  },
  {
    key: 'cdd',
    label: 'Drain capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    magnitude: true,
    otherEnd: 'css',
  },
  {
    key: 'cdg',
    label: 'Drain–gate capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    otherEnd: 'csg',
  },
  {
    key: 'cds',
    label: 'Drain–source capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    otherEnd: 'csd',
  },
  {
    key: 'css',
    label: 'Source capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    magnitude: true,
    otherEnd: 'cdd',
  },
  {
    key: 'csg',
    label: 'Source–gate capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    otherEnd: 'cdg',
  },
  {
    key: 'csd',
    label: 'Source–drain capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    otherEnd: 'cds',
  },
  {
    key: 'cbb',
    label: 'Body capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    magnitude: true,
  },
  { key: 'cbg', label: 'Body–gate capacitance', unit: 'F', required: false, perWidth: true },
  {
    key: 'cbd',
    label: 'Body–drain capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    otherEnd: 'cbs',
  },
  {
    key: 'cbs',
    label: 'Body–source capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    otherEnd: 'cbd',
  },
  // Junction capacitances: the drain- and source-to-body diodes, apart from the intrinsic
  // matrix above. Not cbd/cbs, which are transcapacitances in BSIM's own output.
  {
    key: 'cjd',
    label: 'Drain junction capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    magnitude: true,
    otherEnd: 'cjs',
  },
  {
    key: 'cjs',
    label: 'Source junction capacitance',
    unit: 'F',
    required: false,
    perWidth: true,
    magnitude: true,
    otherEnd: 'cjd',
  },
  // Terminal charges, kept as exported (see BaseQuantity.magnitude).
  { key: 'qg', label: 'Gate charge', unit: 'C', required: false, perWidth: true },
  { key: 'qd', label: 'Drain charge', unit: 'C', required: false, perWidth: true, otherEnd: 'qs' },
  { key: 'qs', label: 'Source charge', unit: 'C', required: false, perWidth: true, otherEnd: 'qd' },
  { key: 'qb', label: 'Body charge', unit: 'C', required: false, perWidth: true },
  { key: 'vth', label: 'Threshold voltage', unit: 'V', required: false },
  { key: 'vdsat', label: 'Saturation voltage', unit: 'V', required: false },
  { key: 'w', label: 'Channel width', unit: 'm', required: false, perWidth: true }, // may be metadata instead of a column
  // thermal noise PSD
  {
    key: 'sth',
    label: 'Thermal noise of the drain current',
    unit: 'A^2/Hz',
    required: false,
    perWidth: true,
  },
  // flicker noise PSD @ 1 Hz
  {
    key: 'sfl',
    label: 'Flicker noise of the drain current at 1 Hz',
    unit: 'A^2/Hz',
    required: false,
    perWidth: true,
  },
  // thermal-noise factor γ: a stored column wins; without one it is derived from `sth` where the
  // table carries it, and is GAMMA_DEFAULT where it does not (see the `gamma` definition below).
  // `gmb` above is what separates the body effect out of the channel noise (Sid = 4kTγ·(gm + gmb)).
  { key: 'gamma', unit: '1', required: false },
  // slope of the flicker noise, S(f) = sfl/f^ef: a stored column wins, then the table's `# EF:`
  // header, then FLICKER_SLOPE_DEFAULT (see the `ef` definition below).
  { key: 'ef', unit: '1', required: false },
  {
    key: 'igd',
    label: 'Gate–drain current',
    unit: 'A',
    required: false,
    perWidth: true,
    otherEnd: 'igs',
  },
  {
    key: 'igs',
    label: 'Gate–source current',
    unit: 'A',
    required: false,
    perWidth: true,
    otherEnd: 'igd',
  },
];

export const BASE_KEYS: ReadonlySet<string> = new Set(BASE_QUANTITIES.map((q) => q.key));

/** The same quantity of the other end, for each one of the drain or of the source. */
export const OTHER_END: ReadonlyMap<string, string> = new Map(
  BASE_QUANTITIES.flatMap(({ key, otherEnd }) => (otherEnd ? [[key, otherEnd]] : [])),
);

/** The column of a table that gives the quantity `key` of a transistor. Where the channel has its source at the
 *  drain of the drawing, a quantity of one end is in the column of the other end. */
export const columnRead = (key: string, isExchanged: boolean): string =>
  (isExchanged && OTHER_END.get(key)) || key;

/** The base quantities of a transistor with its drain and its source exchanged: each quantity of one end takes
 *  the place of the same one of the other end, with its sign. */
export const withEndsExchanged = <T>(bases: Readonly<Record<string, T>>): Record<string, T> =>
  Object.fromEntries(Object.entries(bases).map(([key, v]) => [OTHER_END.get(key) ?? key, v]));

/**
 * The small-signal properties of a device: its transconductances, output conductance, every
 * capacitance and the two current-noise densities — what a formula reads to describe how the device
 * responds about its operating point. The operating point itself (id, vgs, vds, vth, vdsat) is not
 * among them, nor are the charges and the gate leakage.
 */
export const SMALL_SIGNAL_KEYS: readonly string[] = BASE_QUANTITIES.filter(
  (q) => q.unit === 'S' || q.unit === 'F' || q.key === 'sth' || q.key === 'sfl',
).map((q) => q.key);

/** Base keys that scale with device width (see BaseQuantity.perWidth). */
export const PER_WIDTH_KEYS: ReadonlySet<string> = new Set(
  BASE_QUANTITIES.filter((q) => q.perWidth).map((q) => q.key),
);

/** Base keys that are zero in a channel without a current (see BaseQuantity.zeroAtRest). */
export const ZERO_AT_REST_KEYS: ReadonlySet<string> = new Set(
  BASE_QUANTITIES.filter((q) => q.zeroAtRest).map((q) => q.key),
);

/** Value keys that are magnitudes whatever the polarity (see BaseQuantity.magnitude): folded
 *  to |value| on a declared signed PMOS export, and expected non-negative by QA. */
export const MAGNITUDE_KEYS: ReadonlySet<string> = new Set(
  BASE_QUANTITIES.filter((q) => q.magnitude).map((q) => q.key),
);

/** Base keys swept as grid coordinates rather than measured as values (see
 *  BaseQuantity.axis). An axis coordinate is signed — a PMOS export sweeps vgs and vds
 *  negative — where a value column has been canonicalized to a magnitude, so the two
 *  cannot share the checks that assume positivity. */
export const AXIS_KEYS: ReadonlySet<string> = new Set(
  BASE_QUANTITIES.filter((q) => q.axis).map((q) => q.key),
);

/** Bias axes that carry a safe default operating point (see BaseQuantity.defaultBias),
 *  keyed by axis name — the one place an undeclared bias axis is allowed to size, and the point
 *  a table with no such column at all is taken to have been characterized at. */
export const AXIS_DEFAULT_BIAS: ReadonlyMap<string, number> = new Map(
  BASE_QUANTITIES.filter((q) => q.axis && q.defaultBias !== undefined).map((q) => [
    q.key,
    q.defaultBias as number,
  ]),
);

/** Keys a usable table must carry (vgs, id, gm) — every chart/lookup needs them. */
export const REQUIRED_KEYS: readonly string[] = BASE_QUANTITIES.filter((q) => q.required).map(
  (q) => q.key,
);

/**
 * The definition of each slope of gm along vgs, as its value for each siemens of gm. gm/ID is the
 * slope of ln ID, so both follow from `q`, which is gm/ID, and from the first and the second slope of
 * `q` along vgs. The read takes those from the stored points (read/slopes.ts), because no single point
 * of a table holds a slope.
 */
export const SLOPES_OF_GM: ReadonlyMap<string, (q: number, q1: number, q2: number) => number> =
  new Map([
    ['dgm', (q, q1) => q + q1 / q],
    ['d2gm', (q, q1, q2) => q * q + 3 * q1 + q2 / q],
  ]);

/** The γ-model figures without a `gmb` column: the body-effect term of the channel's noise
 *  conductance gm + gmb is lost. Where γ itself was read back from the stored noise against gm
 *  alone it carries that term, so the figure is still the table's own noise. Whether a stored γ
 *  column carries it depends on how the column was made, which the engine cannot know. */
const WITHOUT_GMB =
  'the floor has no body-effect term: exact where γ is read back from the stored noise, which ' +
  'then carries it, low by the factor 1 + gmb/gm in power where γ is the stand-in, and for a ' +
  'stored gamma column exact only if the column was built against gm alone';

/**
 * Standard derived quantities, each defined as an expression over the base
 * namespace + constants. The derive module evaluates these with the expression
 * engine (dogfooding it), so there is exactly one definition per quantity. A definition that
 * reads a column some tables lack may declare the next-best forms (see DerivedFallback); a
 * result that used one says so.
 */
export const DERIVED_QUANTITIES: readonly DerivedQuantity[] = [
  { key: 'gm_id', label: 'Transconductance efficiency', expr: 'gm/id', unit: '1/V' },
  { key: 'id_w', label: 'Current density', expr: 'id/w', unit: 'A/m' },
  { key: 'gm_gds', label: 'Intrinsic gain', expr: 'gm/gds', unit: 'V/V' },
  { key: 'av0', label: 'Intrinsic gain', expr: 'gm/gds', unit: 'V/V' },
  { key: 'ro', label: 'Output resistance', expr: '1/gds', unit: 'ohm' },
  { key: 'ft', label: 'Transit frequency', expr: 'gm/(2*pi*cgg)', unit: 'Hz' },
  { key: 'vstar', label: 'Overdrive voltage V*', expr: '2*id/gm', unit: 'V' }, // = 2 / (gm/id)
  // cgd keeps the sign of its export (see BASE_QUANTITIES), which says nothing about its size.
  { key: 'gm_cgd', expr: 'gm/abs(cgd)', unit: 'rad/s' },
  { key: 'cgd_cgg', expr: 'abs(cgd)/cgg', unit: '1' },
  { key: 'gmb_gm', expr: 'gmb/gm', unit: '1' },
  { key: 'ft_eff', expr: '(gm/id)*(gm/(2*pi*cgg))', unit: 'Hz/V' }, // (gm/ID)·fT FOM
  { key: 'av0_ft', expr: '(gm/gds)*(gm/(2*pi*cgg))', unit: 'Hz' }, // gain·fT FOM
  // Input-referred channel thermal noise = Sid/gm². Falls as 1/gm, i.e. as
  // 1/(gm/ID) at fixed current — the gm/ID methodology IS the noise-efficiency axis.
  // MEASURED (preferred): from the simulator's stored drain-current PSD `sth`; only
  // resolvable when the table actually carries `sth`, so a model is never shown as data.
  { key: 'svth', label: 'Input-referred thermal noise power', expr: 'sth/(gm^2)', unit: 'V^2/Hz' }, // input-referred thermal PSD (data)
  { key: 'vnth', label: 'Input-referred thermal noise', expr: 'sqrt(sth)/gm', unit: 'V/sqrt(Hz)' }, // input-referred thermal density (data)
  // The thermal-noise factor γ read back from the stored PSD. In saturation the channel's noise
  // conductance is g_d0 = gm + gmb, so Sid = 4kTγ·(gm + gmb), solved here for γ at the table's own
  // temperature (T comes from its metadata). It shares its name with the engine constant `gamma`
  // (GAMMA_DEFAULT), which is its last fallback. A stored `gamma` column wins over every form, as
  // every stored column does.
  {
    key: 'gamma',
    label: 'Thermal noise factor',
    expr: 'sth/(4*k*T*(gm+gmb))',
    unit: '1',
    fallbacks: [
      {
        without: ['gmb'],
        expr: 'sth/(4*k*T*gm)',
        says: 'γ carries the body-effect factor 1 + gmb/gm, so it reads that much above the channel’s own γ',
      },
      {
        without: ['sth'],
        expr: GAMMA_DEFAULT_LABEL,
        says: `γ is the stand-in ${GAMMA_DEFAULT_LABEL}, not the table’s own noise`,
      },
    ],
  },
  // The γ-model: the channel's thermal noise Sid = 4kTγ·(gm + gmb) referred to the gate through
  // gm. It resolves on every table and reads `gamma` as above — so on a table that carries `sth`
  // it IS the measured noise (vnth_m = sqrt(sth)/gm = vnth, with or without `gmb`), and on one that
  // does not it is the estimate at GAMMA_DEFAULT (a sub-micron stand-in, not the long-channel 2/3).
  // These are the keys sheets read, because they resolve on every table; noiseSource (derive/)
  // says per table which of the two they are.
  {
    key: 'svth_m',
    label: 'Input-referred thermal noise power', // input-referred thermal PSD
    expr: '4*k*T*gamma*(gm+gmb)/gm^2',
    unit: 'V^2/Hz',
    fallbacks: [{ without: ['gmb'], expr: '4*k*T*gamma/gm', says: WITHOUT_GMB }],
  },
  {
    key: 'vnth_m',
    label: 'Input-referred thermal noise', // input-referred thermal density
    expr: 'sqrt(4*k*T*gamma*(gm+gmb))/gm',
    unit: 'V/sqrt(Hz)',
    fallbacks: [{ without: ['gmb'], expr: 'sqrt(4*k*T*gamma/gm)', says: WITHOUT_GMB }],
  },
  // Input-referred 1/f (flicker) noise from the simulator's stored flicker PSD @ 1 Hz
  // (`sfl`). Area-domain, so unlike thermal there is no universal model default — these
  // are MEASURED-only, resolvable solely when the table carries `sfl`.
  // input-referred flicker PSD @1Hz (data)
  {
    key: 'svfl',
    label: 'Input-referred flicker noise power at 1 Hz',
    expr: 'sfl/(gm^2)',
    unit: 'V^2/Hz',
  },
  // input-referred flicker density @1Hz (data)
  {
    key: 'vnfl',
    label: 'Input-referred flicker noise at 1 Hz',
    expr: 'sqrt(sfl)/gm',
    unit: 'V/sqrt(Hz)',
  },
  // The slope of the flicker noise. `EF` is the table's header (see metaScalars), as `T` is.
  {
    key: 'ef',
    label: 'Slope of the flicker noise',
    expr: 'EF',
    unit: '1',
    fallbacks: [
      {
        without: ['EF'],
        expr: String(FLICKER_SLOPE_DEFAULT),
        says: 'the flicker noise is taken to fall as 1/f',
        whereRead: true,
      },
    ],
  },
  // Flicker corner: the frequency where the flicker tail equals the thermal floor.
  // Since S_fl(f) = sfl/f^ef and S_th = sth, they cross at f = (sfl/sth)^(1/ef) — drain or
  // input-referred (both PSDs divide by gm²), data-only (needs sth and sfl).
  { key: 'fco', label: 'Flicker corner frequency', expr: '(sfl/sth)^(1/ef)', unit: 'Hz' },
];

const DERIVED_KEYS: ReadonlySet<string> = new Set(DERIVED_QUANTITIES.map((q) => q.key));

/**
 * Whether a stored column is a pass-through: an import's unknown header, carried under its
 * lower-cased name (the strict-superset rule) and read like any quantity, but with no unit,
 * width law or sign rule. A column named like a standard derived quantity is not one: lookup and
 * sizing evaluate that name from its one definition, so reporting the stored copy would put two
 * numbers under one name, and QA flags such a column as `derived-shadow` instead.
 */
export const isPassthroughKey = (key: string): boolean =>
  !BASE_KEYS.has(key) && !DERIVED_KEYS.has(key);

/** The pass-through columns a grid stores, in column order (see isPassthroughKey). */
export const passthroughKeys = (grid: GridHeader): string[] =>
  [...grid.quantities.keys()].filter(isPassthroughKey);

/** The names a sheet reads a sizing by beyond the namespace quantities and the selectors: `w0`,
 *  the characterization width (in SizeResult.quantities), and `ceiling` and `feasible`, the
 *  slice's gm/ID ceiling and the verdict against it — SizeResult's own fields, which the sheet
 *  engine puts in scope under these names. */
export const SIZING_SCALARS = ['w0', 'ceiling', 'feasible'] as const;

/** The block name a pass-through column's affixed name is joined to (see affixedColumn). A sheet
 *  may not name a block this, so the affixed name never reads a child's quantity. */
export const TABLE_AFFIX = 'table';

/** A pass-through column under its affixed name, `table__<column>`: the double-underscore join a
 *  sheet already reads a child's quantity by (`child__gm`), with the table in the child's place.
 *  The name a column is read under where its own name is taken. */
export const affixedColumn = (column: string): string => `${TABLE_AFFIX}__${column}`;

/** The names the engine itself means something by wherever a table is read: the expression
 *  constants (`pi`, `k`, `q`, `eps`, …) and the scalars a sizing writes beside its quantities
 *  (SIZING_SCALARS). */
const ENGINE_NAMES: ReadonlySet<string> = new Set([...Object.keys(CONSTANTS), ...SIZING_SCALARS]);

/**
 * The name a pass-through column is read under wherever a table is read — a lookup's result, a
 * sizing's quantities, a chart expression, a sheet: its own lower-cased name, or its affixed name
 * (affixedColumn) where that is one the engine means something by (ENGINE_NAMES). A column called
 * `k` would otherwise replace Boltzmann's constant in every expression that reads `k`, and one
 * called `w0` would be overwritten by the characterization width. A sheet affixes more: a column
 * whose name the sheet itself uses (see the sheet's sizing).
 */
export const passthroughName = (column: string): string =>
  ENGINE_NAMES.has(column) ? affixedColumn(column) : column;

/** The column a name passthroughName affixed reads (`k` for `table__k`), or undefined where `name`
 *  is not such a name. */
export function columnAffixedAs(name: string): string | undefined {
  const prefix = affixedColumn('');
  const column = name.startsWith(prefix) ? name.slice(prefix.length) : undefined;
  return column !== undefined && ENGINE_NAMES.has(column) ? column : undefined;
}

/** Why a pass-through column is not read under its own name (see passthroughName), as a clause
 *  completing "... is read as table__k: ..."; undefined for a column read under its own. */
export const engineNameReason = (column: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(CONSTANTS, column)
    ? `"${column}" is an expression constant`
    : ENGINE_NAMES.has(column)
      ? `"${column}" is a scalar a sizing writes`
      : undefined;

/**
 * Header alias map: lower-cased source header -> canonical key, for the headers that are not
 * already the key they mean. Used by importers to canonicalize column names; a header that is a
 * base key needs no entry. (The vbs -> vsb mapping additionally requires a sign flip
 * vsb = -vbs, handled in canonicalization, not here.)
 */
export const ALIASES: Readonly<Record<string, string>> = {
  // currents
  ids: 'id',
  i_d: 'id',
  // geometry
  length: 'l',
  lch: 'l',
  width: 'w',
  // conductances
  gout: 'gds',
  go: 'gds',
  gmbs: 'gmb',
  // capacitances: capbd and capbs are BSIM4's names (in ngspice) for the junction capacitances.
  // (cdd and css need no entry: they are self-capacitances, keys of their own, not the cross
  // terms cdb and csb.)
  capbd: 'cjd',
  capbs: 'cjs',
  // voltages
  vt: 'vth',
  vt0: 'vth',
  vdssat: 'vdsat',
  vbs: 'vsb', // NB: vsb = -vbs (sign handled in canonicalization)
};

/** What a base or derived quantity is, in words, where the namespace names it: the one source for
 *  a chart's title. Undefined for a quantity without one. */
export function quantityLabel(key: string): string | undefined {
  return (
    BASE_QUANTITIES.find((q) => q.key === key)?.label ??
    DERIVED_QUANTITIES.find((q) => q.key === key)?.label
  );
}

/** The number of fingers of a transistor, by the name that an expression reads it under. */
export const FINGERS = 'nf';

/** The number of fingers of `Wf` [m] in a width of `W` [m]. The width follows from the current, so this is
 *  rarely a whole number. */
export const fingersIn = (W: number, Wf: number): number => W / Wf;

/** The unit of each name a sizing writes that is no base or derived quantity: the sized width, under
 *  its two names, the length it was sized at, the width and the number of the fingers, and
 *  SIZING_SCALARS. `EF` is the header that the definition of `ef` reads. */
const SIZING_UNITS: Readonly<Record<string, string>> = {
  W: 'm',
  w: 'm',
  L: 'm',
  Wf: 'm',
  nf: '1',
  w0: 'm',
  ceiling: '1/V',
  feasible: '1',
  EF: '1',
};

/** The flicker-noise densities, each given at 1 Hz, with the power of that 1 Hz in it. An expression
 *  reads each one also as its product with the 1 Hz: `sfl/sth` is the corner frequency, and
 *  `svfl/f` is the density at `f`. */
export const AT_ONE_HERTZ: Readonly<Record<string, number>> = { sfl: 1, svfl: 1, vnfl: 0.5 };

/** The unit of a quantity of a device, by the name an expression reads it under. Undefined for a
 *  name the namespace does not hold, a table's own extra column among them. */
export const namespaceUnit = (key: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(SIZING_UNITS, key)
    ? SIZING_UNITS[key]
    : (BASE_QUANTITIES.find((q) => q.key === key)?.unit ??
      DERIVED_QUANTITIES.find((q) => q.key === key)?.unit);
