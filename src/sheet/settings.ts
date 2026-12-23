// The engine's tolerances and caps, as one value a caller hands to every evaluation. Nothing in
// the engine reads a mutable global: an evaluation that is not given settings uses
// DEFAULT_SETTINGS, and every golden is pinned at those defaults. A caller that changes one (the
// app's settings view) passes the whole object down each public entry — evaluateSheet, runSheet,
// the sweeps, the sensitivity readout, the condition runs — and nothing else changes.
//
// Pure; no imports, so the engine modules that read a field can all import it.

/**
 * How closely the engine solves, how long it may search, and where its checks draw their lines.
 * Each field's default is the value the engine used before it was adjustable; the reason for that
 * value is given with the field.
 */
export interface Settings {
  /**
   * How close a solved param must be to its root, as a fraction of the root's own value. A range
   * that stays clear of zero, such as a current from 1 nA to 1 mA, resolves a root anywhere in it
   * to this fraction of the root: 5 fA for a root at 5 nA. The tolerance is never coarser than
   * this fraction of the span of the range. A range that reaches zero, which a node voltage
   * usually does, has no smallest magnitude to measure against, so its tolerance is this
   * fraction of its span: 1e-6 resolves a volt-scale node to a microvolt.
   *
   * It is one tolerance, in the param's own terms, everywhere it is used. The search's bracket
   * closes to it, and "the relation reads within tolerance" means that the relation reads no
   * more than its local slope times it. Measuring in the param's terms rather than the
   * relation's keeps a steep relation honest, because an exponential reads a large number a hair
   * off its root, and a small one on a flat stretch far from it. The search's interpolation
   * steps converge faster than halving near the root, so these last digits cost a probe or two,
   * not one probe each.
   */
  readonly solveTolRel: number;
  /**
   * How many sweeps a set of more than two solved params that depend on each other gets. A pair
   * is found by a search inside a search and takes no sweeps. One sweep searches each member in
   * turn, with the others at their current values; the set has settled when every member's
   * relation, read from the sweep's last evaluation, is within its tolerance. On the synthetic
   * device, the library's larger sets settle in two or three sweeps from the middle of each
   * range: each relation reads the other unknowns only through weak second-order effects, so
   * every sweep shrinks what is left by orders of magnitude.
   *
   * A cascode that is short of saturation makes these effects strong, and its set then needs more
   * sweeps. This was measured on sky130 at five corners, on 80 random telescopic and 80 random
   * folded-cascode OTAs, which gave 215 and 100 sets to settle. Twenty sweeps settle 214 and 99 of
   * them, and six sweeps settle 196 and 65. A set stops as soon as it settles, so a higher cap
   * changes only a set that is still moving.
   *
   * It is a CAP stated before the solve starts, never "until it converges", because that is the
   * line the scope rule draws: a set still moving after this many sweeps depends on itself
   * strongly enough that repeating searches until something gives would be iterating a coupled
   * system to convergence, and the engine reports it instead. SETTINGS_LIMITS keeps it small.
   */
  readonly solveSweeps: number;
  /**
   * The evaluations the searches of one tree may spend. One evaluation calculates the sheet and all
   * its blocks once. A search costs a few tens of evaluations and a set that depends on each other
   * a few searches per sweep, and a search inside a search multiplies the two: the ceiling is there
   * so a deep tree of solved params stops with a reason instead of running for minutes. The
   * library's costliest tree (the telescopic-cascode OTA, on sky130) spends about 110.
   */
  readonly solveEvaluations: number;
  /**
   * The most times a search halves its way in from an end of the stated range where the relation
   * does not evaluate — a device with no headroom there, a lookup out of range, a refused device —
   * toward a point where it does. Such an end says the circuit has no operating point there, not
   * that the search failed, so the search moves to the nearest point that evaluates and searches
   * what is left. It halves until the relation changes sign, which brackets the root and usually
   * takes one or two halvings. Where it does not, or where that bracket holds no root, it halves
   * until the point is placed to within the search's own tolerance there (see `solveTolRel`), as
   * finely as a root would be. That is about twenty halvings at the default tolerance, and about
   * forty for a point near the low end of a range of six decades.
   * This is only a cap on that count. At the default tolerance it binds only for a point more
   * than about nine decades below the span of its range, and fewer at a finer tolerance. Where it
   * binds, the point is placed less finely, and the search goes on from there.
   */
  readonly inwardSteps: number;
  /**
   * How large a wire's current residual may be, as a fraction of the largest current meeting
   * there, before the wiring check raises it as a warning. Below about 0.1 % the sizer cannot tell
   * two currents apart — it reads between table points to roughly that resolution — so a
   * smaller residual says nothing a table can resolve. Every residual is reported in the check's
   * data whatever its size; this decides only which ones are raised.
   */
  readonly kclTolRel: number;
  /**
   * How far apart two statements of one voltage may be before they disagree [V]: 10 mV, absolute
   * and in the voltage domain. It is the resolution bias plans are written to, and an order of
   * magnitude below the disagreements a wiring check exists to catch — two gates sized hundreds of
   * millivolts apart on one wire. One tolerance, read by the loop residuals and by the rule that
   * decides whether several placements share one operating point.
   */
  readonly closureTol: number;
  /** A check passing by a smaller relative margin than this reads as a near miss (amber): 5 % of
   *  its bound. */
  readonly nearMiss: number;
}

