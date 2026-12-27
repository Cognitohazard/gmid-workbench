// Evaluate a design sheet and the tree it composes. The circuit of the tree (circuit.ts) is
// calculated in the order of what depends on what (calculate.ts), and the result is put together
// from that calculation (report.ts). Solved params that the calculation does not give are found
// around it by one-unknown searches inside their ranges (search.ts), and a declared operating range
// evaluates the sized design again at each end. No circuit is solved: a declared netlist is checked
// against the finished result (nodes.ts) and never feeds back into it. Pure, deterministic, never
// throws. Zero DOM.

import type { DeviceTable, QAWarning } from '../types';
import {
  bindDeclaredPolarity,
  polarityBindingNote,
  processOf,
  type ChannelLookup,
} from './polarity';
import { conditionOf } from '../condition';
import { CONSTANTS } from '../constants';
import { fingerText, fingerWidthOf, isSameFinger } from '../finger';
import { scalarScope, namesOf } from '../expr';
import { matchesOf, railsIn, type Part } from '@gmid/circuit-drawing';
import { andList } from '../units';
import {
  blockPath,
  withFound,
  withoutRange,
  MAX_BLOCK_DEPTH,
  outsideIn,
  PATH_SEP,
  addressOf,
  axisEndName,
  withAddresses,
  imposedIn,
  childPath,
  solvedValuesIn,
  engineSolved,
  lastSolveFailure,
  solveFailedIn,
  stands,
  splitProvide,
  rangePoints,
  structureOrigin,
  withParams,
  type SimplificationCost,
  type SimplificationRead,
  type SimplifiedReport,
  withDots,
} from './types';
import { openCapacitances } from './capacitance';
import { nameInFile, type Level } from './meaning';
import { countedIn } from './count';
import { preferredOf, supplyCurrent } from './goal';
import { givenBy, type CircuitGraph } from './graph';
import { lengthsNotStored, storedBeside } from './lengths';
import { treeOf } from './structure';
import { valuesAt, type Pass, type Trial } from './calculate';
import {
  openCircuit,
  asStated,
  typedPoints,
  withPointsRead,
  withBothWays,
  withSearches,
  type Asked,
  type Circuit,
  type Declaration,
  type DeviceResolver,
} from './circuit';
import { devicesOf, deviceFor, tablesAsked } from './devices';
import { fingerChoices, withFingers } from './fingers';
import { lawIn } from './laws';
import { boundsOf } from './directions';
import { exchangedBefore, exchangedIn, type Exchanged } from './exchanged';
import { withItems } from './report';
import { withRequired } from './required';
import {
  atValues,
  chosenSolution,
  itemPath,
  listedIn,
  standingOf,
  withOtherPoints,
  type Sized,
  type Taken,
} from './chosen';
import { statementsMissed } from './stated';
import {
  structureGates,
  type StructureFinding,
  type StructureGate,
  type StructureGates,
} from './gate';
import { duplicateNames } from './validate';
import { readerWarnings } from './reads';
import { DEFAULT_SETTINGS, settingsFrom, type Settings } from './settings';
import {
  type SizedHardware,
  isSameHardware,
  sizedDesign,
  idealGateWarnings,
  atRangeEnd,
  designPointOf,
  keptWarnings,
  numbersApart,
  valueAt,
} from './sized';
import { typedReadWarnings } from './typedreads';
import { type Law, hasDesign, isImposed, type Cause, type Item, type Verdict } from './states';
import { isProof, ofSimplified } from './verdict';
import { betweenLengthsLines, lineText, outsideMessage, refusedIn } from './describe';
import { quantityText } from './quantity';
import { NO_WARN, evalFinite } from './scalar';
import {
  blockLists,
  runVerdict,
  endVerdict,
  notCalculated,
  inSheetNames,
  standingFindings,
} from './items';
import {
  belowOf,
  fingerOn,
  isLine,
  unsupportedPart,
  type LinedSheet,
  type TransistorLine,
} from './lines';
import { expressionProblem, unitOfRelation } from './units';
import { partFingerWarnings } from './widths';
import { unwalkedReport } from './wiring';
import type { SheetBlockReport, RangePoint, CornerKey, RangeEndReport, SheetResult } from './types';
import {
  separatedBy,
  declaresSimplification,
  unknownOf,
  tolOf,
  type Solution,
  solveTree,
  unsizedIn,
} from './search';
import {
  type Run,
  type SolveOptions,
  calculationOf,
  agreesAt,
  relationSides,
  tolAt,
} from './solvecontext';
import type { StartIn } from './severalpoints';
import { leavesPoint } from '../smallsignal/leaves';
import { paramsOfTree } from './ranges';
import { circuitOfSheet, flatCircuit } from './flat';
import { withSwitches, type Calculated } from './switches';
import { withTurns, type EndOfRange } from './turnround';

export type { BindingNamer, DeviceResolver } from './circuit';

/** A resolver as bindDeclaredPolarity reads it. */
export const channelLookup = (
  resolve: DeviceResolver | undefined,
  table: DeviceTable | undefined,
): ChannelLookup => {
  const process = table ? processOf(table) : resolve?.own?.process;
  return {
    ...(resolve?.byPolarity && process !== undefined
      ? { byPolarity: (p: 'n' | 'p') => resolve.byPolarity!(p, process), process }
      : {}),
    ...(resolve?.nameOf ? { nameOf: resolve.nameOf } : {}),
  };
};

/** The sheet as its transistors read the tables of a call: each with its finger width as a number, and
 *  bound to the loaded device of its channel type where it names none. */
export const boundTo = (
  sheet: LinedSheet,
  table: DeviceTable | undefined,
  resolve: DeviceResolver | undefined,
): ReturnType<typeof bindDeclaredPolarity> =>
  bindDeclaredPolarity(
    withFingers(sheet),
    table?.meta.polarity?.device ?? resolve?.own?.channel,
    channelLookup(resolve, table),
  );

/** The finger widths [m] that the choice `name` of a sheet can select a table by, the narrowest first:
 *  each one that is loaded for a device of the sheet. Undefined where it is not a finger width. */
export function loadedFingers(
  doc: LinedSheet,
  name: string,
  table: DeviceTable | undefined,
  resolve: DeviceResolver | undefined,
): number[] | undefined {
  if (!fingerChoices(doc).has(name)) return undefined;
  const own = table && fingerWidthOf(table);
  const loaded = tablesAsked(boundTo(doc, table, resolve).doc).flatMap(
    ({ device }) => resolve?.fingers?.(device) ?? (device === undefined ? (own ?? []) : []),
  );
  return [...new Set(loaded)].sort((a, b) => a - b);
}

/** A check passing by a smaller relative margin than this reads as a near-miss (amber): the
 *  default of Settings.nearMiss, 5% of the bound. */
export const AMBER_BAND = DEFAULT_SETTINGS.nearMiss;

/** Each transistor of the tree of `doc`, with its path. */
const transistorsAt = (doc: LinedSheet): { path: string; line: TransistorLine }[] =>
  [...treeOf(doc).levels.values()].flatMap(({ path, line }) =>
    line ? [{ path: blockPath(path), line }] : [],
  );

/**
 * One warning for each transistor that names no device and is sized on the table of the sheet, where that
 * table is of the other channel type. This is a fact of the sheet and its tables and not of one evaluation,
 * so a whole run raises it once, beside its validation, and the evaluations inside it (range ends, trial
 * values) do not repeat it.
 */
function inheritedPolarityWarnings(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice?: DeviceResolver,
): QAWarning[] {
  // A transistor that is bound or withheld by its channel type is not on that table.
  const { doc: bound } = boundTo(doc, table, resolveDevice);
  return transistorsAt(bound).flatMap(({ path, line }): QAWarning[] => {
    if (line.device !== undefined) return [];
    const on = deviceFor(line, { table }, resolveDevice);
    const type = on.table?.meta.polarity?.device;
    const own = line.polarity ?? 'n';
    if (on.without || type === undefined || type === own) return [];
    return [
      {
        rule: 'sheet-polarity',
        severity: 'warning',
        message:
          `transistor "${path}" names no table, so it is sized on the table of its sheet, which is ` +
          `${type}-channel — the transistor is ${own}-channel, so give it ` +
          `${own === 'n' ? 'an' : 'a'} ${own}-channel table`,
        location: path,
      },
    ];
  });
}

