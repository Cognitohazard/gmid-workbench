// The check of the wiring of a calculated circuit. The voltages between the terminals of each
// transistor are differences of node voltages (voltages.ts), so the transistors sit on one circuit by
// construction. What is left to check is what the sheet states beyond that: each statement about a
// voltage that gave no node is compared once with the two nodes, the currents at each node must
// balance, and the placements of one sizing must be at one operating point. Every number here is read
// from the calculation, and none is fed back into it. Pure; zero DOM.

import { andList, formatQuantity, UNIT_SPACE } from '../units';
import { scalarScope } from '../expr';
import type { QAWarning } from '../types';
import type { NodesReport, SheetBlockReport, SheetResult, WiringValues } from './types';
import {
  FORMAT_VERSION,
  META_PUBLISHED,
  OWN_DEVICE,
  TERMINALS,
  blockPath,
  childPath,
  deviceName,
  isObject,
  sheetScalars,
} from './types';
import { nodeRules, type NodeCurrent } from './balances';
import { statedAt, valuesAt, type Pass } from './calculate';
import type { Circuit, CircuitLevel } from './circuit';
import { componentId, type CurrentStatement } from './currents';
import {
  REF,
  carriesWiring,
  flatCircuit,
  flattened,
  portsOf,
  statesWiring,
  type FlatCircuit,
  type FlatDevice,
  type FlatElement,
} from './flat';
import { devicesOf } from './devices';
import { axesOf, formsOf, signsOf, sourceOf, valueIn } from './forms';
import { hasOpaque, linearForm, rankOf, type Poly } from './linear';
import {
  blockWires,
  formatOf,
  inNamesOfSheet,
  isLine,
  type LinedSheet,
  type Member,
  FINGER,
} from './lines';
import { selectorReads } from './nodes';
import { isVoltage, loopsOf, rowOf, type NodePlan, type VoltageLoop } from './plan';
import { percentText, quantityText } from './quantity';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import type { Level } from './structure';
import { STATEMENT_KINDS, byStatement, formOf, nodeId, type VoltageStatement } from './voltages';

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** What a reader is told about the closure error, in these words wherever it is reported. */
export const CLOSURE_NOTE =
  'The closure error is the largest residual of a loop in this canonical basis of the relations, ' +
  'and nothing more: it is not an uncertainty on any node voltage. A loop that uses k chords can ' +
  'sum to k times the tolerance, so inside a block that closes, a node voltage read along another ' +
  'path, or two node voltages the sheet holds compared along a path through several chords, can ' +
  'differ by more than the tolerance; each derived node voltage is reported with the path it was ' +
  'derived along.';

/** A voltage as the messages quote one: to four significant figures, with an SI prefix below a
 *  tenth of a volt. */
const volts = (v: number, digits = 4): string => quantityText(v, 'V', digits);

/** A current as a reader reads one: an SI prefix, `10 µA` rather than `0.00001 A`. */
const amps = (i: number): string => formatQuantity(i, 'A');

// The loops ----------------------------------------------------------------------------------------

/** A statement that is compared with its two nodes, which are in the order of their names. */
interface Misfit {
  readonly by: VoltageStatement;
  readonly a: string;
  readonly b: string;
  /** V(a) - V(b), as the statement says, and by how much the nodes differ from it. */
  readonly value: number;
  readonly residual: number;
  /** Every statement on the loop, this one among them. */
  readonly cycle: readonly VoltageStatement[];
}

/** Loops that share a statement. Where one of them does not close, no node on them has a voltage that
 *  the sheet states in one way. */
interface LoopBlock {
  readonly statements: readonly VoltageStatement[];
  readonly loops: readonly Misfit[];
  readonly error: number;
}

/** Whether the loops of a circuit are compared. Where the sheet lists its transistors as lines, it
 *  states its degrees of freedom one by one, so a voltage too many is a question of their count and not
 *  of a tolerance on a loop. */
const comparesLoops = (tree: Circuit['tree']): boolean =>
  ![...tree.levels.values()].some(({ line }) => line && inNamesOfSheet(line));

/** The loops of a plan with the misfit of each, by the value of each statement. A loop with a statement
 *  that has no value is left out. */
export function blocksOf(
  plan: NodePlan,
  valueOf: (s: VoltageStatement) => number | undefined,
): LoopBlock[] {
  let blocks: { statements: Set<VoltageStatement>; loops: Misfit[] }[] = [];
  for (const { by, around } of loopsOf(plan)) {
    const own = new Set([...around.keys(), by]);
    if ([...own].some((s) => valueOf(s) === undefined)) continue;
    let apart = -(valueOf(by) as number);
    for (const [s, k] of around) apart += k * (valueOf(s) as number);
    const flip = cmp(by.a, by.b) > 0 ? -1 : 1;
    const loop: Misfit = {
      by,
      a: flip === 1 ? by.a : by.b,
      b: flip === 1 ? by.b : by.a,
      value: flip * (valueOf(by) as number),
      residual: flip * apart,
      cycle: [...own].sort(byStatement),
    };
    const shares = ({ statements }: (typeof blocks)[number]): boolean =>
      loop.cycle.some((s) => statements.has(s));
    const joined = blocks.filter(shares);
    blocks = [
      ...blocks.filter((b) => !shares(b)),
      {
        statements: new Set([...joined.flatMap((b) => [...b.statements]), ...own]),
        loops: [...joined.flatMap((b) => b.loops), loop],
      },
    ];
  }
  return blocks
    .map(({ statements, loops }) => ({
      statements: [...statements].sort(byStatement),
      loops: [...loops].sort((x, y) => byStatement(x.by, y.by)),
      error: Math.max(0, ...loops.map((l) => Math.abs(l.residual))),
    }))
    .sort((x, y) => byStatement(x.statements[0], y.statements[0]));
}

/** The voltage of each node with the statements that it follows from, the nodes that have none because
 *  a loop on the way to them does not close, and the groups that nothing ties to a source. */
