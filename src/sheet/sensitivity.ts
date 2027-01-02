// How the results and the requirements of a design move with each choice of the designer. A margin says how much
// room a requirement has left, and this says which choice moves it and how far.
//
// Each choice is taken 1 % larger and 1 % smaller, and the design is calculated again beside the finished one
// (beside.ts). A step that doesn't lead to a design there is calculated in full. A length goes to the next longer and
// the next shorter one of its tables. Each number is the change on one side, because a mean of two sides is the change
// of no design. Pure, deterministic, never throws.

import { nodeVoltageName } from '../expr';
import { fingerChoices } from './fingers';
import type { DeviceTable, OutsideTable } from '../types';
import {
  withFound,
  choiceKnobs,
  outsideIn,
  engineSolved,
  GROUND,
  joinProvide,
  sweepable,
  treeCheckResults,
} from './types';
import type {
  CheckResult,
  NoStep,
  SensitivitySide,
  SheetResult,
  SheetSensitivity,
  SheetSensitivityCheck,
  SheetSensitivityResult,
  SheetVar,
  Side,
  SideChange,
  SideValues,
} from './types';
import type { DeviceResolver } from './circuit';
import { besideOf } from './beside';
import type { Pass, Trial } from './calculate';
import { pointReader, type AtPoints, type CheckAt, type CheckPoint } from './checkpoints';
import type { Taken } from './chosen';
import { solvedBeside } from './eval';
import { readingsOf } from './readings';
import { DEFAULT_SETTINGS, settingsFrom, type Settings } from './settings';
import { validateSheet } from './validate';
import { nodesIn } from './flat';
import { isLine, namesProvided, type LinedSheet } from './lines';
import { expressionSites } from './sites';
import { designPointOf } from './sized';
import { treeOf } from './structure';
import { unitOfRelation } from './units';
import { nodeId } from './voltages';
import { givesValue } from './items';
import { isComplete } from './states';
import { incompleteReason, outsideMessage, quantityText } from './describe';

/**
 * The step of a choice, as a part of its own value. A small enough step is 1 % for a capacitance of 1 fF and for a
 * gm/ID of 15 alike. It is also well above the 0.05 % to which a transistor is sized between two points of its table,
 * so a change says something about the design and not about the interpolation.
 */
export const SENSITIVITY_REL_STEP = 1e-2;

/** Two ends of a range are the same within the rounding of a step. */
const SAME_END = 1e-9;

export interface SensitivityOptions {
  /** The choices to move, by their names. Absent: every choice of the sheet. */
  params?: readonly string[];
  /** The step of a choice that is zero and has no range. Without it, such a choice is not moved, because the size of
   *  a small step is not known. */
  absStep?: number;
  /** What each choice that is a length goes to on its two sides (`nextLengths`). Nobody simulated a length 1 % above a
   *  stored one, so a change there would be that of the curve between the stored lengths. */
  nextLengths?: ReadonlyMap<string, SideValues>;
  /** Where to read some requirements too, by their keys in treeCheckResults (`checkPoints`). They are the `pointChecks`
   *  of each choice. Only these points are calculated. */
  points?: ReadonlyMap<string, CheckPoint>;
  /** What a run of the sheet gave. Every number is then about the design of that run, also where others fit the
   *  typed values. Absent: the sheet is calculated here. */
  design?: SheetResult;
  /** The tolerances and caps every calculation runs under (see Settings). */
  settings?: Settings;
}

/** What is read of a design. */
export interface Read {
  /** The named results that have a value. */
  readonly values: Readonly<Record<string, number>>;
  /** Both sides of each requirement at the design point. */
  readonly checks: ReadonlyMap<string, CheckResult>;
  readonly pass: Pass | undefined;
  /** A requirement at its point (SensitivityOptions.points), else at the design point. */
  readonly checkAt: (id: string) => CheckAt;
}

/** One step of a choice, with the two designs that its numbers are the difference of. */
export interface Step {
  readonly knob: SheetVar;
  /** The value of the choice after the step. */
  readonly to: number;
  readonly own: Read;
  readonly there: Read;
}

/** Why a side has no design. */
interface NoDesign {
  readonly why: string;
  readonly outside: readonly OutsideTable[];
}