/**
 * One warning for each transistor bound to a device of a process other than the one the sheet's own
 * device declares. One chip is made in one process, so a design that reads two describes no chip.
 * The design is still evaluated, because the tables are valid, and the warning names the transistor and
 * its fix. A table that declares no process (`# pdk:`) is compared with nothing.
 */
function mixedProcessWarnings(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice?: DeviceResolver,
): QAWarning[] {
  const own = table ? processOf(table) : '';
  if (!own || !resolveDevice) return [];
  return transistorsAt(doc).flatMap(({ path, line: { device } }): QAWarning[] => {
    const t = device === undefined ? undefined : resolveDevice(device);
    const other = t ? processOf(t) : '';
    if (!t || !other || other.toLowerCase() === own.toLowerCase()) return [];
    return [
      {
        rule: 'sheet-mixed-process',
        severity: 'warning',
        message:
          `transistor "${path}" reads ${t.id.device} of process ${other}, and the sheet's device is ` +
          `of process ${own}, so the design mixes two processes; bind the transistor to a device of ${own}`,
        location: path,
      },
    ];
  });
}

/** One warning for each two transistors that are drawn to match and have different finger widths. The
 *  current of a transistor for each metre of its width depends on its finger width, so the ratio of
 *  their widths does not give the ratio of their currents. `location` and `symbol` are the two. */
function unequalFingerWarnings(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice?: DeviceResolver,
): QAWarning[] {
  const sheet = boundTo(doc, table, resolveDevice).doc;
  const on = devicesOf(sheet, { table }, resolveDevice);
  const flat = flatCircuit(treeOf(sheet).levels.values());
  const placed = new Map(
    flat.devices.map((d) => {
      const read = on.get(d.name)?.table;
      const polarity = d.line.polarity ?? read?.meta.polarity?.device ?? 'n';
      const own = {
        name: d.name,
        device: read?.id.device,
        finger: fingerOn(d.line, read),
        polarity,
      };
      return [d.name, own] as const;
    }),
  );
  const { ports, ...circuit } = circuitOfSheet(flat);
  const parts = circuit.parts.map((p): Part =>
    'g' in p ? { ...p, kind: placed.get(p.name)?.polarity ?? p.kind } : p,
  );
  const deviceOf = (i: number): string | undefined => placed.get(parts[i].name)?.device;
  const matches = matchesOf(parts, railsIn({ parts, ports }), (a, b) =>
    deviceOf(a) === deviceOf(b) ? 1 : undefined,
  );
  const said = matches.flatMap(({ a, b }): [string, QAWarning][] => {
    const [x, y] = [a, b].map((i) => placed.get(parts[i].name));
    if (x?.finger === undefined || y?.finger === undefined) return [];
    if (isSameFinger(x.finger, y.finger)) return [];
    const message =
      `${x.name} and ${y.name} are drawn to match, and their finger widths are ` +
      `${fingerText(x.finger)} and ${fingerText(y.finger)}. So the ratio of their currents is not ` +
      `the ratio of their widths. Give both the same finger width.`;
    const [location, symbol] = [y.name, x.name];
    return [
      [message, { rule: 'sheet-finger-width', severity: 'warning', message, location, symbol }],
    ];
  });
  return [...new Map(said).values()];
}

/** What a run says once about the tables that its transistors read: a block on a table of the other
 *  channel type, a block on a device of another process, and matched transistors with different finger
 *  widths. */
export const tableWarnings = (
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice?: DeviceResolver,
): QAWarning[] =>
  [inheritedPolarityWarnings, mixedProcessWarnings, unequalFingerWarnings].flatMap((warnings) =>
    warnings(doc, table, resolveDevice),
  );

/** The result of a finished run with a note for each length that a table does not store. The values of its
 *  transistors are then estimates. It is no mistake, so it changes no verdict. */
export function withLengthNotes(
  doc: LinedSheet,
  result: SheetResult,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
): SheetResult {
  const sheet = boundTo(doc, table, resolveDevice).doc;
  const on = devicesOf(sheet, { table }, resolveDevice);
  const tableOf = (path: string): DeviceTable | undefined => on.get(path)?.table;
  const tablesOf = ({ path }: Level) => {
    const read = tableOf(blockPath(path));
    return read ? [{ key: conditionOf(read.id), table: read }] : [];
  };
  const notes = lengthsNotStored(sheet, tablesOf, result).map((l): QAWarning => {
    const reads = l.reads.flatMap(({ device }) => {
      const read = tableOf(device);
      const points = read && storedBeside(read, l.length);
      return points ? [{ device, at: l.length, points }] : [];
    });
    const said = betweenLengthsLines(reads).map(lineText).join(' ');
    return {
      rule: 'sheet-length-between',
      severity: 'info',
      message: `${said} ${reads.length > 1 ? 'Their' : 'Its'} values are estimated.`,
      location: [...l.path, l.param].join(PATH_SEP),
    };
  });
  return notes.length ? { ...result, warnings: [...result.warnings, ...notes] } : result;
}

/** What a run says about the values that a script imposes (EvaluateOptions.imposed). The first
 *  warning gives each value to find that the run took from it, with its number, because no search
 *  ran for it. The second gives each number that the run could not use. */
function imposedWarnings(
  res: SheetResult,
  imposed: Readonly<Record<string, number>> = {},
): QAWarning[] {
  const units = new Map(
    (res.items ?? [])
      .filter(isImposed)
      .map((i) => [[...i.path, i.name].join('.'), i.attributes.unit]),
  );
  const said = (names: readonly string[]): string =>
    andList(names.map((n) => `${n} to ${quantityText(imposed[n], units.get(n))}`));
  const warning = (message: string): QAWarning => ({
    rule: 'sheet-imposed',
    severity: 'warning',
    message,
    location: 'params',
  });
  const used = imposedIn(res);
  const unused = Object.keys(imposed).filter((n) => !used.includes(n));
  const them = (names: readonly string[]): string => (names.length > 1 ? 'them' : 'it');
  return [
    ...(used.length
      ? [
          warning(
            `The script sets ${said(used)}, so no search ran for ${them(used)}. The tool did not ` +
              `check what the sheet requires of ${them(used)}, and the verdict is undetermined.`,
          ),
        ]
      : []),
    ...(unused.length
      ? [
          warning(
            `The script sets ${said(unused)}, and the tool did not use ` +
              `${unused.length > 1 ? 'these values' : 'this value'}. A script can set a parameter ` +
              `that the tool finds, or a node voltage that it searches for.`,
          ),
        ]
      : []),
  ];
}

/**
 * The structure gate of a circuit (gate.ts), with the names that a level declares twice and, at the
 * top, the loops of the wiring that state a wire twice. Read once for each graph and each set of
 * imposed params, except the wiring, which the tables can change.
 */
function gatesOf({ circuit, options }: Omit<Run, 'gates'>, exchanged?: Exchanged): StructureGates {
  const { graph, levels, tree } = circuit;
  // The tree holds the sheet as the file states it, without the searches that its wiring needs.
  const { at: sheet } = tree.top;
  const file = !isLine(sheet) ? asStated(sheet) : undefined;
  const imposed = Object.keys(options.imposed ?? {});
  let byImposed = GATES.get(graph);
  if (!byImposed) GATES.set(graph, (byImposed = new Map()));
  // A transistor with no table gives nothing, so what no relation gives then waits on it.
  const [noTable] = [...levels].flatMap(([path, { unread }]) =>
    [...unread].flatMap(([{ name }, { device }]) => (device ? [`${path}${name}${PATH_SEP}`] : [])),
  );
  const others = [...(exchanged?.keys() ?? [])].join();
  const key = `${options.cornerCheck === true}:${imposed.join()}:${noTable ?? ''}:${others}`;
  let gates = byImposed.get(key);
  if (!gates) {
    const count = file && countedIn(file, tree.columns);
    // What the lines leave out goes first, because it can be the reason for what the count finds.
    const findings = [...leftOutOf(file), ...(count?.counted.findings ?? [])];
    const readers = graph.relations.filter((x) => x.unplaced?.some((q) => tree.leftOutAt(q)));
    const open = [...(count?.counted.open ?? []), ...readers.map(givenBy)];
    gates = structureGates(graph, {
      imposed,
      ...(count && {
        counted: { ...count.counted, findings, open, refused: tree.refused },
        without: new Map([...(count.without ?? []), ...openCapacitances(tree.graph, tree)]),
      }),
      ...(noTable === undefined ? {} : { noTable: { level: noTable, name: '' } }),
      ...(exchanged ? { exchanged } : {}),
      duplicates: (path) => {
        const at = levels.get(path)?.at;
        return at && !isLine(at) ? duplicateNames(at) : [];
      },
      noMeaning: (path, names) => tree.noMeaningIn(names, path),
      waits: (path, name) => {
        const [block] = splitProvide(name) ?? [];
        const level = levels.get(path);
        if (level && !isLine(level.at) && unsupportedPart(level.at, block)) return true;
        const member = level?.place.members.find((m) => m.name === block);
        // The graph has no level for a block without a sheet, nor for one nested too deep.
        return !!level && !!member && (!belowOf(member) || level.depth >= MAX_BLOCK_DEPTH);
      },
    });
    byImposed.set(key, gates);
  }
  return withResistances(gates, levels);
}