export function nodeVoltages(
  { givers }: NodePlan,
  blocks: readonly LoopBlock[],
  tol: number,
  voltageOf: (wire: string) => number | undefined,
): Pick<NodesReport, 'levels' | 'tainted' | 'floating'> {
  const open = new Set(blocks.flatMap((b) => (b.error <= tol ? [] : b.statements)));
  const levels: NodesReport['levels'] = {};
  const tainted: string[] = [];
  const groups = new Map<string, string[]>();
  for (const wire of [...givers.keys()].sort(cmp)) {
    const via: VoltageStatement[] = [];
    let g = givers.get(wire);
    for (; g?.from !== undefined && g.from !== REF; g = givers.get(g.from))
      if (g.by) via.unshift(g.by);
    if (g?.root !== REF) {
      const root = g?.root ?? wire;
      groups.set(root, [...(groups.get(root) ?? []), wire]);
      continue;
    }
    const level = voltageOf(wire);
    if (level === undefined || via.some((s) => open.has(s))) tainted.push(wire);
    else levels[wire] = { level, seed: !via.length, via: via.map((s) => s.label) };
  }
  return { levels, tainted, floating: [...groups.values()] };
}

/** Whether a loop reads Ohm's law. */
const byLaw = ({ by, around }: VoltageLoop): boolean =>
  [by, ...around.keys()].some((s) => s.through !== undefined);

/** The constraints that the loops state beyond the sizing, counted by rank (NodesReport.dof). A loop
 *  whose statements repeat each other states none, and one that merely holds at this point counts and is
 *  reported as satisfied. `form` reads a statement, and `display` names a term that could not be read. */
export function dofOf(
  plan: NodePlan,
  blocks: readonly LoopBlock[],
  form: (s: VoltageStatement) => Poly,
  display: (term: string) => string | undefined,
  tol: number,
): NodesReport['dof'] {
  const loops = new Map(loopsOf(plan).map((l) => [l.by, l]));
  const all = blocks.flatMap((b) =>
    b.loops.flatMap((misfit) => {
      const loop = loops.get(misfit.by)!;
      // Ohm's law reads the current that the balance of a node gives, so a voltage that the sheet types
      // over a resistor can repeat it in the form of a product.
      if (byLaw(loop) && !rowOf(loop, form).size) return [];
      const row = rowOf(loop, (s) => linearForm(form(s)));
      return row.size ? [{ misfit, row, proven: !hasOpaque(row) }] : [];
    }),
  );
  const rows = [...all.filter((r) => r.proven), ...all.filter((r) => !r.proven)];
  const kept = rankOf(rows.map((r) => r.row)).independent.map((i) => rows[i]);
  const unread = kept.flatMap(({ row }) => [...row.keys()].filter((m) => m.startsWith('~')));
  return {
    proven: kept.filter((r) => r.proven).length,
    bound: kept.length,
    constraints: kept.map(({ misfit: { cycle, residual }, proven }) => ({
      relations: cycle.map((s) => s.label),
      residual,
      satisfied: Math.abs(residual) <= tol,
      proven,
    })),
    undecided: [...new Set(unread)].map((m) => display(m) ?? m.slice(2, -1)),
  };
}

// The sentences -----------------------------------------------------------------------------------

/** The voltage of a transistor between each pair of terminals, and the terminals. */
const PAIRS = {
  gs: { voltage: 'gate-source voltage', ends: 'gate and the source', key: 'vgs' },
  ds: { voltage: 'drain-source voltage', ends: 'drain and the source', key: 'vds' },
  bs: { voltage: 'source-body voltage', ends: 'source and the body', key: 'vsb' },
} as const;

/** A statement in words: a voltage of a transistor, the voltage that the sheet imposes on a node, or a
 *  component. Ground states nothing of its own. A transistor that is `named` already is "that device". */
const statementOf = (s: VoltageStatement, named?: string): string | undefined => {
  if (s.kind === STATEMENT_KINDS.ground) return undefined;
  if (s.kind === STATEMENT_KINDS.anchor) return `the imposed voltage of node ${s.a}`;
  if (!s.terminal) return `component ${s.label}`;
  const { pair, device } = s.terminal;
  const placement = /\[(\d+)\]\.\w+$/.exec(s.label);
  return (
    `the ${PAIRS[pair].voltage} of ${device === named ? 'that device' : deviceWords(device)}` +
    (placement ? ` at placement ${placement[1]}` : '')
  );
};

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A device as a sentence names it. */
const deviceWords = (d: string): string =>
  d === OWN_DEVICE ? 'the device of this sheet' : `transistor ${d}`;

/** Voltages as differences, all in one unit: millivolts where the largest is under a volt. */
const differences = (vs: readonly number[], digits = 4): string[] =>
  Math.max(...vs.map(Math.abs)) < 1
    ? vs.map((v) => `${quantityText(v * 1e3, undefined, digits)}${UNIT_SPACE}mV`)
    : vs.map((v) => volts(v, digits));

const DIGITS_MOST = 12;

/** Two different voltages as text, to four significant figures or to as many as tell them apart. */
function toldApart(write: (digits: number) => string[]): string[] {
  for (let digits = 4; ; digits++) {
    const texts = write(digits);
    if (texts[0] !== texts[1] || digits === DIGITS_MOST) return texts;
  }
}

/** The warning of a block of loops that does not close. It tells both claims of the loop that misses by
 *  the most, and of the others how many there are and the statements that every loop reads, because a
 *  wrong one is usually among them. A transistor is at the voltages of its nodes, so a typed voltage
 *  that is left over moves no size. Where the V_GS that a sizing gives is left over, the sizes are of
 *  different circuits. `shareOf` gives the change of that transistor's current for each volt of its
 *  V_GS, as a fraction. */
