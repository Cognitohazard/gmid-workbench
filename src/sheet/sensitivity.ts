// The other half of a margin. A margin says how much room a constraint has left; it does not
// say which knob to turn, or how far — so a design that misses one reports a number and no direction,
// and the designer goes back to moving sliders one at a time. This module differences the
// evaluator against itself: perturb one design parameter, re-evaluate the WHOLE sheet through
// the public entrypoint (children and solves included — a sensitivity must see what the verdict
// sees; range ends only when the check in question lives on one, see
// SensitivityOptions.check), and report how far each check's margin moved. No new numerics, no
// analytic model of the sheet: the derivative is finite differences over the same evaluation
// the badge shows. Pure, deterministic, never throws.

import { nodeVoltageName } from '../expr';
import { fingerChoices } from './fingers';
import type { DeviceTable, OutsideTable } from '../types';
import {
  withFound,
  choiceKnobs,
  outsideIn,
  RANGE_END_SEP,
  engineSolved,
  GROUND,
  joinProvide,
  OWN_DEVICE,
  sweepable,
  treeCheckResults,
  withoutRange,
  rangePoints,
  solvedValuesIn,
  withParams,
} from './types';
import type {
  CheckResult,
  NextLength,
  SheetResult,
  SheetSensitivity,
  SheetSensitivityCheck,
  SheetSensitivityResult,
  SheetVar,
} from './types';
import type { DeviceResolver } from './circuit';
import { evaluateSheet } from './eval';
import type { Settings } from './settings';
import { validateSheet } from './validate';
import { nodesIn } from './flat';
import { isLine, namesProvided, type LinedSheet } from './lines';
import { expressionSites } from './sites';
import { treeOf } from './structure';
import { unitOfRelation } from './units';
import { nodeId } from './voltages';
import { givesValue } from './items';
import { isComplete } from './states';
import { incompleteReason, outsideMessage, quantityText } from './describe';

/**
 * Default perturbation, as a FRACTION of the knob's own value. A fraction rather than an
 * absolute step because the core is SI throughout — a knob is as likely to be a capacitance
 * (~1e-15 F) as a gm/ID (~15) — so only a relative move means the same thing to both. 1% is
 * small enough that a smooth margin is locally linear over it, and large enough to sit well
 * above the ~0.05% the sizer resolves an operating point to between table points, below which a
 * difference would measure interpolation noise instead of the design.
 */
export const SENSITIVITY_REL_STEP = 1e-2;

/**
 * `params` names the knobs to probe (default: every 'choice'
 * param — the author's implementation knobs, which is what "what should I turn" means).
 * `absStep` supplies a step for a knob sitting at 0 with no bounded range: the engine refuses to
 * invent one, because the invented scale would set the answer. The reason such a knob gives names
 * the fix on the sheet, a range.
 *
 * `check` names the outcome the caller actually wants ranked, and it is a COST declaration as
 * much as a filter: range ends are re-run per probe only when the named check lives on one
 * (a range-end-keyed id, `cm-lo@sr-spec`). Without it every probe re-checks compliance at
 * every range end — 2*(1 + range ends) full evaluations per knob, dozens per click on a sheet with
 * several claims — to produce numbers about a check at the top. The range-free runs then carry no
 * range-end-keyed checks at all, in the base as well as the probes, so nothing reads as an
 * unmeasured NaN that was in fact never asked for.
 */
export interface SensitivityOptions {
  params?: readonly string[];
  absStep?: number;
  check?: string;
  /** What follows the present value of each choice that is a length (`nextLengths`). Such a choice goes to
   *  the next length in one run, in place of the small step. Nobody simulated a length 1 % above a stored
   *  one, so a slope there is that of the curve between the stored lengths. */
  nextLengths?: ReadonlyMap<string, NextLength>;
  /** The tolerances and caps every probe is evaluated under (see Settings). */
  settings?: Settings;
}

