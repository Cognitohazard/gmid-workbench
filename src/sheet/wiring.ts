// The check of the wiring of a calculated circuit. The voltages between the terminals of each
// transistor are differences of node voltages (voltages.ts), so the transistors sit on one circuit by
// construction. What is left to check is that the currents at each node balance. Every number here is
// read from the calculation, and none is fed back into it. Pure; zero DOM.

import { formatQuantity } from '../units';
import { scalarScope } from '../expr';
import type { QAWarning } from '../types';
import type { NodesReport, SheetBlockReport, SheetResult, WiringValues } from './types';
import { OWN_DEVICE, deviceName, isObject } from './types';
import { endsOf, nodeRules, type NodeCurrent } from './balances';
import { valuesAt, type Pass } from './calculate';
import type { CircuitLevel } from './circuit';
import { componentId } from './currents';
import {
  REF,
  flatCircuit,
  flattened,
  statesWiring,
  voltageGivers,
  type FlatCircuit,
  type FlatDevice,
  type FlatElement,
} from './flat';
import { axesOf, signsOf, valueIn } from './forms';
import { isLine, type LinedSheet } from './lines';
import { unionFind } from './nodes';
import { type NodePlan } from './plan';
import { percentText } from './quantity';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import { nodeId, type VoltageStatement } from './voltages';

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** A current as a reader reads one: an SI prefix, `10 µA` rather than `0.00001 A`. */
const amps = (i: number): string => formatQuantity(i, 'A');