function misfitText(
  { loops }: LoopBlock,
  tol: number,
  shareOf: (sized: Level) => number | undefined,
): string {
  const failing = loops.filter((l) => Math.abs(l.residual) > tol);
  const [worst, ...others] = [...failing].sort(
    (x, y) => Math.abs(y.residual) - Math.abs(x.residual),
  );
  const { by, a, b, value, residual, cycle } = worst;
  const [apart, limit] = differences([Math.abs(residual), tol]);
  const missed = `The difference is ${apart}, and the limit is ${limit}.`;
  const shared = cycle
    .filter((s) => others.every((l) => l.cycle.includes(s)))
    .flatMap((s) => statementOf(s) ?? []);
  const more = others.length
    ? ` ${others.length} more ${others.length > 1 ? 'loops do' : 'loop does'} not close.` +
      (shared.length
        ? ` ${capital(andList(shared))} ${shared.length > 1 ? 'are' : 'is'} in ` +
          `${others.length > 1 ? `all ${failing.length}` : 'both'} loops.`
        : '')
    : '';
  const opening = failing.some((l) => l.by.gate)
    ? 'The wiring does not close, so the sizes do not belong to one circuit.'
    : `The wiring does not close. The sizes follow the nodes, not the typed voltage${others.length ? 's' : ''}.`;
  // Both ends on one node: the statement alone is the loop.
  if (a === b) {
    const [said] = differences([Math.abs(value)]);
    const t = by.terminal;
    const claim = t
      ? `The ${PAIRS[t.pair].ends} of ${deviceWords(t.device)} are both on node ${a}, but its ` +
        `${PAIRS[t.pair].voltage} is ${said}.`
      : `Both ends of ${statementOf(by)} are on node ${a}, but its voltage is ${said}.`;
    return `${opening} ${claim} ${missed}${more} Correct the nodes, or ${statementOf(by)}.`;
  }
  // Where the statement and the rest of the loop put one node: against ground, or above another node.
  const at = [value, value + residual];
  const sizes = toldApart((digits) =>
    a === REF ? at.map((v) => volts(-v, digits)) : differences(at.map(Math.abs), digits),
  );
  const put = at.map((v, i) => {
    if (a === REF) return `${i ? 'it' : `node ${b}`} at ${sizes[i]}`;
    if (v === 0) return `${i ? 'it' : `node ${a}`} at the voltage of node ${b}`;
    return `${i ? 'it' : `node ${a}`} ${sizes[i]} ${v > 0 ? 'above' : 'below'}${i ? '' : ` node ${b}`}`;
  });
  const rest = cycle.filter((s) => s !== by);
  // "That device" is clear only where the sentence names no other one.
  const own = by.terminal?.device;
  const only = rest.every((s) => !s.terminal || s.terminal.device === own) ? own : undefined;
  const said = rest.flatMap((s) => statementOf(s, only) ?? []);
  const share = by.gate && rest.every((s) => !s.terminal) ? shareOf(by.gate) : undefined;
  const estimate =
    share !== undefined && own !== undefined
      ? ` To first order, this changes the current of ${deviceWords(own)} by ` +
        `${percentText(100 * share * Math.abs(residual))}.`
      : '';
  return (
    `${opening} ${capital(statementOf(by) ?? 'ground')} puts ${put[0]}. ` +
    `${capital(said.length ? andList(said) : 'the rest of the loop')} ` +
    `${said.length > 1 ? 'put' : 'puts'} ${put[1]}. ${missed}${estimate}${more} ` +
    `Derive one of these voltages from the others, or let the engine solve the voltage of a node on ` +
    `the loop.`
  );
}

// Before the calculation ---------------------------------------------------------------------------

/**
 * The nodes that the netlist states twice, with the statements that say so. Each statement left over
 * makes a loop. Where everything on the loop is fixed before anything is searched, two of its
 * statements set one node, and nothing that the engine solves can make them agree. `fixed` says so of an
 * unknown of the graph. The loops are counted by rank, so each is named once.
 *
 * Each number written at one place is a decision of its own: two places that write one value state it
 * twice, as two typed params would. A loop that reads a solved value, or a term that is not linear, is
 * left to the check of the calculated circuit.
 */
export function repeatedStatements(
  { tree, levels }: Pick<Circuit, 'tree' | 'levels'>,
  fixed: (id: string) => boolean,
): { nodes: string[]; statements: string[] }[] {
  const plan = tree.nodes;
  if (tree.refused || !plan?.left.length || !comparesLoops(tree)) return [];
  const named = levels.get('')?.table !== undefined;
  const on = devicesOf(tree.top.at as LinedSheet);
  // A table scalar that is a constant (`T`, `UT`) is the value of the table that the level is
  // evaluated on. Where the level names a table that is not resolved, it is not known. A constant
  // that no table gives is the expression scope's.
  const constantAt = (name: string, at: Level): number | null | undefined => {
    if (name === FINGER) return levels.get(at.path)?.scalars[name] ?? null;
    if (!META_PUBLISHED.has(name)) return undefined;
    const table = levels.get(at.path)?.table;
    if (table) return sheetScalars(table.meta)[name];
    return named || on.get(blockPath(at.path))?.device !== undefined ? null : undefined;
  };
  const literals = new Map<string, string>();
  const sym = formsOf(tree, { literals, constantAt });
  const rows = loopsOf(plan).map((loop) => ({ ...loop, row: rowOf(loop, (s) => formOf(s, sym)) }));
  const written = new Set(['', ...literals.values()]);
  const settled = (term: string): boolean => {
    const id = plan.ids.get(term);
    return written.has(term) || (id !== undefined && fixed(id));
  };
  // A loop through a resistor is compared after the calculation, because the balance of a node gives its
  // current.
  const loops = rows.filter((l) => l.row.size && !byLaw(l) && [...l.row.keys()].every(settled));
  return rankOf(loops.map((l) => l.row)).independent.map((i) => {
    const on = [...loops[i].around.keys(), loops[i].by].sort(byStatement);
    return {
      nodes: [...new Set(on.flatMap((s) => [s.a, s.b]))].filter((w) => w !== REF).sort(cmp),
      // Ground is the reference, not a statement of the author's.
      statements: on.filter((s) => s.kind !== STATEMENT_KINDS.ground).map((s) => s.label),
    };
  });
}

