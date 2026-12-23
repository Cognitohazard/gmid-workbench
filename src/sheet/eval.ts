// Evaluate a design sheet and the tree it composes. The circuit of the tree (circuit.ts) is
// calculated in the order of what depends on what (calculate.ts), and the result is put together
// from that calculation (report.ts). Solved params that the calculation does not give are found
// around it by one-unknown searches inside their ranges (search, settle, solveTree), and a declared
// operating range evaluates the sized design again at each end. No circuit is solved: a declared
// netlist is checked against the finished result (nodes.ts) and never feeds back into it. Pure,
// deterministic, never throws. Zero DOM.

import type { DeviceTable, OutsideTable, QAWarning } from '../types';
import {
  bindLinesByPolarity,
  polarityBindingNote,
  processOf,
  type ChannelLookup,
} from './polarity';
import { CONSTANTS } from '../constants';
import { BASE_QUANTITIES, DERIVED_QUANTITIES } from '../namespace';
import { additiveCoefficient, scalarScope, syntaxAt } from '../expr';
import {
  MAX_BLOCK_DEPTH,
  outsideIn,
  OWN_DEVICE,
  PATH_SEP,
  imposedIn,
  childPath,
  solvedValuesIn,
  engineSolved,
  holds,
  constraintIssue,
  constrained,
  deviceName,
  prefixBlockWarning,
  lastSolveFailure,
  isConstantName,
  namesOf,
  ranged,
  failedParams,
  solveFailedIn,
  declarationWhy,
  PROVIDE_SEP,
  unitOfSides,
  stands,
  splitProvide,
  withFound,
  withParams,
  rangePoints,
  SIMPLIFICATION_NAMES,
  firstSimplification,
  type SimplificationCost,
  type StartRefusal,
  type SimplificationName,
  type SimplificationRead,
  type SimplifiedReport,
  type SolveFailure,
  type SolveRange,
} from './types';
import {
  assumedLevelRefusal,
  idealBiasWarnings,
  cornerCheckDoc,
  type SizedHardware,
} from './coverage';
import {
  restsOn,
  circuitGraph,
  searchPlan,
  searchSets,
  sheetOf,
  type CircuitGraph,
  type SearchInside,
  type SearchStep,
  type StructureRelation,
} from './structure';
import {
  Calculation,
  missingBehind,
  valueOf,
  valuesAt,
  type Pass,
  type Reading,
} from './calculate';
import {
  openCircuit,
  withTableSelectors,
  type Asked,
  type Circuit,
  type Declaration,
  type DeviceResolver,
} from './circuit';
import {
  Report,
  spanOf,
  unreadAt,
  valueText,
  withItems,
  type Failed,
  type PairNames,
  type Solved,
  type Solving,
  type Standing,
} from './report';
import {
  STRUCTURE,
  readingSolved,
  structureGates,
  type Origin,
  undeterminedBy,
  type StructureGate,
  type StructureGates,
  type StructureFinding,
} from './gate';
import { relationDirection, type ProofDirection, type ProofLevel, type ProofReason } from './proof';
import { shownWay, type Shown } from './direction';
import {
  dcInputs,
  duplicateNames,
  openRanges,
  netlistRefused,
  paramsOfTree,
  spelled,
  type OpenRanges,
} from './validate';
import { readerWarnings } from './reads';
import { DEFAULT_SETTINGS, settingsFrom, type Settings } from './settings';
import {
  hasDesign,
  noSolutionCause,
  type Cause,
  type SizedVerdict,
  type Item,
  type Verdict,
  type ItemRef,
  type RelationField,
  type SearchData,
  type SearchEnd,
  type UnevaluableAt,
  type UnevaluablePoint,
  withSet,
} from './states';
import { causeMessage, outsideMessage, refusedIn, stepsOf, structureMessage } from './describe';
import { quantityText, rangeText, sideText } from './quantity';
import { NO_WARN, evalFinite } from './scalar';
import { failOn } from './derived';
import {
  blockLists,
  designVerdict,
  endVerdict,
  itemsOf,
  notCalculated,
  standingFindings,
  structureCause,
  withFindings,
  withStatements,
} from './items';
import {
  belowOf,
  formatOf,
  isLine,
  linesOf,
  membersOf,
  placeOf,
  writtenOf,
  solvedRelation,
  type LinedSheet,
  type Member,
  type TransistorLine,
} from './lines';
import {
  formatProblems,
  linearValue,
  solvedWiring,
  STANDALONE,
  statedTwice,
  unwalkedReport,
  withNodes,
  withoutWalk,
  type SolvedWire,
  type SolvedWiring,
} from './nodes';
import type {
  SheetBlockReport,
  SheetDoc,
  RangePoint,
  CornerKey,
  RangeEndReport,
  SheetResult,
  SheetVar,
} from './types';

export type { BindingNamer, DeviceResolver } from './circuit';

/** A resolver as bindLinesByPolarity reads it: a binding's type is its table's. */
export const channelLookup = (
  resolve: DeviceResolver | undefined,
  table: DeviceTable | undefined,
): ChannelLookup => ({
  ...(resolve?.byPolarity && table
    ? {
        byPolarity: (p: 'n' | 'p') => resolve.byPolarity!(p, processOf(table)),
        process: processOf(table),
      }
    : {}),
  ...(resolve?.nameOf ? { nameOf: resolve.nameOf } : {}),
  polarityOf: (b) => resolve?.(b)?.meta.polarity?.device,
});

/** A check passing by a smaller relative margin than this reads as a near-miss (amber): the
 *  default of Settings.nearMiss, 5% of the bound. */
export const AMBER_BAND = DEFAULT_SETTINGS.nearMiss;

/** Whether a run imposes `name` (EvaluateOptions.imposed). */
const isImposed = (imposed: Readonly<Record<string, number>> | undefined, name: string): boolean =>
  imposed !== undefined && Object.hasOwn(imposed, name);

/**
 * Every block of `doc`'s tree that names no device and is sized on a table declaring the other
 * channel type than its own sheet states (see inheritedPolarityMismatch), as warnings attributed to
 * the block by its path. A fact of the document and the tables it is bound to — not of one
 * evaluation — so a whole run raises it once, beside its validation (runSheet, and each condition
 * run), and the evaluations inside it (range ends, solver probes) do not repeat it. Each block
 * sizes on the table evaluation gives it: the one its `device` names through `resolveDevice`, else
 * its parent's; a block whose device does not resolve, or whose document is missing or in a format
 * this engine does not read, is refused by the evaluation and has nothing to compare.
 */
export function inheritedPolarityWarnings(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice?: DeviceResolver,
): QAWarning[] {
  // Read on the lines the engine evaluates: a block bound or withheld by its declared type is
  // not sized on its parent's table (bindLinesByPolarity).
  const own = table?.meta.polarity?.device;
  const bound = bindLinesByPolarity(doc, own, channelLookup(resolveDevice, table)).doc;
  return polarityMismatches(bound, table, resolveDevice, 0);
}

function polarityMismatches(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  depth: number,
): QAWarning[] {
  const out: QAWarning[] = [];
  if (depth >= MAX_BLOCK_DEPTH) return out;
  const seen = new Set<string>();
  for (const block of membersOf(doc)) {
    const child = belowOf(block);
    if (!child || (!isLine(child) && formatOf(child) === 'unknown') || seen.has(block.name))
      continue;
    seen.add(block.name);
    let childTable = table;
    if (block.device !== undefined) {
      childTable = resolveDevice?.(block.device);
      if (childTable === undefined) continue;
    } else if (!block.channel) {
      const mismatch = inheritedPolarityMismatch(block.name, placeOf(child).line, table);
      if (mismatch) out.push(mismatch);
    }
    if (isLine(child)) continue;
    for (const w of polarityMismatches(child, childTable, resolveDevice, depth + 1))
      out.push(prefixBlockWarning(block.name, w));
  }
  return out;
}

/**
 * One warning for each block bound to a device of a process other than the one the sheet's own
 * device declares. One chip is made in one process, so a design that reads two describes no chip.
 * The design is still evaluated, because the tables are valid, and the warning names the block and
 * its fix. A table that declares no process (`# pdk:`) is compared with nothing.
 */
export function mixedProcessWarnings(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice?: DeviceResolver,
): QAWarning[] {
  const own = table ? processOf(table) : '';
  const out: QAWarning[] = [];
  if (!own || !resolveDevice) return out;
  const walk = (d: LinedSheet, prefix: string, depth: number): void => {
    if (depth >= MAX_BLOCK_DEPTH) return;
    for (const block of membersOf(d)) {
      const child = belowOf(block);
      if (!child) continue;
      const path = prefix + block.name;
      const t = block.device === undefined ? undefined : resolveDevice(block.device);
      const other = t ? processOf(t) : '';
      if (t && other && other.toLowerCase() !== own.toLowerCase())
        out.push({
          rule: 'sheet-mixed-process',
          severity: 'warning',
          message:
            `block "${path}" reads ${t.id.device} of process ${other}, and the sheet's device ` +
            `is of process ${own}, so the design mixes two processes; bind the block to a ` +
            `device of ${own}`,
          location: path,
        });
      if (!isLine(child)) walk(child, path + PATH_SEP, depth + 1);
    }
  };
  walk(doc, '', 0);
  return out;
}

/**
 * A child that names no device is sized on its parent's table. Where that table declares a channel
 * type and the child's document states the other one — or states none and is read as n (see
 * SheetDoc.polarity) — the child is sized on the wrong kind of device: said, with the remedy. A
 * table that declares no polarity, or a child that sizes no device, has nothing to compare.
 */
function inheritedPolarityMismatch(
  name: string,
  line: TransistorLine | undefined,
  table: DeviceTable | undefined,
): QAWarning | undefined {
  const tablePolarity = table?.meta.polarity?.device;
  if (!line || tablePolarity === undefined) return undefined;
  const declared = line.polarity;
  const read = declared ?? 'n';
  if (read === tablePolarity) return undefined;
  const a = (p: 'n' | 'p'): string => (p === 'n' ? `an n-channel` : `a p-channel`);
  return {
    rule: 'sheet-polarity',
    severity: 'warning',
    message:
      `block "${name}" names no device, so it is sized on its parent's table, which declares ` +
      `${a(tablePolarity)} device; ` +
      (declared
        ? `its sheet declares polarity ${declared} — bind the block to ${a(declared)} device`
        : `its sheet declares no polarity and is read as n — declare the polarity it means, or ` +
          `bind the block to an n-channel device`),
    location: name,
  };
}

/** The one warning a run that held solved params at given values carries (see
 *  EvaluateOptions.imposed): which they are, and that their relations were not checked. None where
 *  nothing was held. */
function imposedWarnings(res: SheetResult): QAWarning[] {
  const held = imposedIn(res);
  if (!held.length) return [];
  const names =
    held.length > 1 ? `${held.slice(0, -1).join(', ')} and ${held[held.length - 1]}` : held[0];
  const were = held.length > 1 ? 'were' : 'was';
  return [
    {
      rule: 'sheet-imposed',
      severity: 'warning',
      message:
        `${names} ${were} imposed at given values instead of solved. The relations that solve ` +
        `${held.length > 1 ? 'them' : 'it'} were not checked, so the verdict of this run does not ` +
        `show that the design holds.`,
      location: 'params',
    },
  ];
}

/** A circuit to evaluate, with how its caller asked for it. */
interface Run {
  readonly asked: Asked;
  readonly circuit: Circuit;
  readonly settings: Settings;
  readonly options: Pick<EvaluateOptions, 'imposed' | 'perturb' | 'cornerCheck'>;
  /** What the check before the calculation withholds. The simplified circuit has the statements of the
   *  full one, so both read the one of the full circuit. */
  readonly gates: StructureGates;
  /** The range read for each param that states none, by path (rangesOfTree). */
  readonly ranges: ReadonlyMap<string, FoundRange>;
  /** Where the top sheet's own solved params start, by name, in place of the middle of each range:
   *  the simplified circuit's values, where it found every one (see simplifiedStart). Only what the
   *  other members of a group are held at while one is searched; each search still brackets its
   *  own range and takes no starting value. A block's params start at the middle. */
  readonly start?: Readonly<Record<string, number>>;
}

/**
 * The structure gate of a circuit (gate.ts), with the names that a level declares twice and, at the
 * top, the loops of the wiring that state a wire twice. Read once for each graph and each set of
 * imposed params, except the wiring, which the tables can change.
 */
function gatesOf({ asked, circuit, options }: Omit<Run, 'gates' | 'ranges'>): StructureGates {
  const { graph, levels } = circuit;
  const imposed = Object.keys(options.imposed ?? {});
  let byImposed = GATES.get(graph);
  if (!byImposed) GATES.set(graph, (byImposed = new Map()));
  const key = imposed.join();
  let gates = byImposed.get(key);
  if (!gates) {
    gates = structureGates(graph, {
      imposed,
      duplicates: (path) => {
        const at = levels.get(path)?.at;
        return at && !isLine(at) ? duplicateNames(at) : [];
      },
      waits: (path, name) => {
        const [block] = splitProvide(name) ?? [];
        const level = levels.get(path);
        const member = level?.place.members.find((m) => m.name === block);
        // The graph has no level for a block without a sheet, nor for one nested too deep.
        return !!level && !!member && (!belowOf(member) || level.depth >= MAX_BLOCK_DEPTH);
      },
    });
    byImposed.set(key, gates);
  }
  // A sized design's lines are rewritten by the hold (its width fixed, its gate voltage read from
  // the table), which can turn a loop the author wrote as an identity into one of two statements:
  // the count reads the design as written, at the design point.
  const wiring = options.cornerCheck ? [] : wiringFindings(asked, graph);
  if (!wiring.length) return gates;
  const top = gates.levels.get('') ?? NOTHING_WITHHELD;
  const problems = [...top.problems, ...wiring];
  return { ...gates, levels: new Map(gates.levels).set('', { ...top, problems }) };
}
const GATES = new WeakMap<CircuitGraph, Map<string, StructureGates>>();
const NOTHING_WITHHELD: StructureGate = {
  problems: [],
  params: new Set(),
  equations: new Set(),
  device: false,
  design: false,
};

/**
 * The loops of the wiring that state a wire twice (statedTwice), as findings of the structure gate:
 * read at the top of the full circuit, where the wiring check runs, with the devices' tables as the
 * evaluation resolves them. A loop reads only unknowns that read no solved param. Read once per
 * graph, table and resolver, because the axes of a block's table set the signs of its device's
 * relations.
 */
function wiringFindings(asked: Asked, graph: CircuitGraph): readonly StructureFinding[] {
  const { doc, table, resolveDevice } = asked;
  let byTable = WIRING_FINDINGS.get(graph);
  if (!byTable) WIRING_FINDINGS.set(graph, (byTable = new WeakMap()));
  let byResolver = byTable.get(table ?? NO_KEY);
  if (!byResolver) byTable.set(table ?? NO_KEY, (byResolver = new WeakMap()));
  let found = byResolver.get(resolveDevice ?? NO_KEY);
  if (!found) {
    // A netlist validation refuses is reported in its own words; it is not counted again here.
    const solved = netlistRefused(writtenOf(doc)) ? undefined : readingSolved(graph);
    found = solved
      ? statedTwice(doc, tablesBelow(asked), (id) => !solved.has(id)).map((s) => ({
          why: 'wiring' as const,
          names: s.wires,
          relations: s.relations,
        }))
      : [];
    byResolver.set(resolveDevice ?? NO_KEY, found);
  }
  return found;
}
const WIRING_FINDINGS = new WeakMap<
  CircuitGraph,
  WeakMap<object, WeakMap<object, readonly StructureFinding[]>>
>();
const NO_KEY = {};

/** The simplifications a document declares on itself, by name: the ones its findings must not ask
 *  to declare again. */
function declaredOn(doc: LinedSheet): SimplificationName[] {
  const list: unknown = doc.simplifications;
  if (!Array.isArray(list)) return [];
  return SIMPLIFICATION_NAMES.filter((n) =>
    list.some((s) => (typeof s === 'string' ? s : isPlainObject(s) ? s.name : undefined) === n),
  );
}

/** The simplifications the engine evaluates under which the structural analysis finds each of
 *  `names` alone: the ones that would separate a group of solved params that read each other.
 *  None applied; named only. */
function separatedBy(doc: LinedSheet, names: readonly string[]): SimplificationName[] {
  // Whatever the sheet declares: the full circuit's result reads the same with a declaration as
  // without one.
  if (names.length < 2) return [];
  const own = (set: readonly string[]): string[] => set.filter((n) => sheetOf(n) === '');
  return SIMPLIFICATION_NAMES.filter((s) => {
    const sets = searchSets(circuitGraph(doc, { assume: [s] })).map(own);
    // One that its relation gives directly is in no set.
    return names.every((n) => !sets.some((set) => set.length > 1 && set.includes(n)));
  });
}

/** Whether a document's tree declares a simplification the engine evaluates, on a sheet or on a
 *  block entry. */
function declaresSimplification(doc: LinedSheet): boolean {
  const named = (list: unknown): boolean => firstSimplification(list) !== undefined;
  return (
    named(doc.simplifications) ||
    membersOf(doc).some(
      (b) =>
        named(b.simplifications) ||
        (!isLine(b) && b.doc !== undefined && declaresSimplification(b.doc)),
    )
  );
}

/** Whether a document's tree solves anything: a param of it or of a block below it that the engine
 *  solves. */
const solvesSomething = (doc: LinedSheet): boolean =>
  doc.params.some(engineSolved) ||
  doc.blocks.some((b) => b.doc !== undefined && solvesSomething(b.doc));

/** A range read for a param that states none: the physical one its wiring gives a node, or the
 *  table's for a length — or why none could be read. */
type FoundRange =
  | (Pick<SolveRange, 'range' | 'note' | 'wires' | 'wiring'> & { from: 'wiring' | 'table' })
  | { why: string; wires?: string[] };

/** A value that is a plain object (not null, not an array). */
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** How close a solved param must be to its root, as a fraction of its value or of its stated
 *  range (see tolAt): the default of Settings.solveTolRel, which says why. */
export const SOLVE_TOL_REL = DEFAULT_SETTINGS.solveTolRel;

/** The least a held expression may move across its range, as a fraction of what its own param's
 *  term moves. For a node under a gate the rest of the expression is a gate-source voltage, which
 *  moves the same way as the node, and for a current balance (`I_bias - p__id`) it is the other
 *  branch's current, which moves against the param's own: either way the true ratio is at least
 *  one, and a cancelled or unresponsive relation leaves rounding error, some ten orders below
 *  this. */
const HOLD_SLOPE_MIN = 1e-6;

/** How many sweeps a set of solved params that depend on each other gets: the default of
 *  Settings.solveSweeps, which says why. */
export const SOLVE_SWEEPS = DEFAULT_SETTINGS.solveSweeps;

/** Probes one search may spend, approximately — a backstop far above what a search needs on a
 *  finite range (the interpolation steps fall back to halving whenever they stop gaining, so
 *  twenty-odd halvings bound it in practice); the shared budget is the real ceiling. It is checked
 *  once per step, so a step that stops to go round a stretch that does not evaluate, or to narrow
 *  a closed bracket, can carry one search a few tens of probes past it. */
const SEARCH_MAX_PROBES = 200;

/**
 * Evaluate a sheet document — the single public entry. A doc that declares an operating
 * range dispatches to the range wrapper; everything else, the range-end runs themselves included,
 * goes through evaluateNode, which has no range branch, so range ends evaluate only at the top.
 * `opts.cornerCheck` marks a sized design asked about at another condition, and `opts.settings`
 * gives the tolerances and caps the whole evaluation runs under (see EvaluateOptions).
 */
export function evaluateSheet(
  authored: SheetDoc,
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: EvaluateOptions = {},
): SheetResult {
  // A document in a format this app does not read is not evaluated: rebuilding its meaning from
  // keys this engine does not know would report on a design nobody wrote.
  if (formatOf(authored) === 'unknown') {
    const warnings = formatProblems(authored);
    // The version the document declares, beside the finding the format check raised.
    const items = withFindings(
      [{ kind: 'sheet', path: [], name: '', status: 'ok' }],
      warnings,
      undefined,
      'evaluation',
    ).map((i) =>
      i.status === 'failed' && i.cause.kind === 'not-read' && i.cause.data.why === 'format'
        ? {
            ...i,
            cause: {
              ...i.cause,
              data: {
                ...i.cause.data,
                declared: (authored as { formatVersion?: unknown }).formatVersion,
              },
            },
          }
        : i,
    );
    return {
      values: {},
      checks: [],
      warnings,
      items,
      verdict: designVerdict(undefined, items),
    };
  }
  // A choice given to the search is evaluated at the value found for it (withFound).
  return evaluateLines(linesOf(withFound(authored)), table, resolveDevice, opts);
}

