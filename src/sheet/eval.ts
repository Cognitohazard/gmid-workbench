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
import { isSupply, matchesOf } from '@gmid/circuit-drawing';
import { CONSTANTS } from '../constants';
import { fingerText, fingerWidthOf, isSameFinger } from '../finger';
import { scalarScope, namesOf, nodeVoltageName } from '../expr';
import { andList, fewNames } from '../units';
import {
  MAX_BLOCK_DEPTH,
  outsideIn,
  PATH_SEP,
  addressOf,
  axisEndName,
  withAddresses,
  PROVIDE_SEP,
  imposedIn,
  childPath,
  solvedValuesIn,
  engineSolved,
  prefixBlockWarning,
  lastSolveFailure,
  solveFailedIn,
  stands,
  splitProvide,
  withParams,
  rangePoints,
  type SimplificationCost,
  type SimplificationRead,
  type SimplifiedReport,
  OWN_DEVICE,
  devicesIn,
  withDots,
} from './types';
import {
  assumedLevelRefusal,
  idealBiasWarnings,
  cornerCheckDoc,
  type SizedHardware,
} from './coverage';
import { openCapacitances } from './capacitance';
import { countedIn } from './count';
import { givenBy, treeOf, type CircuitGraph } from './structure';
import { valuesAt, type Pass } from './calculate';
import {
  openCircuit,
  asStated,
  typedPoints,
  withPointsRead,
  withSearches,
  withTableSelectors,
  type Asked,
  type Circuit,
  type Declaration,
  type DeviceResolver,
} from './circuit';
import { deviceFor, devicesOf, tablesAsked, type OnDevice } from './devices';
import { fingerChoices, withFingers } from './fingers';
import { flatCircuit } from './flat';
import { lawIn } from './laws';
import { withItems } from './report';
import { chosenSolution, itemPath, listedIn, withOpenMisses } from './chosen';
import {
  readingSolved,
  structureGates,
  type StructureGate,
  type StructureGates,
  type StructureFinding,
} from './gate';
import { typedVoltages } from './depends';
import { duplicateNames, paramsOfTree } from './validate';
import { readerWarnings } from './reads';
import { DEFAULT_SETTINGS, settingsFrom, type Settings } from './settings';
import { atRangeEnd, keptWarnings } from './sized';
import { typedReadWarnings } from './typedreads';
import {
  hasDesign,
  isFoundOutside,
  isImposed,
  type Cause,
  type SizedVerdict,
  type Item,
  type Verdict,
} from './states';
import { isProof, ofSimplified } from './verdict';
import { outsideMessage, refusedIn, structureMessage } from './describe';
import { quantityText } from './quantity';
import { NO_WARN, evalFinite } from './scalar';
import {
  blockLists,
  runVerdict,
  endVerdict,
  notCalculated,
  inSheetNames,
  standingFindings,
  withFindings,
} from './items';
import {
  asLines,
  belowOf,
  fingerOn,
  formatOf,
  isLine,
  unsupportedPart,
  membersOf,
  placeOf,
  type LinedSheet,
  type TransistorLine,
  solvedRelation,
  partWord,
  type Member,
} from './lines';
import { formatProblems } from './nodes';
import { openedSheet } from './resolve';
import { expressionProblem, unitOfRelation } from './units';
import { repeatedStatements, unwalkedReport } from './wiring';
import type {
  TreeSizings,
  SheetBlockReport,
  SheetDoc,
  RangePoint,
  CornerKey,
  RangeEndReport,
  SheetResult,
} from './types';
import {
  type Run,
  type SolveOptions,
  separatedBy,
  declaresSimplification,
  unknownOf,
  tolAt,
  largestIn,
  relationSides,
  tolOf,
  type Solution,
  calculationOf,
  solveTree,
  unsizedIn,
} from './search';
import type { StartIn } from './severalpoints';
import { leavesPoint } from '../smallsignal/leaves';

export type { BindingNamer, DeviceResolver } from './circuit';