// The rest of the check ---------------------------------------------------------------------------

/** What the check reads of the calculation, on the flat circuit. */
interface Checked {
  readonly flat: FlatCircuit;
  /** Its transistors in the order of their names. */
  readonly devices: readonly FlatDevice[];
  readonly currentOf: (dev: FlatDevice) => number | undefined;
  readonly levels: NodesReport['levels'];
  readonly tainted: readonly string[];
  /** The current of a component, or undefined where it follows from a node with no trusted voltage. */
  readonly flowing: (e: FlatElement) => number | undefined;
  /** How far a current moves where the voltage of its node moves by as little as a search can tell. */
  readonly stepOf: (c: NodeCurrent) => number;
  /** The currents that the lines state and that the balance of a node gives already. */
  readonly stated: readonly StatedCurrent[];
}

/** What the line of a transistor states for its current. */
interface StatedCurrent {
  readonly device: string;
  readonly current: number;
}

/** The transistors whose currents reach a node, by name. */
const devicesOn = (currents: readonly NodeCurrent[]): string[] => [
  ...new Set(currents.flatMap((c) => ('device' in c ? [c.device.name] : []))),
];

/** The error of a node whose currents all flow one way. No statement can balance it. */
function oneWayError(
  w: string,
  currents: readonly NodeCurrent[],
  branches: readonly { terminal: string; current: number }[],
): QAWarning {
  const flowing = branches.filter((b) => b.current !== 0);
  const into = flowing.some((b) => b.current > 0);
  const [flow, them] = flowing.length > 1 ? ['flow', 'them'] : ['flows', 'it'];
  return {
    rule: 'sheet-nodes',
    severity: 'error',
    message:
      `the currents at node ${w} do not balance: ` +
      `${flowing.map((b) => `${b.terminal} ${amps(b.current)}`).join(', ')} ${flow} ` +
      `${into ? `into the node, and nothing takes ${them}` : `out of the node, and nothing brings ${them}`}`,
    location: 'nodes',
    about: {
      kind: 'netlist',
      problem: 'one-way',
      wires: [w],
      devices: devicesOn(currents),
      way: into ? 'in' : 'out',
    },
  };
}

/** The error of a node whose currents do not balance at the solution. */
const unbalancedError = (
  w: string,
  message: string,
  currents: readonly NodeCurrent[],
): QAWarning => ({
  rule: 'sheet-nodes',
  severity: 'error',
  message,
  location: 'nodes',
  about: { kind: 'netlist', problem: 'unbalanced', wires: [w], devices: devicesOn(currents) },
});

/** The current balance at every node that a drain or a source sits on: the sums, the warnings for
 *  those raised (a residual past `tolRel` of the largest current there, Settings.kclTolRel), the errors,
 *  and the notes for nodes left unbalanced. A node whose current has nowhere to go is an error. In a
 *  sheet from a file, so is each node that no source holds and that does not balance, because the
 *  calculation of such a sheet follows from the balance of its nodes. */
function currentBalance(
  { flat, devices, currentOf, flowing, stepOf, stated }: Checked,
  tolRel: number,
): { balance: NodesReport['balance']; messages: string[]; errors: QAWarning[]; notes: string[] } {
  const isMet = flat.sheets[0].doc.fromFile === true;
  const balance: NodesReport['balance'] = [];
  const messages: string[] = [];
  const errors: QAWarning[] = [];
  const notes: string[] = [];
  // A device whose document declares no channel type has its current run the n way; the balance
  // below rests on that, so it says so.
  for (const dev of devices)
    if (dev.line.polarity === undefined)
      notes.push(
        `${capital(deviceName(dev.name))} declares no polarity, so its current is taken to ` +
          `enter at the drain and leave at the source, as an n-channel device's; declare ` +
          `"polarity" to state it.`,
      );
  /** The currents into a node, those of a voltage source left out, or undefined where one is
   *  unknown. */
  const into = (
    currents: readonly NodeCurrent[],
  ): { terminal: string; current: number }[] | undefined => {
    const out: { terminal: string; current: number }[] = [];
    for (const c of currents) {
      if ('element' in c && c.element.element.kind === 'V') continue;
      const current = 'element' in c ? flowing(c.element) : currentOf(c.device);
      if (current === undefined) return undefined;
      out.push({ terminal: c.terminal, current: c.into * current });
    }
    return out.sort((x, y) => cmp(x.terminal, y.terminal));
  };
  /** What a line states for the current of its transistor, against what the balance of node `w` gives
   *  it. The transistor carries the second one. */
  const compare = (w: string, { device, current }: StatedCurrent, given: number): void => {
    const share = Math.abs(current - given) / given;
    if (!(share > tolRel)) return;
    messages.push(
      `${capital(deviceWords(device))} states a drain current of ${amps(current)}, and the other ` +
        `currents at node ${w} give it ${amps(given)}. The difference is ${percentText(100 * share)}, ` +
        `and the limit is ${percentText(100 * tolRel)}. The sizes follow the nodes, not the stated ` +
        `current.`,
    );
  };
  const compared = new Set<StatedCurrent>();
  const rules = nodeRules(flat, flowing);
  for (const [w, { currents, rule }] of [...rules].sort(([x], [y]) => cmp(x, y))) {
    if (rule === 'fed' || rule === 'part') continue;
    const branches = into(currents);
    if (!branches) {
      const open = currents.flatMap((c) =>
        'element' in c && c.element.element.kind === 'R' && flowing(c.element) === undefined
          ? [c.terminal]
          : [],
      );
      if (open.length)
        notes.push(
          `Node ${w} is not balanced: resistor ${open.at(-1)} has an end with no trusted voltage, ` +
            `so its current is unknown.`,
        );
      continue;
    }
    if (!branches.length) continue;
    const residual = branches.reduce((sum, b) => sum + b.current, 0);
    // A wire a level or a voltage element holds: what does not balance is what its source supplies.
    const sourced = currents.some((c) => 'element' in c && c.element.element.kind === 'V');
    const isImposed = rule === 'held' || sourced;
    // At an imposed wire where every current flows the same way, what does not balance is the current
    // the source holding the wire delivers: a supply's or ground's, or an output's the application
    // holds with one device on it — the netlist does not say which. Where currents both arrive and
    // leave, a sum is an imbalance the source hides (raised below); a wire a voltage element sets
    // carries that element's current.
    const mixed = branches.some((b) => b.current > 0) && branches.some((b) => b.current < 0);
    const delivers = isImposed && !sourced && !mixed;
    balance.push({
      wire: w,
      residual,
      imposed: isImposed,
      branches,
      ...(delivers ? { delivered: -residual } : {}),
    });
    const largest = Math.max(...branches.map((b) => Math.abs(b.current)));
    // At a node that only leakage pulls away from a supply, the currents are smaller than such a step.
    const step = isMet ? currents.reduce((sum, c) => sum + stepOf(c), 0) : 0;
    const isOff = Math.abs(residual) > tolRel * largest + step;
    // A current that a line states and that the balance of a node gives already is not used. It is
    // compared once, at the first node of its transistor whose currents balance.
    if (rule === 'balanced' && (sourced || !isOff))
      for (const c of currents) {
        const said = 'device' in c && stated.find((x) => x.device === c.device.name);
        if (!said || compared.has(said)) continue;
        compared.add(said);
        compare(w, said, currentOf(c.device) as number);
      }
    if (rule === 'stuck') {
      errors.push(oneWayError(w, currents, branches));
      continue;
    }
    if (!isOff) continue;
    const listed = branches.map((b) => `${b.terminal} ${amps(b.current)}`).join(', ');
    const share = `${percentText((100 * Math.abs(residual)) / largest)} of the largest; reported past ${percentText(100 * tolRel)}`;
    if (!isImposed) {
      const message =
        `the currents at node ${w} do not balance: ${listed} sum to ${amps(residual)} ` +
        `flowing into the node (${share}) — a current with nowhere to go, or one current given to ` +
        `two devices`;
      if (isMet) errors.push(unbalancedError(w, message, currents));
      else messages.push(message);
    }
    // An imposed wire where currents arrive and leave — an output the application holds — hides an
    // imbalance in the source that imposes it. A rail, where every current flows the same way, is the
    // supply current, and a wire a voltage element sets is that element's current: both are
    // reported above and not raised.
    else if (!sourced && mixed)
      messages.push(
        `node ${w} has an imposed voltage, and the currents its devices meet there do not balance: an ideal source ` +
          `supplies ${amps(-residual)} (${listed}; ${share}) — the source holding ` +
          `the node makes up a current the devices do not agree on`,
      );
  }
  return { balance, messages, errors, notes };
}