/** One run with a knob at another value. */
interface Probe {
  readonly res: SheetResult;
  /** Why its outcomes are not used. Absent where they are. */
  readonly why?: string;
  /** What it reads beyond a table. Its numbers would come from another bias, so none of them is used. */
  readonly outside: readonly OutsideTable[];
}

/** One knob to probe, or the reason it cannot be one. */
interface Selected {
  name: string;
  param?: SheetVar;
  error?: string;
}

/**
 * Which knobs to probe. The default set is the author's 'choice' params — the implementation
 * knobs a designer re-balances, as opposed to 'spec' params, which state the requirement and
 * are not free to move. Engine-solved params are excluded from BOTH the default set and an
 * explicit request: a solved param's authored value is never read — the engine searches its
 * range — so perturbing it measures nothing about the design. So is a choice that is a finger width:
 * it selects a table, and there is none between two of them.
 */
function select(doc: LinedSheet, names?: readonly string[]): Selected[] {
  const fingers = fingerChoices(doc);
  const all = choiceKnobs(doc).flatMap((p) => (fingers.has(p.name) ? [] : p.name));
  return (names ?? all).map((name) => {
    const p = doc.params.find((q) => q.name === name);
    if (!p) return { name, error: `The sheet has no value named ${name}.` };
    if (engineSolved(p))
      return {
        name,
        error:
          `The engine solves ${name}, so the value stored for it has no effect. Probe a choice ` +
          `that its constraint reads.`,
      };
    if (fingers.has(name))
      return {
        name,
        param: p,
        error:
          `${name} is a finger width, and there are no tables between two finger widths. So it has ` +
          `no slope.`,
      };
    return { name, param: p };
  });
}

/** The authored slider span, or undefined when the param is not finitely bounded —
 *  `sweepable` is the one definition of "finitely bounded", shared with the sweep UIs. */
function spanOf(p: SheetVar): number | undefined {
  return sweepable(p) ? p.max - p.min : undefined;
}

/** The step for one knob, or a string saying why there is none. A zero value has no fraction to
 *  take, so its authored range stands in; with neither, the caller must say what a small move
 *  means here, because a step the engine invented would set the scale of every answer. */
function stepFor(p: SheetVar, absStep?: number): number | string {
  const from = p.value !== 0 ? Math.abs(p.value) : spanOf(p);
  if (from !== undefined) {
    const h = SENSITIVITY_REL_STEP * from;
    if (Number.isFinite(h) && h > 0) return h;
  }
  if (absStep !== undefined && Number.isFinite(absStep) && absStep > 0) return absStep;
  return `${p.name} is zero and has no range, so the size of a small step is not known. Give ${p.name} a range.`;
}

/**
 * How each check's margin responds to each design knob, one entry per knob. Costs 2 full
 * evaluations per knob on top of the base one, and 1 for a length that goes to the next one of its tables
 * (more only when `opts.check` asks for a
 * range-end-keyed check, which puts every range end back in each of them), so it is an on-demand
 * readout, never part of a reactive evaluation.
 *
 * Refs are materialized and the doc validated ONCE — the tree is constant across the probes,
 * only a value moves — and the probes then go through `evaluateSheet`, the same evaluation the
 * verdict uses. Differences are taken on RAW margins (see CheckResult.rawMargin): the snapped
 * margin reads exactly 0 for a check parked on its own boundary, which would report zero slope
 * for a check that is in fact moving. Relative margins are deliberately NOT differentiated —
 * their denominator is a bound that may be ~0, and the resulting ratio carries the denominator's
 * noise rather than the design's response.
 *
 * A central difference is used only where both probes stay strictly inside the authored
 * [min, max]; at a bound the readout switches to a second-order one-sided difference on the side
 * that fits, so a knob already at its limit still reports which way it would move things rather
 * than silently reporting nothing. Checks are keyed exactly as `bindingCheck` names them, so
 * a caller can hand this the id it already has.
 */