/** The gate with the on-resistance of each switch that is off. One gate serves all values of a sheet, so it holds
 *  none itself. */
function withResistances(gates: StructureGates, levels: Circuit['levels']): StructureGates {
  if (![...gates.levels.values()].some(({ problems }) => problems.some((f) => f.off))) return gates;
  const measured = (f: StructureFinding): StructureFinding => {
    const off = f.off?.map(({ device }) => ({
      device,
      ...levels.get(device + PATH_SEP)?.line?.off,
    }));
    return off ? { ...f, off } : f;
  };
  const measuredIn = (gate: StructureGate): StructureGate => ({
    ...gate,
    problems: gate.problems.map(measured),
  });
  return {
    ...gates,
    levels: new Map([...gates.levels].map(([path, gate]) => [path, measuredIn(gate)])),
  };
}

/** What the lines of a sheet file leave out, as findings. The values of the result are those of the lines and
 *  not of the design, so they give no verdict. */
const leftOutOf = (file?: LinedSheet): StructureFinding[] =>
  (file?.leftOut ?? []).map(({ location, message }) => ({
    why: 'file',
    names: location ? [location] : [],
    relations: [],
    message,
  }));

const GATES = new WeakMap<CircuitGraph, Map<string, StructureGates>>();

/** Whether a document's tree solves anything: a param of it or of a block below it that the engine
 *  solves. */
const solvesSomething = (doc: LinedSheet): boolean =>
  doc.params.some((p) => p.relation !== undefined) ||
  doc.blocks.some((b) => b.doc !== undefined && solvesSomething(b.doc));

/** How close a solved param must be to its root, as a fraction of its value or of its stated
 *  range (see tolAt): the default of Settings.solveTolRel, which says why. */
export const SOLVE_TOL_REL = DEFAULT_SETTINGS.solveTolRel;

/** How many sweeps a set of solved params that depend on each other gets: the default of
 *  Settings.solveSweeps, which says why. */
export const SOLVE_SWEEPS = DEFAULT_SETTINGS.solveSweeps;

/**
 * Evaluates a sheet, which is the single public entry. A sheet that declares an operating range goes to the
 * range wrapper, and everything else, the runs at the range ends included, goes through evaluateNode, which
 * has no range branch, so range ends are evaluated only at the top. `opts.cornerCheck` marks a sized design
 * asked about at another condition, and `opts.settings` gives the tolerances and caps that the whole
 * evaluation runs under (see EvaluateOptions).
 */
export const evaluateSheet = (
  authored: LinedSheet,
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: EvaluateOptions = {},
): SheetResult => solveSheet(authored, table, resolveDevice, opts).res;

/** The result of a sheet with the solutions that it is of. */
interface SolvedSheet extends Taken {
  /** The sized design at each end of the operating range that was calculated, by the name of the end. */
  readonly ends?: ReadonlyMap<string, SolvedEnd>;
}

/** The sized design at one end of the operating range. */
export interface SolvedEnd {
  readonly solution: Solution;
  /** The numbers of its circuit that differ where the design point is `design`, with other numbers for the typed
   *  values `typed`. Undefined where the circuit has another form there. */
  readonly numbersAt: (design: Pass, typed: Trial) => Trial | undefined;
}

/** The same with the solutions, for a caller that changes the design a little (besideOf). The design point has none
 *  where the caller gave its result (EvaluateOptions.centre). */
export function solveSheet(
  authored: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  opts: EvaluateOptions,
): SolvedSheet {
  // A choice given to the search is evaluated at the value found for it.
  const sheet = withFound(authored);
  // A transistor that names no device and is of the other type than the table of the sheet is bound to
  // the one loaded device of its type, or withheld where none or several are, wherever the resolver
  // says which are loaded (bindDeclaredPolarity). Every evaluation of a sheet passes
  // here, so the design point, a checked condition, a sweep and a sensitivity read the same binding.
  const polar = boundTo(sheet, table, resolveDevice);
  const notes = polar.bound.map(polarityBindingNote);
  // The settings are read once here, held to their limits, and every node, solve, range end and
  // wiring walk of the evaluation reads that one value.
  const settings = settingsFrom(opts.settings ?? DEFAULT_SETTINGS);
  const asked = { ...opts, settings };
  // A given result has its warnings already, and a run that holds values is only read for its numbers.
  const isWhole = !(opts.centre ?? opts.imposed ?? opts.perturb ?? opts.near ?? opts.parts);
  const circuitOf = (doc: LinedSheet): Circuit => openCircuit({ doc, table, resolveDevice });
  const { doc, centre, solution } = inTypedRanges(polar.doc, opts, (read) =>
    withSwitches(
      read,
      (stated) => {
        // The wiring of a sheet from a file says what is searched for (withSearches).
        const doc = withSearches({ doc: stated, table, resolveDevice });
        if (opts.centre) return { doc, centre: opts.centre };
        const { res, solution } = evaluateNode(doc, table, resolveDevice, asked, stated);
        return { doc, centre: res, solution };
      },
      isWhole ? circuitOf : undefined,
    ),
  );
  const { res, ends } = rangePoints(doc).length
    ? evaluateWithRange(centre, doc, polar.doc, table, resolveDevice, asked)
    : { res: centre };
  notes.push(...readerWarnings(doc, res));
  // A sized design keeps its widths at each condition it is checked at.
  if (asked.cornerCheck !== true) notes.push(...partFingerWarnings(res));
  return {
    res: { ...res, warnings: inSheetNames(sheet, [...res.warnings, ...notes]) },
    solution,
    ends,
  };
}

/**
 * A sheet calculated in the way that keeps the operating points of its transistors in their typed ranges. A
 * transistor whose width and current are known gives its gm/ID, so this is read first. Only where one of these
 * is outside its typed range, all of them are searched for in their ranges. Where this leaves something without a
 * number that has one with the values that were read, those stand. A run beside a known design reads what that
 * design did not search for.
 */
function inTypedRanges<T extends Calculated>(
  sheet: LinedSheet,
  { imposed, perturb, near }: EvaluateOptions,
  calculate: (stated: LinedSheet) => T,
): T {
  const given = Object.keys(imposed ?? {});
  const read = withPointsRead(sheet, given);
  const typed = typedPoints(read);
  if (!typed.length) return calculate(read);
  const searched = (names: readonly string[]): T =>
    calculate(withPointsRead(sheet, [...given, ...names]));
  const beside = near ?? (perturb && imposed);
  if (beside) return searched(typed.filter((name) => Object.hasOwn(beside, name)));
  const first = calculate(read);
  const isMissed = (i: Item): boolean => i.status !== 'ok' && typed.includes(itemPath(i));
  if (!first.centre.items?.some(isMissed)) return first;
  const second = searched(typed);
  const [open, more] = [first, second].map(({ centre }) => standingOf(centre.items ?? []).open);
  return [...more].every((key) => open.has(key)) ? second : first;
}