/** Placements of one sizing share one operating point only where the node voltages show it, every
 *  voltage within `tol` (Settings.closureTol) of the first placement's: the report's verdicts, and
 *  the warnings for those that do not. */
function placementRule(
  { devices, levels, tainted }: Checked,
  tol: number,
): { placements: NodesReport['placements']; messages: string[]; unchecked: string[] } {
  const placements: NodesReport['placements'] = [];
  const messages: string[] = [];
  const unchecked: string[] = [];
  for (const dev of devices) {
    if (dev.wires.length < 2) continue;
    const at = (w: string): number | undefined => levels[w]?.level;
    const points = dev.wires.map((n) => {
      const [d, g, s0, b] = TERMINALS.map((t) => at(n[t]));
      return d === undefined || g === undefined || s0 === undefined || b === undefined
        ? undefined
        : [g - s0, d - s0, s0 - b];
    });
    const lost = points.findIndex((p) => p === undefined);
    if (lost >= 0) {
      placements.push({
        device: dev.name,
        shared: false,
        reason: `placement ${lost} has a terminal on a node with no trusted voltage, so the placements cannot be shown to share one operating point`,
      });
      const wire = TERMINALS.map((t) => dev.wires[lost][t]).find((w) => at(w) === undefined);
      // A node that a failing loop leaves with no voltage gets one when the loop closes; a floating
      // node needs one of its own.
      unchecked.push(
        `The wiring check does not compare the placements of ${deviceWords(dev.name)}, because ` +
          (tainted.includes(wire as string)
            ? `the wiring reaches node ${wire} only through a loop that does not close. Correct that ` +
              `loop first.`
            : `the wiring gives no voltage for node ${wire}. Impose a voltage on the node, or ` +
              `connect it to a node that has one.`),
      );
      continue;
    }
    const first = points[0] as number[];
    const off = points.findIndex((p) =>
      (p as number[]).some((v, j) => Math.abs(v - first[j]) > tol),
    );
    if (off < 0) {
      placements.push({ device: dev.name, shared: true });
      continue;
    }
    const words = (p: number[]): string =>
      `vgs ${volts(p[0])}, vds ${volts(p[1])}, vsb ${volts(p[2])}`;
    const reason = `placement ${off} sits at ${words(points[off] as number[])} and placement 0 at ${words(first)}`;
    placements.push({ device: dev.name, shared: false, reason });
    messages.push(
      `the placements of ${deviceName(dev.name)} are not at one operating point: ${reason} — one ` +
        `sizing is one operating point, so devices at different voltages are separate blocks, tied ` +
        `by W and vgs`,
    );
  }
  return { placements, messages, unchecked };
}

/** Every declared axis-sign selector that the bias axes of a transistor read, where its table does not
 *  record which way its vgs axis runs: the table then sets no value for the selector, and nothing says
 *  that the typed one is right. A table that records the direction sets the selector itself
 *  (selectorSources). `declaredAt` keeps the selectors of one level. */