export function sheetSensitivities(
  doc: LinedSheet,
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: SensitivityOptions = {},
): SheetSensitivity[] {
  const sheet = withFound(doc);
  const picked = select(sheet, opts.params);
  /** An entry with no numbers and the reason there are none — the ONE shape every unprobeable
   *  knob takes, whether the sheet, the knob, or one probe is what could not be done. */
  const none = (param: string, value: number, error?: string): SheetSensitivity => ({
    param,
    value,
    step: NaN,
    checks: [],
    results: [],
    ...(error === undefined ? {} : { error }),
  });
  /** Every entry unavailable for one shared reason (a per-knob reason still wins). */
  const dead = (why: string): SheetSensitivity[] =>
    picked.map((s) => none(s.name, s.param?.value ?? NaN, s.error ?? why));

  if (validateSheet(sheet).some((w) => w.severity === 'error'))
    return dead('The sheet does not validate, so there is no design to probe.');

  // Only a check that lives ON a point of the operating range is worth asking a point for, and then
  // only that point (found by its key among rangePoints): each probe is two evaluations, the design
  // point and that one point. See SensitivityOptions.check.
  const end = opts.check?.includes(RANGE_END_SEP)
    ? opts.check.slice(0, opts.check.indexOf(RANGE_END_SEP))
    : undefined;
  const onPoint = end !== undefined && rangePoints(sheet).some((pt) => pt.name === end);
  const probeDoc = onPoint ? sheet : withoutRange(sheet);
  const at = (over: Record<string, number>, near?: Readonly<Record<string, number>>): SheetResult =>
    evaluateSheet(withParams(probeDoc, over), table, resolveDevice, {
      settings: opts.settings,
      ...(near ? { near } : {}),
      ...(onPoint ? { rangePoint: end } : {}),
    });

  // A probe has to have completed wherever it is read: the one point it asks leaving no outcomes
  // is a probe with nothing to difference, exactly like a base run that did not stand.
  const endBroke = (res: SheetResult): boolean =>
    (res.rangeEnds ?? []).some((e) => e.name === end && !isComplete(e));
  const whole = (res: SheetResult): boolean => isComplete(res) && !endBroke(res);
  /** What keeps a run from being whole. */
  const brokenBy = (res: SheetResult): string =>
    isComplete(res)
      ? incompleteReason(res.rangeEnds?.find((e) => e.name === end)?.items, { end })
      : incompleteReason(res.items);
  const base = at({});
  // A search can have several solutions, and a small step must not go from one to another.
  const near = solvedValuesIn(base);
  const baseOutside = outsideIn(base);
  if (baseOutside.length) {
    return dead(
      `The sheet reads a device beyond its table at its own values, so there is no point to ` +
        `differentiate around. ${baseOutside.map(outsideMessage).join(' ')}`,
    );
  }
  if (!isComplete(base)) {
    return dead(
      'The sheet does not evaluate at its own values, so there is no point to differentiate ' +
        `around. ${brokenBy(base)}`,
    );
  }
  if (endBroke(base)) {
    return dead(
      `Range end ${end} is not calculated at these values, so its checks have no slope. ` +
        brokenBy(base),
    );
  }
  const baseChecks = treeCheckResults(base);
  const named = namedResults(sheet);

  /** One run with the knob at `x`. */
  const runAt = (p: SheetVar, x: number, near?: Readonly<Record<string, number>>): Probe => {
    const res = at({ [p.name]: x }, near);
    const outside = outsideIn(res);
    const place = `${p.name} = ${quantityText(x, p.unit, 4)}`;
    const why = outside.length
      ? `The evaluation at ${place} reads a device beyond its table, so it is not used. ` +
        outside.map(outsideMessage).join(' ')
      : whole(res)
        ? undefined
        : `The evaluation at ${place} is not complete, so it is not used.`;
    return { res, outside, ...(why === undefined ? {} : { why }) };
  };

  /** The entry of a knob from its runs, each at a signed offset from its present value. */
  const entry = (p: SheetVar, offsets: Offsets, taken: readonly Probe[]): SheetSensitivity => {
    const probes = taken.map((t) => (t.why === undefined ? treeCheckResults(t.res) : undefined));
    return {
      param: p.name,
      value: p.value,
      step: Math.abs(offsets[0]),
      checks: [...baseChecks].map(([id, c]) =>
        record(id, c, offsets, [probes[0]?.get(id), probes[1]?.get(id)], p),
      ),
      results: named.map(({ name, unit }) => result(name, unit, base, taken, offsets, p)),
    };
  };

  return picked.map((s) => {
    const p = s.param;
    if (!p || s.error)
      return none(s.name, p?.value ?? NaN, s.error ?? `The sheet has no value named ${s.name}.`);

    const next = opts.nextLengths?.get(p.name);
    if (next !== undefined && typeof next !== 'number') return { ...none(p.name, p.value), next };
    if (next !== undefined) {
      // The searches start afresh, so the numbers are those of the sheet with that length typed.
      const there = runAt(p, next);
      const { res, why, outside } = there;
      if (why === undefined) return { ...entry(p, [next - p.value], [there]), next };
      const error = outside.length ? why : [why, brokenBy(res)].join(' ');
      return {
        ...none(p.name, p.value, error),
        next,
        ...(outside.length ? { outside: [...outside] } : {}),
      };
    }

    const h = stepFor(p, opts.absStep);
    if (typeof h === 'string') return none(p.name, p.value, h);

    // A bound is a bound: stepping past it probes a design the author declared out of range. The
    // probe offsets are SIGNED, so leaning up and leaning down are the same code with the same
    // formulas — the first offset is always the one-step probe, whichever way it points.
    const lo = Number.isFinite(p.min) ? (p.min as number) : -Infinity;
    const hi = Number.isFinite(p.max) ? (p.max as number) : Infinity;
    let offsets: [number, number];
    if (p.value - h >= lo && p.value + h <= hi)
      offsets = [h, -h]; // central
    else if (p.value + 2 * h <= hi)
      offsets = [h, 2 * h]; // one-sided, upward
    else if (p.value - 2 * h >= lo)
      offsets = [-h, -2 * h]; // one-sided, downward
    else {
      return none(
        p.name,
        p.value,
        `A step of ${quantityText(h, p.unit)} does not fit in the range of ${p.name}, from ` +
          `${quantityText(lo, p.unit, 4)} to ${quantityText(hi, p.unit, 4)}. Widen that range.`,
      );
    }

    const errors: string[] = [];
    const beyond: OutsideTable[] = [];
    const probe = (dx: number): Probe => {
      const taken = runAt(p, p.value + dx, near);
      beyond.push(...taken.outside);
      return taken;
    };
    let taken = offsets.map(probe);
    // A central difference whose one side reads beyond the table becomes a one-sided difference on
    // the other side, where that fits inside the range and both of its probes stay on the table.
    if (offsets[1] === -offsets[0]) {
      const lost = taken.findIndex((t) => t.outside.length);
      const kept = 1 - lost;
      const other = offsets[kept];
      if (lost >= 0 && taken[kept].why === undefined) {
        const far = 2 * other;
        if (p.value + far >= lo && p.value + far <= hi) {
          const second = probe(far);
          if (second.why === undefined) {
            errors.push(`${taken[lost].why} The slope is taken on the other side instead.`);
            offsets = [other, far];
            taken = [taken[kept], second];
          }
        }
      }
    }
    for (const t of taken)
      if (t.why && !errors.some((e) => e.startsWith(t.why as string))) errors.push(t.why);
    return {
      ...entry(p, offsets, taken),
      ...(errors.length ? { error: errors.join(' ') } : {}),
      ...(beyond.length ? { outside: beyond } : {}),
    };
  });
}