/**
 * evaluateSheet for a sheet whose transistors are lines (linesOf), which is what every calculation
 * reads: the one a document gives, or one a corner check rewrote (cornerCheckDoc).
 */
export function evaluateLines(
  sheet: LinedSheet,
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: EvaluateOptions = {},
): SheetResult {
  // A block that declares its channel type and would inherit a table of the other type is bound
  // to the one loaded device of its type, or withheld where none or several are, wherever the
  // resolver says which are loaded (bindLinesByPolarity). Every evaluation of a sheet passes
  // here, so the design point, a checked condition, a sweep and a sensitivity read the same binding.
  const polar = bindLinesByPolarity(
    sheet,
    table?.meta.polarity?.device,
    channelLookup(resolveDevice, table),
  );
  const notes = polar.bound.map(polarityBindingNote);
  // An axis-sign selector a table sets reads the table's sign in the sheet itself, so nothing
  // read before the evaluation sees the typed value (withTableSelectors). A block bound above reads
  // the sign of the table it is bound to.
  const doc = withTableSelectors(polar.doc, table, resolveDevice);
  // One list of assumed inputs for the whole question: the caller's, or else the document's own,
  // so the centre and the range ends of one evaluation never read two different lists. The
  // settings are read once here, held to their limits, and every node, solve, range end and
  // wiring walk of the evaluation reads that one value.
  const asked: EvaluateOptions = {
    ...opts,
    assumed: opts.assumed ?? dcInputs(writtenOf(doc)).assumed,
    settings: settingsFrom(opts.settings ?? DEFAULT_SETTINGS),
  };
  // rangePoints reads only well-formed lists: evaluate never throws, and a malformed doc
  // (operatingRange or operatingAxes as a string or object — validation's problem) degrades to a
  // plain evaluation, not a TypeError.
  const res = rangePoints(doc).length
    ? evaluateWithRange(doc, table, resolveDevice, asked)
    : evaluateNode(doc, table, resolveDevice, asked);
  notes.push(...readerWarnings(doc, res));
  return notes.length ? { ...res, warnings: [...res.warnings, ...notes] } : res;
}

/** How a caller asks evaluateSheet about a document. */
export interface EvaluateOptions {
  /** The document is a sized design (see cornerCheckDoc) asked about at another condition: its
   *  verdict is a sized design's, written as a range end's is (endVerdict). */
  cornerCheck?: boolean;
  /** The assumed DC inputs the design rests on (dcInputs). Where any are listed the point is
   *  undetermined, though its wiring is still checked, and no range end is run. Absent, the
   *  document's own list is read, so the centre and the range ends agree. */
  assumed?: readonly string[];
  /** The tolerances and caps to evaluate under (see Settings). Absent: DEFAULT_SETTINGS. */
  settings?: Settings;
  /** Keep each sized block's full operating point on its report (SheetBlockReport.point). Asked
   *  for by the run a designer reads, the design where it is sized; left off by sweeps, held
   *  conditions and range ends, which would otherwise hold one point per device per evaluation. */
  operatingPoint?: boolean;
  /** Solved params imposed at given values, so the evaluation is one pass with no search: by name for
   *  the top sheet's own, by block path for a block's (`amp.V_x`, see childPath). An imposed param is
   *  not an unknown; it takes the value as an authored one would. Imposing every solved value of a
   *  result (see solvedValuesIn) holds that design while something else is moved. */
  imposed?: Readonly<Record<string, number>>;
  /** One small-signal property of one device taken `factor` times larger, everything else about
   *  that device held (see SizeQuery.perturb): `device` is OWN_DEVICE for the top sheet's own and a
   *  block path for a block's, as findings name it (see devicesIn). For reading how hard the
   *  sheet's formulas lean on a property; it never describes the hardware. */
  perturb?: Readonly<{ device: string; key: string; factor: number }>;
  /** Ask only this point of the operating range, by its name in rangePoints (a corner's key or a
   *  named end's name): a probe that reads one check living on one point need not run the others.
   *  Absent: every point is asked. */
  rangePoint?: string;
  /** What this same call returned for the document's own operating point, where the caller has it:
   *  the ends of the range are then asked of that result, and the point is not evaluated again. */
  centre?: SheetResult;
}

/**
 * Evaluate a sheet tree from its top: solve every open value of it (solveTree). Then, and only where
 * the evaluation stands (see stands) with every device read on its table, every node's wiring is
 * read on that settled design: the blocks' (Report.withWiring), then the top's own walk (withNodes)
 * — so a solver probe's intermediate value is never a wiring disagreement, and a point with no
 * sized design reports not-evaluated rather than findings (see withoutWalk).
 * A sized design (`opts.cornerCheck`) also says, once per gate a hold keeps at its design-point
 * value, that the figures rest on that gate not moving (idealBiasWarnings).
 */
function evaluateNode(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  opts: EvaluateOptions = {},
): SheetResult {
  const settings = opts.settings ?? DEFAULT_SETTINGS;
  // The items and the verdict name the entries of the file.
  const written = writtenOf(doc);
  const asked: Asked = { doc, table, resolveDevice };
  const opened = { asked, circuit: openCircuit(asked), settings, options: opts };
  const run: Run = { ...opened, gates: gatesOf(opened), ranges: rangesOfTree(asked) };
  // A sheet that declares a simplification is solved on its simplified circuit first, and reported
  // beside the result (simplifiedReport); never where the run holds hardware or solved values.
  // Where the simplified circuit found every solved param, the full circuit starts from there.
  const simple =
    opts.cornerCheck !== true &&
    opts.imposed === undefined &&
    opts.perturb === undefined &&
    declaresSimplification(doc) &&
    solvesSomething(doc)
      ? simplifiedReport(run)
      : undefined;
  const start = simple ? simplifiedStart(doc, simple) : undefined;
  const solution = solveTree(start ? { ...run, start } : run);
  const simplified = simple ? withFullCircuit(run, simple, solution) : undefined;
  const solved = solution.report.at('').res;
  // A corner check's result carries its sized-design verdict, written by the function that writes a range
  // end's: a held centre and its ends are separate points, each read from its own list.
  // Each block's own list is the run's list under its path, and its verdict is read from it: a
  // design verdict where the run sizes it, the sized design's where the run holds the hardware.
  const top = (r: SheetResult): SheetResult => {
    const lists = blockLists(written, r.items, r.blocks, opts.cornerCheck === true);
    const blocks = lists && simple ? withSimplificationReads(simple, lists) : lists;
    const listed = {
      ...r,
      warnings: standingFindings(written, r.items ?? [], r.warnings),
      ...(blocks ? { blocks } : {}),
    };
    const withBlocks = simplified
      ? {
          ...listed,
          simplified,
          verdict: designVerdict(written, r.items ?? [], [], simplified.items),
        }
      : listed;
    if (opts.cornerCheck !== true) return withBlocks;
    const sizedVerdict = endVerdict(r.items, written);
    return sizedVerdict ? { ...withBlocks, sizedVerdict } : withBlocks;
  };
  const idealBiases = opts.cornerCheck ? idealBiasWarnings(doc) : [];
  const imposedNote = imposedWarnings(solved);
  const res =
    idealBiases.length || imposedNote.length
      ? { ...solved, warnings: [...solved.warnings, ...idealBiases, ...imposedNote] }
      : solved;
  const keepPoint = opts.operatingPoint === true;
  // The wiring is read only where there is a sized design to read it on.
  const sized = stands(res) && !outsideIn(res).length;
  const wired = solution.report.withWiring(res, sized, settings, keepPoint);
  const out = sized ? withNodes(doc, wired, table, STANDALONE, settings) : withoutWalk(doc, wired);
  // The list that the solve wrote stands where the wiring adds no finding to it.
  const listed = out.warnings === solved.warnings && out.blocks === solved.blocks;
  return top(listed && !opts.assumed?.length ? out : withItems(written, out, opts.assumed));
}

/** A search whose relation gives no number across its stretch, at one point only, or across its
 *  crossing: it cannot be calculated, with where, and what the engine found giving no number. `lead`
 *  is the point that gives the reason. */
function unevaluableCause(member: SearchData, at: UnevaluableAt, lead?: UnevaluablePoint): Cause {
  // What stopped it, for a reader of the cause alone: the part read beyond its table where there
  // was one, else the first item that failed at `lead`.
  const outside = lead && outsideOf(lead.failed);
  const by = outside ? deviceRef(outside.device) : lead?.failed[0]?.ref;
  return {
    kind: 'cannot-evaluate',
    data: {
      why: 'not-finite',
      name: member.unknown,
      reason: lead?.reason ?? '',
      unevaluable: { member, at },
      ...(by ? { by } : {}),
      ...(outside ? { outside } : {}),
    },
  };
}

/** Whether an expression reads only values the designer types and constants: it is the same at
 *  every value of a solved param. */
const fixedIn = (doc: LinedSheet, expr: string): boolean =>
  namesOf(expr).every((n) => {
    const p = doc.params.find((q) => q.name === n);
    if (p) return !engineSolved(p) && !p.hold;
    // A constant's name is the constant unless the sheet defines it some other way.
    return isConstantName(n) && !doc.equations.some((e) => e.name === n);
  });

/** One solved param as a search reads it: the range it may be searched in and where that range came
 *  from, and how messages name it. */
interface Unknown extends Solved {
  /** Its path in the tree, by which the solve knows it (see Standing). */
  readonly id: string;
  /** The path of the sheet that holds it, as a prefix: `''` at the top. */
  readonly path: string;
  /** That sheet: its relation reads this sheet's names. */
  readonly doc: LinedSheet;
  /** Its relation as the sheet writes it: `lhs - rhs` reads zero at the answer. */
  readonly lhs: string;
  readonly rhs: string;
  /** A node under a gate, re-solved in a corner check (see SheetVar.hold). */
  readonly fromHold: boolean;
  /** The stretch one search runs over: the author's range, or a stage's (see searchStaged). */
  readonly lo: number;
  readonly hi: number;
  /** The span of the range: the tolerance is never coarser than Settings.solveTolRel of it (see
   *  tolAt). */
  readonly span: number;
  /** The smallest magnitude the param takes in its range, which the tolerance is never finer
   *  than a fraction of: the span where the range reaches zero (see tolAt). */
  readonly least: number;
}

function unknownOf(
  doc: LinedSheet,
  path: string,
  p: SheetVar,
  ranges: ReadonlyMap<string, FoundRange>,
): Unknown {
  const id = `${path}${p.name}`;
  const read = ranges.get(id);
  const { lhs, rhs } = solvedRelation(p) as { lhs: string; rhs: string };
  const held = constrained(p) && p.designConstraint.held === true;
  const what = `${held ? 'hold' : 'solved'} param "${p.name}"`;
  const author: [number, number] = [p.min as number, p.max as number];
  // A param that states no range is searched in the one read for it (see rangesOfTree); one with
  // none to read never reaches here (constraintIssue refuses it first).
  const range: SolveRange =
    !ranged(p) && read && 'range' in read
      ? { ...read, param: p.name, note: `${what}: ${read.note}` }
      : {
          param: p.name,
          range: author,
          from: 'author',
          author,
          note: `${what} is searched in the author's range`,
        };
  const [lo, hi] = range.range;
  const span = hi - lo;
  const least = lo > 0 || hi < 0 ? Math.min(Math.abs(lo), Math.abs(hi)) : span;
  return { id, path, doc, p, lhs, rhs, fromHold: held, what, lo, hi, span, least, range };
}

/**
 * How close a solved param at `x` must be to its root, in the param's own units: `tolRel`
 * (Settings.solveTolRel) of `|x|`, so a root resolves to the same number of digits wherever it
 * sits in a range that stays clear of zero. A current searched from 1 nA to 1 mA resolves a root
 * at 5 nA to about 5 fA.
 *
 * Two limits hold it. It is never coarser than `tolRel` of the span of the range, because that
 * fraction is all a root of the size of the range needs. It is never finer than `tolRel` of the
 * smallest magnitude in the range (Unknown.least). A range that reaches zero has no such
 * magnitude, so its tolerance is `tolRel` of its span wherever the root lies. That range is
 * usually a node voltage, which a microvolt resolves, and the engine treats two biases within a
 * nanovolt as one (HULL_SNAP_V).
 */
function tolAt(u: Unknown, x: number, tolRel: number): number {
  return tolRel * Math.min(u.span, Math.max(Math.abs(x), u.least));
}

/** How far a relation may read from zero through its own rounding alone: a few units in the last
 *  place of its larger side. A param that is a small term beside a much larger one, such as a
 *  5 fA share of a 2 mA sum, can move less than that across its own tolerance. Its slope then
 *  reads zero, and without this allowance a crossing one unit wide would read as a step. */
const ROUNDING_ULPS = 4;
const roundingOf = (lhs: number | undefined, rhs: number | undefined): number =>
  ROUNDING_ULPS * Number.EPSILON * Math.max(Math.abs(lhs ?? 0), Math.abs(rhs ?? 0));

/** The band a relation must read within at `p` for the param there to be within its tolerance
 *  `tol` of the root: the slope times that tolerance, widened by the relation's rounding. */
const bandAt = (p: Probe, slope: number, tol: number): number =>
  slope * tol + roundingOf(p.lhs, p.rhs);

/** A wire's name as a message quotes it. */
const wireName = (w: string): string => `node ${w}`;

/** The sheet at a block path below `doc`, by block name. */
function docAtPath(doc: LinedSheet, path: readonly string[]): LinedSheet | undefined {
  let d: LinedSheet | undefined = doc;
  for (const name of path) d = d?.blocks.find((b) => b.name === name)?.doc;
  return d;
}

/** A wire-level param's reading of the wiring: its range between the wires around it, or why none
 *  was read. */
type WiringRead =
  { range: [number, number]; below: string; above: string } | { why: string; wires: string[] };

/**
 * The wiring range of each of `names` that is the level of a wire (solvedWiring), read from the
 * wires around it: a neighbour held or fixed by the params' values (rules 1 and 2), or the outer
 * end of a solved neighbour's current reach, starting at `reach` and widened round by round as each
 * neighbour's own range is read (rule 3). Undefined for a name that is no wire's level.
 */
function readWiringRanges(
  wiring: SolvedWiring | undefined,
  names: readonly string[],
  reach0: ReadonlyMap<string, [number, number]>,
  valueOf: (atom: string) => number | undefined,
  idealBias: ReadonlyMap<string, number>,
  unitOf: (name: string) => string | undefined,
  /** Read each param's range once, from the others' ranges as given, with no widening rounds. */
  once = false,
): Map<string, WiringRead | undefined> {
  /** A wire's level here by rules 1 and 2, or undefined. */
  const fixed = (w: string): number | undefined => {
    for (const f of wiring?.forms.get(w) ?? []) {
      const v = linearValue(f, valueOf);
      if (v !== undefined) return v;
    }
    return idealBias.get(w);
  };
  /** One param's wiring range, from the outer ends of the others' current ranges (rule 3). */
  const read = (
    name: string,
    reach: ReadonlyMap<string, [number, number]>,
  ): WiringRead | undefined => {
    const sw = wiring?.wires.get(name);
    if (!sw) return undefined;
    const bound = (side: 'below' | 'above'): { v: number; wire: string } | { why: string } => {
      const ns = sw[side];
      if (!ns.length) return { why: `no device's channel joins it to a node ${side} it` };
      let best: { v: number; wire: string } | undefined;
      for (const n of ns) {
        let v = fixed(n.wire);
        if (v === undefined)
          for (const [q, other] of wiring?.wires ?? [])
            if (q !== name && other.wires.includes(n.wire)) {
              const r = reach.get(q);
              if (r) v = side === 'below' ? r[0] : r[1];
            }
        if (v !== undefined && (!best || (side === 'below' ? v > best.v : v < best.v)))
          best = { v, wire: n.wire };
      }
      if (best) return best;
      const many = ns.length > 1;
      const list = ns.map((n) => `${n.wire} (through ${deviceName(n.device)})`);
      const named = `${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ` : ''}${list[list.length - 1]}`;
      return {
        why:
          `the ${many ? 'nodes' : 'node'} ${side} it, ${named}, ` +
          `${many ? 'are set by devices and move' : 'is set by a device and moves'} with the ` +
          `operating point, so the walk places ${many ? 'them' : 'it'} only once the design is ` +
          `solved`,
      };
    };
    const lo = bound('below');
    const hi = bound('above');
    if ('why' in lo || 'why' in hi)
      return {
        why: [lo, hi].flatMap((b) => ('why' in b ? [b.why] : [])).join('; '),
        wires: sw.wires,
      };
    if (!(lo.v < hi.v))
      return {
        why:
          `${wireName(lo.wire)}, below it, is placed at ${quantityText(lo.v, unitOf(name))}, not ` +
          `below ${wireName(hi.wire)}, above it, at ${quantityText(hi.v, unitOf(name))}`,
        wires: sw.wires,
      };
    return { range: [lo.v, hi.v], below: lo.wire, above: hi.wire };
  };

  if (once) return new Map(names.map((n) => [n, read(n, reach0)]));
  // The rounds (rule 3): each param's reach is its author's range, widened to its wiring range.
  const reach = new Map(reach0);
  let reads = new Map<string, WiringRead | undefined>();
  let widened = true;
  // Each round carries a range end at least one solved neighbour further, so 2n + 2 rounds cover
  // every chain; the cap is a backstop, and a reading it cut short is not used (below).
  for (let round = 0; widened && round <= 2 * names.length + 2; round++) {
    reads = new Map(names.map((n) => [n, read(n, reach)]));
    widened = false;
    for (const n of names) {
      const r = reads.get(n);
      if (!r || !('range' in r)) continue;
      const at = reach.get(n);
      const next: [number, number] = at
        ? [Math.min(at[0], r.range[0]), Math.max(at[1], r.range[1])]
        : r.range;
      if (!at || next[0] !== at[0] || next[1] !== at[1]) {
        reach.set(n, next);
        widened = true;
      }
    }
  }
  // A reading still widening when the rounds stopped could bound a wire by a neighbour's range
  // before it widened: none of it is used.
  if (widened)
    for (const n of names)
      if (reads.get(n))
        reads.set(n, {
          why: 'the ranges of the solved nodes around it did not stop widening, so none is read',
          wires: (wiring?.wires.get(n) as SolvedWire).wires,
        });
  return reads;
}

/** Each wire a `hold` keeps at a value in a corner check, and that value (rule 2). */
function idealBiasesOf(doc: LinedSheet, wiring: SolvedWiring | undefined): Map<string, number> {
  const idealBias = new Map<string, number>();
  for (const [w, h] of wiring?.imposed ?? []) {
    const p = docAtPath(doc, h.path)?.params.find(
      (q) =>
        constrained(q) &&
        q.designConstraint.held === true &&
        spelled(q.designConstraint.lhs) === spelled(h.expr),
    );
    const v = p && constrained(p) ? Number(p.designConstraint.rhs) : NaN;
    if (Number.isFinite(v)) idealBias.set(w, v);
  }
  return idealBias;
}

/** The table each block chain below the top is sized on: the top's, or the one the last block on the
 *  way down that names a device resolves to. */
const tablesBelow =
  ({ table, resolveDevice }: Asked) =>
  (chain: readonly Member[]): DeviceTable | undefined => {
    let t = table;
    for (const b of chain) if (b.device !== undefined) t = resolveDevice?.(b.device);
    return t;
  };

/**
 * The range of every solved or held param in the tree that states none and may go without one
 * (openRanges), read once at the top of the tree, where the whole netlist is: a param that is a
 * node's voltage is searched in its physical range, between the wires its devices' channels join
 * its wire to (see readWiringRanges), wherever in the tree it is declared; a param that is a
 * device's length, over the lengths the tables it is read on hold. Each is given by its path. One
 * whose range cannot be read says why, and its solve is refused with that reason (constraintIssue).
 */
function rangesOfTree(asked: Asked): ReadonlyMap<string, FoundRange> {
  const { doc } = asked;
  const found = new Map<string, FoundRange>();
  const written = writtenOf(doc);
  const params = paramsOfTree(written);
  const open = openRanges(written, params);
  if (!open) return found;
  const solved: string[] = [];
  const reach = new Map<string, [number, number]>();
  const values = new Map<string, number>();
  const units = new Map<string, string | undefined>();
  for (const { p, atom } of params) {
    units.set(atom, p.unit);
    if (engineSolved(p) || holds(p)) {
      solved.push(atom);
      if (ranged(p)) reach.set(atom, [p.min, p.max]);
    } else values.set(atom, p.value);
  }
  const tableAt = tablesBelow(asked);
  const wiring = solvedWiring(doc, tableAt, solved);
  const isSolved = new Set(solved);
  const reads = readWiringRanges(
    wiring,
    solved,
    reach,
    (a) => (isSolved.has(a) ? undefined : values.get(a)),
    idealBiasesOf(doc, wiring),
    (a) => units.get(a),
  );
  /** The range read for one param, by its name in the walk. */
  const read = (atom: string, lengths: Member[][] | undefined): FoundRange => {
    const r = reads.get(atom);
    const sw = wiring?.wires.get(atom);
    if (r && 'range' in r && sw)
      return {
        range: r.range,
        from: 'wiring',
        wires: sw.wires,
        wiring: { range: r.range, below: r.below, above: r.above },
        note:
          `it states no range, and is searched in the range ` +
          `${sw.wires.map(wireName).join(' and ')} can take, ${rangeText(...r.range, units.get(atom))} ` +
          `between ${wireName(r.below)} below and ${wireName(r.above)} above`,
      };
    if (r && 'why' in r) return { why: r.why, ...(sw ? { wires: sw.wires } : {}) };
    if (!lengths)
      return { why: "it is not the voltage of any node, and it sets no device's length" };
    const axes = lengths.map((c) => tableAt(c)?.grid.axes.find((a) => a.name === 'l')?.values);
    if (axes.some((v) => !v || v.length < 2))
      return {
        why: 'a table it is read on holds one length or none, so it gives no range of lengths',
      };
    const ends = axes as ArrayLike<number>[];
    const lo = Math.max(...ends.map((v) => v[0]));
    const hi = Math.min(...ends.map((v) => v[v.length - 1]));
    if (!(lo < hi)) return { why: 'the tables it is read on hold no length in common' };
    return {
      range: [lo, hi],
      from: 'table',
      note:
        `it states no range, and is searched over the lengths its table holds, ` +
        `${rangeText(lo, hi, units.get(atom))}: from the shortest, the process's own minimum, to ` +
        `the longest the table reaches`,
    };
  };
  const add = (o: OpenRanges, path: string): void => {
    for (const [name, q] of o.params) found.set(`${path}${name}`, read(q.atom, q.lengths));
    for (const [name, below] of o.blocks) add(below, `${path}${name}${PATH_SEP}`);
  };
  add(open, '');
  return found;
}