function selectorProblems(
  pass: Pass,
  devices: readonly { readonly name: string; readonly path: string }[],
  declaredAt?: string,
): QAWarning[] {
  const { circuit } = pass.of;
  return devices.flatMap(({ name, path }): QAWarning[] => {
    const level = circuit.levels.get(path);
    const at = circuit.tree.levels.get(path);
    if (!at?.line || !pass.sized.get(path)?.report.ok) return [];
    if (axesOf(level?.table).axis !== undefined) return [];
    const read = new Map(selectorReads(circuit.tree, at).map((r) => [r.name, r.at.path]));
    return [...read].flatMap(([param, from]): QAWarning[] => {
      const v = valuesAt(pass, from)[param];
      if (v === undefined || (declaredAt !== undefined && from !== declaredAt)) return [];
      return [
        {
          rule: 'sheet-nodes',
          severity: 'error',
          message:
            `param "${param}" is an axis-sign selector, so its value is the axis direction of the ` +
            `table every device using it is sized on (+1 N-style, -1 a signed p export) — it is ` +
            `${v}, and ${deviceName(name)} is sized on a table whose vgs axis runs both ways`,
          location: 'nodes',
          // A value that is not +1 or -1 is also the selector's own entry that is not well formed:
          // that finding, from validation, takes the place of this one on the selector's item.
          about: { kind: 'netlist', problem: 'selector', devices: [name], param },
        },
      ];
    });
  });
}

/** The findings the blocks below a result reported in their own wiring checks. */
const childFindingsOf = (res: { blocks?: readonly SheetBlockReport[] }): number =>
  (res.blocks ?? []).reduce((sum, b) => sum + (b.nodes?.findings ?? 0), 0);

/** The check of the circuit of a calculated sheet, with every sheet whose wiring joins it. Its
 *  tolerances are `settings.closureTol` and `settings.kclTolRel`. */