/** How a caller asks evaluateSheet about a document. */
export interface EvaluateOptions extends SolveOptions {
  /** The tolerances and caps to evaluate under (see Settings). Absent: DEFAULT_SETTINGS. */
  settings?: Settings;
  /** Keep each sized block's full operating point on its report (SheetBlockReport.point). Asked for
   *  by the run a designer reads, the design where it is sized; left off by sweeps, held conditions
   *  and range ends, which would otherwise hold one point per device per evaluation. */
  operatingPoint?: boolean;
  /** Keep how each value and each margin was calculated (SheetResult.calculated, CheckResult.calculated).
   *  Asked for by the run that a designer reads. It is apart from `operatingPoint` because the many runs
   *  that measure the error of the tables read points, and would take about 50 % longer with it. `checks`
   *  keeps it for the checks alone, as each end of the operating range and each held condition does. */
  calculated?: boolean | 'checks';
  /** Find where the current of a transistor turns round on the way to an end of an operating range that has no
   *  design (CurrentTurn). Asked for by the run that a designer reads. */
  turns?: boolean;
  /** Ask only this point of the operating range, by its name in rangePoints: a probe that reads one check
   *  living on one point need not run the others. Absent: every point is asked. */
  rangePoint?: string;
  /** This is one trial of many, such as those of a search for a length (chosenSolution). */
  trial?: boolean;
  /** The sheet is taken to have one solution, so no other one is looked for (sweepOf). */
  hasOne?: boolean;
  /** What this same call returned for the document's own operating point, where the caller has it:
   *  the ends of the range are then asked of that result, and the point is not evaluated again. */
  centre?: SheetResult;
}

/**
 * Evaluate a sheet tree from its top: solve every open value of it (solveTree). Then, and only where
 * the evaluation stands (see stands) with every device read on its table, every node's wiring is
 * read on that settled design: the blocks', then the top's own circuit (Report.withWiring)
 * — so a solver probe's intermediate value is never a wiring disagreement, and a point with no
 * sized design reports not-evaluated rather than findings (see withoutWiring).
 * A sized design (`opts.cornerCheck`) also says, once per gate a hold keeps at its design-point
 * value, that the figures rest on that gate not moving (idealGateWarnings).
 * `stated` is `doc` without the searches that its wiring needs (withSearches), because the simplified
 * circuit needs others.
 */
function evaluateNode(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  opts: EvaluateOptions = {},
  stated: LinedSheet = doc,
): Taken {
  const asked: Asked = { doc, table, resolveDevice };
  const run = openRun(asked, opts);
  // A sheet that declares a simplification is solved on its simplified circuit first, and reported
  // beside the result (simplifiedReport); never where the run holds hardware or solved values.
  // Where the simplified circuit found every solved param, the full circuit starts from there.
  const simple =
    opts.cornerCheck !== true &&
    opts.imposed === undefined &&
    opts.perturb === undefined &&
    declaresSimplification(doc) &&
    solvesSomething(doc)
      ? simplifiedReport(run, stated)
      : undefined;
  const start = simple ? simplifiedStart(doc, simple) : undefined;
  const from: Run = start ? { ...run, start } : run;
  const resultOf = (solution: Solution): SheetResult => resultOfSolution(from, simple, solution);
  const canLeaveOut = !opts.cornerCheck && !opts.imposed;
  const without = (exchanged: Exchanged): Taken => {
    const solution = solveTree({ ...from, gates: gatesOf(run, exchanged) });
    return { res: resultOf(solution), solution };
  };
  const early = canLeaveOut ? exchangedBefore(run.circuit) : undefined;
  if (early?.size) return without(early);
  const first = solveTree(from);
  const exchanged = canLeaveOut ? exchangedIn(run.circuit, first.report.pass) : undefined;
  if (exchanged?.size) return without(exchanged);
  // A run that holds values, or that is told where to search, keeps the solution it finds. So does one that holds
  // hardware, except where this has several operating points.
  if (opts.imposed || opts.perturb || opts.near || opts.parts)
    return { res: { ...resultOf(first), ...listedIn(first) }, solution: first };
  const solve = (parts: StartIn): Solution => solveTree({ ...from, options: { ...opts, parts } });
  const leaves = (res: SheetResult): boolean => leavesPoint(run.circuit, solvedValuesIn(res));
  const supplied = (res: SheetResult): number | undefined => supplyCurrent(stated, res);
  const withSizes = (design: SheetResult): Sized | undefined => {
    if (!hasDesign(design.items ?? [])) return undefined;
    const held = sizedDesign(stated, design);
    if (!held.hasFound || held.unrecorded.length) return undefined;
    const again = { ...asked, doc: withoutRange(held.doc) };
    const sized = openRun({ ...again, doc: withSearches(again) }, { ...opts, cornerCheck: true });
    const open = new Set(paramsOfTree(held.doc).flatMap(({ p, id }) => (p.open ? [id] : [])));
    return {
      first: solveTree(sized),
      resultOf: (solution) => resultOfSolution(sized, undefined, solution),
      solve: (parts) => solveTree({ ...sized, options: { ...sized.options, parts } }),
      leaves: (res) => leavesPoint(sized.circuit, solvedValuesIn(res)),
      supplied,
      missedAt: (res, own) => statementsMissed(stated, own, res),
      beside: (point) => {
        const near = Object.fromEntries(
          Object.entries(solvedValuesIn(design)).map(([id, own]) => {
            const there = valueAt(point, id);
            return [id, Number.isFinite(there) ? there : own];
          }),
        );
        return solveTree({ ...from, options: { ...opts, near } });
      },
      isSize: (param) => !open.has(param),
    };
  };
  const preferred = (of: readonly SheetResult[]): number[] => preferredOf(stated, of);
  const isOneCircuit = isOneCircuitIn(stated);
  const { res, ...taken } = chosenSolution(
    { first, resultOf, solve, leaves, supplied, withSizes, preferred, isOneCircuit },
    { isHeld: opts.cornerCheck, isTrial: opts.trial, hasOne: opts.hasOne },
  );
  return { res: leaves(res) ? { ...res, leavesPoint: 'not-compared' } : res, ...taken };
}

/** Whether two results of a sheet are one circuit with the same sizes. */
const isOneCircuitIn =
  (doc: LinedSheet) =>
  (a: SheetResult, b: SheetResult): boolean =>
    isSameHardware(sizedDesign(doc, a), sizedDesign(doc, b));

/** A circuit that is ready to be calculated. */
function openRun(asked: Asked, options: EvaluateOptions): Run {
  const settings = options.settings ?? DEFAULT_SETTINGS;
  const opened = { asked, circuit: openCircuit(asked), settings, options };
  return { ...opened, gates: gatesOf(opened) };
}

/** What the result of an evaluation says of the operating point that it stands at. */
const pointIn = ({ operatingPoints, leavesPoint }: SheetResult): Partial<RangeEndReport> => ({
  ...(operatingPoints ? { operatingPoints } : {}),
  ...(leavesPoint ? { leavesPoint } : {}),
});

/** The result of a circuit that is solved, with the wiring of each of its nodes read where the design is
 *  sized. `simple` is the simplified circuit that its searches started from. */