/** The signed offsets of the runs of a knob from its present value: two for a slope, or one for the change
 *  at the next length. */
type Offsets = readonly [step: number, far?: number];

/** The slope and the two one-step changes of a quantity from its base value `v0` and its values
 *  at the probes, at the signed offsets they were taken at: a central difference when the
 *  second probe mirrors the first, else the second-order one-sided one. One probe gives no slope. */
function differences(
  v0: number,
  [v1 = NaN, v2 = NaN]: readonly (number | undefined)[],
  [step, far]: Offsets,
): [slope: number, deltaPlus: number, deltaMinus: number] {
  const central = far === -step;
  const slope = central ? (v1 - v2) / (2 * step) : (-3 * v0 + 4 * v1 - v2) / (2 * step);
  const near = v1 - v0;
  return [slope, step > 0 ? near : NaN, step < 0 ? near : central ? v2 - v0 : NaN];
}

/** The relative change of `what` from its value at the design, or the reason there is none, as a sentence:
 *  per relative change of the knob for a slope — 1 meaning 1 % for 1 % — and in percent for the one change to
 *  the next length. */
function relative(
  what: string,
  base: number,
  [slope, change]: readonly number[],
  [, far]: Offsets,
  knob: SheetVar,
): { relPerPct: number } | { changePct: number } | { why: string } {
  if (!Number.isFinite(base) || base === 0)
    return {
      why: `${what} is ${Number.isFinite(base) ? 'zero' : 'not finite'} at the design, so it has no relative change.`,
    };
  if (far === undefined)
    return Number.isFinite(change)
      ? { changePct: (100 * change) / base }
      : { why: `${what} has no value at the next length of ${knob.name}.` };
  if (knob.value === 0)
    return { why: `${knob.name} is zero, so a change of it has no relative size.` };
  if (!Number.isFinite(slope)) return { why: `${what} has no slope against ${knob.name}.` };
  return { relPerPct: (slope * knob.value) / base };
}