function nodesCheck(
  pass: Pass,
  chosen: NodePlan,
  res: SheetResult,
  { closureTol, kclTolRel, solveTolRel }: Settings,
): { report: NodesReport; warnings: QAWarning[] } {
  const { order, circuit } = pass.of;
  const { tree } = circuit;
  const flat = flatCircuit(tree.levels.values());
  // The searches of a sheet from a file meet what its wiring says, so nothing is left to compare. The
  // count of its statements names each one that says too much.
  const isMet = flat.sheets[0].doc.fromFile === true;
  const plan = isMet ? { ...chosen, left: [] } : chosen;
  const devices = [...flat.devices].sort((x, y) => cmp(x.name, y.name));
  const statements = [...plan.givers.values()]
    .flatMap((g) => g.by ?? [])
    .concat(plan.left.filter(isVoltage));

  const cellOf = (id: string): number | undefined => pass.values[order.cell.get(id) as number];
  /** The value of an expression that a statement is written as. */
  const said = ({ src, at, post }: NonNullable<VoltageStatement['expr']>): number | undefined =>
    valueIn(src, scalarScope(post ? valuesAt(pass, at.path) : statedAt(pass, at.path, src)));
  const values = new Map<VoltageStatement, number | undefined>();
  for (const s of statements) {
    const { expr, gate, sign, through } = s;
    const own = gate ? pass.sized.get(gate.path)?.report.vgs : expr ? said(expr) : 0;
    const flowing = through === undefined ? 1 : cellOf(through);
    const value = own === undefined || flowing === undefined ? undefined : flowing * own;
    values.set(s, value === undefined || !Number.isFinite(value) ? undefined : sign * value);
  }
  const valueOf = (s: VoltageStatement): number | undefined => values.get(s);
  const repeated = plan.left.filter((s): s is CurrentStatement => !isVoltage(s));
  const typedCurrent = ({ expr }: CurrentStatement): number | undefined => {
    const current = said({ ...expr, post: false });
    return current === undefined || !Number.isFinite(current) ? undefined : current;
  };
  const blocks = comparesLoops(tree) ? blocksOf(plan, valueOf) : [];
  const nodes = nodeVoltages(plan, blocks, closureTol, (w) => cellOf(nodeId(w)));
  // The resistors whose current Kirchhoff's current law gives. The voltages give the other ones.
  const lawful = new Set(statements.flatMap((s) => s.through ?? []));
  const { levels } = nodes;
  const voltages = Object.values(levels).map(({ level }) => level);
  const least = solveTolRel * (Math.max(0, ...voltages) - Math.min(0, ...voltages));
  const checked: Checked = {
    flat,
    devices,
    ...nodes,
    currentOf: ({ at }) => {
      const s = pass.sized.get(at.path)?.report;
      return s?.ok && Number.isFinite(s.id) ? Math.abs(s.id) : undefined;
    },
    flowing: (e) =>
      e.element.kind === 'R' && !lawful.has(componentId(e)) && !(levels[e.from] && levels[e.to])
        ? undefined
        : cellOf(componentId(e)),
    stepOf: (c) => {
      if ('device' in c) {
        const { gm = 0, gds = 0 } = pass.sized.get(c.device.at.path)?.quantities ?? {};
        return least * (Math.abs(gds) + (c.end === 's' ? Math.abs(gm) : 0));
      }
      const { element, sheet } = c.element;
      const R = said({ src: String(element.value), at: sheet.at, place: '', post: true });
      return element.kind === 'R' && R ? least / R : 0;
    },
    stated: repeated.flatMap((s) => {
      const current = typedCurrent(s);
      return current === undefined ? [] : [{ device: s.label, current }];
    }),
  };

  // The statements that could not be read.
  const unread = statements.filter((s) => !isMet && valueOf(s) === undefined);
  /** A name that the sheet does not define, where that is why a statement gives no number. */
  const undefinedIn = ({ expr }: { expr?: CurrentStatement['expr'] }): string | undefined => {
    if (!expr) return undefined;
    const { src, at } = sourceOf(expr.src, expr.at, expr.place);
    return tree.reads(src, at.path, false).unplaced[0];
  };
  const unresolved = [
    ...devices.flatMap((dev) => {
      const who = deviceWords(dev.name);
      const { polarity, states, diode } = dev.line;
      const signs = signsOf(polarity, axesOf(circuit.levels.get(dev.at.path)?.table), who);
      const keys = unread.flatMap(({ terminal: t }) =>
        t?.path === dev.at.path ? [PAIRS[t.pair].key] : [],
      );
      const missing = unread
        .filter((s) => s.terminal?.path === dev.at.path)
        .flatMap((s) => undefinedIn(s) ?? []);
      const why =
        !isMet && states.vds === undefined && diode !== true
          ? 'the sheet gives it no vds'
          : keys.length
            ? `its ${[...new Set(keys)].join(' or its ')} gives no number` +
              (missing.length ? `. The sheet does not define ${missing[0]}` : '')
            : undefined;
      if (typeof signs === 'string') return [signs];
      return why ? [`the wiring check leaves out ${who}, because ${why}`] : [];
    }),
    ...repeated.flatMap((s) => {
      if (typedCurrent(s) !== undefined) return [];
      const missing = undefinedIn(s);
      return [
        `the wiring check does not compare the current of ${deviceWords(s.label)}, because its id gives no number` +
          (missing === undefined ? '' : `. The sheet does not define ${missing}`),
      ];
    }),
    ...unread.flatMap((s) =>
      s.terminal
        ? []
        : s.kind === STATEMENT_KINDS.anchor
          ? `the wiring check does not impose the voltage of node ${childPath(s.inst, s.tie)}, because the voltage that the sheet gives for it is not a number`
          : `the wiring check leaves out component ${s.label}, because its value gives no number`,
    ),
  ];

  const open = blocks.filter((b) => b.error > closureTol);
  const shareOf = ({ path }: Level): number | undefined => {
    const { report, quantities } = pass.sized.get(path) ?? {};
    const gm = quantities?.gm;
    return gm !== undefined && Number.isFinite(gm) && report?.id
      ? gm / Math.abs(report.id)
      : undefined;
  };
  const allPorts = new Set(flat.sheets.flatMap(portsOf));
  // A group that reaches a port is not floating: its other end is outside the sheet.
  const floating = nodes.floating
    .filter((group) => !group.some((w) => allPorts.has(w)))
    .map((group) =>
      group.length > 1
        ? `Nodes ${andList(group)} float, because neither ground nor an imposed voltage reaches ` +
          `them. Impose a voltage on one of them, or connect one to a node that has a voltage.`
        : `Node ${group[0]} floats, because neither ground nor an imposed voltage reaches it. ` +
          `Impose a voltage on it, or connect it to a node that has a voltage.`,
    );
  const currents = currentBalance(checked, kclTolRel);
  const shared = placementRule(checked, closureTol);
  const warnings: QAWarning[] = [
    ...selectorProblems(
      pass,
      devices.map(({ name, at }) => ({ name, path: at.path })),
    ),
    ...currents.errors,
    ...[
      ...open.map((b) => misfitText(b, closureTol, shareOf)),
      ...floating,
      ...unresolved.map((u) => `${capital(u)}.`),
      ...currents.messages,
      ...shared.messages,
    ].map((message): QAWarning => {
      return { rule: 'sheet-nodes', severity: 'warning', message, location: 'nodes' };
    }),
  ];

  const sym = formsOf(tree);
  const names = new Map<string, string>();
  const forms = new Map<VoltageStatement, Poly>();
  const form = (s: VoltageStatement): Poly => {
    let read = forms.get(s);
    if (read) return read;
    // The form of Ohm's law reads what gives the current of its resistor.
    forms.set(s, (read = s.through === undefined ? formOf(s, sym) : s.form));
    const { expr, terminal: t, label } = s;
    if (expr)
      for (const m of linearForm(read).keys())
        if (m.startsWith('~') && !names.has(m)) {
          const src = t ? sourceOf(expr.src, expr.at, '').src : expr.src;
          names.set(m, `${src} (${t ? `${deviceName(t.device)} ${PAIRS[t.pair].key}` : label})`);
        }
    return read;
  };
  const dof = dofOf(plan, blocks, form, (m) => names.get(m), closureTol);
  const more = dof.bound - dof.proven;
  const notes = [
    ...(blocks.length ? [CLOSURE_NOTE] : []),
    ...(dof.proven > 0
      ? [
          `The wiring states ${dof.proven} constraint${dof.proven > 1 ? 's' : ''} beyond the sizing ` +
            `(over-determined by ${dof.proven}, counted from the linear equations alone)` +
            `${dof.constraints.every((c) => c.satisfied) ? ', each holding at this design point' : ''}. ` +
            `Each is resolved by giving a device on a shared gate node the other's vgs, by solving the ` +
            `node with a designConstraint or solveFor, or by keeping it as an explicit check.`,
        ]
      : []),
    ...(more > 0
      ? [
          `Up to ${more} further constraint${more > 1 ? 's' : ''} could ` +
            `not be decided: ${dof.undecided.join('; ')}.`,
        ]
      : []),
    ...currents.notes,
  ];

  // One warning per message: a selector that fails its check is read by several bias axes.
  const unique = warnings.filter(
    (w, i) => warnings.findIndex((v) => v.message === w.message) === i,
  );
  const findings = unique.length + childFindingsOf(res);
  const seeds = Object.entries(nodes.levels).flatMap(([w, l]) => (l.seed ? [w] : []));
  const report: NodesReport = {
    state: findings ? 'checked-with-findings' : 'checked-clean',
    ...nodes,
    disputes: open.map(({ statements: on, loops, error }) => ({
      relations: on.map((s) => s.label),
      closureError: error,
      chords: loops.map((l) => ({ relation: l.by.label, residual: l.residual })),
      seeds: seeds.filter((w) => on.some((s) => s.a === w || s.b === w)),
    })),
    closureError: Math.max(0, ...blocks.map((b) => b.error)),
    dof,
    balance: currents.balance,
    placements: shared.placements,
    unresolved,
    unwired: [...flat.unwired].sort(cmp),
    findings,
    notes,
  };
  // What the check could not compare is no finding against the wiring, so it is not counted.
  const unchecked = shared.unchecked.map((message): QAWarning => {
    return { rule: 'sheet-nodes', severity: 'info', message, location: 'nodes' };
  });
  return { report, warnings: [...unique, ...unchecked] };
}