function resultOfSolution(
  run: Run,
  simple: Simplified | undefined,
  solution: Solution,
): SheetResult {
  const { asked, circuit, settings } = run;
  const opts: EvaluateOptions = run.options;
  const { doc } = asked;
  const simplified = simple
    ? withRequired(withFullCircuit(run, simple, solution), circuit, true)
    : undefined;
  const solved = solution.report.at('').res;
  // A corner check asks a design that was sized elsewhere, so its design point is read as a range
  // end is (endVerdict).
  // Each block's own list is the run's list under its path, and its verdict is read from it.
  const top = (of: SheetResult): SheetResult => {
    // A run that holds values is no design, so it has nothing to give.
    const isDesign = !opts.imposed && !opts.perturb;
    const r = withOtherPoints(isDesign ? withRequired(of, circuit, stands(of)) : of, solution);
    const { items: other } = simplified ?? {};
    const asked = { held: opts.cornerCheck === true, simplified: other };
    const lists = blockLists(doc, r.items, r.blocks, asked);
    const blocks = lists && simple ? withSimplificationReads(simple, lists) : lists;
    const listed = {
      ...r,
      warnings: standingFindings(doc, r.items ?? [], r.warnings),
      ...(blocks ? { blocks } : {}),
    };
    if (opts.cornerCheck === true) {
      const { verdict: _v, designPoint: _p, ...rest } = listed;
      return { ...rest, ...runVerdict(r.items ?? [], { held: true }) };
    }
    if (!simplified && r === of) return listed;
    const verdict = runVerdict(r.items ?? [], { simplified: other });
    return { ...listed, ...(simplified ? { simplified } : {}), ...verdict };
  };
  const idealBiases = opts.cornerCheck
    ? [
        ...idealGateWarnings(doc),
        ...typedReadWarnings(doc, solved, settings.kclTolRel),
        ...keptWarnings(doc, solved.values),
      ]
    : [];
  const imposedNote = imposedWarnings(solved, opts.imposed);
  const res =
    idealBiases.length || imposedNote.length
      ? { ...solved, warnings: [...solved.warnings, ...idealBiases, ...imposedNote] }
      : solved;
  // The wiring is read only where there is a sized design to read it on.
  const sized = stands(res) && !outsideIn(res).length;
  const out = solution.report.withWiring(res, sized, settings, opts);
  // The list that the solve wrote stands where the wiring adds no finding to it.
  const listed = out.warnings === solved.warnings && out.blocks === solved.blocks;
  return top(listed ? out : withItems(doc, out, { tree: circuit.tree, path: '' }));
}

/** A sheet solved on its simplified circuit (simplifiedReport). */
interface Simplified {
  readonly report: SimplifiedReport;
  readonly circuit: Circuit;
  /** What each declaration of the circuit reads. */
  readonly reads: ReadonlyMap<Declaration, SimplificationRead>;
  /** The solve of the simplified circuit, where it was searched. */
  readonly solution?: Solution;
  /** Each of the sheet's own solved params where the simplified circuit found it: the root its
   *  search landed on, before the report rounds one within its search's tolerance of zero. The
   *  full circuit starts from these and is held at them; the report shows `report.values`. */
  readonly values: Readonly<Record<string, number>>;
}

/** Each declaration of a simplified circuit with the size of the drain voltage that it reads in `pass`. */
const readsOf = (pass: Pass): Map<Declaration, SimplificationRead> => {
  const { declared } = pass.of.circuit;
  return new Map(
    declared.map((d): [Declaration, SimplificationRead] => {
      const { name, at, vds } = d;
      const where = { at, ...(d.isTransistor ? { isTransistor: true as const } : {}) };
      if (vds === 'own-gate') return [d, { name, vds, ...where }];
      const values = valuesAt(pass, d.level);
      const v = evalFinite(vds, values, scalarScope(values), NO_WARN, 'simplification vds') ?? NaN;
      return [d, { name, vds: Math.abs(v), ...where }];
    }),
  );
};

/**
 * The sheet solved on its simplified circuit (see SimplifiedReport), before the full circuit is:
 * each device a declaration covers is read as it says (openCircuit), and the solved params are
 * searched in the structural analysis's order, the sheet's own one at a time. `run` is the full
 * circuit's. This one has a budget of its own, so the full circuit's budget is untouched. The full
 * circuit reads one thing back: where every solved param was found here, its own searches start
 * from these values (simplifiedStart). What this costs on the full circuit is read once that is
 * solved (withFullCircuit).
 *
 * `stated` is the sheet without the searches that its wiring needs. No current of this circuit depends
 * on a V_DS, so its wiring can need others than the full circuit does.
 */
function simplifiedReport(full: Run, stated: LinedSheet): Simplified {
  const { settings, gates } = full;
  const simple = { ...full.asked, circuit: 'simplified' } as const;
  const doc = withSearches({ ...simple, doc: stated });
  const asked: Asked = { ...simple, doc };
  const circuit = openCircuit(asked);
  // The sheet's own solved params in the order the structural analysis gives under the
  // simplification covering the sheet. A group they leave together is not searched here. A param
  // whose relation does not read it is refused by the full circuit's solve, once; here it is held
  // at its value and left out, as no search of it would single anything out. So is a voltage that no
  // statement of this circuit reads, which has no value.
  const { unread } = circuit.tree;
  const refused = doc.params.filter((p) => gates.unread.has(p.name)).map((p) => p.name);
  const held = Object.fromEntries([
    ...doc.params.flatMap((p) =>
      refused.includes(p.name) && Number.isFinite(p.value) ? [[p.name, p.value] as const] : [],
    ),
    ...unread.map((id) => [id, NaN] as const),
  ]);
  const run: Run = {
    asked,
    circuit,
    settings,
    gates,
    options: Object.keys(held).length ? { imposed: held } : {},
  };
  const own = doc.params
    .map((p) => p.name)
    .filter((n) => !refused.includes(n) && !unread.includes(n));
  const sets = circuit.graph.searched.map((s) => s.filter((n) => own.includes(n)));
  const order = sets.flat();
  const together = sets.filter((s) => s.length > 1);
  if (together.length) {
    const reads = readsOf(calculationOf(run, []).run({}));
    const by = separatedBy(doc, together.flat());
    return {
      circuit,
      reads,
      report: {
        declared: [...reads.values()],
        outcome: 'not-separated',
        items: [],
        values: {},
        order,
        together,
        ...(by.length ? { separatedBy: by } : {}),
      },
      values: {},
    };
  }
  const { solution } = atValues(
    {
      first: solveTree(run),
      resultOf: (of) => resultOfSolution(run, undefined, of),
      solve: (parts) => solveTree({ ...run, options: { ...run.options, parts } }),
      preferred: (of) => preferredOf(stated, of),
      isOneCircuit: isOneCircuitIn(stated),
    },
    ({ res }) => res,
  );
  const { pass } = solution.report;
  const reads = readsOf(pass);
  const { res } = solution.report.at('');
  const isListed = (i: Item): boolean =>
    (i.kind === 'search' &&
      !(i.path.length === 0 && refused.includes(i.name)) &&
      !unread.includes([...i.path, i.name].join(PATH_SEP))) ||
    i.kind === 'device';
  const items = (res.items ?? []).filter(isListed);
  const values = Object.fromEntries(
    Object.entries(solvedValuesIn(res)).filter(([n]) => !refused.includes(n)),
  );
  // The full circuit searches for some voltages that follow here, such as that of a resistive load.
  for (const { p, id } of paramsOfTree(full.circuit.top.at)) {
    if (!engineSolved(p) || id in values || refused.includes(id)) continue;
    const v = valuesAt(pass, id.slice(0, -p.name.length))[p.name];
    if (Number.isFinite(v)) values[id] = v;
  }
  // A simplification often makes a relation odd about zero (an ideal mirror's current error), and
  // the root finder stops within its tolerance of that root, not on it. Where zero lies inside the
  // range the search covered, a root within the search's own tolerance at zero (tolAt) is shown
  // as zero. Where zero lies outside that range, it is no value the param can take, and the root
  // is shown as found. A value that follows here without a search is judged by its typed range. Only
  // the value shown is rounded: the full circuit starts from, and is held at, the root itself.
  const shownOf = (n: string, v: number): number => {
    const i = items.find((i) => i.kind === 'search' && !i.path.length && i.name === n);
    const a = i?.status === 'ok' ? i.attributes : undefined;
    const p = doc.params.find((q) => q.name === n);
    if (!p || (i && a?.kind !== 'search')) return v;
    const [lo, hi] = a?.kind === 'search' ? a.range.range : [p.min ?? 0, p.max ?? 0];
    const tol = i
      ? tolAt(unknownOf(doc, '', p, solution.ranges), 0, settings.solveTolRel)
      : settings.solveTolRel * (hi - lo);
    return lo < 0 && 0 < hi && Math.abs(v) < tol ? 0 : v;
  };
  const shown = Object.fromEntries(Object.entries(values).map(([n, v]) => [n, shownOf(n, v)]));
  const unmet = unmetIn(pass, unread, settings.kclTolRel);
  const found = !unmet.length && !solveFailedIn(res) && items.every((i) => i.status === 'ok');
  // Read again from the last calculation, a relation of the sheet's own that no longer holds was
  // moved by a search after its own: the order missed a dependency.
  const changed = items.flatMap((i) =>
    i.kind === 'search' &&
    !i.path.length &&
    i.status === 'failed' &&
    i.cause.kind === 'did-not-settle' &&
    i.cause.data.why.kind === 'verification'
      ? [
          {
            name: i.name,
            after: order.includes(i.name) ? order.slice(order.indexOf(i.name) + 1) : [],
          },
        ]
      : [],
  );
  const report: SimplifiedReport = {
    declared: [...reads.values()],
    outcome: found ? 'found' : changed.length ? 'order-failed' : 'not-found',
    items: (res.items ?? []).flatMap((i) =>
      i.status === 'failed' && isProof(i.cause)
        ? [{ ...i, cause: ofSimplified(i.cause) }]
        : isListed(i)
          ? [i]
          : [],
    ),
    values: found ? shown : {},
    ...(unread.length ? { undetermined: voltagesOf(circuit.graph, unread) } : {}),
    ...(unmet.length ? { unmet } : {}),
    order,
    ...(changed.length ? { changed } : {}),
  };
  const units = found
    ? { ...unitsOfSolved(full.asked.doc, '', values), ...unitsOfSolved(doc, '', values) }
    : {};
  if (Object.keys(units).length) report.units = units;
  return { circuit, reads, report, solution, values: found ? values : {} };
}

