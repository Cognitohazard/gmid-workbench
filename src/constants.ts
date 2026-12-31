// Physical constants and the default expression-engine constant scope.

/** The temperature [°C] a table that declares none is read at — the methodology default, which
 *  PHYS.T holds in kelvin. A table read at it without declaring it says so (TableMeta.filled). */
export const DEFAULT_TEMP_C = 27;

/** The corner a table that declares none is read as, said the same way. */
export const DEFAULT_CORNER = 'tt';

export const PHYS = {
  pi: Math.PI,
  k: 1.380649e-23, // Boltzmann constant [J/K]
  q: 1.602176634e-19, // elementary charge [C]
  T: DEFAULT_TEMP_C + 273.15, // the methodology default temperature in kelvin (300.15 exactly)
  eps: 8.8541878128e-12, // vacuum permittivity [F/m]
} as const;

/** Thermal voltage U_T = kT/q at the default temperature (~25.85 mV). */
export const UT: number = (PHYS.k * PHYS.T) / PHYS.q;

/**
 * Default channel thermal-noise factor γ (Sid = 4kTγ·(gm + gmb)). In simulation, read against
 * gm + gmb, sky130's PMOS sits near 0.81 at gm/ID 8 and its NMOS near 1.63 at gm/ID 12, so 1.0
 * overstates the one and understates the other; the long-channel 2/3 understates the NMOS by
 * more still — the full argument lives in
 * docs/sheet-format.md ("Noise and body effect"). Only a default: a
 * table's own per-point `gamma` column shadows it.
 */
export const GAMMA_DEFAULT = 1.0;

/** GAMMA_DEFAULT as a result or the panel states it, with one decimal at least ("1.0"). */
export const GAMMA_DEFAULT_LABEL: string = Number.isInteger(GAMMA_DEFAULT)
  ? GAMMA_DEFAULT.toFixed(1)
  : String(GAMMA_DEFAULT);

/** The slope of the flicker noise along frequency, EF in S(f) = S(1 Hz)/f^EF, that a table which
 *  states none is read at: pure 1/f noise. A table's own `# EF:` header or `ef` column shadows it. */
export const FLICKER_SLOPE_DEFAULT = 1;

/**
 * Margins within this relative distance of zero snap to exactly 0. Two mechanisms park a
 * check ON its own boundary by construction: a spec that sets the size (gm = 2π·GBW·CL
 * is typed, then the check is GBW >= GBW_target) lands within floating-point rounding, and
 * a range end lands CM_in within the constraint's landing tolerance of the very range end
 * the check compares it against (at most Settings.solveTolRel x the stated range's span, stretched
 * by the relation's slope — microvolts on a volt-scale node, ~1e-6 relative). Without the snap
 * either verdict is a coin flip. 1e-5 covers the constraint case with margin while staying two
 * orders below the ~0.05% the sizer resolves between table points — a check "failing" by
 * less than the data can distinguish is not failing, it is sitting on the boundary,
 * and the snap reads it as the deterministic near-miss (amber) that it is.
 */
export const MARGIN_SNAP_REL = 1e-5;

/** How far apart the two sides of a statement can be where nothing is left to adjust, as a part of the larger one. This is
 *  so in a circuit with fixed sizes, and at a length that a table stores. */
export const REACHED = 1e-3;

/** The tolerance of a requirement with `==` that states none, in percent of its limit. */
export const TOL_PCT_DEFAULT: number = REACHED * 100;

/** Named constants available to every expression (pi, k, q, T, eps, UT, gamma). */
export const CONSTANTS: Readonly<Record<string, number>> = {
  ...PHYS,
  UT,
  gamma: GAMMA_DEFAULT,
};

/** The unit of each named constant. `pi` has none: an expression reads it as a typed number. */
export const CONSTANT_UNITS: Readonly<Record<string, string>> = {
  k: 'J/K',
  q: 'C',
  T: 'K',
  eps: 'F/m',
  UT: 'V',
  gamma: '1',
};

/** What each named constant is, in words. */
export const CONSTANT_LABELS: Readonly<Record<string, string>> = {
  pi: 'π',
  k: 'Boltzmann constant',
  q: 'elementary charge',
  T: 'temperature',
  eps: 'vacuum permittivity',
  UT: 'thermal voltage kT/q',
  gamma: 'thermal noise factor',
};

/** Absolute temperature [K] for a table temperature in °C. */
export const kelvin = (tempC: number): number => tempC + 273.15;

/**
 * Temperature-dependent constant overrides {T, UT} for a table characterized at
 * `tempC` [°C], for seeding an evaluation scope. A scope binding shadows the
 * engine's constant map, so expressions like the γ-model noise (4·k·T·γ·(gm + gmb)/gm²)
 * evaluate at the table's own temperature instead of the 27 °C default. Returns
 * {} when `tempC` is absent/non-finite, leaving the defaults untouched.
 */
export function thermalScalars(tempC: number | undefined): Record<string, number> {
  if (tempC === undefined || !Number.isFinite(tempC)) return {};
  const T = kelvin(tempC);
  return { T, UT: (PHYS.k * T) / PHYS.q };
}