/** A choice of a sheet, before it is moved. */
interface Choice {
  /** Moves it, and gives its numbers. */
  readonly entry: () => SheetSensitivity;
  /** Moves it to one side. Undefined where it has no value there. Absent where it can't be moved. */
  readonly step?: (side: Side) => Step | NoDesign | undefined;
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

/** The step of a choice, or why it has none. A zero value has no part of itself, so its range gives the size. A step
 *  that is made up would set the size of every change. */
function stepFor(p: SheetVar, absStep?: number): number | string {
  const from = p.value !== 0 ? p.value : sweepable(p) ? p.max - p.min : 0;
  const h = SENSITIVITY_REL_STEP * from;
  if (Number.isFinite(h) && h !== 0) return h;
  if (absStep !== undefined && Number.isFinite(absStep) && absStep > 0) return absStep;
  return `${p.name} is zero and has no range, so the size of a small step is not known. Give ${p.name} a range.`;
}

/** What a choice goes to on its two sides with a step of `h`. It stays inside the range that the designer typed. */
function besideIn({ value, min = -Infinity, max = Infinity }: SheetVar, h: number): SideValues {
  const at = (to: number): number | NoStep => {
    const rounding = SAME_END * Math.abs(to);
    return to >= min - rounding && to <= max + rounding ? to : 'range';
  };
  return { more: at(value + h), less: at(value - h) };
}

/**
 * How each result and each requirement moves with each choice, one entry for each choice. The design is calculated once
 * in full. Each step of a choice is then a few calculations of the circuit beside that design (besideOf), and one full
 * calculation where these don't reach a design.
 *
 * The change of a requirement is that of its raw margin (CheckResult.rawMargin). The margin that a reader sees is
 * exactly 0 for a requirement on its limit, so it would not show that such a requirement moves.
 */
export const sheetSensitivities = (
  doc: LinedSheet,
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: SensitivityOptions = {},
): SheetSensitivity[] => openChoices(doc, table, resolveDevice, opts).map(({ entry }) => entry());

/** The choices of a sheet, each ready to move. The design itself is calculated here. The reasons behind a number start
 *  from the same steps (reasons.ts). */
export function openChoices(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  opts: SensitivityOptions,
): Choice[] {
  const sheet = withFound(doc);
  const picked = select(sheet, opts.params);
  /** A choice that is not moved, with the reason. */
  const still = ({ name, param }: Selected, error: string): Choice => ({
    entry: () => ({
      ...{ param: name, value: param?.value ?? NaN },
      ...{ checks: [], pointChecks: [], results: [], error },
    }),
  });
  /** Every choice, for one reason. A reason of its own comes first. */
  const dead = (why: string): Choice[] => picked.map((s) => still(s, s.error ?? why));

  if (validateSheet(sheet).some((w) => w.severity === 'error'))
    return dead('The sheet does not validate, so there is no design to probe.');

  const settings = settingsFrom(opts.settings ?? DEFAULT_SETTINGS);
  const again = solvedBeside(sheet, table, resolveDevice, settings, opts.design);
  const { own: solved } = again;
  const base = solved.res;
  const asked = opts.design ?? base;
  const baseOutside = outsideIn(asked);
  if (baseOutside.length) {
    return dead(
      `The sheet reads a device beyond its table at its own values, so there is no point to ` +
        `differentiate around. ${baseOutside.map(outsideMessage).join(' ')}`,
    );
  }
  if (!isComplete(asked)) {
    return dead(
      'The sheet does not evaluate at its own values, so there is no point to differentiate ' +
        `around. ${incompleteReason(asked.items)}`,
    );
  }

  const named = namedResults(sheet);
  const atDesign = treeCheckResults(base);
  const points = opts.points ?? new Map<string, CheckPoint>();
  const atPoints = pointReader(sheet, base, points, { table, resolveDevice }, settings);
  const readOf = (
    values: Readonly<Record<string, number>>,
    checks: ReadonlyMap<string, CheckResult>,
    pass: Pass | undefined,
    atPoint: AtPoints,
  ): Read => ({
    ...{ values, checks, pass },
    checkAt: (id) => (points.has(id) ? atPoint(id) : { check: checks.get(id), pass }),
  });
  const inFull = ({ res, solution }: Taken, at: AtPoints): Read =>
    readOf(
      Object.fromEntries(
        named.flatMap(({ name }) => (givesValue(res, name) ? [[name, res.values[name]]] : [])),
      ),
      treeCheckResults(res),
      solution?.report.pass,
      at,
    );
  const designAt = solved.solution && besideOf(solved.solution);
  const beside = (typed: Trial): Read | undefined => {
    const pass = designAt?.(typed);
    if (!pass) return undefined;
    const { values, checks } = readingsOf(pass, settings);
    return readOf(values, checks, pass, atPoints.with(typed, designPointOf(pass)));
  };
  // The two designs of a difference have to be as exact as each other, so the design itself is read in the same way.
  const own = beside({}) ?? inFull(solved, atPoints.own);

  /** The design with the choice at `to`, calculated in full. */
  const readAt = (p: SheetVar, to: number): Read | NoDesign => {
    const typed = { [p.name]: to };
    // A search can have several solutions, and a step must not go from one to another.
    const run = again.with(typed);
    const outside = outsideIn(run.res);
    const place = `${p.name} = ${quantityText(to, p.unit, 4)}`;
    if (outside.length)
      return {
        why:
          `The evaluation at ${place} reads a device beyond its table, so it is not used. ` +
          outside.map(outsideMessage).join(' '),
        outside,
      };
    if (!isComplete(run.res))
      return {
        why: `The evaluation at ${place} is not complete, so it is not used. ${incompleteReason(run.res.items)}`,
        outside,
      };
    return inFull(run, atPoints.with(typed, run.res));
  };

  return picked.map((s): Choice => {
    const { param: p } = s;
    if (!p || s.error) return still(s, s.error ?? `The sheet has no value named ${s.name}.`);
    const lengths = opts.nextLengths?.get(p.name);
    const h = lengths ? NaN : stepFor(p, opts.absStep);
    if (typeof h === 'string') return still(s, h);
    const to = lengths ?? besideIn(p, h);
    const step = (side: Side): Step | NoDesign | undefined => {
      const x = to[side];
      if (typeof x !== 'number') return undefined;
      const there = beside({ [p.name]: x }) ?? readAt(p, x);
      return 'why' in there ? there : { knob: p, to: x, own, there };
    };
    const entry = (): SheetSensitivity => {
      const steps = { more: step('more'), less: step('less') };
      return {
        ...{ param: p.name, value: p.value },
        ...bothSides((side) => sideOf(to[side], steps[side])),
        checks: checksOf(own, steps, [...atDesign], (read, id) => read.checks.get(id)),
        pointChecks: checksOf(
          ...([own, steps, [...atDesign].filter(([id]) => points.has(id))] as const),
          (read, id) => read.checkAt(id).check,
        ),
        results: named.map(({ name, unit }): SheetSensitivityResult => ({
          name,
          ...(unit ? { unit } : {}),
          base: own.values[name] ?? NaN,
          ...changesOf(steps, ({ there }) => {
            if (!givesValue(base, name)) return { delta: NaN, why: whyNoValue(name, base) };
            const [from, x] = [own.values[name], there.values[name] ?? NaN];
            return { delta: x - from, ...percentOf(name, from, x, p) };
          }),
        })),
      };
    };
    return { entry, step };
  });
}

const bothSides = <T>(of: (side: Side) => T): Record<Side, T> => ({
  more: of('more'),
  less: of('less'),
});

type Steps = Readonly<Record<Side, Step | NoDesign | undefined>>;

const sideOf = (to: number | NoStep, step: Step | NoDesign | undefined): SensitivitySide =>
  step && 'why' in step
    ? { to, why: step.why, ...(step.outside.length ? { outside: [...step.outside] } : {}) }
    : { to };

/** The change on each side, by `changeOf` where that side has a design. */
const changesOf = (steps: Steps, changeOf: (step: Step) => SideChange): Record<Side, SideChange> =>
  bothSides((side) => {
    const step = steps[side];
    if (!step) return { delta: NaN };
    return 'why' in step ? { delta: NaN, why: step.why } : changeOf(step);
  });

/** The records of some requirements, each read with `checkIn`. */
function checksOf(
  own: Read,
  steps: Steps,
  of: readonly (readonly [id: string, atDesign: CheckResult])[],
  checkIn: (read: Read, id: string) => CheckResult | undefined,
): SheetSensitivityCheck[] {
  return of.map(([id, { kind }]) => {
    const check = checkIn(own, id);
    const { status = 'na', rawMargin = NaN } = check ?? {};
    const changes = changesOf(steps, ({ knob, there }) => {
      const other = checkIn(there, id);
      const [from, x] = [check, other].map((c) => c?.lhsValue ?? NaN);
      const delta = (other?.rawMargin ?? NaN) - rawMargin;
      return { delta, ...percentOf(`the left side of ${id}`, from, x, knob) };
    });
    return { id, kind, baseStatus: status, baseMargin: rawMargin, ...changes };
  });
}

/** A change in percent of the value at the design, or why it has none. */
function percentOf(
  what: string,
  from: number,
  to: number,
  { name, value }: SheetVar,
): Pick<SideChange, 'changePct' | 'why'> {
  if (!Number.isFinite(from) || from === 0)
    return {
      why: `${what} is ${from === 0 ? 'zero' : 'not finite'} at the design, so it has no relative change.`,
    };
  if (value === 0) return { why: `${name} is zero, so a change of it has no relative size.` };
  const changePct = (100 * (to - from)) / from;
  return Number.isFinite(changePct)
    ? { changePct }
    : { why: `${what} has no value on this side of ${name}.` };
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

/** Why a result has no value at the design. */
function whyNoValue(name: string, { withheld }: SheetResult): string {
  const cause = withheld?.[name];
  return cause !== undefined
    ? `${name} is withheld at the design, because it follows from ${cause}.`
    : `${name} has no value at the design.`;
}