/** The values `ids`, each after the voltage of the node that it alone sets, such as a typed output voltage. */
function voltagesOf({ relations }: CircuitGraph, ids: readonly string[]): string[] {
  const nodesAt = (id: string): string[] =>
    relations.flatMap(({ determines: node, reads }) => {
      if (!node?.startsWith('n:') || reads.length !== 2 || !reads.includes(`p:${id}`)) return [];
      return [nameInFile(node)];
    });
  return [...new Set(ids.flatMap((id) => [...nodesAt(id), id]))];
}

/** What the voltages that nothing in a circuit reads (`unread`) leave over, where the values of `pass` do not
 *  meet it: the two sides differ by more than `tolRel` of the larger one. A sum of currents that has to be
 *  zero is compared with the largest of them. */
function unmetIn(
  pass: Pass,
  unread: readonly string[],
  tolRel: number,
): NonNullable<SimplifiedReport['unmet']> {
  const { circuit, order } = pass.of;
  return unread.flatMap((id) => {
    const at = order.sides.get(id);
    const { lhs, rhs } = relationSides(pass, { id });
    if (!at || lhs === undefined || rhs === undefined) return [];
    const path = id.split(PATH_SEP);
    const name = path.pop() as string;
    const law = lawIn(circuit, id.slice(0, -name.length), name);
    return !law || agreesAt(pass, { id }, tolRel) ? [] : [{ path, law }];
  });
}

/**
 * The top result's blocks, each with how the simplified circuit reads its device
 * (SheetBlockReport.simplification): the declaration that covers it, and whether it is
 * diode-connected as stated, because no declaration changes how such a device is read.
 */
function withSimplificationReads(
  simplified: Pick<Simplified, 'circuit' | 'reads'>,
  blocks: readonly SheetBlockReport[],
  path = '',
): SheetBlockReport[] {
  return blocks.map((r) => {
    const here = `${path}${r.name}${PATH_SEP}`;
    const level = simplified.circuit.levels.get(here);
    if (!level) return r;
    const { place, cover } = level;
    return {
      ...r,
      ...(r.blocks ? { blocks: withSimplificationReads(simplified, r.blocks, here) } : {}),
      ...(place.line
        ? {
            simplification: {
              read: cover ? (simplified.reads.get(cover) as SimplificationRead) : null,
              diode: place.line.diode === true,
            },
          }
        : {}),
    };
  });
}

/** Where the full circuit's own solved params start: the simplified circuit's values, where it
 *  found every one; else nothing, and each starts at the middle of its range as it would with
 *  nothing declared. A block's params start at the middle of their ranges always. */
function simplifiedStart(
  doc: LinedSheet,
  { report, values }: Simplified,
): Record<string, number> | undefined {
  if (report.outcome !== 'found') return undefined;
  const out: Record<string, number> = {};
  for (const p of doc.params)
    if (engineSolved(p) && Number.isFinite(values[p.name])) out[p.name] = values[p.name];
  return Object.keys(out).length ? out : undefined;
}

/**
 * The simplified circuit's report once the full circuit is solved (`full`, from `start`): where
 * each of the sheet's own solved params started and how many repetitions its groups took, and,
 * where the simplified circuit found every solved param, what the simplification costs: the full
 * circuit evaluated once with each of them held there, each relation of the top sheet read to the
 * tolerance the full solve holds it to (the slope its own search read, else the simplified one's).
 */
function withFullCircuit(
  run: Run,
  { report, solution: simplified, values }: Simplified,
  full: Solution,
): SimplifiedReport {
  const { asked, settings } = run;
  const { doc } = asked;
  const { sides } = full.report.pass.of.order;
  const isCalculated = (n: string): boolean => sides.get(n)?.calculated === true;
  // One that its relation gives starts nowhere: nothing searches for it.
  const own = doc.params.filter((p) => p.relation && !isCalculated(p.name)).map((p) => p.name);
  const repetitions = full.settled?.sweeps;
  const read = full.start;
  const held = read?.held ?? {};
  const withStart: SimplifiedReport = {
    ...report,
    start: {
      from: own.filter((n) => n in held),
      middle: own.filter((n) => !(n in held)),
      settled: !solveFailedIn(full.report.at('').res),
      ...(repetitions ? { repetitions } : {}),
      ...(read?.refused.length ? { refused: [...read.refused] } : {}),
      ...(read?.unsized ? { unsized: read.unsized } : {}),
      // A pair is a search inside a search, which starts from neither member's value: only a
      // member of a larger set is held while another is searched.
      grouped: run.circuit.graph.searched
        .map((set) => set.filter((n) => own.includes(n)))
        .filter((set) => set.length > 2)
        .flat(),
    },
  };
  // With a voltage that has no value there, the full circuit is not calculated at these values.
  if (report.outcome !== 'found' || !simplified || report.undetermined) return withStart;
  const at = calculationOf({ ...run, options: { imposed: values } }, []).run({});
  // A device the held evaluation cannot size leaves every relation that reads it without a cost.
  const unread = unsizedIn(at);
  // The relation of a param that it gives moves one for one with the param.
  const slope = {
    ...Object.fromEntries([...sides].flatMap(([n, x]) => (x.calculated ? [[n, 1]] : []))),
    ...(full.settled ?? simplified.settled)?.slope,
  };
  const cost: SimplificationCost[] = [];
  for (const p of doc.params) {
    if (!p.relation || !(p.name in values) || !(p.name in slope)) continue;
    const u = unknownOf(doc, '', p, full.ranges);
    const { lhs, rhs } = relationSides(at, u);
    if (lhs === undefined || rhs === undefined) continue;
    const law = lawIn(run.circuit, '', p.name) as Law;
    const isVoltage = law.kind === 'gate' || law.kind === 'drop';
    const unit = isVoltage ? 'V' : unitOfRelation(doc, u.lhs, u.rhs);
    cost.push({
      name: p.name,
      relation: { lhs: u.lhs, rhs: u.rhs, law },
      lhs,
      rhs,
      ...(unit !== undefined ? { unit } : {}),
      tolerance: tolOf(u, at, slope, settings.solveTolRel),
    });
  }
  return {
    ...withStart,
    ...(cost.length ? { cost } : {}),
    ...(unread.length ? { unread } : {}),
  };
}

/** The unit of each solved param of a tree named in `values`, by the same path. */
function unitsOfSolved(
  doc: LinedSheet,
  at: string,
  values: Readonly<Record<string, number>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of doc.params) {
    const key = childPath(at, p.name);
    if (key in values && p.unit !== undefined) out[key] = p.unit;
  }
  for (const b of doc.blocks)
    if (b.doc) Object.assign(out, unitsOfSolved(b.doc, childPath(at, b.name), values));
  return out;
}