/** A resolver as bindDeclaredPolarity reads it: a binding's type is its table's, of any finger
 *  width. */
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
    polarityOf: (b) => {
      const [finger] = resolve?.fingers?.(b) ?? [];
      return resolve?.(b, finger)?.meta.polarity?.device;
    },
  };
};

/** The sheet as its transistors read the tables of a call: each with its finger width as a number, and
 *  each block that declares a channel type bound to the loaded device of that type. */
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
  doc: SheetDoc | LinedSheet,
  name: string,
  table: DeviceTable | undefined,
  resolve: DeviceResolver | undefined,
): number[] | undefined {
  const sheet = asLines(doc);
  if (!fingerChoices(sheet).has(name)) return undefined;
  const own = table && fingerWidthOf(table);
  const loaded = tablesAsked(boundTo(sheet, table, resolve).doc).flatMap(
    ({ device }) => resolve?.fingers?.(device) ?? (device === undefined ? (own ?? []) : []),
  );
  return [...new Set(loaded)].sort((a, b) => a - b);
}

/** A check passing by a smaller relative margin than this reads as a near-miss (amber): the
 *  default of Settings.nearMiss, 5% of the bound. */
export const AMBER_BAND = DEFAULT_SETTINGS.nearMiss;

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
function inheritedPolarityWarnings(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice?: DeviceResolver,
): QAWarning[] {
  // Read on the lines the engine evaluates: a block bound or withheld by its declared type is
  // not sized on its parent's table (bindDeclaredPolarity).
  const bound = boundTo(doc, table, resolveDevice).doc;
  return polarityMismatches(bound, { table }, resolveDevice, 0);
}

function polarityMismatches(
  doc: LinedSheet,
  around: OnDevice,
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
    const on = deviceFor(block, around, resolveDevice);
    if (on.without) continue;
    if (block.device === undefined) {
      const mismatch = inheritedPolarityMismatch(block, placeOf(child).line, on.table);
      if (mismatch) out.push(mismatch);
    }
    if (isLine(child)) continue;
    for (const w of polarityMismatches(child, on, resolveDevice, depth + 1))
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
function mixedProcessWarnings(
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
            `${partWord(block)} "${path}" reads ${t.id.device} of process ${other}, and the ` +
            `sheet's device is of process ${own}, so the design mixes two processes; bind the ` +
            `${partWord(block)} to a device of ${own}`,
          location: path,
        });
      if (!isLine(child)) walk(child, path + PATH_SEP, depth + 1);
    }
  };
  walk(doc, '', 0);
  return out;
}

/** One warning for each two transistors that are drawn to match and have different finger widths. The
 *  current of a transistor for each metre of its width depends on its finger width, so the ratio of
 *  their widths does not give the ratio of their currents. */
function unequalFingerWarnings(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice?: DeviceResolver,
): QAWarning[] {
  const sheet = boundTo(doc, table, resolveDevice).doc;
  const on = devicesOf(sheet, { table }, resolveDevice);
  const placed = flatCircuit(treeOf(sheet).levels.values()).devices.flatMap((d) => {
    const read = on.get(d.name)?.table;
    const polarity = d.line.polarity ?? read?.meta.polarity?.device ?? 'n';
    const finger = fingerOn(d.line, read);
    return read && finger !== undefined
      ? d.wires.map((nodes) => ({ name: d.name, device: read.id.device, finger, polarity, nodes }))
      : [];
  });
  const matches = matchesOf(
    placed,
    (node) => isSupply(node, placed),
    (a, b) => (placed[a].device === placed[b].device ? 1 : undefined),
  );
  const said = matches.flatMap(({ a, b }): [string, QAWarning][] => {
    const [x, y] = [placed[a], placed[b]];
    if (isSameFinger(x.finger, y.finger)) return [];
    const message =
      `${x.name} and ${y.name} are drawn to match, and their finger widths are ` +
      `${fingerText(x.finger)} and ${fingerText(y.finger)}. So the ratio of their currents is not ` +
      `the ratio of their widths. Give both the same finger width.`;
    return [
      [message, { rule: 'sheet-finger-width', severity: 'warning', message, location: y.name }],
    ];
  });
  return [...new Map(said).values()];
}