/** The voltage of each node with the statements that it follows from, and the nodes that have no number. */
export function nodeVoltages(
  { givers }: NodePlan,
  voltageOf: (wire: string) => number | undefined,
): Pick<NodesReport, 'levels' | 'tainted'> {
  const levels: NodesReport['levels'] = {};
  const tainted: string[] = [];
  for (const wire of [...givers.keys()].sort(cmp)) {
    const via: VoltageStatement[] = [];
    for (let g = givers.get(wire)!; g.from !== REF; g = givers.get(g.from)!)
      if (g.by) via.unshift(g.by);
    const level = voltageOf(wire);
    if (level === undefined) tainted.push(wire);
    else levels[wire] = { level, seed: !via.length, via: via.map((s) => s.label) };
  }
  return { levels, tainted };
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A device as a sentence names it. */
const deviceWords = (d: string): string =>
  d === OWN_DEVICE ? 'the device of this sheet' : `transistor ${d}`;

/** What the check reads of the calculation, on the flat circuit. */
interface Checked {
  readonly flat: FlatCircuit;
  /** Its transistors in the order of their names. */
  readonly devices: readonly FlatDevice[];
  readonly currentOf: (dev: FlatDevice) => number | undefined;
  readonly levels: NodesReport['levels'];
  /** The current of a component, or undefined where it follows from a node with no trusted voltage. */
  readonly flowing: (e: FlatElement) => number | undefined;
  /** How far a current moves where the voltage of its node moves by as little as a search can tell. */
  readonly stepOf: (c: NodeCurrent) => number;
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
  wires: readonly string[],
  message: string,
  currents: readonly NodeCurrent[],
): QAWarning => ({
  rule: 'sheet-nodes',
  severity: 'error',
  message,
  location: 'nodes',
  about: { kind: 'netlist', problem: 'unbalanced', wires, devices: devicesOn(currents) },
});

/** The current balance at every node that a drain or a source sits on: the sums, the warnings for
 *  those raised (a residual past `tolRel` of the largest current there, Settings.kclTolRel), the errors,
 *  and the notes for nodes left unbalanced. A node whose current has nowhere to go is an error. So is each
 *  node that no source holds and that does not balance, because the calculation follows from the balance
 *  of the nodes. So are several nodes together that small resistors or transistors in deep triode join,
 *  because the current of such a part is known less exactly than theirs. */
function currentBalance(
  { flat, devices, currentOf, flowing, stepOf }: Checked,
  tolRel: number,
): { balance: NodesReport['balance']; messages: string[]; errors: QAWarning[]; notes: string[] } {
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
  const rules = nodeRules(flat, flowing);
  const joined = unionFind();
  const isJoining = (c: NodeCurrent): boolean =>
    endsOf(c).every((end) => rules.get(end)?.rule === 'balanced');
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
    // carries that element's current. The leakage of a switch that is off can flow either way.
    const flows = into(currents.filter((c) => !('device' in c && c.device.line.off))) ?? [];
    const mixed = flows.some((b) => b.current > 0) && flows.some((b) => b.current < 0);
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
    const step = currents.reduce((sum, c) => sum + stepOf(c), 0);
    const isOff = Math.abs(residual) > tolRel * largest + step;
    if (rule === 'balanced')
      for (const c of currents)
        if (isJoining(c) && stepOf(c) > tolRel * largest) joined.union(...endsOf(c));
    if (rule === 'stuck') {
      errors.push(oneWayError(w, currents, branches));
      continue;
    }
    if (!isOff) continue;
    const listed = branches.map((b) => `${b.terminal} ${amps(b.current)}`).join(', ');
    const share = `${percentText((100 * Math.abs(residual)) / largest)} of the largest; reported past ${percentText(100 * tolRel)}`;
    if (!isImposed)
      errors.push(
        unbalancedError(
          [w],
          `the currents at node ${w} do not balance: ${listed} sum to ${amps(residual)} ` +
            `flowing into the node (${share}) — a current with nowhere to go, or one current given to ` +
            `two devices`,
          currents,
        ),
      );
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
  const isNamed = new Set(
    errors.flatMap(({ about }) => (about?.kind === 'netlist' ? about.wires! : [])),
  );
  const groups = new Map<string, string[]>();
  for (const [w, { rule }] of rules)
    if (rule === 'balanced') groups.set(joined.find(w), [...(groups.get(joined.find(w)) ?? []), w]);
  for (const [root, group] of groups) {
    const wires = group.sort(cmp);
    if (wires.length < 2 || wires.some((w) => isNamed.has(w))) continue;
    // The current of a part between two of them cancels.
    const currents = wires
      .flatMap((w) => rules.get(w)!.currents)
      .filter((c) => !(isJoining(c) && endsOf(c).every((w) => joined.find(w) === root)));
    const branches = into(currents) ?? [];
    const residual = branches.reduce((sum, b) => sum + b.current, 0);
    const largest = Math.max(...branches.map((b) => Math.abs(b.current)));
    const step = currents.reduce((sum, c) => sum + stepOf(c), 0);
    if (!(Math.abs(residual) > tolRel * largest + step)) continue;
    const listed = branches.map((b) => `${b.terminal} ${amps(b.current)}`).join(', ');
    const message =
      `the currents at nodes ${wires.join(', ')} together do not balance: ${listed} sum to ` +
      `${amps(residual)} flowing into them`;
    errors.push(unbalancedError(wires, message, currents));
  }
  return { balance, messages, errors, notes };
}

/** The findings the blocks below a result reported in their own wiring checks. */
const childFindingsOf = (res: { blocks?: readonly SheetBlockReport[] }): number =>
  (res.blocks ?? []).reduce((sum, b) => sum + (b.nodes?.findings ?? 0), 0);

/** The check of the circuit of a calculated sheet, with every sheet whose wiring joins it. Its
 *  tolerance is `settings.kclTolRel`. */
function nodesCheck(
  pass: Pass,
  plan: NodePlan,
  res: SheetResult,
  { kclTolRel, solveTolRel }: Settings,
): { report: NodesReport; warnings: QAWarning[] } {
  const { order, circuit } = pass.of;
  const { tree } = circuit;
  const flat = flatCircuit(tree.levels.values());
  const devices = [...flat.devices].sort((x, y) => cmp(x.name, y.name));
  const cellOf = (id: string): number | undefined => pass.values[order.cell.get(id) as number];
  const nodes = nodeVoltages(plan, (w) => cellOf(nodeId(w)));
  for (const [w, from] of voltageGivers(flat))
    if (Object.hasOwn(nodes.levels, w)) nodes.levels[w].from = from;
  // The resistors whose current Kirchhoff's current law gives. The voltages give the other ones.
  const lawful = new Set([...plan.givers.values()].flatMap(({ by }) => by?.through ?? []));
  const { levels } = nodes;
  const voltages = Object.values(levels).map(({ level }) => level);
  const least = solveTolRel * (Math.max(0, ...voltages) - Math.min(0, ...voltages));
  const resistanceOf = ({ element, sheet }: FlatElement): number | undefined =>
    element.kind === 'R'
      ? valueIn(String(element.value), scalarScope(valuesAt(pass, sheet.at.path)))
      : undefined;
  const checked: Checked = {
    flat,
    devices,
    ...nodes,
    currentOf: ({ at }) => {
      const s = pass.sized.get(at.path)?.report;
      return s?.ok && Number.isFinite(s.id) ? s.id : undefined;
    },
    flowing: (e) => {
      const [from, to] = [levels[e.from], levels[e.to]];
      if (e.element.kind === 'R' && !lawful.has(componentId(e)) && !(from && to)) return undefined;
      // KCL gives a current with the error of the largest current at its node, so a small one can be far off.
      const R = from && to && resistanceOf(e);
      return R ? (from.level - to.level) / R : cellOf(componentId(e));
    },
    stepOf: (c) => {
      if ('device' in c) {
        const { report, quantities } = pass.sized.get(c.device.at.path) ?? {};
        const { gm = 0, gds = 0 } = quantities ?? {};
        const isSource = c.end === (report?.channel ? 'd' : 's');
        return least * (Math.abs(gds) + (isSource ? Math.abs(gm) : 0));
      }
      const R = resistanceOf(c.element);
      return R ? least / R : 0;
    },
  };
  const unresolved = devices.flatMap(({ name, line, at }) => {
    const signs = signsOf(
      line.polarity,
      axesOf(circuit.levels.get(at.path)?.table),
      deviceWords(name),
    );
    return typeof signs === 'string' ? [signs] : [];
  });

  const currents = currentBalance(checked, kclTolRel);
  const warnings: QAWarning[] = [
    ...currents.errors,
    ...[...unresolved.map((u) => `${capital(u)}.`), ...currents.messages].map(
      (message): QAWarning => {
        return { rule: 'sheet-nodes', severity: 'warning', message, location: 'nodes' };
      },
    ),
  ];

  const findings = warnings.length + childFindingsOf(res);
  const report: NodesReport = {
    state: findings ? 'checked-with-findings' : 'checked-clean',
    ...nodes,
    balance: currents.balance,
    unresolved,
    unwired: [...flat.unwired].sort(cmp),
    findings,
    notes: currents.notes,
  };
  return { report, warnings };
}

// The wiring part of an evaluation ---------------------------------------------------------------

/** A report for a sheet with nothing to walk: `nodes: "none"`. */
const notApplicable = (childFindings: number): NodesReport => ({
  state: 'not-applicable',
  levels: {},
  tainted: [],
  balance: [],
  unresolved: [],
  unwired: [],
  findings: childFindings,
  notes: [],
});

/** What a `not-evaluated` wiring report says. */
export const NO_ANSWER_NOTE =
  'this point has no answer — there is no sized design for the wiring check to read, so it did ' +
  'not run';

/**
 * The wiring report of a point with no answer (see NodesState): the walk does not run, and a sheet
 * that states wiring reports `not-evaluated` — the same reason a block that did not size is
 * skipped. A sheet that declares `nodes: "none"` reports as it always does; one that states no wiring has
 * nothing to report. `childFindings` counts what the blocks below reported.
 */
export function unwalkedReport(doc: LinedSheet, childFindings = 0): NodesReport | undefined {
  if (doc.nodes === 'none') return notApplicable(childFindings);
  return statesWiring(doc)
    ? { ...notApplicable(childFindings), state: 'not-evaluated', notes: [NO_ANSWER_NOTE] }
    : undefined;
}

/** Whether the report of a level is its parent's to give: its wiring joins the circuit of the parent. */
const reportedAbove = ({ parent, at }: CircuitLevel): boolean => !!parent && flattened(at);

/** The result of a level where its point has no answer, with the report that unwalkedReport gives. */
export function withoutWiring<
  T extends { blocks?: readonly SheetBlockReport[]; nodes?: NodesReport },
>(level: CircuitLevel, res: T): T {
  if (isLine(level.at) || reportedAbove(level)) return res;
  const nodes = unwalkedReport(level.at, childFindingsOf(res));
  return nodes ? { ...res, nodes } : res;
}

/**
 * The wiring part of the evaluation of one level, on its finished result. The top of a tree is checked
 * with every sheet whose wiring joins it. A block whose wiring joins its parent's carries its imposed
 * voltages and the values of its components. The warnings are appended, and nothing else in the result
 * moves.
 */
export function withWiring(
  pass: Pass,
  level: CircuitLevel,
  res: SheetResult,
  settings: Settings = DEFAULT_SETTINGS,
): SheetResult {
  const { at, parent, path } = level;
  if (isLine(at)) return res;
  if (reportedAbove(level))
    return { ...res, wiringValues: wiringValuesOf(at, valuesAt(pass, at.from ?? path)) };

  const plan = parent ? undefined : pass.of.circuit.tree.nodes;
  const checked = plan && nodesCheck(pass, plan, res, settings);
  const nodes =
    checked?.report ?? (at.nodes === 'none' ? notApplicable(childFindingsOf(res)) : undefined);
  const warnings = checked?.warnings ?? [];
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