/**
 * Evaluate a doc that declares an operating range: after the base run (`base`), one more complete
 * evaluation per range end with that end's params overridden. Every run — base and each end —
 * takes the default budget of a fresh top-level call: each is a complete evaluation with its own
 * solves to close, and sharing one pool sized for a single solve would starve the later runs into
 * phantom failures. Cost is therefore at most (1 + range-end count) full evaluations, the price
 * of a swept sample never disagreeing with the same numbers evaluated alone. A base run that did
 * not stand costs one, for the reason below.
 *
 * Each point has its own verdict. The design point's (SheetResult.designPoint) says what the design
 * is where it is sized. Each end's says what that design, HELD FIXED (see sized.ts), is there —
 * conditional on there being a design at all. The result's `verdict` is the one over all of these
 * points (verdictOver). Where the base run sizes the design, it has one when every device,
 * search and sheet item is ok (hasDesign); where it does not, no end has a verdict, because the
 * engine never landed on hardware to check — a failed solve withholds what it did not find,
 * and "the devices that do not read it sized" is nowhere near enough to have
 * produced an instance. A value that gives no number and a check that fails do not gate: a centre
 * that misses its spec is still a design, and whether it holds across its claimed range is still a
 * real question.
 *
 * A corner check (`opts.cornerCheck`) is given hardware that is already held, so each end evaluates that
 * document as it is: no second hold, and no gate, as a held centre that is not complete says
 * nothing about the hardware the ends run on. A search imposed at a given value (`opts.imposed`) is
 * held at every end too, and marked so on each end's list. `stated` is the sheet without the searches
 * that its wiring needs (withSearches), because the sized design needs others.
 */
function evaluateWithRange(
  base: SheetResult,
  doc: LinedSheet,
  stated: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  opts: EvaluateOptions,
): SolvedSheet {
  const rangeEnds = rangePoints(doc).filter(
    (e) => opts.rangePoint === undefined || e.name === opts.rangePoint,
  );
  const withEnds = (ends: RangeEndReport[]): SheetResult => ({
    ...base,
    rangeEnds: ends,
    ...runVerdict(base.items ?? [], {
      ends,
      simplified: base.simplified?.items,
      held: opts.cornerCheck === true,
    }),
  });
  if (opts.cornerCheck !== true && !hasDesign(base.items ?? [])) {
    // No `set`: no end is asked about hardware the base run did not land on.
    const items = notCalculated(base.items ?? []);
    return { res: withEnds(rangeEnds.map((e) => unrunEnd(e, { items }))) };
  }
  const held: SizedHardware =
    opts.cornerCheck === true
      ? { doc: stated, hasFound: true, assumedSource: [], unrecorded: [] }
      : sizedDesign(stated, base);
  const settings = opts.settings ?? DEFAULT_SETTINGS;
  const isRead = opts.turns === true && !opts.imposed;
  const ran = rangeEnds.map((e) =>
    runRangeEnd(e, held, stated, base, table, resolveDevice, settings, opts, isRead),
  );
  const ends = ran.flatMap(({ report, solved }) =>
    solved ? [[report.name, solved] as const] : [],
  );
  return { res: withEnds(ran.map(({ report }) => report)), ends: new Map(ends) };
}

/** A range end's verdict from its list (endVerdict), where the engine calculated the end. */
export const withVerdict = (items: readonly Item[] | undefined): { verdict?: Verdict } => {
  const verdict = endVerdict(items);
  return verdict ? { verdict } : {};
};

/** A corner's key on its report: each axis end, with the value it took where it gave one. */
const cornerOf = (point: RangePoint, set: Record<string, number>): CornerKey =>
  point.corner.map((c) =>
    Number.isFinite(set[c.param]) ? { ...c, value: set[c.param] } : { ...c },
  );

/** A range end's report with nothing evaluated in it: no outcomes, no landing, no warnings, and
 *  whatever `extra` says (an error, the point asked about, the wiring report) over that. */
const unrunEnd = (point: RangePoint, extra: Partial<RangeEndReport> = {}): RangeEndReport => ({
  name: point.name,
  corner: cornerOf(point, extra.set ?? {}),
  set: {},
  checks: [],
  solved: {},
  warnings: [],
  ...extra,
});

/**
 * Why the outcomes of one evaluation's checks are not findings about the point it was asked at, in
 * words (RangeEndReport.error). Undefined where they are: the evaluation completed, with every
 * device read on its table.
 *
 *  - a device has no table to size it on: that, before what the rest of the run did without it;
 *  - a device was read beyond its table (outsideIn) — a bias, a length, a gate voltage, or a current
 *    a fixed width would need a gate voltage past the swept range for: the records' own words;
 *  - a solve did not land, a search that found no crossing included: the solver's message verbatim;
 *  - anything else raised an error: its message.
 */
export function whyUnmeasured(res: SheetResult): string | undefined {
  // First: did every device have a table that could answer for it? One that was refused leaves
  // the rest of the run evaluating a design with a device missing, so whatever stopped it next —
  // a solve that could not land, another device running out of table — is a consequence, and
  // which of them happens to be reported last depends on the order the blocks are written in.
  const refused = refusedIn(res);
  if (refused.length) return refused.join(' ');

  // Then: was every device read on its table? A device asked for a point its table does not
  // hold is not sized (SizingReport.outside), so whatever the run did next rests on a device that
  // is not there. That includes a device held at a fixed width whose current, or transconductance,
  // would need a gate voltage past either end of the swept range here: it is not shown that the
  // hardware fails there, only that the table does not say — whether the table's gate range covers
  // all the wiring permits, and whether the current rises with gate voltage along the slice, are
  // not checked.
  const outside = outsideIn(res);
  if (outside.length) return outside.map(outsideMessage).join(' ');

  // The SOLVER's own message when one exists — a child's failed search rolls up mid-evaluation
  // and later diagnostics (a non-finite parent equation) land after it, so "last error" alone
  // reports the consequence instead of the cause. The last error of any kind is the fallback.
  // (Reverse loop: the target lib predates findLast, and a filter would copy the array to read
  // one element.)
  const solve = lastSolveFailure(res);
  if (solve !== undefined) return solve;
  for (let i = res.warnings.length - 1; i >= 0; i--)
    if (res.warnings[i].severity === 'error') return res.warnings[i].message;

  return undefined;
}

/** Why a range end's `set` expression gives no number against the design run, by the withholding
 *  rule: an expression that is not read (expressionProblem); a name that no entry declares; else a
 *  number that is not finite. */
function rangeEndCause(
  doc: LinedSheet,
  end: string,
  param: string,
  expr: unknown,
  values: Readonly<Record<string, number>>,
): Cause {
  const read = String(expr);
  const expression = withDots(read);
  const rangeEnd = { name: end, param, expression };
  const reason = 'did not evaluate to a finite number against the base result';
  const syntax = expressionProblem(doc, read);
  if (syntax)
    return {
      kind: 'cannot-evaluate',
      data: {
        why: 'syntax',
        name: expression,
        reason,
        syntax,
        rangeEnd,
      },
    };
  const undeclared = namesOf(read).find(
    (n) =>
      !Object.prototype.hasOwnProperty.call(values, n) &&
      !Object.prototype.hasOwnProperty.call(CONSTANTS, n),
  );
  return {
    kind: 'cannot-evaluate',
    data:
      undeclared !== undefined
        ? {
            why: 'not-defined',
            name: undeclared,
            reason,
            rangeEnd,
            ...treeOf(doc).noMeaningIn([undeclared], ''),
          }
        : { why: 'not-finite', name: expression, reason, rangeEnd },
  };
}

/** The values that the axes take at a point of the operating range, by the values of the design point. Where one of
 *  its entries gives none, it is the failure of that entry. */