/** The settings every evaluation uses unless it is handed others — the values each golden is
 *  pinned at. Frozen: a caller that wants other settings builds its own object. */
export const DEFAULT_SETTINGS: Settings = Object.freeze({
  solveTolRel: 1e-6,
  solveSweeps: 20,
  solveEvaluations: 10000,
  inwardSteps: 50,
  kclTolRel: 1e-3,
  closureTol: 0.01,
  nearMiss: 0.05,
});

/** The fields of Settings, in the order a settings view lists them. */
export const SETTING_KEYS: readonly (keyof Settings)[] = Object.freeze([
  'solveTolRel',
  'solveSweeps',
  'solveEvaluations',
  'inwardSteps',
  'kclTolRel',
  'closureTol',
  'nearMiss',
]);

/**
 * The values each setting may take: `integer` ones are counts. The bounds keep every value one
 * the engine can run with — a positive tolerance, at least one sweep and one evaluation — and keep
 * the sweep cap small, so raising it can never turn the bounded repetition into iterating a
 * coupled set until it gives (see Settings.solveSweeps).
 */
export const SETTINGS_LIMITS: Readonly<
  Record<keyof Settings, { readonly min: number; readonly max: number; readonly integer: boolean }>
> = Object.freeze({
  solveTolRel: { min: 1e-12, max: 1e-2, integer: false },
  solveSweeps: { min: 1, max: 40, integer: true },
  solveEvaluations: { min: 100, max: 1_000_000, integer: true },
  inwardSteps: { min: 0, max: 100, integer: true },
  kclTolRel: { min: 0, max: 1, integer: false },
  closureTol: { min: 0, max: 1, integer: false },
  nearMiss: { min: 0, max: 1, integer: false },
});

/** One setting held to its limits: a non-number reads the default, a number outside the limits
 *  is clamped to the nearer one, and a count is rounded. */
export function settingValue(key: keyof Settings, v: unknown): number {
  const { min, max, integer } = SETTINGS_LIMITS[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) return DEFAULT_SETTINGS[key];
  const n = integer ? Math.round(v) : v;
  return Math.min(max, Math.max(min, n));
}

/**
 * Settings from anything — a partial object, a stored value read back, nothing at all: every
 * field held to its limits (settingValue), and every missing or unusable one at its default. The
 * engine reads its settings through this once per evaluation, so a caller handing it a value out
 * of range gets the nearest one it can run with rather than a solve that cannot start.
 */
export function settingsFrom(raw: unknown): Settings {
  const o = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = {} as Record<keyof Settings, number>;
  for (const k of SETTING_KEYS) out[k] = settingValue(k, o[k]);
  return out;
}

/** The fields of `s` that differ from their defaults, in SETTING_KEYS order. */
export function changedSettings(s: Settings): (keyof Settings)[] {
  return SETTING_KEYS.filter((k) => !Object.is(s[k], DEFAULT_SETTINGS[k]));
}