/** Where the searches of the top sheet's own params start (startInWiring). */
interface Start {
  /** The params held at the simplified circuit's values, with those values. */
  readonly held: Readonly<Record<string, number>>;
  /** Those that its wiring does not allow at their values. */
  readonly refused: readonly StartRefusal[];
  /** The devices that do not size where the searches would start. */
  readonly unsized?: { device: string; outside?: OutsideTable }[];
}

/**
 * The simplified circuit's values the full circuit's params may be held at (Run.start): each
 * one that lies inside the range the full circuit's wiring allows its wire, read with every other
 * param held at its own simplified value; and, for each that does not, where it lies and which
 * wire bounds it (StartRefusal), kept for the report. The simplified circuit does not read a drain,
 * so its values can order two wires the full circuit cannot. Only the top sheet's own params are
 * held so. One that its relation gives is calculated, and only bounds its neighbours here.
 */
function startInWiring(
  { run, calc, unknowns: all }: Pick<SolveContext, 'run' | 'calc' | 'unknowns'>,
  { unknowns, calculated }: OpenSheet,
  start: Readonly<Record<string, number>>,
): Start {
  const { doc } = run.asked;
  const own = [...unknowns, ...calculated];
  const names = own.map((u) => u.p.name);
  const solved = new Set(names);
  const searched = new Set(unknowns.map((u) => u.p.name));
  const wiring = solvedWiring(doc, tablesBelow(run.asked), names);
  const values = new Map(doc.params.map((p) => [p.name, p.value]));
  const byName = new Map(own.map((u) => [u.p.name, u]));
  // Read again until nothing more is refused: a param sent to the middle of its range bounds its
  // neighbours there, not at its simplified value.
  const held: Record<string, number> = {};
  const refused: StartRefusal[] = [];
  for (const n of names) if (start[n] !== undefined) held[n] = start[n];
  for (let round = 0; round <= unknowns.length; round++) {
    const reads = readWiringRanges(
      wiring,
      names,
      new Map(
        own.map((u): [string, [number, number]] => {
          const v = held[u.p.name];
          if (v !== undefined) return [u.p.name, [v, v]];
          if (start[u.p.name] !== undefined) {
            const mid = middleOf(u);
            return [u.p.name, [mid, mid]];
          }
          return [u.p.name, u.range.author ?? u.range.range];
        }),
      ),
      (atom) => (solved.has(atom) ? undefined : values.get(atom)),
      idealBiasesOf(doc, wiring),
      (n) => (byName.get(n) as Unknown).p.unit,
      true,
    );
    const now: StartRefusal[] = [];
    for (const u of unknowns) {
      const v = held[u.p.name];
      if (v === undefined) continue;
      const r = reads.get(u.p.name);
      const own = u.range.wiring;
      const bound =
        r && 'range' in r
          ? v < r.range[0]
            ? { side: 'below' as const, wire: r.below, at: r.range[0] }
            : v > r.range[1]
              ? { side: 'above' as const, wire: r.above, at: r.range[1] }
              : undefined
          : own && v < own.range[0]
            ? { side: 'below' as const, wire: own.below, at: own.range[0] }
            : own && v > own.range[1]
              ? { side: 'above' as const, wire: own.above, at: own.range[1] }
              : undefined;
      if (bound)
        now.push({
          name: u.p.name,
          value: v,
          ...(u.p.unit !== undefined ? { unit: u.p.unit } : {}),
          ...bound,
        });
    }
    // A wire out of order with a neighbour that is another param's wire puts both out of order:
    // that param is not held at its value either.
    for (const f of [...now]) {
      const other = [...(wiring?.wires ?? [])].find(
        ([q, w]) =>
          q !== f.name && searched.has(q) && w.wires.includes(f.wire) && held[q] !== undefined,
      );
      if (!other || now.some((g) => g.name === other[0])) continue;
      const q = byName.get(other[0]) as Unknown;
      now.push({
        name: q.p.name,
        value: held[q.p.name],
        ...(q.p.unit !== undefined ? { unit: q.p.unit } : {}),
        side: f.side === 'below' ? 'above' : 'below',
        wire: wiring?.wires.get(f.name)?.wires[0] ?? f.name,
        at: f.value,
      });
    }
    if (!now.length) break;
    for (const f of now) delete held[f.name];
    refused.push(...now);
  }
  // The full circuit evaluated once where its searches would start: a device it cannot size
  // there sends every member to the middle of its range, so a search fails for a reason of the
  // circuit and not of where it started.
  const kept = Object.fromEntries(Object.entries(held).filter(([n]) => searched.has(n)));
  const unsized = Object.keys(kept).length
    ? unsizedIn(
        calc.run(
          Object.fromEntries([...all.values()].map((u) => [u.id, kept[u.id] ?? middleOf(u)])),
        ),
      )
    : [];
  return unsized.length ? { held: {}, refused, unsized } : { held: kept, refused };
}

/** Where a search with nothing to start from starts: the middle of its range. */
const middleOf = (u: Unknown): number => (u.lo + u.hi) / 2;

/**
 * The range each solved param of the top sheet may be searched in, and where it came from (see
 * SolveRange). A block's solved params keep their author's range. Sets each record, and returns the
 * params whose author's range lies wholly outside the wiring's, with the message that says so.
 *
 * The wiring's range of a param that is the level of a wire (solvedWiring) runs from the highest
 * of the wires below that wire to the lowest of those above it. Every bound is one the wire cannot
 * cross wherever the design is asked about, so each neighbour is placed only by what holds it
 * there:
 *  1. a level the wiring states through params the node does not solve — gnd, an imposed wire, a wire
 *     one relation from those whose relation reads only such params: its value at this point;
 *  2. a gate held at a hold's value in a corner check (`"vbn": "V_a + casc_n__vgs"`, the
 *     hold's design constraint `held`): that value, which the run holds it at;
 *  3. a wire whose level is another param the node solves: the outer end of where that param can
 *     land — its own range, the wiring's included where it has one (read below);
 *  4. otherwise it cannot be placed: its level is set by a device, and moves with the operating
 *     point — the walk reads it only once the design is solved.
 * A side is bounded by the wires on it that can be placed; a side with none leaves no range to
 * read, and so does a wire placed below another placed above it.
 *
 * Rule 3 reads a range this function is still deriving, so the ranges are read together: every
 * param starts at its author's range, each round derives every wiring range from the current ones
 * and widens each param's to cover its wiring range, and the rounds stop when nothing widens. Each
 * end is one of finitely many numbers (a stated level, an ideal bias's value, an author's end), and
 * the ranges only widen, so the rounds end.
 */
function searchRanges(
  asked: Asked,
  unknowns: readonly Unknown[],
): { u: Unknown; message: string }[] {
  const { doc } = asked;
  const solved = new Set(unknowns.map((u) => u.p.name));
  const wiring = solvedWiring(doc, tablesBelow(asked), [...solved]);
  const values = new Map(doc.params.map((p) => [p.name, p.value]));
  const valueOf = (atom: string): number | undefined =>
    solved.has(atom) ? undefined : values.get(atom);
  const byName = new Map(unknowns.map((u) => [u.p.name, u]));
  // A param that states no range already has the one read for it (see rangesOfTree): it only
  // bounds its neighbours here, at that range.
  const reads = readWiringRanges(
    wiring,
    unknowns.map((u) => u.p.name),
    new Map(unknowns.map((u) => [u.p.name, u.range.author ?? u.range.range])),
    valueOf,
    idealBiasesOf(doc, wiring),
    (n) => (byName.get(n) as Unknown).p.unit,
  );

  const outside: { u: Unknown; message: string }[] = [];
  for (const u of unknowns) {
    const author = u.range.author;
    if (!author) continue;
    const span = (lo: number, hi: number): string => spanOf(u, lo, hi);
    const r = reads.get(u.p.name);
    if (!r) {
      const why = wiring ? 'it is not the voltage of any node' : 'the sheet names no wiring';
      u.range = {
        ...u.range,
        why,
        note: `${u.what} is searched in the author's range ${span(author[0], author[1])}: ${why}`,
      };
      continue;
    }
    const sw = wiring?.wires.get(u.p.name) as SolvedWire;
    const on = sw.wires.map(wireName).join(' and ');
    if (!('range' in r)) {
      u.range = {
        ...u.range,
        wires: sw.wires,
        why: r.why,
        note:
          `${u.what} is searched in the author's range ${span(author[0], author[1])}: no range ` +
          `is read from the wiring for ${on} — ${r.why}`,
      };
      continue;
    }
    const [wlo, whi] = r.range;
    const wiringRange: SolveRange['wiring'] = { range: [wlo, whi], below: r.below, above: r.above };
    const between = `between ${wireName(r.below)} below and ${wireName(r.above)} above`;
    if (author[1] < wlo || author[0] > whi) {
      const message =
        `${u.what}: its range ${span(author[0], author[1])} lies outside the range ` +
        `${on} can take, ${span(wlo, whi)} ${between} — the circuit cannot put the node at any ` +
        `voltage that range allows. Move min/max inside the wiring's range`;
      outside.push({ u, message });
      // Not searched: the error says why, and the record carries the same words.
      u.range = { ...u.range, wires: sw.wires, wiring: wiringRange, note: message };
      continue;
    }
    // The author's range is searched first as written, then the wiring's (see searchStaged).
    u.range = {
      param: u.p.name,
      range: [wlo, whi],
      from: 'wiring',
      author,
      wires: sw.wires,
      wiring: wiringRange,
      note:
        `${u.what} is searched in the author's range ${span(author[0], author[1])}, then — where ` +
        `that holds no root the circuit allows — in the range ${on} can take, ` +
        `${span(wlo, whi)} ${between}`,
    };
  }
  return outside;
}

/** What one search read at the two ends of its stretch (SolveContext.searchedEnds). */
interface SearchedEnds {
  u: Unknown;
  lo: Probe;
  hi: Probe;
  endsRead: boolean;
  alone: boolean;
}

/** One level of the circuit as the two ends of a search read it (see ProofLevel). */
function proofLevel(
  { levels }: Circuit,
  lo: Pass,
  hi: Pass,
  path: string,
  others: readonly Pass[],
): ProofLevel | undefined {
  const level = levels.get(path);
  if (!level) return undefined;
  const [a, b, ...more] = [lo, hi, ...others].map((pass) => ({
    values: valuesAt(pass, path),
    sizing: pass.sized.get(path)?.report,
  }));
  return {
    values: [a.values, b.values],
    sizing: [a.sizing, b.sizing],
    ...(more.length ? { more } : {}),
    ...(level.table ? { table: level.table } : {}),
    ...(level.line ? { line: level.line } : {}),
  };
}

/** The direction of `u`'s relation across the stretch its last search read (see walkRelation), and
 *  the params of the node it reads that were found before it. */
const walkedRelation = (
  ctx: SolveContext,
  rec: SearchedEnds,
): ReturnType<typeof relationDirection> => walkBetween(ctx, rec.u, rec.u, rec.lo.pass, rec.hi.pass);

/** The direction of `of`'s relation as `by` rises from the evaluation `lo` to the evaluation `hi`
 *  (see walkRelation), with `moving` saying how other solved params of the node move meanwhile, and
 *  the params of the node it reads that are held. `more` are other evaluations inside the stretch,
 *  where a value the walk takes for a constant must read the same as at its ends. */
function walkBetween(
  ctx: SolveContext,
  of: Unknown,
  by: Unknown,
  lo: Pass,
  hi: Pass,
  moving?: ReadonlyMap<string, Shown>,
  more: readonly Pass[] = [],
): ReturnType<typeof relationDirection> {
  const { circuit } = ctx.run;
  return relationDirection({
    relations: circuit.graph.relations,
    unknowns: circuit.graph.unknowns,
    relation: `c:${of.id}`,
    unknown: `p:${by.id}`,
    level: (path) => proofLevel(circuit, lo, hi, path, more),
    ...(moving ? { moving } : {}),
  });
}

/**
 * Whether a search that found no crossing, both ends read, proves there is no solution: its
 * relation's direction (proof.ts) where the conditions before it hold, or the first that does not.
 * In order: not a hold; the stretch the whole range the wiring allows; the unknown searched alone;
 * the relation shown to move one way, every device it reads inside its table; and every param of
 * the node it reads that was found before it shown to have only one root, by the same test over its
 * own search. The verdict is noSolutionCause's.
 */
function proofOf(
  ctx: SolveContext,
  u: Unknown,
  also: readonly Unknown[],
  stage: SearchData['stage'],
): ProofDirection {
  if (u.fromHold) return { shown: false, reason: { kind: 'hold' } };
  // What a block's relation reads of its parent can be another value the solve finds: nothing here
  // shows that those have one root, so nothing is proved below the top.
  if (u.path !== '') return { shown: false, reason: { kind: 'block' } };
  if (stage !== 'physical' || u.range.from !== 'wiring')
    return { shown: false, reason: { kind: 'range' } };
  if (also.length)
    return {
      shown: false,
      reason: { kind: 'group', members: [u.p.name, ...also.map((o) => o.p.name)] },
    };
  const rec = ctx.searchedEnds?.get(u.p.name);
  if (!rec) return { shown: false, reason: { kind: 'no-record' } };
  const { direction, earlier } = walkedRelation(ctx, rec);
  if (!direction.shown) return direction;
  const blocked = earlier.find((name) => !oneRoot(ctx, name, new Set([u.p.name])));
  if (blocked !== undefined) return { shown: false, reason: { kind: 'earlier', name: blocked } };
  const across = acrossBrackets(ctx, u, rec, direction, earlier);
  if (!across.shown) return across;
  // A sheet that declares a simplification is also solved on its simplified circuit: a proof made
  // here, on the full circuit, says which circuit it is about.
  return besideSimplified(ctx.run) ? { ...across, fullCircuit: true } : across;
}

/** Whether a run is of the full circuit of a sheet that is solved on its simplified circuit too. */
const besideSimplified = ({ asked }: Run): boolean =>
  !asked.circuit && declaresSimplification(asked.doc);

/** A proof that fails on a param it reads where another search landed (the `landed` reason). */
const notLanded = (
  name: string,
  why: Extract<ProofReason, { kind: 'landed' }>['why'],
  walk?: ProofReason,
): ProofDirection => ({
  shown: false,
  reason: { kind: 'landed', name, why, ...(walk ? { walk } : {}) },
});

/** The most params read where they landed whose brackets a proof reads the corners of: each one
 *  more doubles the diagonals it may try. */
const LANDED_MAX = 3;

/**
 * The params of the node that a proof reads where a search of each alone landed, each with the
 * bracket its search closed on, or why one cannot be read across its bracket. A param whose root
 * the search hit exactly is left out, because it is the root. A param whose own relation reads
 * other params found before it is refused: their tolerance moves its root by an amount that its
 * bracket does not cover.
 */
function landedBrackets(
  ctx: SolveContext,
  names: readonly string[],
): { name: string; at: Bracket }[] | ProofDirection {
  const out: { name: string; at: Bracket }[] = [];
  for (const name of names) {
    const rec = ctx.searchedEnds?.get(name);
    if (!ctx.brackets?.has(name) || !rec || walkedRelation(ctx, rec).earlier.length)
      return notLanded(name, 'chain');
    const at = ctx.brackets.get(name);
    if (!at) return notLanded(name, 'end');
    if (at[0] !== at[1]) out.push({ name, at });
  }
  return out;
}

/** The circuit calculated at `at` for a proof, or why it gives nothing to read: the budget ran out,
 *  or a device is read beyond its table or refused. */
function proofRead(ctx: SolveContext, at: Record<string, number>): Pass | 'budget' | 'corner' {
  if (ctx.budget.left <= 0) return 'budget';
  const pass = evaluate(ctx, at);
  return offTable(pass) ? 'corner' : pass;
}

/**
 * The proof of a single search, `direction`, made sound over the brackets of the params it reads
 * where they landed (`earlier`). The search read its relation with each such param where its
 * search landed, which is off its exact root by up to that search's tolerance. The relation's
 * sensitivity to the param multiplies that error, so near an end of the range the sign the search
 * read may not be the sign at the exact root.
 *
 * The box is the searched range by the bracket of each param, and each bracket holds its exact
 * root. The engine reads two opposite corners of the box and walks the relation along that
 * diagonal, with each param rising or falling as the unknown rises. The proof rests on one
 * condition, which is that the relation is monotonic in each param across its bracket. A walk that
 * shows one way along the diagonal shows the relation monotonic over the whole box. Its least and
 * greatest values are then at those two corners. The same sign there as at the ends of the search
 * proves no root at any value the brackets allow. Where no walk shows one way, the result is
 * undetermined. Each choice of the params' directions is one diagonal. The engine tries each until
 * a walk shows one way, at most 2^LANDED_MAX of them, with four evaluations each.
 */