function setAt(
  rangeEnd: RangePoint,
  doc: LinedSheet,
  base: Readonly<Record<string, number>>,
): {
  readonly set: Record<string, number>;
  /** The value of each axis param here and at the design point. */
  readonly ends: readonly EndOfRange[];
  readonly failed?: { error: string; cause: Cause };
} {
  const set: Record<string, number> = {};
  const ends: EndOfRange[] = [];
  const failed = (error: string, cause: Cause) => ({ set, ends, failed: { error, cause } });
  // Each expression reads the base result, with each axis param at its value at this corner. They are set
  // in the order the axes read each other: an axis param not yet set is no value at all, never its design
  // value.
  const values: Record<string, number> = { ...base };
  for (const { param } of rangeEnd.corner) delete values[param];
  const scope = scalarScope(values);
  const evalAt = (expr: string): number | undefined =>
    expressionProblem(doc, expr)
      ? undefined
      : evalFinite(expr, values, scope, NO_WARN, `range end ${rangeEnd.name}`);
  const axes = new Map((doc.operatingAxes ?? []).map((a) => [a.param, a]));
  for (const [param, expr] of Object.entries(rangeEnd.set)) {
    const v = evalAt(expr);
    if (v === undefined)
      return failed(
        `range end "${rangeEnd.name}": set ${addressOf(param)} = "${withAddresses(expr)}" did not evaluate to a finite ` +
          `number against the base result`,
        rangeEndCause(doc, rangeEnd.name, param, expr, values),
      );
    // At a corner the axis's two ends are read together: an axis whose low end lies above its high
    // end here claims no range at this corner, and the corner is not asked.
    const axis = axes.get(param)!;
    const atLo = rangeEnd.corner.some((c) => c.param === param && c.end === 'lo');
    const other = atLo ? axis.hi : axis.lo;
    const w = evalAt(other);
    if (w === undefined)
      return failed(
        `range end "${rangeEnd.name}": the ${addressOf(param)} axis's ${atLo ? 'high' : 'low'} end "${withAddresses(other)}" ` +
          `did not evaluate to a finite number against the base result`,
        rangeEndCause(doc, axisEndName({ param, end: atLo ? 'hi' : 'lo' }), param, other, values),
      );
    const [lo, hi] = atLo ? [v, w] : [w, v];
    const unit = doc.params.find((p) => p.name === param)?.unit;
    // A sheet file claims the design point as a point of its range. An end that it leaves out is at the
    // design point, so there the other end is the wrong one, whatever the order of the two.
    const value = base[param];
    const reversed = lo > hi && value !== lo && value !== hi;
    if (!reversed && (value < lo || value > hi)) {
      const message = `the operating range of ${addressOf(param)} does not hold its value, ${quantityText(value, unit)}`;
      return failed(`range end "${rangeEnd.name}": ${message}`, {
        kind: 'not-determined',
        data: {
          why: 'operating-range',
          names: [rangeEnd.name],
          message,
          outside: { param, ...(unit ? { unit } : {}), value },
        },
      });
    }
    if (lo > hi) {
      const message = `the ${addressOf(param)} axis runs from ${quantityText(lo)} down to ${quantityText(hi)} at this corner: its low end lies above its high end`;
      return failed(`range end "${rangeEnd.name}": ${message}`, {
        kind: 'not-determined',
        data: {
          why: 'operating-range',
          names: [rangeEnd.name],
          message,
          reversed: {
            param,
            ...(unit ? { unit } : {}),
            lo: { expression: axis.lo, value: lo },
            hi: { expression: axis.hi, value: hi },
          },
        },
      });
    }
    set[param] = v;
    ends.push({ param, ...(unit ? { unit } : {}), design: value, end: v, size: hi - lo });
    // A later axis reads this one's value at the corner.
    values[param] = v;
  }
  return { set, ends };
}

/** One range end: resolve its `set` expressions against the base result, re-evaluate the
 *  FIXED-HARDWARE form of the doc with those values (through evaluateNode, so the run cannot
 *  recurse into range ends), and report it with the verdict of its own items (endVerdict). Where the
 *  end's own entry gives no values to run at, nothing is evaluated: the end's one item is the
 *  failure of that entry, so its verdict is undetermined, and `error` says why. */
function runRangeEnd(
  rangeEnd: RangePoint,
  held: SizedHardware,
  stated: LinedSheet,
  base: SheetResult,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  settings: Settings,
  { imposed, calculated }: Pick<EvaluateOptions, 'imposed' | 'calculated'>,
  isRead: boolean,
): { readonly report: RangeEndReport; readonly solved?: SolvedEnd } {
  // Copied per report rather than shared: the transformation allocates one list for the whole
  // document, and a consumer that sorted or de-duplicated one report's copy in place would be
  // rewriting every sibling's at the same time.
  const assumed = held.assumedSource.length
    ? { assumedSource: [...held.assumedSource] }
    : undefined;
  const { set: over, ends, failed } = setAt(rangeEnd, held.doc, base.values);
  /** The wiring report of an end that nothing was evaluated at. */
  const unwalked = unwalkedReport(held.doc);
  // The error has no item of its own, so it is the failed sheet item of the end's own list.
  const unanswered = (error: string, cause: Cause): { readonly report: RangeEndReport } => {
    const items: Item[] = [{ kind: 'sheet', path: [], name: '', status: 'failed', cause }];
    const report = unrunEnd(rangeEnd, {
      set: over,
      error,
      ...(unwalked ? { nodes: unwalked } : {}),
      ...assumed,
      items,
      ...withVerdict(items),
    });
    return { report };
  };
  if (failed) return unanswered(failed.error, failed.cause);
  // A gate with no recorded voltage has nothing to be held at. Unreachable while the base run
  // stands, because it calculates each node voltage, so this is the closed door behind that.
  if (held.unrecorded.length)
    return unanswered(
      `range end "${rangeEnd.name}": the design point recorded no value of ` +
        held.unrecorded.join(', '),
      {
        kind: 'not-determined',
        data: {
          why: 'operating-range',
          names: [rangeEnd.name],
          unrecorded: [...held.unrecorded],
          message: `the design point recorded no value of ${held.unrecorded.join(', ')}`,
        },
      },
    );
  const calculate = (sheet: LinedSheet, set: Readonly<Record<string, number>>) =>
    withSwitches(
      atRangeEnd(sheet, set),
      (lines) => {
        const doc = withSearches({ doc: lines, table, resolveDevice });
        const asked = {
          cornerCheck: true,
          settings,
          ...(imposed ? { imposed } : {}),
          ...(calculated ? ({ calculated: 'checks' } as const) : {}),
        };
        const { res, solution } = evaluateNode(doc, table, resolveDevice, asked);
        return { doc, centre: res, solution };
      },
      imposed ? undefined : (doc) => openCircuit({ doc, table, resolveDevice }),
    );
  const { doc: atEnd, centre: res, solution } = calculate(held.doc, over);
  const err = whyUnmeasured(res);
  const items =
    isRead && err !== undefined && res.items
      ? withTurns({
          tree: treeOf(held.doc),
          items: res.items,
          ends,
          known: [...boundsOf(atRangeEnd(held.doc, over)).exchanged.keys()].map((path) =>
            path.slice(0, -PATH_SEP.length),
          ),
          calculate: (marked, value) =>
            calculate(
              withBothWays(held.doc, marked),
              value === undefined ? over : { ...over, [ends[0].param]: value },
            ).centre,
        })
      : res.items;
  const outside = outsideIn(res);
  // The run's warnings ride the report VERBATIM (never merged into the parent's), so the base
  // result's warning contract stays untouched.
  const report: RangeEndReport = {
    name: rangeEnd.name,
    corner: cornerOf(rangeEnd, over),
    set: over,
    checks: res.checks,
    ...(res.blocks ? { blocks: res.blocks } : {}),
    // A run with an error leaves values that are no solution at this end.
    solved: err === undefined ? { ...res.solved } : {},
    ...(res.ranges ? { ranges: res.ranges } : {}),
    warnings: res.warnings,
    ...(items ? { items: [...items] } : {}),
    ...withVerdict(items),
    ...pointIn(res),
    ...(err !== undefined ? { error: err } : {}),
    ...(outside.length ? { outside } : {}),
    ...(res.nodes ? { nodes: res.nodes } : {}),
    ...assumed,
  };
  const numbersAt = (design: Pass, typed: Trial): Trial | undefined => {
    const point = designPointOf(design);
    const { doc } = sizedDesign(withParams(stated, typed), point);
    const { set, failed } = setAt(rangeEnd, doc, point.values ?? {});
    // Two numbers that are equal have one name, so the lines can read other names there.
    const isSame = structureOrigin(doc) === structureOrigin(held.doc);
    return isSame && !failed ? numbersApart(atRangeEnd(doc, set), atEnd) : undefined;
  };
  return { report, ...(solution ? { solved: { solution, numbersAt } } : {}) };
}