/** A result of a sheet by its name, with its unit where the sheet or the quantity states one. */
export interface NamedResult {
  readonly name: string;
  readonly unit?: string;
}

/** What the row of a transistor shows of it. */
const OF_TRANSISTOR = ['gm_id', 'W', 'id', 'vgs', 'vds'] as const;

/**
 * The results of the parts of a sheet file. First each node voltage that the sheet does not impose. Then
 * for each transistor its bias, its width and its current, with each other quantity that an equation or a
 * requirement reads. For a block, its equations that the sheet can read, and what the sheet reads of the
 * parts inside it. A transistor of a file gives every quantity that it has, so the list of all of them
 * would hide the ones that count.
 */
function resultsOfParts(doc: LinedSheet): string[] {
  const { levels = {}, required = {} } = doc;
  const tree = treeOf(doc);
  const namesIn = (exprs: readonly string[]): Set<string> =>
    new Set(exprs.flatMap((expr) => [...tree.meanings(expr, '').keys()]));
  const sites = expressionSites(doc);
  const read = namesIn(sites.flatMap((s) => s.exprs));
  const inResults = namesIn([
    ...sites.flatMap((s) => (s.equation || s.requirement ? s.exprs : [])),
    ...Object.entries(required).flat(),
  ]);
  // A node that nothing gives a voltage, such as the far side of an ideal current source, has no result.
  const calculated = new Set(tree.graph.unknowns.map((x) => x.id));
  const nodes = [...nodesIn(doc)].filter(
    (node) => node !== GROUND && !Object.hasOwn(levels, node) && calculated.has(nodeId(node)),
  );
  const parts = [...doc.transistors.filter((t) => t.name !== ''), ...doc.blocks];
  return [
    ...nodes.map(nodeVoltageName),
    ...parts.flatMap((m) => {
      const given = new Set(namesProvided(m));
      const own = isLine(m) ? OF_TRANSISTOR : (m.doc?.equations ?? []).map((e) => e.name);
      const names = [
        ...own.map((name) => joinProvide(m.name, name)),
        ...(isLine(m) ? inResults : read),
      ];
      return [...new Set(names)].filter((name) => given.has(name));
    }),
  ];
}