function acrossBrackets(
  ctx: SolveContext,
  u: Unknown,
  rec: SearchedEnds,
  direction: Extract<ProofDirection, { shown: true }>,
  earlier: readonly string[],
): ProofDirection {
  const members = landedBrackets(ctx, earlier);
  if (!Array.isArray(members)) return members;
  if (!members.length) return direction;
  const first = members[0].name;
  if (members.length > LANDED_MAX) return notLanded(first, 'many');
  const sign = Math.sign(rec.lo.g as number);
  let why: ProofReason | undefined;
  for (let k = 0; k < 1 << members.length; k++) {
    const up = members.map((_, i) => ((k >> i) & 1) === 0);
    // A param that rises with the unknown is at the low end of its bracket at the low corner. The
    // two corners off that diagonal put every param at its other end. The walk reads them too, so
    // a value that it takes for a constant must read the same at all four corners.
    const corner = (high: boolean, flip = false): Pass | 'budget' | 'corner' => {
      const at: Record<string, number> = { ...ctx.at, [u.p.name]: high ? rec.hi.x : rec.lo.x };
      members.forEach((m, i) => (at[m.name] = m.at[(up[i] === high) !== flip ? 1 : 0]));
      return proofRead(ctx, at);
    };
    const read: Pass[] = [];
    for (const [high, flip] of [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ]) {
      const r = corner(high, flip);
      if (typeof r === 'string') return notLanded(first, r);
      read.push(r);
    }
    const [a, b] = read;
    const moving = new Map(
      members.map((m, i) => [`p:${m.name}`, shownWay(up[i] ? 'rising' : 'falling', true)]),
    );
    const walk = walkBetween(ctx, u, u, a, b, moving, [...read.slice(2), rec.lo.pass, rec.hi.pass]);
    if (!walk.direction.shown) {
      why ??= walk.direction.reason;
      continue;
    }
    const ga = relationAt(a, u);
    const gb = relationAt(b, u);
    // A corner where the relation gives no number shows no sign change.
    if (ga === undefined || gb === undefined)
      return notLanded(first, ctx.budget.left <= 0 ? 'budget' : 'corner');
    if (Math.sign(ga) !== sign || Math.sign(gb) !== sign) return notLanded(first, 'tolerance');
    return { ...direction, checks: [...direction.checks, ...walk.direction.checks] };
  }
  return notLanded(first, 'walk', why);
}

/** Whether a param of the node, found before the search that reads it, is shown to have only one
 *  root: its own search covered the whole range its wiring allows, read both ends, was alone, and
 *  its relation moves strictly one way there, every param it reads in turn shown the same. */
function oneRoot(ctx: SolveContext, name: string, seen: Set<string>): boolean {
  if (seen.has(name)) return false;
  const rec = ctx.searchedEnds?.get(name);
  if (!rec || !rec.endsRead || !rec.alone || rec.u.fromHold || rec.u.range.from !== 'wiring')
    return false;
  if (stageOf({ ...rec.u, lo: rec.lo.x, hi: rec.hi.x }) !== 'physical') return false;
  const { direction, earlier } = walkedRelation(ctx, rec);
  if (!direction.shown || !direction.strict) return false;
  const next = new Set([...seen, name]);
  return earlier.every((e) => oneRoot(ctx, e, next));
}

/**
 * Whether the outer search of a pair (see nestedPair), with no crossing and both ends read, proves
 * that the pair has no solution. It holds where the outer relation, with the inner member solved at
 * each value of the outer one, is shown to move one way. The engine shows that from the four corners
 * of the two physical ranges, outer by inner, with the direction walk of proof.ts:
 *  - the outer relation is monotonic in both members, rising along one diagonal of the corners;
 *  - the inner relation is monotonic in both members, rising along the other diagonal;
 *  - the inner relation is strictly monotonic in the inner member at the outer end where the outer
 *    relation is nearest zero, so the inner root found there is the only one.
 * Under these, a point where both relations read zero would make the inner relation flat at that
 * end, which the third condition rules out. Every other condition is proofOf's.
 */
function nestedProofOf(
  ctx: SolveContext,
  u: Unknown,
  inner: Unknown,
  stage: SearchData['stage'],
): ProofDirection {
  const not = (
    step: 'range' | 'outside' | 'corner' | 'budget' | 'across' | 'edge',
    why?: ProofReason,
  ): ProofDirection => ({
    shown: false,
    reason: { kind: 'nested', inner: inner.p.name, step, ...(why ? { why } : {}) },
  });
  if (u.fromHold || inner.fromHold) return { shown: false, reason: { kind: 'hold' } };
  if (u.path !== '' || inner.path !== '') return { shown: false, reason: { kind: 'block' } };
  if (stage !== 'physical' || u.range.from !== 'wiring')
    return { shown: false, reason: { kind: 'range' } };
  const rec = ctx.searchedEnds?.get(u.p.name);
  if (!rec) return { shown: false, reason: { kind: 'no-record' } };
  const w = inner.range.wiring?.range;
  const roots = [rec.lo.inner, rec.hi.inner].map((i) => (i && 'x' in i ? i.x : NaN));
  if (inner.range.from !== 'wiring' || !w) return not('range');
  if (!roots.every((y) => y >= w[0] && y <= w[1])) return not('outside');
  const [olo, ohi] = [rec.lo.x, rec.hi.x];
  const [ilo, ihi] = w;
  // The four corners, each one evaluation with both members typed in; one that does not read the
  // design (a device beyond its table, or refused) leaves the box unread.
  const corner = (xo: number, xi: number): Pass | undefined => {
    const r = proofRead(ctx, { ...ctx.at, [u.p.name]: xo, [inner.p.name]: xi });
    return typeof r === 'string' ? undefined : r;
  };
  const c00 = corner(olo, ilo);
  const c01 = c00 && corner(olo, ihi);
  const c10 = c01 && corner(ohi, ilo);
  const c11 = c10 && corner(ohi, ihi);
  if (!c00 || !c01 || !c10 || !c11) return not(ctx.budget.left <= 0 ? 'budget' : 'corner');
  // A walk along a diagonal, where both members move, also reads the other two corners: a value it
  // takes for a constant must read the same at all four.
  const walk = (
    of: Unknown,
    by: Unknown,
    a: Pass,
    b: Pass,
    innerWay?: 'rising' | 'falling',
  ): ReturnType<typeof relationDirection> =>
    walkBetween(
      ctx,
      of,
      by,
      a,
      b,
      innerWay ? new Map([[`p:${inner.p.name}`, shownWay(innerWay, true)]]) : undefined,
      innerWay ? [c00, c01, c10, c11].filter((c) => c !== a && c !== b) : [],
    );
  const g = rec.lo.g as number;
  const pair = new Set([u.p.name, inner.p.name]);
  /** The proof with the outer relation walked along the diagonal where the inner member moves
   *  `way` as the outer one rises, or why it fails. */
  const along = (way: 'rising' | 'falling'): ProofDirection => {
    const up = way === 'rising';
    const outer = walk(u, u, up ? c00 : c01, up ? c11 : c10, way);
    if (!outer.direction.shown) return outer.direction;
    const across = walk(inner, u, up ? c01 : c00, up ? c10 : c11, up ? 'falling' : 'rising');
    if (!across.direction.shown) return not('across', across.direction.reason);
    // The end where the outer relation is nearest zero: the low end where it moves away from zero
    // as the outer member rises, the high end where it moves toward zero.
    const low = g > 0 === (outer.direction.way === 'rising');
    const edge = walk(inner, inner, low ? c00 : c10, low ? c01 : c11);
    if (!edge.direction.shown) return not('edge', edge.direction.reason);
    if (!edge.direction.strict) return not('edge');
    const earlier = [...outer.earlier, ...across.earlier, ...edge.earlier].filter(
      (n) => !pair.has(n),
    );
    const blocked = earlier.find((n) => !oneRoot(ctx, n, new Set(pair)));
    if (blocked !== undefined) return { shown: false, reason: { kind: 'earlier', name: blocked } };
    // A param outside the pair that a search landed on is read where it landed by every corner;
    // the proof does not read the corners again across its bracket.
    const held = landedBrackets(ctx, earlier);
    if (!Array.isArray(held)) return held;
    if (held.length) return notLanded(held[0].name, 'pair');
    return {
      ...outer.direction,
      checks: [...outer.direction.checks, ...across.direction.checks, ...edge.direction.checks],
      nested: { inner: inner.p.name },
      ...(besideSimplified(ctx.run) ? { fullCircuit: true as const } : {}),
    };
  };
  // The diagonal the inner member moved along between the two ends first; its reason is the one
  // reported where neither diagonal gives a proof.
  const first = roots[1] >= roots[0] ? 'rising' : 'falling';
  const tried = along(first);
  const proof = tried.shown ? tried : along(first === 'rising' ? 'falling' : 'rising');
  if (!proof.shown) return tried;
  // The outer search read its relation at each end where the inner search landed, off the inner
  // root by up to that search's tolerance. The condition this check rests on is that the outer
  // relation is monotonic in the inner member across the bracket. The outer diagonal walk shows it
  // monotonic over the whole box, and the bracket must lie inside the box. So at the inner root the
  // relation lies between its values at the two ends of the bracket. It must read the same sign at
  // both, at both ends of the outer range.
  for (const end of [rec.lo, rec.hi]) {
    const at = end.inner && 'bracket' in end.inner ? end.inner.bracket : undefined;
    if (!at) return notLanded(inner.p.name, 'end');
    if (at[0] < ilo || at[1] > ihi) return not('outside');
    for (const y of at[0] === at[1] ? [] : at) {
      const r = proofRead(ctx, { ...ctx.at, [u.p.name]: end.x, [inner.p.name]: y });
      if (typeof r === 'string') return notLanded(inner.p.name, r);
      const gy = relationAt(r, u);
      if (gy === undefined)
        return notLanded(inner.p.name, ctx.budget.left <= 0 ? 'budget' : 'corner');
      if (Math.sign(gy) !== Math.sign(g)) return notLanded(inner.p.name, 'tolerance');
    }
  }
  return proof;
}

/**
 * Search one unknown in stages (see searchRanges): the author's range as written — so wherever it
 * holds a root the wiring's range holds too, the answer is the one the author's range alone gives,
 * to the last digit — and then, when that stage finds no root, or one outside where the circuit can
 * put the wire, the whole wiring range. A root found there outside the author's range is used: the
 * author's range picks which root is meant where there are several, and bounds nothing (the region
 * and saturation checks say what the design requires). A budget that ran out is the search's answer
 * at once; nothing a second stage does can give it back.
 */
function searchStaged(ctx: SolveContext, u: Unknown, how: How): Found {
  const over = (lo: number, hi: number): Found => search(ctx, { ...u, lo, hi }, how);
  const first = over(u.lo, u.hi);
  if (u.range.from !== 'wiring' || !u.range.author) return first;
  const [wlo, whi] = u.range.range;
  if (first.ok ? first.x >= wlo && first.x <= whi : outOfBudget(first.failure)) return first;
  return over(wlo, whi);
}

/** What the solve reads of one sheet before it searches anything, with each solved param as a search
 *  reads it. */
interface OpenSheet extends Solving {
  unknowns: readonly Unknown[];
  outside: readonly Unknown[];
  calculated: readonly Unknown[];
}

/** The solve of a circuit as it goes: where each solved param of the tree stands, by its path (see
 *  Standing). Each trial calculates the circuit with these values. */
interface SolveContext extends Standing {
  readonly run: Run;
  readonly sheets: ReadonlyMap<string, OpenSheet>;
  calc: Calculation;
  /** The last calculation, which the next one starts from. Shared by the copies of one solve. */
  readonly last: { pass?: Pass };
  /** The evaluations left: one for each calculation of the circuit. */
  readonly budget: { left: number };
  /** Every param of the tree that is searched. */
  readonly unknowns: ReadonlyMap<string, Unknown>;
  readonly at: Record<string, number>;
  /** The params not found, and the failures that say why: empty until one fails. */
  readonly unfound: Map<string, Origin>;
  readonly failed: Failed[];
  readonly pairs: Map<string, PairNames>;
  /** The slope of each param's relation at its root, as its search read it: what the tolerance of
   *  that relation is taken from where it is read again (tolOf). */
  readonly slope: Record<string, number>;
  /** The most repetitions a set of the top sheet's own params took to settle (settle); 0 where it
   *  has none. */
  sweeps: number;
  /** The two ends each search read, by its param, kept so that a later search's proof can ask
   *  whether a param it reads has only one root (see proofOf). */
  readonly searchedEnds: Map<string, SearchedEnds>;
  /** The bracket each param that a search of it alone landed on was found in; undefined for one
   *  taken at an end of its range by its tolerance (see Bracket). A proof that reads the param reads
   *  its relation across that bracket. A member of a pair or a group has no entry: its bracket is
   *  about its root at the others' landed values. */
  readonly brackets: Map<string, Bracket | undefined>;
  /** The params still at the simplified circuit's value they started from (Run.start): none
   *  has landed on this circuit yet. */
  readonly seeded: Set<string>;
  /** Each answer found so far for what is found again at each trial, by the values it follows from
   *  (SearchInside.reads), so that a trial that asks the same question again takes one evaluation
   *  and no search. */
  readonly again: Map<SearchInside, Map<string, Pick<SolveContext, 'at' | 'slope' | 'pairs'>>>;
}

/** The circuit calculated once with each solved param at `at`, and those not found left without a
 *  value. */
function evaluate(ctx: SolveContext, at: Readonly<Record<string, number>> = ctx.at): Pass {
  ctx.budget.left--;
  const trial: Record<string, number> = {};
  for (const [id, x] of Object.entries(at)) if (!ctx.unfound.has(id)) trial[id] = x;
  return (ctx.last.pass = ctx.calc.run(trial, ctx.last.pass));
}

/** Whether a transistor at or below the sheet at `path` was read beyond its table, or on an axis that
 *  its table does not sweep. */
const offTable = (pass: Pass, path = ''): boolean =>
  [...pass.sized].some(
    ([at, { report }]) =>
      at.startsWith(path) && !!(report.outside?.length || report.unswept?.length),
  );

/** How one search is taken beside the other values of its set. */
interface How {
  /** The other members of the set, held at their current values: a message says where they stood. */
  readonly also: readonly Unknown[];
  /** The inner member of a pair, found at each trial of this one (see nestedPair). */
  readonly nest?: Unknown;
  /** What is found again at each trial (SearchStep.inside). */
  readonly inside?: SearchInside;
}

/** `lhs - rhs` of an unknown's relation in a calculation; undefined when either side gives no finite
 *  number. */
function relationAt(pass: Pass, u: Unknown): number | undefined {
  const { lhs, rhs } = relationSides(pass, u);
  return lhs === undefined || rhs === undefined ? undefined : lhs - rhs;
}

/** Each side of an unknown's relation in a calculation, where it gives a finite number. */
function relationSides(pass: Pass, u: Unknown): { lhs?: number; rhs?: number } {
  const sides = pass.of.order.sides.get(u.id);
  const read = (side: Reading | undefined): number | undefined => {
    const v = side && valueOf(side, pass);
    return v !== undefined && Number.isFinite(v) ? v : undefined;
  };
  return { lhs: read(sides?.lhs), rhs: read(sides?.rhs) };
}

/** A device as an item names it, from the path a finding names it by: `givens` for the sheet's
 *  own, a block's path for a block's. */
const deviceRef = (device: string): ItemRef =>
  device === OWN_DEVICE || device === ''
    ? { kind: 'device', path: [], name: OWN_DEVICE }
    : { kind: 'device', path: device.split(PATH_SEP), name: OWN_DEVICE };

/** Which field of its param an unknown's relation is. */
const fieldOf = (u: Unknown): RelationField =>
  u.fromHold ? 'hold' : u.p.solveFor !== undefined ? 'solveFor' : 'designConstraint';

/** The unit both sides of a relation are in, where its right side is a param with one. */
const sidesUnit = (doc: LinedSheet, lhs: string, rhs: string): string | undefined =>
  unitOfSides(doc, lhs, rhs) ?? providedUnit(lhs) ?? providedUnit(rhs);

/** The unit of a side that is a quantity a block provides (`in__id` → the namespace unit of `id`,
 *  A), where the sheet itself names no unit for it. */
function providedUnit(side: string): string | undefined {
  const n = side.trim();
  const at = n.lastIndexOf(PROVIDE_SEP);
  if (at <= 0) return undefined;
  const key = n.slice(at + PROVIDE_SEP.length);
  const q = [...BASE_QUANTITIES, ...DERIVED_QUANTITIES].find((x) => x.key === key);
  return q && q.unit !== '1' ? q.unit : undefined;
}

/** Which range a search's stretch is (SearchData.stage). */
function stageOf(u: Unknown): SearchData['stage'] {
  if (u.range.from === 'table') return 'table';
  const w = u.range.wiring?.range;
  return u.range.from === 'wiring' && w && u.lo === w[0] && u.hi === w[1] ? 'physical' : 'sheet';
}

/** One unknown as a failed search reports it (SearchData): its relation, its range, the stretch
 *  searched, and where each other member of its set stood (`also`, at `ctx.at`). */
function searchDataOf(ctx: SolveContext, u: Unknown, also: readonly Unknown[]): SearchData {
  const unit = sidesUnit(u.doc, u.lhs, u.rhs);
  return {
    path: [],
    unknown: u.p.name,
    fromHold: u.fromHold,
    ...(u.p.unit !== undefined ? { unit: u.p.unit } : {}),
    relation: {
      lhs: u.lhs,
      rhs: u.rhs,
      field: fieldOf(u),
      reads: { lhs: [...namesOf(u.lhs)], rhs: [...namesOf(u.rhs)] },
      ...(unit !== undefined ? { unit } : {}),
      ...(fixedIn(u.doc, u.rhs) ? { rhsFixed: true as const } : {}),
    },
    range: u.range,
    searched: [u.lo, u.hi],
    stage: stageOf(u),
    ...(ctx.run.asked.circuit ? { circuit: ctx.run.asked.circuit } : {}),
    ...(also.length
      ? {
          given: also.map((o) => ({
            name: pairNames(u, o).inner,
            value: ctx.at[o.id],
            ...(o.p.unit !== undefined ? { unit: o.p.unit } : {}),
            ...(ctx.seeded.has(o.id) ? { start: 'simplified' as const } : {}),
          })),
        }
      : {}),
  };
}

/** An item that failed in one calculation, with its cause. */
interface Stopped {
  readonly ref: ItemRef;
  readonly cause: Cause;
}

/** What leaves the relation of `u` without a number in a calculation: each item of its sheet that
 *  failed there and that the relation waits on. A transistor read beyond its table is one, as
 *  `outside-table`. An item that the relation does not read says nothing about it. */
function stoppedAt(pass: Pass, on: SolveContext, u: Unknown): Stopped[] {
  const { order } = pass.of;
  const sides = order.sides.get(u.id);
  const { cells, unsized } = missingBehind(pass, sides ? [sides.lhs, sides.rhs] : []);
  if (!cells.size) return [];
  const transistors = new Set<string>();
  const levels = new Set<string>();
  for (const c of cells) {
    const step = order.givenBy.get(c);
    if (step?.kind === 'transistor' || step?.kind === 'statement') transistors.add(step.level);
    levels.add(order.levels[c]);
  }
  const waitsOn = ({ kind, path, name }: ItemRef): boolean => {
    const level = u.path + path.map((n) => n + PATH_SEP).join('');
    if (kind === 'device') return transistors.has(level);
    if (kind === 'sheet') return [...levels].some((l) => l.startsWith(level));
    return ['p', 'e'].some((k) => {
      const c = order.cell.get(`${k}:${level}${name}`);
      return c !== undefined && cells.has(c);
    });
  };
  const doc = writtenOf(u.doc);
  const { pass: res } = new Report(pass, on).at(u.path);
  const failed = withFindings(itemsOf(doc, res), res.warnings, doc, 'evaluation').flatMap(
    (i): Stopped[] => {
      if (i.status !== 'failed' || i.kind === 'requirement') return [];
      const ref = { kind: i.kind, path: i.path, name: i.name };
      return waitsOn(ref) ? [{ ref, cause: i.cause }] : [];
    },
  );
  // The item of a transistor waits first on what it is not given, such as its current. The relation
  // can read only its operating point, which needs no current and lies beyond the table.
  for (const level of unsized) {
    if (!level.startsWith(u.path)) continue;
    const [outside] = pass.sized.get(level)?.report.outside ?? [];
    const path = level.slice(u.path.length, -PATH_SEP.length);
    if (
      outside &&
      !failed.some((f) => f.ref.kind === 'device' && f.ref.path.join(PATH_SEP) === path)
    )
      failed.push({ ref: deviceRef(path), cause: { kind: 'outside-table', data: outside } });
  }
  return failed;
}

/** The first read beyond a table among what stopped a relation, with the transistor by its path. */
const outsideOf = (stopped: readonly Stopped[]): OutsideTable | undefined => {
  for (const { ref, cause } of stopped)
    if (cause.kind === 'outside-table') {
      const { quantity, asked, held } = cause.data;
      return { device: ref.path.join(PATH_SEP) || OWN_DEVICE, quantity, asked, held };
    }
  return undefined;
};

/** Why an unknown's relation gives no number: what stopped it (stoppedAt), or the relation itself
 *  where everything that it reads has a number. */