/** One warning for each table that some transistors are narrower than one finger of, which names a few of
 *  them. A sheet of a format without a key for a finger width is only asked for a table. */
function partFingerWarnings(doc: LinedSheet, res: TreeSizings): QAWarning[] {
  const found = new Map<string, { table: string; finger: number; on: string[] }>();
  const parts = devicesIn(res, ({ partFinger: table, Wf: finger }, on) =>
    table !== undefined && finger !== undefined ? [{ table, finger, on }] : [],
  );
  for (const { table, finger, on } of parts) {
    const id = `${table} ${finger}`;
    const known = found.get(id) ?? { table, finger, on: [] };
    found.set(id, known);
    known.on.push(on);
  }
  return [...found.values()].map(({ table, finger, on }) => {
    const [is, a, it] =
      on.length > 1 ? ['are', 'wider transistors', 'them'] : ['is', 'a wider transistor', 'it'];
    const fix = doc.fromFile
      ? `Give ${it} a narrower finger, or load a table for one.`
      : 'Load a table with a narrower finger.';
    // What the sheet itself sizes comes first, before its blocks.
    const names = on.map((name) => (name === OWN_DEVICE ? 'The transistor of the sheet' : name));
    return {
      rule: 'sheet-finger-width',
      severity: 'warning',
      message:
        `${fewNames(names)} ${is} narrower than one finger of the table ${table}, ` +
        `${fingerText(finger)}. The table describes ${a}. ${fix}`,
      location: on[0],
    };
  });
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

/**
 * A child that names no device is sized on its parent's table. Where that table declares a channel
 * type and the child's document states the other one — or states none and is read as n (see
 * SheetDoc.polarity) — the child is sized on the wrong kind of device: said, with the remedy. A
 * table that declares no polarity, or a child that sizes no device, has nothing to compare.
 */
function inheritedPolarityMismatch(
  member: Member,
  line: TransistorLine | undefined,
  table: DeviceTable | undefined,
): QAWarning | undefined {
  const tablePolarity = table?.meta.polarity?.device;
  if (!line || tablePolarity === undefined) return undefined;
  const declared = line.polarity;
  const read = declared ?? 'n';
  if (read === tablePolarity) return undefined;
  const a = (p: 'n' | 'p'): string => (p === 'n' ? `an n-channel` : `a p-channel`);
  const { name } = member;
  return {
    rule: 'sheet-polarity',
    severity: 'warning',
    message:
      partWord(member) === 'transistor'
        ? `transistor "${name}" names no table, so it is sized on the table of its sheet, which is ` +
          `${tablePolarity}-channel — the transistor is ${read}-channel, so give it ${a(read)} table`
        : `block "${name}" names no device, so it is sized on its parent's table, which declares ` +
          `${a(tablePolarity)} device; ` +
          (declared
            ? `its sheet declares polarity ${declared} — bind the block to ${a(declared)} device`
            : `its sheet declares no polarity and is read as n — declare the polarity it means, or ` +
              `bind the block to an n-channel device`),
    location: name,
  };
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
function gatesOf({ asked, circuit, options }: Omit<Run, 'gates'>): StructureGates {
  const { graph, levels, tree } = circuit;
  // The tree holds the sheet as the file states it, without the searches that its wiring needs.
  const { at: sheet } = tree.top;
  const file = !isLine(sheet) && sheet.fromFile ? asStated(sheet) : undefined;
  const imposed = Object.keys(options.imposed ?? {});
  let byImposed = GATES.get(graph);
  if (!byImposed) GATES.set(graph, (byImposed = new Map()));
  // A transistor with no table gives nothing, so what no relation gives then waits on it.
  const [noTable] = [...levels].flatMap(([path, { unread }]) =>
    [...unread].flatMap(([{ name }, { device }]) => (device ? [`${path}${name}${PATH_SEP}`] : [])),
  );
  const key = `${options.cornerCheck === true}:${imposed.join()}:${noTable ?? ''}`;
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
        without: new Map([...(count.without ?? []), ...openCapacitances(tree)]),
      }),
      ...(noTable === undefined ? {} : { noTable: { level: noTable, name: '' } }),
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
  // A sized design's lines are rewritten by the hold (its width fixed, its gate voltage read from
  // the table), which can turn a loop the author wrote as an identity into one of two statements:
  // the count reads the design as written, at the design point.
  const wiring = options.cornerCheck || file ? [] : wiringFindings(asked, circuit);
  if (!wiring.length) return gates;
  const top = gates.levels.get('') ?? NOTHING_WITHHELD;
  const problems = [...top.problems, ...wiring];
  return { ...gates, levels: new Map(gates.levels).set('', { ...top, problems }) };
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

const NOTHING_WITHHELD: StructureGate = {
  problems: [],
  params: new Set(),
  equations: new Set(),
  device: false,
  design: false,
};

/**
 * The nodes that the netlist states twice (repeatedStatements), as findings of the structure gate, read
 * on the full circuit with the tables of its transistors. Read once per graph, table and resolver.
 */
function wiringFindings(asked: Asked, circuit: Circuit): readonly StructureFinding[] {
  const { table, resolveDevice } = asked;
  const { graph } = circuit;
  let byTable = WIRING_FINDINGS.get(graph);
  if (!byTable) WIRING_FINDINGS.set(graph, (byTable = new WeakMap()));
  let byResolver = byTable.get(table ?? NO_KEY);
  if (!byResolver) byTable.set(table ?? NO_KEY, (byResolver = new WeakMap()));
  let found = byResolver.get(resolveDevice ?? NO_KEY);
  if (!found) {
    const solved = readingSolved(graph);
    found = repeatedStatements(circuit, (id) => !solved.has(id)).map((s) => ({
      why: 'wiring' as const,
      names: s.nodes,
      relations: s.statements,
    }));
    byResolver.set(resolveDevice ?? NO_KEY, found);
  }
  return found;
}

const WIRING_FINDINGS = new WeakMap<
  CircuitGraph,
  WeakMap<object, WeakMap<object, readonly StructureFinding[]>>
>();

const NO_KEY = {};

/** Whether a document's tree solves anything: a param of it or of a block below it that the engine
 *  solves. */
const solvesSomething = (doc: LinedSheet): boolean =>
  doc.params.some((p) => solvedRelation(p) !== undefined) ||
  doc.blocks.some((b) => b.doc !== undefined && solvesSomething(b.doc));

/** How close a solved param must be to its root, as a fraction of its value or of its stated
 *  range (see tolAt): the default of Settings.solveTolRel, which says why. */
export const SOLVE_TOL_REL = DEFAULT_SETTINGS.solveTolRel;

/** How many sweeps a set of solved params that depend on each other gets: the default of
 *  Settings.solveSweeps, which says why. */
export const SOLVE_SWEEPS = DEFAULT_SETTINGS.solveSweeps;

/**
 * Evaluate a sheet document — the single public entry. A doc that declares an operating
 * range dispatches to the range wrapper; everything else, the range-end runs themselves included,
 * goes through evaluateNode, which has no range branch, so range ends evaluate only at the top.
 * `opts.cornerCheck` marks a sized design asked about at another condition, and `opts.settings`
 * gives the tolerances and caps the whole evaluation runs under (see EvaluateOptions).
 */
export function evaluateSheet(
  authored: SheetDoc | LinedSheet,
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: EvaluateOptions = {},
): SheetResult {
  // A choice given to the search is evaluated at the value found for it (withFound).
  return evaluateLines(openedSheet(authored).doc, table, resolveDevice, opts);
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
  // A document in a format this app does not read is not evaluated: rebuilding its meaning from
  // keys this engine does not know would report on a design nobody wrote.
  if (formatOf(sheet) === 'unknown') {
    const warnings = formatProblems(sheet);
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
                declared: (sheet as { formatVersion?: unknown }).formatVersion,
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
      ...runVerdict(undefined, items),
    };
  }
  // A block that declares its channel type and would inherit a table of the other type is bound
  // to the one loaded device of its type, or withheld where none or several are, wherever the
  // resolver says which are loaded (bindDeclaredPolarity). Every evaluation of a sheet passes
  // here, so the design point, a checked condition, a sweep and a sensitivity read the same binding.
  const polar = boundTo(sheet, table, resolveDevice);
  const notes = polar.bound.map(polarityBindingNote);
  // An axis-sign selector a table sets reads the table's sign in the sheet itself, so nothing
  // read before the evaluation sees the typed value (withTableSelectors). A block bound above reads
  // the sign of the table it is bound to.
  const own = withTableSelectors(polar.doc, { table }, resolveDevice);
  // One list of assumed inputs for the whole question: the caller's, or else the document's own,
  // so the centre and the range ends of one evaluation never read two different lists. The
  // settings are read once here, held to their limits, and every node, solve, range end and
  // wiring walk of the evaluation reads that one value.
  const settings = settingsFrom(opts.settings ?? DEFAULT_SETTINGS);
  const { doc, asked, centre } = inTypedRanges(own, opts, (stated): Centre => {
    // The wiring of a sheet from a file says what is searched for (withSearches).
    const doc = withSearches({ doc: stated, table, resolveDevice });
    const asked = { ...opts, assumed: opts.assumed ?? typedVoltages(doc).assumed, settings };
    const centre = opts.centre ?? evaluateNode(doc, table, resolveDevice, asked, stated);
    return { doc, asked, centre };
  });
  // rangePoints reads only well-formed lists: evaluate never throws, and a malformed doc
  // (operatingRange or operatingAxes as a string or object — validation's problem) degrades to a
  // plain evaluation, not a TypeError.
  const res = rangePoints(doc).length
    ? evaluateWithRange(centre, doc, own, table, resolveDevice, asked)
    : centre;
  notes.push(...readerWarnings(doc, res));
  // A sized design keeps its widths at each condition it is checked at.
  if (asked.cornerCheck !== true) notes.push(...partFingerWarnings(doc, res));
  return { ...res, warnings: inSheetNames(sheet, [...res.warnings, ...notes]) };
}