/** The named results of a sheet, in the order it writes them: its equations, the values that the tool
 *  finds, then the results of its parts (resultsOfParts). */
export function namedResults(doc: LinedSheet): NamedResult[] {
  const own = [...(doc.equations ?? []), ...doc.params.filter(engineSolved)];
  const ofParts = resultsOfParts(doc);
  const names = new Set([...own.map((x) => x.name), ...ofParts]);
  const stated = new Map(own.map((x) => [x.name, x.unit]));
  return [...names].map((name) => {
    const unit = stated.get(name) ?? unitOfRelation(doc, name);
    return unit === undefined ? { name } : { name, unit };
  });
}

/** One named result's record from the base run and the probes taken (see SheetSensitivityResult). */
function result(
  name: string,
  unit: string | undefined,
  base: SheetResult,
  taken: readonly Probe[],
  offsets: Offsets,
  knob: SheetVar,
): SheetSensitivityResult {
  const v0 = base.values[name];
  const head = { name, ...(unit ? { unit } : {}) };
  const blank = { base: v0 ?? NaN, dPerUnit: NaN, deltaPlus: NaN, deltaMinus: NaN };
  const cause = base.withheld?.[name];
  if (!givesValue(base, name))
    return {
      ...head,
      ...blank,
      why:
        cause !== undefined
          ? `${name} is withheld at the design, because it follows from ${cause === OWN_DEVICE ? 'the sheet’s own device' : cause}.`
          : `${name} has no value at the design.`,
    };
  const at = taken.map(({ res, why }) =>
    why === undefined && givesValue(res, name) ? res.values[name] : undefined,
  );
  if (at.some((v) => v === undefined))
    return {
      ...head,
      ...blank,
      why:
        offsets[1] === undefined
          ? `${name} has no value at the next length of ${knob.name}.`
          : `${name} has no value at a probe of ${knob.name}, so no slope is taken.`,
    };
  const moves = differences(v0, at, offsets);
  const [dPerUnit, deltaPlus, deltaMinus] = moves;
  return {
    ...head,
    base: v0,
    dPerUnit,
    deltaPlus,
    deltaMinus,
    ...relative(name, v0, moves, offsets, knob),
  };
}

/** One check's record from the base outcome and that of each probe, at the signed offsets they were
 *  taken at: `step` is the one-step probe (positive leaning up, negative leaning down) and the
 *  scheme is central exactly when the second probe mirrors it. An EQUALITY check's margin is
 *  `tol - |lhs - rhs|`, which has a cusp exactly where the check is satisfied: a difference
 *  taken across it averages two different one-sided slopes into a number that describes
 *  neither, so no slope is reported and the two one-sided deltas stand alone. The relative change is
 *  that of the left side, beside the margin's absolute one. */
function record(
  id: string,
  c: CheckResult,
  offsets: Offsets,
  at: readonly (CheckResult | undefined)[],
  knob: SheetVar,
): SheetSensitivityCheck {
  const raw = at.map((x) => x?.rawMargin);
  const [slope, deltaPlus, deltaMinus] = differences(c.rawMargin, raw, offsets);
  const left = differences(
    c.lhsValue,
    at.map((x) => x?.lhsValue),
    offsets,
  );
  return {
    id,
    kind: c.kind,
    baseStatus: c.status,
    baseMargin: c.rawMargin,
    dMarginPerUnit: c.op === '==' ? NaN : slope,
    deltaPlus,
    deltaMinus,
    ...relative(`the left side of ${id}`, c.lhsValue, left, offsets, knob),
  };
}