function whyNot(pass: Pass, u: Unknown, [first]: readonly Stopped[]): string {
  if (first) return causeMessage(first.cause, first.ref);
  const said: string[] = [];
  const values = valuesAt(pass, u.path);
  for (const side of [u.lhs, u.rhs])
    evalFinite(
      side,
      values,
      scalarScope(values),
      (w) => void said.push(w.message),
      `relation ${u.p.name}`,
    );
  return said[0] ?? `${sideText(u.lhs)} - (${sideText(u.rhs)}) does not resolve to a finite number`;
}

/** Where a search landed: the value, the relation's slope there, the bracket around the root where
 *  the search closed one, and where the values found again at each trial landed at this one. */
interface Landed {
  x: number;
  slope: number;
  bracket?: Bracket;
  /** For the outer member of a pair, the inner one. */
  inner?: Landed;
  /** The solve as what was found again at this value left it (SearchStep.inside). */
  inside?: SolveContext;
}

/** One probe: the circuit calculated with the unknown at `x`, and its relation there or why not. */
interface Probe {
  readonly x: number;
  readonly pass: Pass;
  readonly g?: number;
  /** Each side of the relation, where both give a number (`g` is their difference). */
  readonly lhs?: number;
  readonly rhs?: number;
  /** What leaves the relation without a number here, read where it is asked for (stoppedAt). For the
   *  outer search of a pair whose inner search found nothing, the inner member's search. */
  readonly stopped: () => readonly Stopped[];
  /** For the outer search of a pair (see nestedPair): the inner member where its search at this
   *  probe landed, with the slope it read there. */
  readonly inner?: Landed;
  /** The solve as what was found again at this probe left it (SearchStep.inside). */
  readonly inside?: SolveContext;
}

/** A search that lands on the probe `p`. */
const landedOn = (p: Probe, slope: number, bracket?: Bracket): Found => ({
  ok: true,
  pass: p.pass,
  x: p.x,
  slope,
  ...(bracket ? { bracket } : {}),
  ...(p.inner ? { inner: p.inner } : {}),
  ...(p.inside ? { inside: p.inside } : {}),
});

/** A search or a set of them that found nothing. */
interface NotFound {
  readonly ok: false;
  /** The param whose search failed. */
  readonly u: Unknown;
  /** The calculation that shows why, and the solve as it stood there. */
  readonly pass: Pass;
  readonly on: SolveContext;
  readonly failure: SolveFailure;
  readonly cause: Cause;
}

/** How the search of a set ended. `ok` only for an answer that was reached. */
type Outcome =
  | {
      readonly ok: true;
      readonly pass: Pass;
      readonly sweeps?: number;
      /** The solve as what was found again at the answer left it (SearchStep.inside). */
      readonly inside?: SolveContext;
    }
  | NotFound;

/** A search's answer: where the unknown landed, the calculation there, and the relation's slope at the
 *  root, which converts the param's tolerance into the relation's units wherever the relation is
 *  read again (see holdsAt). */
type Found = ({ readonly ok: true; readonly pass: Pass } & Landed) | NotFound;

/** The last stretch a search closed on: its two ends read the relation with opposite signs, or are
 *  one point where it reads exactly zero, so the exact root lies inside it wherever the relation is
 *  continuous. A root taken at an end of the range by its tolerance alone has none. */
type Bracket = readonly [number, number];

/** The budget ran out: nothing the other members of a set do can give it back, so a retry would
 *  only fail the same way. */
const outOfBudget = (f: SolveFailure): boolean => f.kind === 'not-settled' && f.why === 'budget';

/**
 * Find one unknown with every other solved param of the tree at its current value (`ctx.at`):
 * Brent's method on the stated range — bisection, with secant and inverse-quadratic steps taken
 * only while they stay inside the bracket and keep shrinking it, so the root stays enclosed from
 * the first probe to the last and the answer is a function of the range and the relation alone.
 *
 * Every way it can end is one of the three outcomes a solve reports:
 *  - a root reached: the bracket closed to the param's tolerance at its best point (tolAt), and the
 *    relation at the accepted point reads within its tolerance by the slope just outside the
 *    bracket (a jump fails this: beside a step the relation barely moves, so the slope there
 *    leaves no room for the step's height); or an end of the range reads within its tolerance of
 *    zero by the slope there, and is the root;
 *  - no solution found in the range: the relation does not change sign across what was searched
 *    and neither end is within its tolerance of zero (none, or an even number, of roots:
 *    `no-crossing`), jumps across the target (`step`), does not appear to depend on the param at
 *    all, or (held) does not single the node out (`undetermined`) — the failure carries the
 *    reason and where the range came from;
 *  - not settled: nothing of the range could be evaluated, the sign changes across a stretch
 *    inside the bracket that does not evaluate, the shared budget ran out, or the probe backstop
 *    was hit.
 * An end where the relation does not evaluate is stepped inward by halving before any of that, and a
 * point inside the bracket that does not evaluate is stepped round the same way, silently. The
 * halving stops at the first point where the relation has changed sign, because the root then lies
 * between that point and the one before it. A search that fails after such a stop, for example at a
 * step or a gap, runs again with each halving taken to the edge of what evaluates, to within the
 * search's tolerance (at most Settings.inwardSteps halvings). Its outcome is then that of the whole
 * range, which its message quotes.
 * `how.also` are the other members of a set searched together; a message says where they stood,
 * because an answer about this unknown is an answer at those values.
 */
function search(ctx: SolveContext, u: Unknown, how: How): Found {
  const s = searcher(ctx, u, how);
  const found = searchWith(ctx, s, how);
  if (found.ok || !s.stoppedShort() || outOfBudget(found.failure)) return found;
  return searchWith(ctx, searcher(ctx, u, how, true), how);
}

/** One run of a search (see search), with the halvings inward that `s` takes. */
function searchWith(ctx: SolveContext, s: Searcher, { also, nest }: How): Found {
  const { u, tol } = s;

  const found = ends(s);
  if ('ok' in found) return found;
  const { lo, hi, whole, stretch } = found;
  const gLo = lo.g as number;
  const gHi = hi.g as number;
  // Both ends must read the design for no crossing to be a finding about it: each the range's own
  // end (none stepped past a stretch that was not read), and neither with a device read beyond its
  // table or refused.
  const endsRead = whole && [lo, hi].every((e) => !offTable(e.pass, u.path));
  ctx.searchedEnds.set(u.id, { u, lo, hi, endsRead, alone: also.length === 0 });
  // Stepping in from one end can come all the way back to the other: as far as halving can tell,
  // the relation evaluates at that end alone, which shows nothing about the rest of the range.
  if (lo.x === hi.x)
    return gLo === 0
      ? landedOn(lo, 0, [lo.x, lo.x])
      : s.fail(
          unevaluableCause(s.data(), {
            where: 'one-point',
            // The two ends met, so either gives the point: the one stepped in holds the reason.
            end: stretch().find((e) => e.stepped !== undefined) ?? stretch()[0],
            stepped: stepsOf(stretch()),
          }),
          lo,
        );
  const unsingled = degenerate(s, lo, hi, stretch);
  if (unsingled) return unsingled;
  // An end that reads exactly zero, or within its tolerance of zero by the slope there, is the
  // root — the second case is a root that sits on the end and lands a rounding error to the wrong
  // side of it, which the sign test alone would call no solution.
  const atEnd = (end: Probe, other: Probe): Found | null | undefined => {
    const slope = s.slopeAt(end, other.x);
    if (slope === null) return null;
    if (end.g === 0) return landedOn(end, slope ?? 0, [end.x, end.x]);
    return slope !== undefined && Math.abs(end.g as number) <= bandAt(end, slope, tol(end.x))
      ? landedOn(end, slope)
      : undefined;
  };
  if (gLo === 0 || gHi === 0 || gLo > 0 === gHi > 0) {
    // Both ends are asked, the nearer to zero first: a relation that is steep at one end can be
    // within its tolerance there while reading the smaller value at the other.
    const nearer = Math.abs(gLo) <= Math.abs(gHi) ? lo : hi;
    for (const end of [nearer, nearer === lo ? hi : lo]) {
      const root = atEnd(end, end === lo ? hi : lo);
      if (root === null) return s.exhausted();
      if (root) return root;
    }
    const data = s.data();
    return s.fail(
      noSolutionCause(
        { ...data, ends: stretch(), ended: { kind: 'sign' } },
        endsRead,
        endsRead
          ? nest
            ? nestedProofOf(ctx, u, nest, data.stage)
            : proofOf(ctx, u, also, data.stage)
          : undefined,
      ),
      hi,
    );
  }

  // Brent's method. `b` is the best estimate, `c` the contrapoint — the relation has opposite
  // signs at the two, so the root lies between them — and `a` the previous `b`. Each step tries
  // inverse-quadratic interpolation through a, b, c (or a secant through two of them), and takes
  // it only when it lands inside the bracket and shrinks faster than halving would; otherwise it
  // halves. The bracket width is the acceptance test, so a root is only ever accepted enclosed.
  let a = lo;
  let b = hi;
  let c = hi;
  let d = b.x - a.x;
  let e = d;
  /** The stretch last stepped round without either half changing sign on its own (see below). */
  let stuck: [number, number] | undefined;
  /** How often a closed bracket against a range end has been halved to tell a kink from a step. */
  let narrowed = 0;
  for (;;) {
    if ((b.g as number) > 0 === (c.g as number) > 0) {
      c = a;
      d = e = b.x - a.x;
    }
    if (Math.abs(c.g as number) < Math.abs(b.g as number)) {
      a = b;
      b = c;
      c = a;
    }
    const fa = a.g as number;
    const fb = b.g as number;
    const fc = c.g as number;
    const tol1 = 2 * Number.EPSILON * Math.abs(b.x) + 0.5 * tol(b.x);
    const xm = 0.5 * (c.x - b.x);
    if (fb === 0) {
      // An exact root needs no tolerance argument; the slope is still read, for the relation to
      // be judged against wherever it is read again.
      const slope = s.slopeAt(b, c.x);
      if (slope === null) return s.exhausted();
      return landedOn(b, slope ?? Math.abs((fc - fb) / (c.x - b.x)), [b.x, b.x]);
    }
    if (Math.abs(xm) <= tol1) {
      const closed = acceptClosed(s, lo, hi, stretch, b, c, narrowed < NARROW_STEPS);
      if ('ok' in closed) return closed;
      // Narrowed: the bracket is halved once more, and searched again from there.
      narrowed++;
      [a, b, c] = [closed.a, closed.b, closed.c];
      d = e = c.x - b.x;
      continue;
    }
    if (s.probes() >= SEARCH_MAX_PROBES)
      return s.fail({
        kind: 'limit',
        data: { members: [s.data()], limit: 'probes', count: SEARCH_MAX_PROBES, ends: stretch() },
      });
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const r0 = fb / fa;
      let p: number;
      let q: number;
      if (a.x === c.x) {
        p = 2 * xm * r0;
        q = 1 - r0;
      } else {
        const qa = fa / fc;
        const r = fb / fc;
        p = r0 * (2 * xm * qa * (qa - r) - (b.x - a.x) * (r - 1));
        q = (qa - 1) * (r - 1) * (r0 - 1);
      }
      if (p > 0) q = -q;
      else p = -p;
      if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) {
        e = d;
        d = p / q;
      } else {
        d = xm;
        e = d;
      }
    } else {
      d = xm;
      e = d;
    }
    a = b;
    const next = s.probe(b.x + (Math.abs(d) > tol1 ? d : Math.sign(xm) * tol1));
    if (!next) return s.exhausted();
    if (next.g === undefined) {
      const around = stepAround(s, stretch, next, b, c, stuck);
      if ('ok' in around) return around;
      // Start again on the half, as on the whole range.
      stuck = around.stuck;
      [a, b] = around.half;
      c = b;
      d = e = b.x - a.x;
      continue;
    }
    b = next;
  }
}

/** How many times a bracket that closed against an end of the range is halved further, to tell
 *  a kink beside the root from a step (see acceptClosed). */
const NARROW_STEPS = 4;

/** One search's probing, shared by its stages (see search): the unknown, its tolerance in its own
 *  terms, and the ways a probe is taken and a failure is said. */
interface Searcher {
  u: Unknown;
  /** The unknown's tolerance at `x`, in its own units (tolAt). */
  tol(x: number): number;
  /** The circuit calculated with the unknown at `x`; undefined when the budget ran out. */
  probe(x: number): Probe | undefined;
  /** How many probes the search has taken. */
  probes(): number;
  /** Halve each of `from` between its `bad` point and its `at` point, a halving of each in turn, to
   *  the edge of what evaluates. All of them stop at the first sign change that one of them crosses
   *  (see Inward). Undefined when the budget ran out. */
  inward(...from: readonly Inward[]): Inward[] | undefined;
  /** Whether a halving inward stopped at a sign change, before the edge. */
  stoppedShort(): boolean;
  /** The relation's slope at `p`, read from one more probe a tolerance away toward `toward`.
   *  Undefined when that point does not evaluate; null when the budget ran out. */
  slopeAt(p: Probe, toward: number): number | undefined | null;
  /** This search failed with `cause`, shown by `at` or else the last evaluation. */
  fail(cause: Cause, at?: Probe): Found;
  /** This unknown as a failed search reports it (SearchData). */
  data(): SearchData;
  /** A probe as an end of a searched stretch, stepped in for `step` where it was. */
  endOf(p: Probe, step?: Step): SearchEnd;
  /** The shared budget ran out. */
  exhausted(): Found;
}

/** A halving toward the edge of what evaluates: the nearest point to the edge that does (`at`) and
 *  the nearest that does not (`bad`). Where the last halving crossed a sign change, `before` is the
 *  point it left, so `before` and `at` bracket a root. */
interface Inward {
  at: Probe;
  bad: Probe;
  before?: Probe;
}

/** Whether the relation changes sign between two points that evaluate, or is zero at the first. */
const crosses = (p: Probe, q: Probe): boolean =>
  p.g === 0 || (p.g as number) > 0 !== (q.g as number) > 0;

/** Why an end of a search was stepped in from the end of its range: the evaluation's own words,
 *  and the read beyond a table that stopped it, where one did. */
interface Step {
  reason: string;
  outside?: OutsideTable;
  /** The first item that failed at the point, where no read beyond a table explains it. */
  failed?: Stopped;
}

function searcher(
  ctx: SolveContext,
  u: Unknown,
  { also, nest, inside }: How,
  /** Take each halving inward to the edge, past any sign change. */
  toEdge = false,
): Searcher {
  const { solveTolRel, inwardSteps, solveEvaluations } = ctx.settings;
  const tol = (x: number): number => tolAt(u, x, solveTolRel);
  let probes = 0;
  let stopped = false;
  let last: Pass | undefined;
  /** A failed search, carrying `at`, the probe that shows why, or else the last calculation. */
  const fail = (cause: Cause, at?: Probe): Found => {
    // Only the budget can stop a search before its first probe; the circuit is calculated once even
    // then, so the failure still carries a result to read.
    last ??= evaluate(ctx);
    return { ok: false, u, pass: at?.pass ?? last, on: at?.inside ?? ctx, ...failOn(cause) };
  };
  const data = (): SearchData => ({
    ...searchDataOf(ctx, u, also),
    ...(nest ? { nested: { inner: pairNames(u, nest).inner } } : {}),
  });
  /** The relation as `pass` reads it, with the unknown at `x`. */
  const read = (x: number, pass: Pass, found: Pick<Probe, 'inner' | 'inside'>): Probe => {
    const { lhs, rhs } = relationSides(pass, u);
    let known: readonly Stopped[] | undefined;
    return {
      x,
      pass,
      ...found,
      stopped: () => (known ??= stoppedAt(pass, found.inside ?? ctx, u)),
      ...(lhs === undefined || rhs === undefined ? {} : { g: lhs - rhs, lhs, rhs }),
    };
  };
  const probe = (x: number): Probe | undefined => {
    if (ctx.budget.left <= 0) return undefined;
    probes++;
    const at = { ...ctx.at, [u.id]: x };
    if (nest) return nestedProbe(nest, x, at);
    const within = inside && runInside({ ...ctx, at }, inside);
    last = within?.pass ?? evaluate(ctx, at);
    const p = read(x, last, within ? { inside: within.ctx } : {});
    // A relation that did not evaluate because the budget ran out inside this probe — a search
    // inside it stopping short — says nothing about this point: the search is out of budget, and
    // says so in the budget's words rather than as anything about the relation.
    return p.g === undefined && ctx.budget.left <= 0 ? undefined : p;
  };
  /** A probe of the outer search of a pair: the inner member searched for with this one at `x`,
   *  and this relation read where it landed. Where the inner search finds nothing, this relation
   *  gives no number at `x`, and the probe carries the inner search's failure as the reason. */
  function nestedProbe(inner: Unknown, x: number, at: Record<string, number>): Probe | undefined {
    const found = searchStaged({ ...ctx, at }, inner, { also: [u], inside });
    last = found.pass;
    if (found.ok) return read(x, found.pass, { inner: found });
    if (outOfBudget(found.failure) || ctx.budget.left <= 0) return undefined;
    // The calculation is the inner search's last trial, so an item that failed there says nothing
    // about this relation, except where it is why the inner relation gave no number.
    const path = pairNames(u, inner).inner.split(PATH_SEP);
    const name = path.pop() as string;
    return {
      x,
      pass: found.pass,
      stopped: () =>
        found.cause.kind === 'cannot-evaluate'
          ? stoppedAt(found.pass, found.on, inner)
          : [{ ref: { kind: 'search', path, name }, cause: found.cause }],
    };
  }
  return {
    u,
    tol,
    probe,
    probes: () => probes,
    stoppedShort: () => stopped,
    inward(...from) {
      // Each midpoint becomes the new `at` when it evaluates and the new `bad` when it does not,
      // until the two are no further apart than the search's own tolerance there: the edge of
      // what evaluates is then placed as finely as a root would be. `inwardSteps` only caps the
      // count. The halvings take turns because a root can lie toward either end of the range.
      const near = from.map((f) => ({ ...f }));
      const open = (n: Inward): boolean => Math.abs(n.bad.x - n.at.x) > tol(n.at.x);
      for (let k = 0; k < inwardSteps && near.some(open); k++)
        for (const n of near.filter(open)) {
          const m = probe((n.bad.x + n.at.x) / 2);
          if (!m) return undefined;
          if (m.g === undefined) n.bad = m;
          else {
            const before = n.at;
            n.at = m;
            if (!toEdge && crosses(m, before)) {
              n.before = before;
              stopped = true;
              return near;
            }
          }
        }
      return near;
    },
    slopeAt(p, toward) {
      // The local slope a tolerance in the param's terms is converted with.
      const step = Math.sign(toward - p.x) * tol(p.x);
      const q = probe(p.x + step);
      if (!q) return null;
      return q.g === undefined ? undefined : Math.abs((q.g - (p.g as number)) / step);
    },
    fail,
    data,
    endOf: (p, step) => ({
      x: p.x,
      lhs: p.lhs as number,
      rhs: p.rhs as number,
      ...(step
        ? {
            stepped: step.reason,
            ...(step.outside
              ? { steppedOutside: step.outside, steppedBy: deviceRef(step.outside.device) }
              : step.failed
                ? { steppedBy: step.failed.ref, steppedCause: step.failed.cause }
                : {}),
          }
        : {}),
    }),
    exhausted: () =>
      fail({
        kind: 'limit',
        data: { members: [data()], limit: 'evaluations', count: solveEvaluations },
      }),
  };
}

/** A point a search tried that gave no number, as UnevaluableAt holds it. */
const unevaluablePoint = (s: Searcher, p: Probe): UnevaluablePoint => ({
  x: p.x,
  reason: whyNot(p.pass, s.u, p.stopped()),
  failed: p.stopped(),
});

/** The two ends of what a search read, for a failure to report. What stopped the search short of an
 *  end of its range takes a report of the circuit there, so it is read where a failure asks. */
type Stretch = () => readonly [SearchEnd, SearchEnd];

/** The two ends a search brackets between: the ends of the stated range, each stepped inward to
 *  the nearest point that evaluates where the relation does not evaluate there, with what each
 *  inward step found. Where a step inward stops at a sign change instead, the two ends are the two
 *  points on either side of it. A failure when nothing of the range evaluates, or the budget runs
 *  out. A stretch stepped past was not read — a device there was read beyond its table or refused,
 *  or a value found again at each point was not found there — so a search whose end moved has not
 *  read the range the circuit allows, and finding no crossing in what is left proves nothing about
 *  it. */