/** A sheet calculated at its own operating point, without the ends of its range. */
interface Centre {
  readonly doc: LinedSheet;
  readonly asked: EvaluateOptions;
  readonly centre: SheetResult;
}

/**
 * A sheet calculated in the way that keeps the operating points of its transistors in their typed ranges. A
 * transistor whose width and current are known gives its gm/ID, so this is read first. Only where one of these
 * is outside its typed range, all of them are searched for in their ranges. Where a search finds nothing, the
 * values that were read stand. A run beside a known design reads what that design did not search for.
 */
function inTypedRanges(
  sheet: LinedSheet,
  { imposed, perturb, near }: EvaluateOptions,
  calculate: (stated: LinedSheet) => Centre,
): Centre {
  const given = Object.keys(imposed ?? {});
  const read = withPointsRead(sheet, given);
  const typed = typedPoints(read);
  if (!typed.length) return calculate(read);
  const searched = (names: readonly string[]): Centre =>
    calculate(withPointsRead(sheet, [...given, ...names]));
  const beside = near ?? (perturb && imposed);
  if (beside) return searched(typed.filter((name) => Object.hasOwn(beside, name)));
  const first = calculate(read);
  const missed = ({ centre }: Centre): Item[] =>
    (centre.items ?? []).filter((i) => i.status !== 'ok' && typed.includes(itemPath(i)));
  const haveNumbers = (items: readonly Item[]): boolean =>
    items.every((i) => i.status === 'failed' && isFoundOutside(i.cause));
  const outside = missed(first);
  if (!outside.length) return first;
  const second = searched(typed);
  return haveNumbers(missed(second)) || !haveNumbers(outside) ? second : first;
}