// The wiring part of an evaluation ---------------------------------------------------------------

/** A report for a sheet with nothing to walk: `nodes: "none"`. */
const notApplicable = (childFindings: number): NodesReport => ({
  state: 'not-applicable',
  levels: {},
  tainted: [],
  floating: [],
  disputes: [],
  closureError: 0,
  dof: { proven: 0, bound: 0, constraints: [], undecided: [] },
  balance: [],
  placements: [],
  unresolved: [],
  unwired: [],
  findings: childFindings,
  notes: [],
});

/** What a `not-evaluated` wiring report says. */
export const NO_ANSWER_NOTE =
  'this point has no answer — there is no sized design for the wiring check to read, so it did ' +
  'not run';

/** What the wiring report of a document in the earlier format that carries wiring keys says. */
export const EARLIER_FORMAT_NOTE =
  'this document has no format version, so its wiring keys are not read and the check did not ' +
  `run — add "formatVersion": ${FORMAT_VERSION} to read them`;

const notEvaluated = (childFindings: number, note: string): NodesReport => ({
  ...notApplicable(childFindings),
  state: 'not-evaluated',
  notes: [note],
});

/**
 * The wiring report of a point with no answer (see NodesState): the walk does not run, and a sheet
 * that states wiring reports `not-evaluated` — the same reason a block that did not size is
 * skipped. A sheet that declares `nodes: "none"` reports as it always does; one in the earlier
 * format that carries wiring keys says it was not read; one that states no wiring has nothing to
 * report. `childFindings` counts what the blocks below reported.
 */
export function unwalkedReport(doc: LinedSheet, childFindings = 0): NodesReport | undefined {
  const format = formatOf(doc);
  if (format === 'earlier')
    return carriesWiring(doc) ? notEvaluated(childFindings, EARLIER_FORMAT_NOTE) : undefined;
  if (format !== 2) return undefined;
  if (doc.nodes === 'none') return notApplicable(childFindings);
  return statesWiring(doc) ? notEvaluated(childFindings, NO_ANSWER_NOTE) : undefined;
}

/** Whether the sheet above a block reads the transistor of the block for its own check: it names the
 *  nodes of the transistor, or declares an axis-sign selector that the transistor reads. */
function readAbove({ circuit }: Pass['of'], { path, parent, member }: CircuitLevel): boolean {
  if (!parent) return false;
  if (blockWires(parent.at as LinedSheet, member as Member) !== undefined) return true;
  const at = circuit.tree.levels.get(path);
  return !!at && selectorReads(circuit.tree, at).some((r) => r.at.path === parent.path);
}

/** Whether the report of a level is its parent's to give: its wiring joins the circuit of the parent
 *  (flattened), or it is in the earlier format, which reads no wiring key, and the parent reads its
 *  transistor. */
const reportedAbove = (of: Pass['of'], level: CircuitLevel): boolean =>
  !!level.parent &&
  (flattened(level.at) ||
    (!isLine(level.at) && formatOf(level.at) === 'earlier' && readAbove(of, level)));

/** The result of a level where its point has no answer, with the report that unwalkedReport gives. */
export function withoutWiring<
  T extends { blocks?: readonly SheetBlockReport[]; nodes?: NodesReport },
>(of: Pass['of'], level: CircuitLevel, res: T): T {
  if (isLine(level.at) || reportedAbove(of, level)) return res;
  const nodes = unwalkedReport(level.at, childFindingsOf(res));
  return nodes ? { ...res, nodes } : res;
}

/**
 * The wiring part of the evaluation of one level, on its finished result. The top of a tree is checked
 * with every sheet whose wiring joins it. A block whose wiring joins its parent's carries its imposed
 * voltages and the values of its components. In a sheet with no wiring, each declared axis-sign
 * selector is held to the tables that it is read on. A sheet in the earlier format reads no wiring
 * key, and one that carries some is reported not evaluated. The warnings are appended, and nothing
 * else in the result moves.
 */
export function withWiring(
  pass: Pass,
  level: CircuitLevel,
  res: SheetResult,
  settings: Settings = DEFAULT_SETTINGS,
): SheetResult {
  const { at, parent, path } = level;
  if (isLine(at) || formatOf(at) === 'unknown') return res;
  if (parent && flattened(at)) {
    const values = at.from === undefined ? res.values : valuesAt(pass, at.from);
    return { ...res, wiringValues: wiringValuesOf(at, values) };
  }
  if (formatOf(at) === 'earlier') return withoutWiring(pass.of, level, res);
  const plan = parent ? undefined : pass.of.circuit.tree.nodes;
  const checked = plan && nodesCheck(pass, plan, res, settings);
  const nodes =
    checked?.report ?? (at.nodes === 'none' ? notApplicable(childFindingsOf(res)) : undefined);
  const warnings =
    checked?.warnings ??
    selectorProblems(
      pass,
      [level, ...level.below].map((l) => ({
        name: l === level ? OWN_DEVICE : (l.member as Member).name,
        path: l.path,
      })),
      path,
    );
  return {
    ...res,
    ...(nodes ? { nodes } : {}),
    ...(warnings.length ? { warnings: [...res.warnings, ...warnings] } : {}),
  };
}

/** A sheet's imposed levels and element values, evaluated in the finished scope that it states them in
 *  (see WiringValues). */
function wiringValuesOf(doc: LinedSheet, values: SheetResult['values']): WiringValues {
  const scope = scalarScope(values);
  const levels: Record<string, number> = {};
  const raw: unknown = doc.levels;
  for (const [w, e] of Object.entries(isObject(raw) ? raw : {})) {
    const v = valueIn(e, scope);
    if (v !== undefined) levels[w] = v;
  }
  const elements: Record<string, number> = {};
  for (const e of Array.isArray(doc.elements) ? doc.elements : []) {
    if (!isObject(e) || typeof e.name !== 'string') continue;
    const v = valueIn(e.value, scope);
    if (v !== undefined && Number.isFinite(v)) elements[e.name] = v;
  }
  return { levels, elements };
}