function ends(s: Searcher): { lo: Probe; hi: Probe; whole: boolean; stretch: Stretch } | Found {
  const { u } = s;
  let lo = s.probe(u.lo);
  if (!lo) return s.exhausted();
  let hi = s.probe(u.hi);
  if (!hi) return s.exhausted();
  let badLo: Probe | undefined;
  let badHi: Probe | undefined;
  /** Why an end was stepped in: the words of the point that failed, and the read beyond a table
   *  there, where there was one. */
  const stepOf = (bad: Probe): Step => {
    const stopped = bad.stopped();
    const reason = whyNot(bad.pass, u, stopped);
    const outside = outsideOf(stopped);
    if (outside) return { reason, outside };
    return { reason, ...(stopped[0] ? { failed: stopped[0] } : {}) };
  };
  if (lo.g === undefined || hi.g === undefined) {
    let mid: Probe | undefined;
    if (lo.g === undefined && hi.g === undefined) {
      mid = s.probe((u.lo + u.hi) / 2);
      if (!mid) return s.exhausted();
      // Three failed points show nothing about the rest of the range: a stretch that evaluates
      // between them, with a root in it, is not ruled out. So this is not "no solution".
      if (mid.g === undefined) {
        const points = [lo, mid, hi].map((p) => unevaluablePoint(s, p));
        return s.fail(unevaluableCause(s.data(), { where: 'nowhere', points }, points[0]), lo);
      }
    }
    const at = mid ?? (lo.g === undefined ? hi : lo);
    const near = s.inward(...[lo, hi].filter((e) => e.g === undefined).map((bad) => ({ at, bad })));
    if (!near) return s.exhausted();
    const nearLo = lo.g === undefined ? near[0] : undefined;
    const nearHi = hi.g === undefined ? near[near.length - 1] : undefined;
    if (nearLo) {
      lo = nearLo.at;
      badLo = nearLo.bad;
    }
    if (nearHi) {
      hi = nearHi.at;
      badHi = nearHi.bad;
    }
    if (nearLo?.before) hi = nearLo.before;
    if (nearHi?.before) lo = nearHi.before;
  }
  let read: ReturnType<Stretch> | undefined;
  const stretch = (): ReturnType<Stretch> =>
    (read ??= [s.endOf(lo, badLo && stepOf(badLo)), s.endOf(hi, badHi && stepOf(badHi))]);
  return { lo, hi, whole: !badLo && !badHi, stretch };
}

/** A relation that singles out no value of its unknown across `lo`..`hi` (quoted as `range`): a
 *  held expression whose rest cancels its own param's term, or one that reads the same at both
 *  ends and the middle. Undefined when the relation does tell values apart. */
function degenerate(s: Searcher, lo: Probe, hi: Probe, stretch: Stretch): Found | undefined {
  const { u } = s;
  const gLo = lo.g as number;
  const gHi = hi.g as number;
  if (u.fromHold) {
    // A held expression is its own param's term plus the rest (see SheetVar.hold), so across the
    // range it has to move about as far as that term does. When it does not, the rest cancels the
    // term — on a table that does not respond, or by rounding alone — and no value of the param is
    // singled out. Checked before either end can be taken as a root, because a cancelled relation
    // reads zero-to-rounding everywhere.
    const own = Math.abs(additiveCoefficient(u.lhs, u.p.name) ?? 0) * (hi.x - lo.x);
    if (!(Math.abs(gHi - gLo) >= HOLD_SLOPE_MIN * own))
      return s.fail(
        noSolutionCause(
          {
            ...s.data(),
            ends: stretch(),
            ended: { kind: 'hold-flat', moves: Math.abs(gHi - gLo), own },
          },
          false,
        ),
        hi,
      );
  } else if (gLo === gHi) {
    // The same number, to the last bit, at both ends — and at the middle too — is what a relation
    // that does not read its param gives (a constraint on a param it never mentions, a param
    // solving for an alias of itself). Taken as found it would land on `min` with no warning. A
    // relation that is merely symmetric reads differently at the middle, and goes on to the tests
    // below; one that varies and happens to agree at the three points is refused all the same,
    // and the message says only what three points can show.
    const mid = s.probe((lo.x + hi.x) / 2);
    if (!mid) return s.exhausted();
    if (mid.g === gLo)
      return s.fail(
        noSolutionCause({ ...s.data(), ends: stretch(), ended: { kind: 'flat' } }, false),
        hi,
      );
  }
  return undefined;
}

/**
 * A bracket closed between `b` and `c` inside the searched stretch `lo`..`hi`: the root at `b`, or
 * no solution when the relation steps across the target there, or — where only one side of the
 * bracket could be read and `narrow` allows — the bracket halved once more, to search again from.
 *
 * Across the bracket the slope is whatever made the sign change; just outside it, it is the
 * relation's own. For a continuous relation the two agree. For one that steps across the target,
 * the slope outside knows nothing of the step, so the tolerance it gives cannot hold the step's
 * height and the crossing is refused as a jump — the same tolerance test, read with the slope that
 * tells the two apart. b's side is read first. When that point lies outside the range, does not
 * evaluate, or leaves the step unexplained, c's side is read too and the steeper of the two kept:
 * a kink beside the root leaves one side shallow, a step leaves both flat.
 */
function acceptClosed(
  s: Searcher,
  lo: Probe,
  hi: Probe,
  stretch: Stretch,
  b: Probe,
  c: Probe,
  narrow: boolean,
): Found | { a: Probe; b: Probe; c: Probe } {
  const tol = s.tol(b.x);
  const fb = b.g as number;
  const fc = c.g as number;
  const across = Math.abs((fc - fb) / (c.x - b.x));
  /** The slope just outside the bracket beside `near` (b or c), from it to its reflection of
   *  `far`. Undefined when that point lies outside the searched range or does not evaluate;
   *  null when the budget ran out. */
  const outside = (near: Probe, far: Probe): number | undefined | null => {
    const x = near.x - (far.x - near.x);
    if (x < lo.x || x > hi.x) return undefined;
    const o = s.probe(x);
    if (!o) return null;
    return o.g === undefined ? undefined : Math.abs(((near.g as number) - o.g) / (near.x - x));
  };
  const sb = outside(b, c);
  if (sb === null) return s.exhausted();
  let slope = sb === undefined ? across : Math.min(across, sb);
  let sc: number | undefined = 0;
  if (sb === undefined || !(Math.abs(fb) <= bandAt(b, slope, tol))) {
    const read = outside(c, b);
    if (read === null) return s.exhausted();
    sc = read;
    slope =
      sb === undefined && sc === undefined ? across : Math.min(across, Math.max(sb ?? 0, sc ?? 0));
  }
  // A side that cannot be read — the bracket closed against an end of the range — leaves only
  // the other, which may be the shallow side of a kink. Halving the bracket a few more times
  // tells the two apart: beside a kink the relation shrinks with the bracket until the root is
  // within tolerance, while a step keeps it at the step's height.
  if (
    !(Math.abs(fb) <= bandAt(b, slope, tol)) &&
    (sb === undefined || sc === undefined) &&
    narrow
  ) {
    const m = s.probe((b.x + c.x) / 2);
    if (!m) return s.exhausted();
    if (m.g !== undefined) return { a: b, b: m, c: m.g === 0 || m.g > 0 === fc > 0 ? b : c };
  }
  if (!(Math.abs(fb) <= bandAt(b, slope, tol)))
    return s.fail(
      noSolutionCause(
        {
          ...s.data(),
          ends: stretch(),
          ended: { kind: 'step', at: s.endOf(b), band: bandAt(b, slope, tol) },
        },
        false,
      ),
      b,
    );
  return landedOn(b, slope, [Math.min(b.x, c.x), Math.max(b.x, c.x)]);
}

/**
 * A point `next` inside the bracket `b`..`c` where the relation does not evaluate, stepped round:
 * the half to search again on, with the stretch now stepped round, or a failure when the crossing
 * cannot be followed. `stuck` is the stretch stepped round last.
 *
 * A sign change across the bracket is evidence of a root, so a point inside it that does not
 * evaluate is a hole to step around, never a verdict. Halve from it toward each end of the bracket
 * to the nearest point that evaluates (to within the search's tolerance), or to the first one
 * across a sign change, and go on in a half that still changes sign — b's first. When neither
 * does, the sign changes somewhere between the two points found, and halving may have stepped over
 * a stretch that evaluates (one stretch that does not, then another): search between them once
 * more, narrower than before. Only when a later probe falls back inside a stretch already stepped
 * round, with neither half changing sign again, is the crossing taken to be out of reach — and
 * that is not shown to be no solution.
 */
function stepAround(
  s: Searcher,
  stretch: Stretch,
  next: Probe,
  b: Probe,
  c: Probe,
  stuck: [number, number] | undefined,
): Found | { half: [Probe, Probe]; stuck: [number, number] | undefined } {
  const near = s.inward({ at: b, bad: next }, { at: c, bad: next });
  if (!near) return s.exhausted();
  const [nearB, nearC] = near;
  const [pb, pc] = [nearB.at, nearC.at];
  const [beforeB, beforeC] = [nearB.before ?? b, nearC.before ?? c];
  if (pb !== b && crosses(pb, beforeB)) return { half: [beforeB, pb], stuck };
  if (pc !== c && crosses(pc, beforeC)) return { half: [pc, beforeC], stuck };
  if (!(stuck && next.x > stuck[0] && next.x < stuck[1]) && (pb !== b || pc !== c))
    // pb keeps b's sign and pc keeps c's, so they still bracket the crossing.
    return { half: [pb, pc], stuck: [Math.min(pb.x, pc.x), Math.max(pb.x, pc.x)] };
  const points = [next, nearB.bad, nearC.bad].map((p) => unevaluablePoint(s, p));
  return s.fail(
    unevaluableCause(
      s.data(),
      {
        where: 'crossing',
        ends: stretch(),
        between: [Math.min(pb.x, pc.x), Math.max(pb.x, pc.x)],
        reason: points[1].reason,
        points,
      },
      points[1],
    ),
    next,
  );
}

/** An unknown's tolerance in its relation's units, where a calculation puts it: its slope at the root
 *  times its own tolerance there (tolAt), widened by the relation's rounding (roundingOf). A
 *  relation read within it puts the param within that tolerance of its root, by the slope its last
 *  search read. */
function tolOf(
  u: Unknown,
  pass: Pass,
  slope: Readonly<Record<string, number>>,
  tolRel: number,
): number {
  const { lhs, rhs } = relationSides(pass, u);
  const x = solvedAt(pass, u) ?? u.span;
  return slope[u.id] * tolAt(u, x, tolRel) + roundingOf(lhs, rhs);
}

/** The value of a solved param in a calculation. */
const solvedAt = ({ of, values }: Pass, { id }: Pick<Unknown, 'id'>): number | undefined =>
  values[of.order.cell.get(`p:${id}`) as number];

/** Whether an unknown's relation, read from a calculation, is within its tolerance (tolOf) — the
 *  test a settled set and a verified solve both apply. */
function holdsAt(
  u: Unknown,
  pass: Pass,
  slope: Readonly<Record<string, number>>,
  tolRel: number,
): boolean {
  const g = relationAt(pass, u);
  return g !== undefined && Math.abs(g) <= tolOf(u, pass, slope, tolRel);
}

/** A param where its search landed: its value and its slope, and those of every param found with it
 *  at each trial, where they landed at the last one. */
function land(ctx: SolveContext, u: Unknown, { x, slope, inside }: Landed): void {
  if (inside) {
    Object.assign(ctx.at, inside.at);
    Object.assign(ctx.slope, inside.slope);
  }
  ctx.at[u.id] = x;
  ctx.slope[u.id] = slope;
  ctx.seeded.delete(u.id);
}

/**
 * Settle a set of solved params that depend on each other by repeating one-unknown searches: each
 * sweep searches every member in document order with the others at their current values. Never more
 * than Settings.solveSweeps sweeps: a set still moving after them is reported, naming its members
 * and the largest move of the last sweep, rather than iterated further.
 *
 * The set has settled when every member's relation, read from the sweep's last evaluation — where
 * every member sits at the value it landed on — is within its tolerance: each member is within
 * its own tolerance of its root (tolAt), by its slope, given where the others ended up. That
 * evaluation then IS a simultaneous answer, and a confirming sweep would only land every search
 * where it already is.
 *
 * A member whose search fails inside a set has failed with the others where they happened to
 * stand, so its failure says nothing about the set: it is reported as the set not settling, never
 * as the member having no solution. On the first sweep, where the others may still sit where they
 * started, such a member is searched again after others have landed before
 * anything is reported.
 */
function settle(ctx: SolveContext, set: readonly Unknown[], inside?: SearchInside): Outcome {
  const { solveSweeps, solveTolRel } = ctx.settings;
  const { doc } = set[0];
  let pass: Pass | undefined;
  /** What was found again at the last landing (SearchStep.inside). */
  let kept: SolveContext | undefined;
  let moves: number[] = [];
  for (let sweep = 0; sweep < solveSweeps; sweep++) {
    moves = set.map(() => 0);
    // On the first sweep a member that finds nothing — no root, or nothing that evaluates — was
    // searched with members it reads still where they started: the middle of their ranges, or the
    // simplified circuit's values (Run.start). It is put back at the
    // end of that sweep's order and searched again once others have landed, and again after that
    // while something new has landed since it was last put back. Each putting back needs a new
    // landing, and a sweep has only so many, so this ends. Only a budget that ran out, which
    // nothing the others do can change, is never put back.
    const order = set.map((_, i) => i);
    /** For each member put back, how many members had landed when it was. */
    const deferredAt = new Map<number, number>();
    let landed = 0;
    for (let k = 0; k < order.length; k++) {
      const i = order[k];
      const u = set[i];
      const found = searchStaged(ctx, u, { also: set.filter((o) => o !== u), inside });
      const prev = deferredAt.get(i);
      if (
        !found.ok &&
        sweep === 0 &&
        !outOfBudget(found.failure) &&
        k < order.length - 1 &&
        (prev === undefined || landed > prev)
      ) {
        deferredAt.set(i, landed);
        order.push(i);
        continue;
      }
      if (!found.ok) {
        const inner = found.cause;
        const members = set.map((o) => searchDataOf(ctx, o, []));
        const by = separatedBy(
          doc,
          set.map((o) => o.p.name),
        );
        const declared = declaredOn(doc);
        return {
          ...found,
          // The member that failed keeps its own cause, with the set it was one of; a budget
          // that ran out is the set's own failure.
          ...failOn(
            inner.kind === 'limit' && outOfBudget(found.failure)
              ? { kind: 'limit', data: { ...inner.data, set: members } }
              : (withSet(inner, members, by, declared) ?? {
                  kind: 'did-not-settle',
                  data: {
                    members,
                    simplifications: by,
                    ...(declared.length ? { declared } : {}),
                    why: { kind: 'member', failure: inner },
                  },
                }),
          ),
        };
      }
      moves[i] = Math.abs(found.x - ctx.at[u.id]);
      land(ctx, u, found);
      pass = found.pass;
      kept = found.inside;
      landed++;
    }
    // `pass` is the last member's accepted probe, calculated with every other member at the value
    // it landed on in this sweep.
    if (set.every((u) => holdsAt(u, pass as Pass, ctx.slope, solveTolRel)))
      return {
        ok: true,
        pass: pass as Pass,
        sweeps: sweep + 1,
        ...(kept ? { inside: kept } : {}),
      };
  }
  // The largest move relative to the member's own range, quoted in its own unit.
  const share = (i: number): number => moves[i] / set[i].span;
  let worst = 0;
  for (let i = 1; i < set.length; i++) if (share(i) > share(worst)) worst = i;
  const declared = declaredOn(doc);
  return {
    ok: false,
    u: set[worst],
    pass: pass as Pass,
    on: kept ?? ctx,
    ...failOn({
      kind: 'did-not-settle',
      data: {
        members: set.map((o) => searchDataOf(ctx, o, [])),
        simplifications: separatedBy(
          doc,
          set.map((o) => o.p.name),
        ),
        ...(declared.length ? { declared } : {}),
        why: {
          kind: 'sweeps',
          sweeps: solveSweeps,
          moved: { name: set[worst].p.name, by: moves[worst] },
          moves: set.map((o, i) => ({ name: o.p.name, by: moves[i] })),
        },
      },
    }),
  };
}

/** The two members of a pair by their names in the sheet that holds both. */
function pairNames(outer: Unknown, inner: Unknown): PairNames {
  let from = 0;
  const [a, b] = [outer.path, inner.path];
  for (let i = 0; i < a.length && a[i] === b[i]; i++) if (a[i] === PATH_SEP) from = i + 1;
  return { outer: outer.id.slice(from), inner: inner.id.slice(from) };
}

/**
 * Which member of a pair is searched outside, and which inside at each of its trial values. A
 * designer selects the voltage of one node and calculates what follows from it, so a member that
 * is a node voltage goes outside, then a member in volts. Between two of a kind, the first in the
 * search order goes outside.
 */
function pairRoles(set: readonly Unknown[]): { outer: Unknown; inner: Unknown } {
  const rank = (u: Unknown): number => (u.range.wires?.length ? 0 : u.p.unit === 'V' ? 1 : 2);
  const [outer, inner] = rank(set[1]) < rank(set[0]) ? [set[1], set[0]] : [set[0], set[1]];
  return { outer, inner };
}

/**
 * Find a pair of solved params that read each other by a search inside a search. The outer member
 * (pairRoles) is found by the bracketed search of one unknown (searchStaged). At each of its trial
 * values, the inner member is found by its own bracketed search, and the outer relation is read
 * where the inner one landed. A sign change of the outer relation across its range, with the inner
 * member found at both ends, shows that a root exists. Where the inner search finds nothing at a
 * trial value, the outer relation gives no number there, and the failure names that value and the
 * inner search's cause. It is never read as no solution. The same sign at both ends proves that no
 * solution exists only as nestedProofOf allows.
 *
 * The inner relation can have a root only across part of the outer range, and the first probes can
 * all miss it. So where the first order finds nothing and proves nothing, the pair is searched once
 * more with the roles swapped. Where both orders fail, the first order's failure is reported,
 * unless the second proves that no solution exists. `ctx.pairs` records the roles of a pair that
 * was found.
 */
function nestedPair(ctx: SolveContext, set: readonly Unknown[], inside?: SearchInside): Outcome {
  const { outer, inner } = pairRoles(set);
  const first = nestedSearch(ctx, outer, inner, inside);
  if (first.ok || first.cause.kind === 'no-solution' || outOfBudget(first.failure)) return first;
  const second = nestedSearch(ctx, inner, outer, inside);
  if (second.ok || second.cause.kind === 'no-solution') return second;
  return { ...first, ...failOn(swapTried(first.cause)) };
}

/** A failed outer search of a pair, marked as one whose pair was also searched with the roles
 *  swapped, which found nothing either (SearchData.nested). */
function swapTried(c: Cause): Cause {
  const marked = (d: SearchData): SearchData =>
    d.nested ? { ...d, nested: { ...d.nested, swapped: true } } : d;
  switch (c.kind) {
    case 'no-solution':
      return { ...c, data: { ...c.data, ...marked(c.data) } };
    case 'no-crossing':
      return { ...c, data: { ...c.data, ...marked(c.data) } };
    case 'none-in-range':
      return { ...c, data: { ...c.data, ...marked(c.data) } };
    case 'cannot-evaluate': {
      const u = c.data.unevaluable;
      return u ? { ...c, data: { ...c.data, unevaluable: { ...u, member: marked(u.member) } } } : c;
    }
    case 'limit':
      return { ...c, data: { ...c.data, members: c.data.members.map(marked) } };
    default:
      return c;
  }
}

/** One order of nestedPair: the outer member searched, the inner one at each of its probes. */
function nestedSearch(
  ctx: SolveContext,
  outer: Unknown,
  inner: Unknown,
  inside?: SearchInside,
): Outcome {
  const found = searchStaged(ctx, outer, { also: [], nest: inner, inside });
  if (!found.ok) return found;
  const at = found.inner as Landed;
  land(ctx, inner, at);
  land(ctx, outer, found);
  const names = pairNames(outer, inner);
  ctx.pairs.set(outer.id, names);
  ctx.pairs.set(inner.id, names);
  return { ok: true, pass: found.pass, ...(at.inside ? { inside: at.inside } : {}) };
}