/** How a caller asks evaluateSheet about a document. */
export interface EvaluateOptions extends SolveOptions {
  /** The assumed DC inputs the design rests on (typedVoltages). Where any are listed the point is
   *  undetermined, though its wiring is still checked, and no range end is run. Absent, the
   *  document's own list is read, so the centre and the range ends agree. */
  assumed?: readonly string[];
  /** The tolerances and caps to evaluate under (see Settings). Absent: DEFAULT_SETTINGS. */
  settings?: Settings;
  /** Keep each sized block's full operating point on its report (SheetBlockReport.point). Asked
   *  for by the run a designer reads, the design where it is sized; left off by sweeps, held
   *  conditions and range ends, which would otherwise hold one point per device per evaluation. */
  operatingPoint?: boolean;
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
 * read on that settled design: the blocks', then the top's own circuit (Report.withWiring)
 * — so a solver probe's intermediate value is never a wiring disagreement, and a point with no
 * sized design reports not-evaluated rather than findings (see withoutWiring).
 * A sized design (`opts.cornerCheck`) also says, once per gate a hold keeps at its design-point
 * value, that the figures rest on that gate not moving (idealBiasWarnings).
 * `stated` is `doc` without the searches that its wiring needs (withSearches), because the simplified
 * circuit needs others.
 */
function evaluateNode(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  opts: EvaluateOptions = {},
  stated: LinedSheet = doc,
): SheetResult {
  const settings = opts.settings ?? DEFAULT_SETTINGS;
  const asked: Asked = { doc, table, resolveDevice };
  const opened = { asked, circuit: openCircuit(asked), settings, options: opts };
  const run: Run = {
    ...opened,
    gates: gatesOf(opened),
  };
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
  const first = solveTree(from);
  // A run that holds values, or that is told where to search, keeps the solution it finds. So does one that holds
  // hardware, except where this has several operating points.
  if (opts.imposed || opts.perturb || opts.near || opts.parts)
    return { ...resultOf(first), ...listedIn(first) };
  const solve = (parts: StartIn): Solution => solveTree({ ...from, options: { ...opts, parts } });
  const res = chosenSolution({ first, resultOf, solve }, opts.cornerCheck);
  const isLeft = leavesPoint(run.circuit, solvedValuesIn(res));
  return isLeft ? { ...res, leavesPoint: 'not-compared' } : res;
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
  const simplified = simple ? withFullCircuit(run, simple, solution) : undefined;
  const solved = solution.report.at('').res;
  // A corner check asks a design that was sized elsewhere, so its design point is read as a range
  // end is (endVerdict).
  // Each block's own list is the run's list under its path, and its verdict is read from it.
  const top = (of: SheetResult): SheetResult => {
    const r = withOpenMisses(of, solution);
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
      return { ...rest, ...runVerdict(doc, r.items ?? [], { held: true }) };
    }
    if (!simplified && r === of) return listed;
    const verdict = runVerdict(doc, r.items ?? [], { simplified: other });
    return { ...listed, ...(simplified ? { simplified } : {}), ...verdict };
  };
  const idealBiases = opts.cornerCheck
    ? [
        ...idealBiasWarnings(doc),
        ...typedReadWarnings(doc, solved, settings.kclTolRel),
        ...keptWarnings(doc, solved.values),
      ]
    : [];
  const imposedNote = imposedWarnings(solved, opts.imposed);
  const res =
    idealBiases.length || imposedNote.length
      ? { ...solved, warnings: [...solved.warnings, ...idealBiases, ...imposedNote] }
      : solved;
  const keepPoint = opts.operatingPoint === true;
  // The wiring is read only where there is a sized design to read it on.
  const sized = stands(res) && !outsideIn(res).length;
  const out = solution.report.withWiring(res, sized, settings, keepPoint);
  // The list that the solve wrote stands where the wiring adds no finding to it.
  const listed = out.warnings === solved.warnings && out.blocks === solved.blocks;
  return top(
    listed && !opts.assumed?.length
      ? out
      : withItems(doc, out, { tree: circuit.tree, path: '' }, opts.assumed),
  );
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

/** Each declaration of a simplified circuit with the drain voltage that it reads in `pass`. A sheet file
 *  gives its size. */
const readsOf = (pass: Pass): Map<Declaration, SimplificationRead> => {
  const { top, declared } = pass.of.circuit;
  const isSize = !isLine(top.at) && top.at.fromFile;
  return new Map(
    declared.map((d): [Declaration, SimplificationRead] => {
      const { name, at, vds } = d;
      const where = { at, ...(d.isTransistor ? { isTransistor: true as const } : {}) };
      if (vds === 'own-gate') return [d, { name, vds, ...where }];
      const values = valuesAt(pass, d.level);
      const v = evalFinite(vds, values, scalarScope(values), NO_WARN, 'simplification vds') ?? NaN;
      return [d, { name, vds: isSize ? Math.abs(v) : v, ...where }];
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
  const solution = solveTree(run);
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
  for (const { p, id } of paramsOfTree(full.asked.doc)) {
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
      const path = node.slice('n:'.length).split(PROVIDE_SEP);
      const name = nodeVoltageName(path.pop() as string);
      return [[...path, name].join(PATH_SEP)];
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
    const largest = largestIn(pass, { id });
    const path = id.split(PATH_SEP);
    const name = path.pop() as string;
    const law = lawIn(circuit, id.slice(0, -name.length), name);
    return !law || Math.abs(lhs - rhs) <= tolRel * largest ? [] : [{ path, law }];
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
  const own = doc.params
    .filter((p) => solvedRelation(p) && !isCalculated(p.name))
    .map((p) => p.name);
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
    if (!solvedRelation(p) || !(p.name in values) || !(p.name in slope)) continue;
    const u = unknownOf(doc, '', p, full.ranges);
    const { lhs, rhs } = relationSides(at, u);
    if (lhs === undefined || rhs === undefined) continue;
    const law = lawIn(run.circuit, '', p.name);
    const isVoltage = law?.kind === 'gate' || law?.kind === 'drop';
    const unit = isVoltage ? 'V' : unitOfRelation(doc, u.lhs, u.rhs);
    cost.push({
      name: p.name,
      field: u.field,
      relation: { lhs: u.lhs, rhs: u.rhs, ...(law ? { law } : {}) },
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
 * is where it is sized. Each end's says what that design, HELD FIXED (see coverage.ts), is there —
 * conditional on there being a design at all. The result's `verdict` is the one over all of these
 * points (sheetVerdictOf). Where the base run sizes the design, it has one when every device,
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
): SheetResult {
  const rangeEnds = rangePoints(doc).filter(
    (e) => opts.rangePoint === undefined || e.name === opts.rangePoint,
  );
  const withEnds = (ends: RangeEndReport[]): SheetResult => ({
    ...base,
    rangeEnds: ends,
    ...runVerdict(doc, base.items ?? [], {
      ends,
      simplified: base.simplified?.items,
      held: opts.cornerCheck === true,
    }),
  });
  if (opts.cornerCheck !== true && !hasDesign(base.items ?? [])) {
    // No `set`: no end is asked about hardware the base run did not land on.
    const items = notCalculated(base.items ?? []);
    return withEnds(rangeEnds.map((e) => unrunEnd(e, { items })));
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
    return withEnds(reports);
  }
  const held: SizedHardware =
    opts.cornerCheck === true
      ? { doc: stated, assumedSource: [], unrecorded: [] }
      : cornerCheckDoc(stated, base);
  const settings = opts.settings ?? DEFAULT_SETTINGS;
  const reports = rangeEnds.map((e) =>
    runRangeEnd(e, held, base, table, resolveDevice, settings, opts.imposed),
  );
  return withEnds(reports);
}

/** A range end's verdict from its list (endVerdict), where the engine calculated the end. */
export const withVerdict = (
  items: readonly Item[] | undefined,
  doc: SheetDoc | LinedSheet,
): { verdict?: Verdict<SizedVerdict> } => {
  const verdict = endVerdict(items, asLines(doc));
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
  const expression = doc.fromFile ? withDots(read) : read;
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
      ...withVerdict(items, held.doc),
    });
  };
  // A named end reads every expression against the base result. A corner reads it against the base
  // result with each axis param at its value at this corner, set in the order the axes read each
  // other: an axis param not yet set is no value at all, never its design value.
  const values: Record<string, number> = { ...base.values };
  if (rangeEnd.corner) for (const c of rangeEnd.corner) delete values[c.param];
  const scope = scalarScope(values);
  const evalAt = (expr: string): number | undefined =>
    expressionProblem(held.doc, expr)
      ? undefined
      : evalFinite(expr, values, scope, NO_WARN, `range end ${rangeEnd.name}`);
  const axes = new Map((held.doc.operatingAxes ?? []).map((a) => [a.param, a]));
  // `?? {}`: a half-written range end (no set) is validation's error to name; evaluate never
  // throws.
  for (const [param, expr] of Object.entries(rangeEnd.set ?? {})) {
    const v = evalAt(expr);
    if (v === undefined)
      return unanswered(
        `range end "${rangeEnd.name}": set ${addressOf(param)} = "${withAddresses(expr)}" did not evaluate to a finite ` +
          `number against the base result`,
        rangeEndCause(held.doc, rangeEnd.name, param, expr, values),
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
          `range end "${rangeEnd.name}": the ${addressOf(param)} axis's ${atLo ? 'high' : 'low'} end "${withAddresses(other)}" ` +
            `did not evaluate to a finite number against the base result`,
          rangeEndCause(
            held.doc,
            axisEndName({ param, end: atLo ? 'hi' : 'lo' }),
            param,
            other,
            values,
          ),
        );
      const [lo, hi] = atLo ? [v, w] : [w, v];
      const unit = held.doc.params.find((p) => p.name === param)?.unit;
      // A sheet file claims the design point as a point of its range. An end that it leaves out is at the
      // design point, so there the other end is the wrong one, whatever the order of the two.
      const value = base.values[param];
      const reversed = lo > hi && value !== lo && value !== hi;
      if (held.doc.fromFile && !reversed && (value < lo || value > hi)) {
        const message = `the operating range of ${addressOf(param)} does not hold its value, ${quantityText(value, unit)}`;
        return unanswered(`range end "${rangeEnd.name}": ${message}`, {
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
  const doc = withSearches({
    doc: withParams(atRangeEnd(held.doc, over), over),
    table,
    resolveDevice,
  });
  const res = evaluateNode(doc, table, resolveDevice, {
    cornerCheck: true,
    settings,
    ...(imposed ? { imposed } : {}),
  });
  const err = whyUnmeasured(res);
  const outside = outsideIn(res);
  // The run's warnings ride the report VERBATIM (never merged into the parent's), so the base
  // result's warning contract stays untouched.
  return {
    name: rangeEnd.name,
    ...(rangeEnd.corner ? { corner: cornerOf(rangeEnd, over) } : {}),
    set: over,
    checks: res.checks,
    ...(res.blocks ? { blocks: res.blocks } : {}),
    // A run with an error leaves values that are no solution at this end.
    solved: err === undefined ? { ...res.solved } : {},
    ...(res.ranges ? { ranges: res.ranges } : {}),
    warnings: res.warnings,
    ...(res.items ? { items: res.items } : {}),
    ...withVerdict(res.items, held.doc),
    ...pointIn(res),
    ...(err !== undefined ? { error: err } : {}),
    ...(outside.length ? { outside } : {}),
    ...(res.nodes ? { nodes: res.nodes } : {}),
    ...assumed,
  };
}