/**
 * The params of the sheet at `path` that no search can find, and the failures that say why, added to
 * `ctx.unfound` and `ctx.failed`: each param whose declaration cannot be solved as written, and each
 * whose relation does not read it. What the structure gate withholds fails with the sheet.
 */
function refuseUnsearchable(ctx: SolveContext, path: string, doc: LinedSheet): void {
  const { ranges, gates, options } = ctx.run;
  const { unsearched } = ctx.sheets.get(path) as Solving;
  const imposed = (n: string): boolean => isImposed(options.imposed, `${path}${n}`);
  const notFound = (n: string): void =>
    void ctx.unfound.set(`${path}${n}`, { level: path, name: n });
  const fail = (cause: Cause, about: Pick<Failed, 'param' | 'params'> = {}): void =>
    void ctx.failed.push({ path, ...failOn(cause), ...about });
  // A problem that reaches the design itself (a searched param, the device) leaves the sheet with
  // no design: the sheet's item fails with it. One confined to equations leaves the design standing;
  // each equation it is about fails with it instead (itemsOf), and the run goes on.
  const gate = gates.levels.get(path);
  if (gate?.design)
    fail(
      structureCause(
        gate.problems,
        [...new Set(doc.params.map((p) => p.name))].filter((n) => gate.params.has(n)),
      ),
    );
  // One home for the structural checks (validateSheet raises the same words as errors); checked
  // BEFORE filtering by the engineSolved() shape guard, because the guard rejects a half-written
  // constraint — which would otherwise sail past as "nothing to solve" and freeze the param.
  // A param whose declaration cannot be solved as written is not found, and is its own cause:
  // the first such problem is the failure the solve reports, in validation's words, and a problem
  // with the params left is looked for in turn, so that none of them is searched either. Every
  // other solved param is searched where its relation reads none of them.
  // An imposed param takes its value and is not searched: no declaration of it is read, so none can
  // be a problem (a missing range touches nothing).
  let rest = doc.params.filter((p) => !imposed(p.name));
  const nextIssue = (): ReturnType<typeof constraintIssue> =>
    constraintIssue(rest, (p) => {
      const f = ranges.get(`${path}${p.name}`);
      return f && 'range' in f ? { ok: true } : f ? { ok: false, why: f.why } : { ok: false };
    });
  let first = !gate?.design;
  for (let issue = nextIssue(); issue; issue = nextIssue()) {
    const { params: names, message } = issue;
    for (const n of names) {
      notFound(n);
      unsearched.set(n, issue.range ? 'no-range' : 'declaration');
    }
    // A param with no range fails on its own item, as validation's finding about it does: each one
    // says it has nowhere to be searched. Any other declaration problem is the sheet's.
    if (first && issue.range)
      fail(
        { kind: 'not-determined', data: { why: 'range-missing', names, message } },
        { params: names },
      );
    else if (first)
      fail(
        withStatements(
          { kind: 'not-determined', data: { why: declarationWhy(doc, names), names, message } },
          writtenOf(doc),
        ),
      );
    first = false;
    rest = rest.filter((p) => !names.includes(p.name));
  }
  // A param whose relation does not move with it is not searched either: a search would read the
  // same value everywhere and single nothing out. Each is refused on its own item in validation's
  // own words, so a reader of both meets each refusal once.
  for (const { name } of doc.params) {
    const id = `${path}${name}`;
    if (!gates.unread.has(id) || ctx.unfound.has(id) || imposed(name)) continue;
    notFound(name);
    unsearched.set(name, 'not-read');
    fail(structureCause([undeterminedBy(name)]), { param: name });
  }
}

/** Refuses each param of the top sheet whose author's range lies wholly outside the one its wiring
 *  gives it (searchRanges): it is not found. One that its relation gives is calculated whatever its
 *  author's range, so its range only bounds its neighbours. */
function refuseOutside(ctx: SolveContext, solving: OpenSheet): void {
  const outside = searchRanges(ctx.run.asked, [...solving.unknowns, ...solving.calculated]).filter(
    ({ u }) => solving.unknowns.includes(u),
  );
  if (!outside.length) return;
  solving.outside = outside.map((o) => o.u);
  const names = solving.outside.map((u) => u.p.name);
  for (const n of names) ctx.unfound.set(n, { level: '', name: n });
  ctx.failed.push({
    path: '',
    ...failOn({
      kind: 'not-determined',
      data: {
        why: 'range-outside',
        names,
        message: outside.map((o) => o.message).join('; '),
        ranges: solving.outside.flatMap(({ p, range }) =>
          range.author && range.wiring
            ? [
                {
                  name: p.name,
                  ...(p.unit !== undefined ? { unit: p.unit } : {}),
                  search: range.author,
                  wires: range.wiring.range,
                },
              ]
            : [],
        ),
      },
    }),
  });
}

/** The relations of a graph by the unknown each one determines, or by the param it is solved for. */
const RELATIONS = new WeakMap<CircuitGraph, ReadonlyMap<string, StructureRelation>>();
function relationsOf(graph: CircuitGraph): ReadonlyMap<string, StructureRelation> {
  let known = RELATIONS.get(graph);
  if (!known)
    RELATIONS.set(
      graph,
      (known = new Map(graph.relations.map((x) => [x.determines ?? `p:${x.about}`, x]))),
    );
  return known;
}

/**
 * What the relation of the solved param `id` follows from, where something it reads, directly or
 * through other quantities, has no value whatever the searches find: the first such thing in the
 * order that the expressions read them. That is a param not found, a block that is not evaluated, a
 * transistor with no table, or what the structure gate withholds. A search of such a param has
 * nothing to steer by. With `blocks`, only such a block and such a transistor count, and the params
 * that wait on such a block.
 */
function waitsOn(ctx: SolveContext, id: string, blocks = false): Origin | undefined {
  const { gates, options, circuit } = ctx.run;
  const { graph, levels } = circuit;
  const relations = relationsOf(graph);
  const own = `p:${id}`;
  const seen = new Set([own]);
  const read = (x: StructureRelation): Origin | undefined => {
    for (const v of x.reads) {
      if (seen.has(v)) continue;
      seen.add(v);
      const name = v.slice('p:'.length);
      const level =
        v.startsWith('p:') || v.startsWith('e:') || v.startsWith('d:') ? sheetOf(name) : '';
      if (!levels.has(level)) return unreadAt(levels, level);
      if (v.startsWith('p:')) {
        if (isImposed(options.imposed, name)) continue;
        const from = ctx.unfound.get(name);
        if (from && (!blocks || !levels.has(from.level))) return from;
      }
      if (v.startsWith('d:') && !levels.get(level)?.table) return { level, name: OWN_DEVICE };
      const gate = blocks ? undefined : gates.withheld.get(v);
      if (gate) return gate;
      const by = relations.get(v);
      const from = by && by.determines !== null ? read(by) : undefined;
      if (from) return from;
    }
    // An output of a block whose sheet is not known is a name that nothing defines.
    const at = x.unplaced ? levels.get(x.at ?? x.level) : undefined;
    for (const n of at ? namesOf(x.expr) : []) {
      const block = splitProvide(n)?.[0];
      const member = at!.place.members.find((m) => m.name === block);
      if (member && at!.unread.get(member)?.own)
        return { level: `${at!.path}${member.name}${PATH_SEP}`, name: STRUCTURE };
    }
    return undefined;
  };
  const relation = relations.get(own);
  return relation && read(relation);
}

/** Every param of `among` that waits on something not found (waitsOn), added to those not found, and
 *  every one that waits on one of them. */
function withholdReaders(ctx: SolveContext, among: Iterable<string>, blocks = false): void {
  const left = new Set([...among].filter((id) => !ctx.unfound.has(id)));
  for (let grew = true; grew;) {
    grew = false;
    for (const id of left) {
      const from = waitsOn(ctx, id, blocks);
      if (!from) continue;
      ctx.unfound.set(id, from);
      left.delete(id);
      grew = true;
    }
  }
}

/**
 * Finds the params of `steps`, one step after the other, each with every earlier one held at the
 * values it landed on, and returns the circuit calculated with all of them where they landed. A step
 * of one is one search; a step of two is a search inside a search (nestedPair); a larger one is
 * settled by a fixed number of sweeps (settle).
 *
 * A step that fails is not found, each of its params its own cause, and the search goes on. A later
 * one is then searched only where its relations read nothing that was not found, because what reads
 * such a value has nothing to steer by; otherwise it is not found either, as following from what it
 * reads. A step that holds a param not found is not found whole: its members read each other.
 */
function runSteps(ctx: SolveContext, steps: readonly SearchStep[]): Pass {
  let last: Pass | undefined;
  /** The params not found so far, by what each follows from. */
  const notFound = (names: readonly string[], causeOf: (id: string) => Origin): void => {
    for (const id of names) if (!ctx.unfound.has(id)) ctx.unfound.set(id, causeOf(id));
    last = undefined;
  };
  /** Finds one step, or says why it is not found; whether it was. */
  const run = ({ names, inside }: SearchStep): boolean => {
    if (ctx.unfound.size) {
      const waits = new Map(
        names.flatMap((id) => {
          const from = ctx.unfound.get(id) ?? waitsOn(ctx, id);
          return from ? [[id, from] as const] : [];
        }),
      );
      const [first] = waits.values();
      if (first) {
        notFound(names, (id) => waits.get(id) ?? first);
        return false;
      }
    }
    const members = names.map((id) => ctx.unknowns.get(id) as Unknown);
    let outcome: Outcome;
    if (members.length === 1) {
      const [u] = members;
      const found = searchStaged(ctx, u, { also: [], inside });
      if (found.ok) {
        land(ctx, u, found);
        ctx.brackets.set(u.id, found.bracket);
      }
      outcome = found;
    } else if (members.length === 2) outcome = nestedPair(ctx, members, inside);
    else outcome = settle(ctx, members, inside);
    if (!outcome.ok) {
      const { failure, cause, pass, on, u } = outcome;
      const { path } = u;
      const failed = failedParams(failure);
      const from = new Report(pass, on).blockBehind(path, failed);
      ctx.failed.push({ path, failure, cause, ...(from !== undefined ? { from } : {}) });
      notFound(names, (id) => {
        const name = sheetOf(id) === path ? id.slice(path.length) : '';
        return { level: path, name: failed.includes(name) ? name : failed[0] };
      });
      return false;
    }
    if (members[0].path === '') ctx.sweeps = Math.max(ctx.sweeps, outcome.sweeps ?? 0);
    if (outcome.inside) {
      const { unfound, failed, pairs } = outcome.inside;
      for (const [id, cause] of unfound) ctx.unfound.set(id, cause);
      ctx.failed.push(...failed.slice(ctx.failed.length));
      for (const [id, pair] of pairs) ctx.pairs.set(id, pair);
    }
    last = outcome.pass;
    return true;
  };
  steps.forEach((step, i) => {
    const found = run(step);
    // What was to be found again at each trial is found as the last search that shares it left it,
    // and where that search failed, with its params withheld.
    const { inside } = step;
    if (!found && inside && steps[i + 1]?.inside !== inside) last = runSteps(ctx, inside.steps);
  });
  return last ?? evaluate(ctx);
}

/** What is found again at one trial of a search (SearchStep.inside), and the circuit as it leaves it. It
 *  works on a copy of where the solve stands: only the trial the search lands on is kept (land). */
function runInside(given: SolveContext, inside: SearchInside): { ctx: SolveContext; pass: Pass } {
  const ctx: SolveContext = {
    ...given,
    at: { ...given.at },
    slope: { ...given.slope },
    unfound: new Map(given.unfound),
    failed: [...given.failed],
    pairs: new Map(given.pairs),
  };
  // Where something is not found, what is read can be withheld, so no answer is kept.
  if (given.unfound.size) return { ctx, pass: runSteps(ctx, inside.steps) };
  const known = ctx.again.get(inside) ?? new Map();
  ctx.again.set(inside, known);
  const key = JSON.stringify(inside.reads.map((id) => given.at[id]));
  const found = known.get(key);
  if (found) {
    Object.assign(ctx.at, found.at);
    Object.assign(ctx.slope, found.slope);
    for (const [id, pair] of found.pairs) ctx.pairs.set(id, pair);
    return { ctx, pass: evaluate(ctx) };
  }
  const pass = runSteps(ctx, inside.steps);
  if (!ctx.unfound.size) {
    const names = namesIn(inside.steps);
    const only = <T>(all: Iterable<[string, T]>): [string, T][] =>
      [...all].filter(([id]) => names.has(id));
    known.set(key, {
      at: Object.fromEntries(only(Object.entries(ctx.at))),
      slope: Object.fromEntries(only(Object.entries(ctx.slope))),
      pairs: new Map(only(ctx.pairs)),
    });
  }
  return { ctx, pass };
}

/** Every param that some steps find, with those found inside them. */
const namesIn = (steps: readonly SearchStep[]): Set<string> =>
  new Set(steps.flatMap((s) => [...s.names, ...(s.inside ? namesIn(s.inside.steps) : [])]));

/** A circuit as its solve leaves it. */
interface Solution {
  readonly report: Report;
  /** Where the searches of the top sheet started, where the simplified circuit gave them a start. */
  readonly start?: Start;
  /** Where the top sheet settled: the slope of each param's relation at its root (tolOf), and the
   *  most repetitions a set of its own params took, 0 where it has none. */
  readonly settled?: { slope: Readonly<Record<string, number>>; sweeps: number };
}

/** The circuit of a run ready to be calculated: what the run holds, what the structure gate withholds
 *  and the params not found. */
function calculationOf(
  { asked, circuit, gates, options }: Run,
  unfound: Iterable<string>,
): Calculation {
  const { imposed, perturb } = options;
  const unresolved = asked.resolveDevice?.ownDevice;
  return new Calculation(circuit, {
    withheld: new Set([...gates.withheld.keys(), ...[...unfound].map((id) => `p:${id}`)]),
    loops: gates.loops,
    ...(imposed ? { imposed } : {}),
    ...(perturb
      ? {
          perturb: {
            level: perturb.device === OWN_DEVICE ? '' : `${perturb.device}${PATH_SEP}`,
            key: perturb.key,
            factor: perturb.factor,
          },
        }
      : {}),
    ...(unresolved ? { unresolved } : {}),
  });
}

/**
 * Finds every solved param of a circuit: every param of a sheet or of a block that carries a
 * `designConstraint` (a `hold` becomes one in a corner check) or a `solveFor`. One whose relation says
 * what it equals is calculated with everything else (see calculate in structure.ts). Each other one
 * has a relation that must read zero and a range the author states, and, on the top sheet, where it
 * is a wire's level, the range the wiring puts its wire in (searchRanges). It is found by
 * one-unknown searches: the author's range first, then the rest of the wiring's (searchStaged,
 * searchWith). An author's range wholly outside the wiring's is refused before anything is searched.
 *
 * There is one list of searches for the circuit, because a block is a part of it like any other:
 * which value is found before which follows from what reads what, not from the sheet that holds it.
 * The params are grouped by the structural analysis into sets that read each other, in the order
 * their relations read each other (searchPlan, runSteps): a device is read one quantity at a time, so
 * a relation that reads a device's gate voltage does not thereby read its current.
 *
 * The values a search starts from never come from the document: before anything is searched, every
 * searched param is placed at the middle of its range. So no stored value reaches any calculation of
 * the solve, and the answer is the same whatever the panel was showing.
 *
 * Settled is reported only after verification: every searched param's relation, read from the
 * calculation that is returned, within its tolerance — each param within its own tolerance of its
 * root (tolAt), by the slope its search read. That calculation has every searched param at its final
 * value; a relation a missed dependency left behind would show here.
 */
function solveTree(run: Run): Solution {
  const { circuit, gates, options, settings } = run;
  const sheets = new Map<string, OpenSheet>();
  const unknowns = new Map<string, Unknown>();
  const ctx: SolveContext = {
    run,
    settings,
    gates,
    sheets,
    unknowns,
    calc: calculationOf(run, []),
    last: {},
    budget: { left: settings.solveEvaluations },
    at: {},
    unfound: new Map(),
    failed: [],
    pairs: new Map(),
    slope: {},
    sweeps: 0,
    searchedEnds: new Map(),
    brackets: new Map(),
    seeded: new Set(),
    again: new Map(),
  };
  const levels = [...circuit.levels.values()].flatMap(({ path, at }) =>
    isLine(at) ? [] : [{ path, doc: at }],
  );
  for (const { path } of levels)
    sheets.set(path, {
      unknowns: [],
      outside: [],
      calculated: [],
      unsearched: new Map(),
      together: new Set(),
    });
  for (const { path, doc } of levels) refuseUnsearchable(ctx, path, doc);
  const { sides } = ctx.calc.order;
  for (const { path, doc } of levels) {
    const open = doc.params
      .filter((p) => {
        const id = `${path}${p.name}`;
        return (
          engineSolved(p) &&
          !ctx.unfound.has(id) &&
          !gates.withheld.has(`p:${id}`) &&
          !isImposed(options.imposed, id)
        );
      })
      .map((p) => unknownOf(doc, path, p, run.ranges));
    const sheet = sheets.get(path) as OpenSheet;
    sheet.calculated = open.filter((u) => sides.get(u.id)?.calculated);
    sheet.unknowns = open.filter((u) => !sides.get(u.id)?.calculated);
    for (const u of sheet.unknowns) unknowns.set(u.id, u);
  }
  // A solved param whose relation reads what a block that is not evaluated would provide (directly,
  // or through a device or an equation) is not searched: no value of it gives that block a value.
  // It waits on the block, as every other reader does, and the block's own item says why.
  withholdReaders(ctx, unknowns.keys(), true);
  for (const [path, sheet] of sheets)
    sheet.unknowns = sheet.unknowns.filter((u) => {
      const open = !ctx.unfound.has(`${path}${u.p.name}`);
      if (!open) unknowns.delete(u.id);
      return open;
    });
  const top = sheets.get('') as OpenSheet;
  refuseOutside(ctx, top);
  ctx.calc = calculationOf(run, ctx.unfound.keys());

  // A param held at the simplified circuit's value while the others of its group are searched only
  // where the full circuit's wiring allows that value; anywhere else at the middle of its range.
  const start = run.start ? startInWiring(ctx, top, run.start) : undefined;
  for (const u of unknowns.values()) {
    const from = start?.held[u.id];
    ctx.at[u.id] = from ?? middleOf(u);
    if (from !== undefined) ctx.seeded.add(u.id);
  }
  const steps = searchPlan(circuit.graph, [...unknowns.keys()]);
  const markTogether = ({ names, inside }: SearchStep): void => {
    if (names.length > 2)
      for (const id of names) sheets.get(sheetOf(id))?.together.add(id.slice(sheetOf(id).length));
    inside?.steps.forEach(markTogether);
  };
  steps.forEach(markTogether);

  let pass = runSteps(ctx, steps);
  // Every param that landed is read again: one whose relation reads a value a later search moved is
  // off its tolerance, and is not found. Where a search failed, one that reads a param not found
  // gives no number here, and withholdReaders withholds it.
  const { solveTolRel } = settings;
  const off = [...unknowns.values()].filter(
    (u) =>
      !ctx.unfound.has(u.id) &&
      !holdsAt(u, pass, ctx.slope, solveTolRel) &&
      (!ctx.failed.length || relationAt(pass, u) !== undefined),
  );
  for (const { path } of levels) {
    const own = off.filter((u) => u.path === path);
    if (own.length) ctx.failed.push(offTolerance(ctx, path, own, pass));
  }
  for (const u of off) ctx.unfound.set(u.id, { level: u.path, name: u.p.name });
  // The values of the params not found are trial values, not answers, and so is everything
  // calculated from them. So the circuit is calculated once more without them: what reads one,
  // directly or through other values, has no number, and what reads none of them reads the same.
  // It needs no budget: only a search stops on a budget that ran out.
  const without = (): Pass => {
    withholdReaders(ctx, unknowns.keys());
    return evaluate(ctx);
  };
  if (ctx.unfound.size) pass = without();
  while (refuseBeyondWires(ctx, top, pass)) pass = without();
  const report = new Report(pass, ctx);
  return {
    report,
    ...(start ? { start } : {}),
    ...(report.at('').res.solve?.kind === 'settled'
      ? { settled: { slope: ctx.slope, sweeps: ctx.sweeps } }
      : {}),
  };
}

/**
 * Refuses the first param of the top sheet, in the order they are calculated, that its relation gives a
 * value beyond the range that the nodes around it permit: no circuit has that voltage, whether or not
 * a transistor reads it. It is not found, and a search that read it failed or landed because of it,
 * so what that search found is not an answer either. Whether there was one.
 */
function refuseBeyondWires(ctx: SolveContext, { calculated }: OpenSheet, pass: Pass): boolean {
  const { graph } = ctx.run.circuit;
  const { cell } = ctx.calc.order;
  const { solveTolRel } = ctx.settings;
  const place = new Map(ctx.calc.order.steps.map((s, i) => ['cell' in s ? s.cell : -1, i]));
  const placeOfParam = (u: Unknown): number => place.get(cell.get(`p:${u.id}`) as number) as number;
  for (const u of [...calculated].sort((a, b) => placeOfParam(a) - placeOfParam(b))) {
    const x = solvedAt(pass, u);
    const wires = u.range.wiring?.range;
    if (x === undefined || !wires || ctx.unfound.has(u.id)) continue;
    const tol = tolAt(u, x, solveTolRel);
    if (x >= wires[0] - tol && x <= wires[1] + tol) continue;
    const from = { level: u.path, name: u.p.name };
    const rests = restsOn(graph, (r) => (r.determines === `p:${u.id}` ? [u.id] : []));
    const relations = relationsOf(graph);
    const reads = (id: string): boolean => {
      const relation = relations.get(`p:${id}`);
      return relation !== undefined && rests(relation).has(u.id);
    };
    const kept = ctx.failed.filter(
      (f) => !failedParams(f.failure).some((n) => reads(`${f.path}${n}`)),
    );
    ctx.failed.splice(0, ctx.failed.length, ...kept);
    for (const id of ctx.unfound.keys()) if (reads(id)) ctx.unfound.set(id, from);
    ctx.unfound.set(u.id, from);
    ctx.failed.push({
      path: u.path,
      param: u.p.name,
      ...failOn({
        kind: 'not-determined',
        data: {
          why: 'beyond-wires',
          names: [u.p.name],
          message:
            `${u.what}: the statements of the sheet give ${valueText(u, x)}, and the nodes around it ` +
            `permit ${valueText(u, wires[0])} to ${valueText(u, wires[1])}`,
          beyond: { value: x, wires, ...(u.p.unit !== undefined ? { unit: u.p.unit } : {}) },
        },
      }),
    });
    ctx.calc = calculationOf(ctx.run, ctx.unfound.keys());
    delete ctx.last.pass;
    return true;
  }
  return false;
}

/** The failure of the params `off` of the sheet at `path`, whose relations read off their tolerance
 *  in `pass`. */
function offTolerance(
  ctx: SolveContext,
  path: string,
  off: readonly Unknown[],
  pass: Pass,
): Failed {
  const { solveTolRel: tolRel } = ctx.settings;
  return {
    path,
    ...failOn({
      kind: 'did-not-settle',
      data: {
        members: off.map((u) => searchDataOf(ctx, u, [])),
        simplifications: [],
        why: {
          kind: 'verification',
          tolRel,
          off: off.map((u) => {
            const { lhs, rhs } = relationSides(pass, u);
            const x = solvedAt(pass, u);
            return {
              name: u.p.name,
              ...(lhs !== undefined ? { lhs } : {}),
              ...(rhs !== undefined ? { rhs } : {}),
              tolerance: tolOf(u, pass, ctx.slope, tolRel),
              ...(x !== undefined && u.least <= Math.abs(x) && Math.abs(x) < u.span
                ? { ofValue: true as const }
                : {}),
            };
          }),
        },
      },
    }),
  };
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

/** Each declaration of a simplified circuit with the drain voltage that it reads in `pass`. */
const readsOf = (pass: Pass): Map<Declaration, SimplificationRead> =>
  new Map(
    pass.of.circuit.declared.map((d): [Declaration, SimplificationRead] => {
      const { name, at, vds } = d;
      if (vds === 'own-gate') return [d, { name, vds, at }];
      const values = valuesAt(pass, d.level);
      const v = evalFinite(vds, values, scalarScope(values), NO_WARN, 'simplification vds');
      return [d, { name, vds: v ?? NaN, at }];
    }),
  );

/**
 * The sheet solved on its simplified circuit (see SimplifiedReport), before the full circuit is:
 * each device a declaration covers is read as it says (openCircuit), and the solved params are
 * searched in the structural analysis's order, the sheet's own one at a time. `run` is the full
 * circuit's. This one has a budget of its own, so the full circuit's budget is untouched. The full
 * circuit reads one thing back: where every solved param was found here, its own searches start
 * from these values (simplifiedStart). What this costs on the full circuit is read once that is
 * solved (withFullCircuit).
 */
function simplifiedReport(full: Run): Simplified {
  const { settings, gates, ranges } = full;
  const asked: Asked = { ...full.asked, circuit: 'simplified' };
  const { doc } = asked;
  const circuit = openCircuit(asked);
  // The sheet's own solved params in the order the structural analysis gives under the
  // simplification covering the sheet. A group they leave together is not searched here. A param
  // whose relation does not read it is refused by the full circuit's solve, once; here it is held
  // at its value and left out, as no search of it would single anything out.
  const refused = doc.params.filter((p) => gates.unread.has(p.name)).map((p) => p.name);
  const held = Object.fromEntries(
    doc.params.flatMap((p) =>
      refused.includes(p.name) && Number.isFinite(p.value) ? [[p.name, p.value]] : [],
    ),
  );
  const run: Run = {
    asked,
    circuit,
    settings,
    gates,
    ranges,
    options: Object.keys(held).length ? { imposed: held } : {},
  };
  const own = doc.params.map((p) => p.name).filter((n) => !refused.includes(n));
  const sets = searchSets(circuit.graph).map((s) => s.filter((n) => own.includes(n)));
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
  const solution = solveTree(run);
  const reads = readsOf(solution.report.pass);
  const { res } = solution.report.at('');
  const items = (res.items ?? []).filter(
    (i) =>
      (i.kind === 'search' && !(i.path.length === 0 && refused.includes(i.name))) ||
      i.kind === 'device',
  );
  const values = Object.fromEntries(
    Object.entries(solvedValuesIn(doc, res)).filter(([n]) => !refused.includes(n)),
  );
  // A simplification often makes a relation odd about zero (an ideal mirror's current error), and
  // the root finder stops within its tolerance of that root, not on it. Where zero lies inside the
  // range the search covered, a root within the search's own tolerance at zero (tolAt) is shown
  // as zero. Where zero lies outside that range, it is no value the param can take, and the root
  // is shown as found. Only the value shown is rounded: the full circuit starts from, and is held
  // at, the root itself.
  const shownOf = (n: string, v: number): number => {
    const i = items.find((i) => i.kind === 'search' && !i.path.length && i.name === n);
    const a = i?.status === 'ok' ? i.attributes : undefined;
    const p = doc.params.find((q) => q.name === n);
    if (a?.kind !== 'search' || !p) return v;
    const [lo, hi] = a.range.range;
    const tol = tolAt(unknownOf(doc, '', p, ranges), 0, settings.solveTolRel);
    return lo < 0 && 0 < hi && Math.abs(v) < tol ? 0 : v;
  };
  const shown = Object.fromEntries(Object.entries(values).map(([n, v]) => [n, shownOf(n, v)]));
  const found = !solveFailedIn(res) && items.every((i) => i.status === 'ok');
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
    items,
    values: found ? shown : {},
    order,
    ...(changed.length ? { changed } : {}),
  };
  const units = found ? unitsOfSolved(doc, '', values) : {};
  if (Object.keys(units).length) report.units = units;
  return { circuit, reads, report, solution, values: found ? values : {} };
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
  const { asked, settings, ranges } = run;
  const { doc } = asked;
  const { sides } = full.report.pass.of.order;
  const isCalculated = (n: string): boolean => sides.get(n)?.calculated === true;
  // One that its relation gives starts nowhere: nothing searches for it.
  const own = doc.params.filter((p) => engineSolved(p) && !isCalculated(p.name)).map((p) => p.name);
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
      grouped: searchSets(run.circuit.graph)
        .map((set) => set.filter((n) => own.includes(n)))
        .filter((set) => set.length > 2)
        .flat(),
    },
  };
  if (report.outcome !== 'found' || !simplified) return withStart;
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
    if (!engineSolved(p) || !(p.name in values) || !(p.name in slope)) continue;
    const u = unknownOf(doc, '', p, ranges);
    const { lhs, rhs } = relationSides(at, u);
    if (lhs === undefined || rhs === undefined) continue;
    const unit = sidesUnit(doc, u.lhs, u.rhs);
    cost.push({
      name: p.name,
      field: fieldOf(u),
      relation: { lhs: u.lhs, rhs: u.rhs },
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

/** Each transistor of a calculation that is not sized, by its path, with its read beyond its table
 *  where that is why. One that waits on a value with no number is not here, because it follows from
 *  what leaves that value without one. */
const unsizedIn = (pass: Pass): { device: string; outside?: OutsideTable }[] =>
  [...pass.of.circuit.levels.keys()].flatMap((path) => {
    const report = pass.sized.get(path)?.report;
    if (!report || report.ok) return [];
    if (missingBehind(pass, statementOf(pass, path, report.given)).cells.size) return [];
    const device = path.slice(0, -PATH_SEP.length);
    const o = report.outside?.[0];
    return [{ device, ...(o ? { outside: { ...o, device: device || OWN_DEVICE } } : {}) }];
  });

/** The statement of a transistor's line about the quantity that left it without a size, if one did. */
function statementOf({ of: { order } }: Pass, path: string, quantity?: string): Reading[] {
  const cell = order.cell.get(`s:${path}${quantity}`);
  const step = cell === undefined ? undefined : order.givenBy.get(cell);
  return step?.kind === 'statement' ? [step.reading] : [];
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
 * Evaluate a doc that declares an operating range: the base run, then one more complete
 * evaluation per range end with that end's params overridden. Every run — base and each end —
 * takes the default budget of a fresh top-level call: each is a complete evaluation with its own
 * solves to close, and sharing one pool sized for a single solve would starve the later runs into
 * phantom failures. Cost is therefore at most (1 + range-end count) full evaluations, the price
 * of a swept sample never disagreeing with the same numbers evaluated alone. A base run that did
 * not stand costs one, for the reason below.
 *
 * Two questions, answered apart. The result's verdict says what the design is where it is sized.
 * Each end's verdict says what that design, HELD FIXED (see coverage.ts), is there — conditional on
 * there being a design at all. Where the base run sizes the design, it has one when every device,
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
 * held at every end too, and marked so on each end's list.
 */
function evaluateWithRange(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  opts: EvaluateOptions,
): SheetResult {
  const base = opts.centre ?? evaluateNode(doc, table, resolveDevice, opts);
  const rangeEnds = rangePoints(doc).filter(
    (e) => opts.rangePoint === undefined || e.name === opts.rangePoint,
  );
  if (opts.cornerCheck !== true && !hasDesign(base.items ?? [])) {
    // No `set`: no end is asked about hardware the base run did not land on.
    const items = notCalculated(base.items ?? []);
    return { ...base, rangeEnds: rangeEnds.map((e) => unrunEnd(e, { items })) };
  }
  // A design resting on an assumed voltage has no answer at a range end: holding a typed guess
  // fixed while the range moves around it measures the guess. Asked, and declined with the
  // reason — never run, so no outcome exists that could be mistaken for a finding.
  const assumed = opts.assumed ?? [];
  if (assumed.length) {
    const error = assumedLevelRefusal(assumed);
    const nodes = unwalkedReport(doc);
    const items = notCalculated(base.items ?? []);
    const reports = rangeEnds.map((e) =>
      unrunEnd(e, { error, ...(nodes ? { nodes } : {}), items }),
    );
    return { ...base, rangeEnds: reports };
  }
  const held: SizedHardware =
    opts.cornerCheck === true
      ? { doc, assumedSource: [], unrecorded: [] }
      : cornerCheckDoc(doc, base);
  const settings = opts.settings ?? DEFAULT_SETTINGS;
  const reports = rangeEnds.map((e) =>
    runRangeEnd(e, held, base, table, resolveDevice, settings, opts.imposed),
  );
  return {
    ...base,
    rangeEnds: reports,
    verdict: designVerdict(writtenOf(doc), base.items ?? [], reports, base.simplified?.items),
  };
}

/** A range end's verdict from its list (endVerdict), where the engine calculated the end. */
export const withVerdict = (
  items: readonly Item[] | undefined,
  doc: SheetDoc,
): { verdict?: Verdict<SizedVerdict> } => {
  const verdict = endVerdict(items, doc);
  return verdict ? { verdict } : {};
};

/** A corner's key on its report: each axis end, with the value it took where it gave one. */
const cornerOf = (point: RangePoint, set: Record<string, number>): CornerKey =>
  point.corner!.map((c) =>
    Number.isFinite(set[c.param]) ? { ...c, value: set[c.param] } : { ...c },
  );

/** A range end's report with nothing evaluated in it: no outcomes, no landing, no warnings, and
 *  whatever `extra` says (an error, the point asked about, the wiring report) over that. */
const unrunEnd = (point: RangePoint, extra: Partial<RangeEndReport> = {}): RangeEndReport => ({
  name: point.name,
  ...(point.corner ? { corner: cornerOf(point, extra.set ?? {}) } : {}),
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
 *  - anything else raised an error: its message;
 *  - the wiring states a wire twice: those statements. The design is sized, but stands by neither.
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

  const twice = (res.structure ?? []).filter((f) => f.why === 'wiring');
  return twice.length ? structureMessage(twice) : undefined;
}

/** Why a range end's `set` expression gives no number against the design run, by the withholding
 *  rule: a syntax error, with where the parser stops; a name that no entry declares; else a number
 *  that is not finite. */
function rangeEndCause(
  end: string,
  param: string,
  expr: unknown,
  values: Readonly<Record<string, number>>,
): Cause {
  const expression = typeof expr === 'string' ? expr : String(expr);
  const rangeEnd = { name: end, param, expression };
  const reason = 'did not evaluate to a finite number against the base result';
  const syntax = syntaxAt(expression);
  if (syntax)
    return {
      kind: 'cannot-evaluate',
      data: {
        why: 'syntax',
        name: expression,
        reason,
        syntax: { expression, ...syntax },
        rangeEnd,
      },
    };
  const undeclared = namesOf(expression).find(
    (n) =>
      !Object.prototype.hasOwnProperty.call(values, n) &&
      !Object.prototype.hasOwnProperty.call(CONSTANTS, n),
  );
  return {
    kind: 'cannot-evaluate',
    data:
      undeclared !== undefined
        ? { why: 'not-defined', name: undeclared, reason, rangeEnd }
        : { why: 'not-finite', name: expression, reason, rangeEnd },
  };
}

/** One range end: resolve its `set` expressions against the base result, re-evaluate the
 *  FIXED-HARDWARE form of the doc with those values (through evaluateNode, so the run cannot
 *  recurse into range ends), and report it with the verdict of its own items (endVerdict). Where the
 *  end's own entry gives no values to run at, nothing is evaluated: the end's one item is the
 *  failure of that entry, so its verdict is undetermined, and `error` says why. */
function runRangeEnd(
  rangeEnd: RangePoint,
  held: SizedHardware,
  base: SheetResult,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  settings: Settings,
  imposed: EvaluateOptions['imposed'],
): RangeEndReport {
  // Copied per report rather than shared: the transformation allocates one list for the whole
  // document, and a consumer that sorted or de-duplicated one report's copy in place would be
  // rewriting every sibling's at the same time.
  const assumed = held.assumedSource.length
    ? { assumedSource: [...held.assumedSource] }
    : undefined;
  const over: Record<string, number> = {};
  /** The wiring report of an end that nothing was evaluated at. */
  const unwalked = unwalkedReport(held.doc);
  // The error has no item of its own, so it is the failed sheet item of the end's own list.
  const unanswered = (error: string, cause: Cause): RangeEndReport => {
    const items: Item[] = [{ kind: 'sheet', path: [], name: '', status: 'failed', cause }];
    return unrunEnd(rangeEnd, {
      set: over,
      error,
      ...(unwalked ? { nodes: unwalked } : {}),
      ...assumed,
      items,
      ...withVerdict(items, writtenOf(held.doc)),
    });
  };
  // A named end reads every expression against the base result. A corner reads it against the base
  // result with each axis param at its value at this corner, set in the order the axes read each
  // other: an axis param not yet set is no value at all, never its design value.
  const values: Record<string, number> = { ...base.values };
  if (rangeEnd.corner) for (const c of rangeEnd.corner) delete values[c.param];
  const scope = scalarScope(values);
  const evalAt = (expr: string): number | undefined =>
    evalFinite(expr, values, scope, NO_WARN, `range end ${rangeEnd.name}`);
  const axes = new Map((held.doc.operatingAxes ?? []).map((a) => [a.param, a]));
  // `?? {}`: a half-written range end (no set) is validation's error to name; evaluate never
  // throws.
  for (const [param, expr] of Object.entries(rangeEnd.set ?? {})) {
    const v = evalAt(expr);
    if (v === undefined)
      return unanswered(
        `range end "${rangeEnd.name}": set ${param} = "${expr}" did not evaluate to a finite ` +
          `number against the base result`,
        rangeEndCause(rangeEnd.name, param, expr, values),
      );
    // At a corner the axis's two ends are read together: an axis whose low end lies above its high
    // end here claims no range at this corner, and the corner is not asked.
    const axis = rangeEnd.corner ? axes.get(param) : undefined;
    if (axis) {
      const atLo = rangeEnd.corner!.some((c) => c.param === param && c.end === 'lo');
      const other = atLo ? axis.hi : axis.lo;
      const w = evalAt(other);
      if (w === undefined)
        return unanswered(
          `range end "${rangeEnd.name}": the ${param} axis's ${atLo ? 'high' : 'low'} end "${other}" ` +
            `did not evaluate to a finite number against the base result`,
          rangeEndCause(rangeEnd.name, param, other, values),
        );
      const [lo, hi] = atLo ? [v, w] : [w, v];
      if (lo > hi) {
        const unit = held.doc.params.find((p) => p.name === param)?.unit;
        const message = `the ${param} axis runs from ${quantityText(lo)} down to ${quantityText(hi)} at this corner: its low end lies above its high end`;
        return unanswered(`range end "${rangeEnd.name}": ${message}`, {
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
    }
    over[param] = v;
    // Only axes chain: a later axis reads an earlier one's value at this corner. Every entry of a
    // named end reads the design point, so one entry never sees another's.
    if (axis) values[param] = v;
  }
  // A hold with no recorded value has nothing to be held at. Unreachable while the base run
  // stands (a hold that does not evaluate fails it), so this is the closed door behind that.
  if (held.unrecorded.length)
    return unanswered(
      `range end "${rangeEnd.name}": no design-point value was recorded for the hold expression of ` +
        held.unrecorded.join(', '),
      {
        kind: 'not-determined',
        data: {
          why: 'operating-range',
          names: [rangeEnd.name],
          unrecorded: [...held.unrecorded],
          message: `no design-point value was recorded for the hold expression of ${held.unrecorded.join(', ')}`,
        },
      },
    );
  const res = evaluateNode(withParams(held.doc, over), table, resolveDevice, {
    cornerCheck: true,
    settings,
    ...(imposed ? { imposed } : {}),
  });
  const err = whyUnmeasured(res);
  const outside = outsideIn(res);
  // The solved map is "where the range end LANDED" — a run with an `error` (a solve that never
  // landed, data read somewhere else) leaves values that must not be reported as a landing.
  const solved: Record<string, number> = {};
  if (err === undefined)
    for (const p of held.doc.params)
      if (engineSolved(p) && Number.isFinite(res.values[p.name]))
        solved[p.name] = res.values[p.name];
  // The run's warnings ride the report VERBATIM (never merged into the parent's), so the base
  // result's warning contract stays untouched.
  return {
    name: rangeEnd.name,
    ...(rangeEnd.corner ? { corner: cornerOf(rangeEnd, over) } : {}),
    set: over,
    checks: res.checks,
    ...(res.blocks ? { blocks: res.blocks } : {}),
    solved,
    ...(res.ranges ? { ranges: res.ranges } : {}),
    warnings: res.warnings,
    ...(res.items ? { items: res.items } : {}),
    ...withVerdict(res.items, writtenOf(held.doc)),
    ...(err !== undefined ? { error: err } : {}),
    ...(outside.length ? { outside } : {}),
    ...(res.nodes ? { nodes: res.nodes } : {}),
    ...assumed,
  };
}
