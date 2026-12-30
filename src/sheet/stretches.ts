// Over which parts of its range the relation of a searched value only rises or only falls.
//
// The circuit is calculated in its one order (calculate.ts), with a span in the place of each number:
// the range of a quantity over a stretch of the searched value, and the range of its slope (span.ts).
// Where the slope of the relation has one sign, the relation has at most one root in the stretch. Where
// it can have both, the stretch is halved. A stretch is left out where a transistor that must be in a
// region is outside it over the whole stretch, because no design that satisfies the sheet lies there.
// Pure; zero DOM.

import { derivedFrom } from '../derive';
import { AXIS_DEFAULT_BIAS, FINGERS, OTHER_END } from '../namespace';
import type { DeviceTable } from '../types';
import { capacitanceOver } from './capacitance';
import type { Pass, Reading, Step, Term } from './calculate';
import { isOutsideRegion } from './checks';
import { axesOf, axisDirection, signsOf } from './forms';
import { FINGER, fingerOn, isSwitch, type TransistorLine } from './lines';
import {
  NoSpan,
  hasOneSign,
  minus,
  pointSpan,
  product,
  quotient,
  spanOfText,
  sum,
  type Range,
  type Span,
} from './span';
import { widthInvariant } from './meaning';
import { isOffAt } from './off';
import {
  tableSpans,
  type PastEnd,
  type TableSpanReason,
  type TableSpans,
  type Transistor,
} from './tablespan';
import { isOfDrawing, placedBy } from './transistor';
import type { DirectionOf } from './balances';
import { boundsIn } from './directions';
import { BIAS_AXES, regionRequirement } from './types';

/** Why a relation is not shown to move one way over a stretch. */
export type StretchReason =
  | TableSpanReason
  /** The slope can have both signs over `at`: the slope of a quantity of a transistor that the
   *  relation reads, or, without one, of the relation itself. */
  | {
      readonly kind: 'both-ways';
      readonly device?: string;
      readonly quantity?: string;
      readonly at: Range;
    }
  /** The relation is so near zero at the end `at` of a part that the values found before it, each known
   *  within the tolerance of its search, leave its sign open. */
  | { readonly kind: 'near-zero'; readonly at: number }
  /** The range was divided as often as the engine divides it. */
  | { readonly kind: 'limit'; readonly at: Range };

/** What is shown of the roots of a relation in one part of the range of its searched value. */
export interface Part {
  readonly at: Range;
  /** How many roots the relation has there that a design can stand at. Absent where that is not
   *  shown, and `why` then says what stopped it. */
  readonly roots?: 0 | 1;
  /** 1 where the relation only rises there, and -1 where it only falls. Without it, the relation is
   *  on one side of zero over the whole part, or `outside` is given. */
  readonly way?: 1 | -1;
  /** The values between its ends at which it was divided. Without `way`, the relation can turn round in the
   *  part. The stretches are short where it is close to zero, so one of these is close to its least value. */
  readonly inside?: readonly number[];
  /** The transistor that is outside its region over the whole part, by its path. */
  readonly outside?: string;
  /** How much of the part leaves that transistor a V_DS in its own direction. The circuit can have a solution
   *  there, where the transistor does not have to be in its region. */
  readonly conducts?: number;
  /** A transistor that this leaves out only because it would carry its current against its drawing, by its path.
   *  Nothing shows which way its current flows, so the circuit can have a solution there. */
  readonly turned?: string;
  /** A transistor that goes past an end of its table, which shows what is shown here. */
  readonly past?: PastEnd;
  readonly why?: StretchReason;
  /** What stopped the proof about the relation itself, where only `outside` shows the part. */
  readonly needs?: StretchReason;
}

/** How a transistor is outside its region, in the order that a proof takes them (SpanPass.outside): `against`
 *  with a V_DS against the known direction of its current, by its `vdsat`, or `turned` round where that direction
 *  is not known. */
const OUTSIDE_BY = ['against', 'vdsat', 'turned'] as const;
type OutsideBy = (typeof OUTSIDE_BY)[number];

/** What is asked: the relation of a searched value, on a circuit with the values before it known. */
export interface PartsAsked {
  /** A calculation of the circuit. It gives every quantity that does not move. */
  readonly pass: Pass;
  /** The searched value, by its path. */
  readonly of: string;
  /** Other searched values that are known within a range, by path. */
  readonly known?: ReadonlyMap<string, Span>;
  /** Which way the current of each transistor flows. Without it, what the file states gives that. */
  readonly directionOf?: DirectionOf;
}

/** The transistor of a level as a reason names it. */
const deviceAt = (level: string): string => level.replace(/\.$/, '');

const MOVED = new WeakMap<Pass['of'], ReadonlySet<number>>();

/** The place in the calculation of each quantity that moves with a searched value. */
function movedIn(calculation: Pass['of']): ReadonlySet<number> {
  const known = MOVED.get(calculation);
  if (known) return known;
  const moved = new Set<number>();
  MOVED.set(calculation, moved);
  const { order, held } = calculation;
  for (const step of order.steps) {
    const path = step.kind === 'transistor' ? '' : `${step.level}${step.name}`;
    // A value that the circuit takes as given stays where it is (Run.imposed).
    if (step.kind !== 'transistor' && Object.hasOwn(held.imposed ?? {}, path)) continue;
    const isMoved =
      step.kind === 'param'
        ? order.sides.get(path)?.calculated === false
        : [...(step.kind === 'transistor' ? step.states : step.reading.cells).values()].some((c) =>
            moved.has(c),
          );
    if (!isMoved) continue;
    for (const c of step.kind === 'transistor' ? step.gives.values() : [step.cell]) moved.add(c);
    if (step.kind === 'statement' && step.also !== undefined) moved.add(step.also);
  }
  return moved;
}

/** A quantity of the circuit, by its id, where no searched value moves it. */
export function stillValue(pass: Pass, id: string): number | undefined {
  const c = pass.of.order.cell.get(id);
  return c === undefined || movedIn(pass.of).has(c) ? undefined : pass.values[c];
}

type TransistorStep = Extract<Step, { kind: 'transistor' }>;

/** What the line of a transistor states over a stretch. */
interface StatedSpans {
  readonly isStated: (quantity: string) => boolean;
  readonly stated: (quantity: string) => Span;
}

/** Whether a quantity is one of the drain or of the source, or is defined through one. */
const throughAnEnd = derivedFrom([...OTHER_END.keys()]);

/** A circuit over a stretch, with a span for each of the searched values that are known (`seeds`). What
 *  waits on another searched value has none. A quantity is calculated when something asks for it. Where
 *  the stretch has no width, the slopes are the ones at that point. */
export class SpanPass {
  /** Each quantity that has been asked for, or why it has no span, by its place in the calculation. */
  private readonly known = new Map<number, Span | NoSpan<StretchReason>>();
  private readonly placed = new Map<TransistorStep, (name: string) => Span>();
  /** The first transistor that was placed past an end of its table. */
  past?: TableSpans['past'];
  private readonly moved: ReadonlySet<number>;

  constructor(
    private readonly pass: Pass,
    seeds: ReadonlyMap<string, Span>,
  ) {
    const { order } = pass.of;
    this.moved = movedIn(pass.of);
    for (const step of order.steps) {
      const seed = step.kind === 'param' && seeds.get(`${step.level}${step.name}`);
      if (seed) this.known.set(step.cell, seed);
    }
  }

  /** The span of a quantity of the circuit, by its id (Order.cell). Throws NoSpan where it has none. */
  quantity(id: string): Span {
    return this.cell(this.pass.of.order.cell.get(id)!, id);
  }

  /** `lhs - rhs` of the relation of a searched value. Throws NoSpan where it has no span. */
  relation(of: string): Span {
    const { lhs, rhs } = this.pass.of.order.sides.get(of)!;
    return sum(this.read(lhs), minus(this.read(rhs)));
  }

  /** A transistor that is outside its region over the whole stretch, and how (outsideBy). The circuit has no
   *  solution where one conducts against a direction that is known, so that comes first. One that can also conduct
   *  the other way comes last. */
  outside(
    directionOf = boundsIn(this.pass.of.circuit).directionOf,
  ): { readonly device: string; readonly by: OutsideBy } | undefined {
    const found = this.pass.of.order.steps.flatMap((step) => {
      if (step.kind !== 'transistor' || step.part === 'size') return [];
      const by = this.outsideBy(step, directionOf);
      return by ? [{ device: deviceAt(step.level), by }] : [];
    });
    return OUTSIDE_BY.map((by) => found.find((o) => o.by === by)).find((o) => o);
  }

  /** The first quantity of a transistor, in the order of the calculation, that has been asked for and
   *  whose slope can have both signs. */
  turning(): { device: string; quantity: string } | undefined {
    for (const step of this.pass.of.order.steps) {
      if (step.kind !== 'transistor') continue;
      for (const [quantity, c] of step.gives) {
        const s = this.known.get(c);
        if (s && !(s instanceof NoSpan) && !hasOneSign(s.slope))
          return { device: deviceAt(step.level), quantity };
      }
    }
    return undefined;
  }

  private cell(c: number, name: string): Span {
    if (!this.moved.has(c)) {
      const v = this.pass.values[c];
      if (v === undefined) throw new NoSpan<StretchReason>({ kind: 'unknown-name', name });
      return pointSpan(v);
    }
    let s = this.known.get(c);
    if (!s) {
      // A quantity that reads itself has no value.
      this.known.set(c, new NoSpan<StretchReason>({ kind: 'unknown-name', name }));
      this.known.set(c, (s = this.made(c, name)));
    }
    if (s instanceof NoSpan) throw s;
    return s;
  }

  private made(c: number, name: string): Span | NoSpan<StretchReason> {
    const step = this.pass.of.order.givenBy.get(c);
    if (!step || step.kind === 'param')
      return new NoSpan<StretchReason>({ kind: 'unknown-name', name });
    const terms = step.kind === 'expression' ? this.pass.of.order.sums.get(step.id) : undefined;
    try {
      const s =
        step.kind === 'transistor'
          ? this.quantitiesOf(step)([...step.gives].find(([, at]) => at === c)![0])
          : terms
            ? terms.map((term) => this.termOf(term)).reduce(sum, pointSpan(0))
            : this.read(step.reading);
      return ![...s.value, ...s.slope].some(Number.isNaN)
        ? s
        : new NoSpan<StretchReason>({ kind: 'sign', expr: name, values: s.value });
    } catch (e) {
      if (!(e instanceof NoSpan)) throw e;
      return e as NoSpan<StretchReason>;
    }
  }

  /** One term of a sum that the engine adds up by itself. */
  private termOf({ charge, reading }: Term): Span {
    if (!charge) return this.read(reading);
    return capacitanceOver(charge, (name) => this.cell(reading.cells.get(name)!, name));
  }

  private read({ src, literal, cells, scalars, unplaced }: Reading): Span {
    if (literal !== undefined) return pointSpan(literal);
    if (unplaced.length)
      throw new NoSpan<StretchReason>({ kind: 'unknown-name', name: unplaced[0] });
    return spanOfText(src, (name) => {
      const c = cells.get(name);
      if (c !== undefined) return this.cell(c, name);
      const s = scalars.get(name);
      const v = s && this.pass.of.circuit.levels.get(s.level)?.scalars[s.name];
      return v === undefined ? undefined : pointSpan(v);
    });
  }

  /** What a step reads of a line: whether it states a quantity, and the value that it states. */
  private readonly statedIn = ({ states }: TransistorStep): StatedSpans => ({
    isStated: (k: string): boolean => states.has(k),
    stated: (k: string): Span => this.cell(states.get(k)!, k),
  });

  /** The same for the channel of a transistor that conducts both ways. Where its current flows against its drawing
   *  over the whole stretch, the drain and the source are exchanged (asDrawn). Throws where V_DS can have both signs,
   *  because no single end is then the source. */
  private channelIn(
    step: TransistorStep,
    line: TransistorLine,
    table: DeviceTable,
  ): StatedSpans & { readonly isExchanged?: true } {
    const drawn = this.statedIn(step);
    const { isStated, stated } = drawn;
    if (!line.bothWays || !isStated('vds')) return drawn;
    const { axis = 1, bodyAxis } = axesOf(table);
    const signs = signsOf(line.polarity, { axis, bodyAxis });
    const vds = stated('vds');
    const [lo, hi] = axis > 0 ? vds.value : minus(vds).value;
    if (lo >= 0 || typeof signs === 'string') return drawn;
    if (hi > 0) throw new NoSpan<StretchReason>({ kind: 'sign', expr: 'vds', values: vds.value });
    const isRaised = signs.k * signs.m < 0;
    const read = (k: string): Span => {
      if (k === 'vsb') {
        const vsb = isStated(k) ? stated(k) : pointSpan(0);
        return sum(vsb, isRaised ? vds : minus(vds));
      }
      if (k === 'vgs') return sum(stated(k), minus(vds));
      return k === 'vds' || isOfDrawing(k) ? minus(stated(k)) : stated(k);
    };
    return { isStated: (k) => k === 'vsb' || isStated(k), stated: read, isExchanged: true };
  }

  /** What gives each quantity of a transistor. Throws where the transistor can't be placed. */
  private quantitiesOf(step: TransistorStep): (name: string) => Span {
    let read = this.placed.get(step);
    if (read) return read;
    const { circuit } = this.pass.of;
    const device = deviceAt(step.level);
    const { line, table } = circuit.levels.get(step.level) ?? {};
    if (!line || !table || line.capacitor)
      read = (quantity) => {
        throw new NoSpan<StretchReason>({ kind: 'no-rule', device, quantity });
      };
    else read = this.quantities(step, line, { device, table });
    this.placed.set(step, read);
    return read;
  }

  /** The voltages that a transistor is read at. */
  private bias({ diode }: TransistorLine, { isStated, stated }: StatedSpans): Record<string, Span> {
    return Object.fromEntries(
      BIAS_AXES.flatMap((axis) => {
        if (axis === 'vds' && diode) return [];
        const usual = AXIS_DEFAULT_BIAS.get(axis);
        const at = isStated(axis)
          ? stated(axis)
          : usual === undefined
            ? undefined
            : pointSpan(usual);
        return at ? [[axis, at] as const] : [];
      }),
    );
  }

  /** What gives each quantity of a transistor over the stretch. Throws where it can't be placed. */
  private quantities(
    step: TransistorStep,
    line: TransistorLine,
    { device, table }: Pick<Transistor, 'device' | 'table'>,
  ): (name: string) => Span {
    const channel = this.channelIn(step, line, table);
    const { isStated, stated, isExchanged } = channel;
    const L = stated('L');
    const by = placedBy(step);
    if (!by || L.value[0] !== L.value[1])
      throw new NoSpan<StretchReason>({ kind: 'no-rule', device, quantity: by ? 'l' : 'vgs' });
    const over = (a: Span, b: Span, expr: string): Span => {
      const q = quotient(a, b);
      if (!q) throw new NoSpan<StretchReason>({ kind: 'sign', expr, values: b.value });
      return q;
    };
    const { quantity, ratio } = by;
    const at = ratio ? over(stated(ratio[0]), stated(ratio[1]), ratio[1]) : stated(quantity);
    const placed: TableSpans = tableSpans({
      device,
      table,
      L: L.value[0],
      diode: line.diode === true,
      by: { quantity, at },
      bias: this.bias(line, channel),
    });
    this.past ??= placed.past;
    const W0 = pointSpan(table.meta.W ?? NaN);
    /** How many times as wide as the table's the transistor is. */
    let times: Span | undefined;
    const wider = (): Span =>
      (times ??= isStated('W')
        ? over(stated('W'), W0, 'W0')
        : over(read('id'), placed.at('id'), 'id'));
    const read = (name: string): Span => {
      if (name === quantity) return at;
      if (name !== 'vds' && name !== 'vsb' && isStated(name)) return stated(name);
      switch (name) {
        case 'W':
          return product(wider(), W0);
        case 'w0':
          return W0;
        case FINGERS:
          return over(read('W'), pointSpan(fingerOn(line, table) ?? NaN), FINGER);
        // With no stated width, the current is stated, or it follows from the stated gm.
        case 'id':
          return isStated('W')
            ? product(placed.at('id'), wider())
            : over(stated('gm'), read('gm_id'), 'gm/ID');
        case 'gm':
          return isStated('W') && quantity !== 'gm_id'
            ? product(placed.at('gm'), wider())
            : product(read('gm_id'), read('id'));
        default:
          return widthInvariant(name) ? placed.at(name) : placed.sized(name, wider());
      }
    };
    if (!isExchanged) return read;
    const vds = this.statedIn(step).stated('vds');
    return (name) => {
      if (name === 'vgs') return sum(read(name), vds);
      if (isOfDrawing(name)) return minus(read(name));
      const other = OTHER_END.get(name);
      if (!other && throughAnEnd(name))
        throw new NoSpan<StretchReason>({ kind: 'no-rule', device, quantity: name });
      return read(other ?? name);
    };
  }

  /** Whether a switch can be off at a voltage of the stretch. No region describes it there. */
  private canBeOff(
    line: TransistorLine,
    table: DeviceTable,
    { isStated, stated }: StatedSpans,
  ): boolean {
    if (!isSwitch(line) || !isStated('W') || !isStated('vgs')) return false;
    try {
      const size = { ...line, table, W: stated('W').value[1], L: stated('L').value[0] };
      const bodies = isStated('vsb') ? stated('vsb').value : [0];
      const gates = stated('vgs').value;
      return bodies.some((vsb) => gates.some((vgs) => isOffAt({ ...size, vsb }, vgs)));
    } catch (e) {
      if (e instanceof NoSpan) return true;
      throw e;
    }
  }

  /** How a transistor is outside the region that its line requires, over the whole stretch. */
  private outsideBy(step: TransistorStep, directionOf: DirectionOf): OutsideBy | undefined {
    const { circuit } = this.pass.of;
    const { line, table } = circuit.levels.get(step.level) ?? {};
    const at = step.states.get('vds');
    if (!line || !table || line.diode || line.capacitor || at === undefined) return undefined;
    const region = regionRequirement(line)?.region;
    if (region !== 'saturation' && region !== 'triode') return undefined;
    if (![...step.states.values()].some((c) => this.moved.has(c))) return undefined;
    const way = axisDirection(table, 'vds') ?? 1;
    const spanOrNone = <T>(make: () => T): T | undefined => {
      try {
        return make();
      } catch (e) {
        if (e instanceof NoSpan) return undefined;
        throw e;
      }
    };
    const channel = spanOrNone(() => this.channelIn(step, line, table));
    const vds = channel && spanOrNone(() => channel.stated('vds'));
    if (!vds || this.canBeOff(line, table, channel)) return undefined;
    // The voltage from drain to source in the direction of the current.
    const [lo, hi] = way > 0 ? vds.value : [-vds.value[1], -vds.value[0]];
    const vdsat = spanOrNone(() => this.quantitiesOf(step)('vdsat'))?.value;
    // Turned round, a transistor is outside its region whatever its VDSAT is.
    if (hi < 0) {
      if (!isOutsideRegion(region, hi, 0)) return undefined;
      return directionOf(step.level) === 1 ? 'against' : 'turned';
    }
    if (region === 'triode')
      return vdsat && isOutsideRegion(region, lo, vdsat[1]) ? 'vdsat' : undefined;
    const least = vdsat
      ? vdsat[0]
      : this.leastVdsat(line, { device: deviceAt(step.level), table }, channel);
    return least !== undefined && isOutsideRegion(region, hi, least) ? 'vdsat' : undefined;
  }

  /** The least VDSAT that the table holds at the voltages of a transistor, whatever its gate voltage
   *  is, where the transistor can't be placed. A voltage beyond the table is read at its end. */
  private leastVdsat(
    line: TransistorLine,
    { device, table }: Pick<Transistor, 'device' | 'table'>,
    channel: StatedSpans,
  ): number | undefined {
    const ends = (name: string): Range | undefined => {
      const v = table.grid.axes.find((a) => a.name === name)?.values;
      return v && [v[0], v[v.length - 1]];
    };
    const gate = ends('vgs');
    if (!gate) return undefined;
    try {
      const within = Object.entries(this.bias(line, channel)).map(([name, s]): [string, Span] => {
        const [lo, hi] = ends(name) ?? [-Infinity, Infinity];
        const clamped = s.value.map((x) => Math.min(Math.max(x, lo), hi));
        return [name, { value: [clamped[0], clamped[1]], slope: [0, 0] }];
      });
      return tableSpans({
        device,
        table,
        L: channel.stated('L').value[0],
        diode: false,
        by: { quantity: 'vgs', at: { value: gate, slope: [0, 0] } },
        bias: Object.fromEntries(within),
      }).at('vdsat').value[0];
    } catch (e) {
      if (e instanceof NoSpan) return undefined;
      throw e;
    }
  }
}

/** The circuit over the stretch `at` of the value `by`, with the others in the ranges `known`. */
const spansOver = (
  pass: Pass,
  by: string,
  at: Range,
  known: ReadonlyMap<string, Span> = new Map(),
): SpanPass => new SpanPass(pass, new Map([...known, [by, { value: at, slope: [1, 1] }]]));

/** A transistor that is outside its region where searched values are at `found`, by its path. One that
 *  waits on another searched value is not asked about. */
export const outsideAt = (pass: Pass, found: ReadonlyMap<string, number>): string | undefined =>
  new SpanPass(pass, new Map([...found].map(([id, x]) => [id, pointSpan(x)]))).outside()?.device;

/** The sign of the relation of a searched value at `x`, for every value that the others can have, or
 *  undefined where it is not the same for all of them. */
function signAt({ pass, of, known }: PartsAsked, x: number): 1 | -1 | undefined {
  try {
    const { value } = spansOver(pass, of, [x, x], known).relation(of);
    return hasOneSign(value) ? (value[0] > 0 ? 1 : -1) : undefined;
  } catch (e) {
    if (e instanceof NoSpan) return undefined;
    throw e;
  }
}

/** How finely a range is divided: into `FIRST` parts, and each of these in two up to `HALVINGS`
 *  times, with at most `MOST` parts calculated. */
const FIRST = 16;
const HALVINGS = 8;
const MOST = 300;

/** Whether a transistor is beyond its table over a whole stretch, so that nothing there has a number. */
export const isBeyondTable = (why: StretchReason | undefined): boolean =>
  why?.kind === 'table-reach' && (why.asked[0] >= why.held[1] || why.asked[1] <= why.held[0]);

/** Whether a reason holds for each half of a stretch too: nothing gives a quantity a slope, or a
 *  transistor is beyond its table over the whole stretch. */
const holdsForHalves = (why: StretchReason): boolean =>
  isBeyondTable(why) || ['no-rule', 'jump', 'unknown-name', 'table-shape'].includes(why.kind);

/** What the parts of a range are for. A `search` looks in each run of parts that a region leaves out as one
 *  stretch. A `proof` divides such a part further, because the relation itself can show some of it. */
export type PartsFor = 'search' | 'proof';

/** The parts of `range`, in order, with what is shown of the roots of the relation in each. */
export function rootParts(asked: PartsAsked, range: Range, use: PartsFor): Part[] {
  const [lo, hi] = range;
  const edge = (i: number): number => (i === FIRST ? hi : lo + ((hi - lo) * i) / FIRST);
  let open = Array.from({ length: FIRST }, (_, i): Range => [edge(i), edge(i + 1)]);
  const done: Part[] = [];
  let left = MOST;
  // All stretches of one size come before their halves, so what no size can show ends it early.
  for (let halvings = 0; open.length; halvings++) {
    const halves: typeof open = [];
    for (const at of open) {
      const p: Part = left-- > 0 ? read(asked, at) : { at, why: { kind: 'limit', at } };
      const unshown = p.why ?? (use === 'proof' ? p.needs : undefined);
      if (unshown && halvings < HALVINGS && left > 0 && !holdsForHalves(unshown)) {
        const mid = (at[0] + at[1]) / 2;
        halves.push([at[0], mid], [mid, at[1]]);
      } else done.push(p);
    }
    open = halves;
  }
  const out: Part[] = [];
  for (const p of done.sort((p, q) => p.at[0] - q.at[0])) {
    const before = out.at(-1);
    const isSame =
      before &&
      !before.why &&
      !p.why &&
      before.way === p.way &&
      before.outside === p.outside &&
      before.turned === p.turned &&
      before.past?.device === p.past?.device;
    const conducts = (before?.conducts ?? 0) + (p.conducts ?? 0);
    const inside = before && !before.way && [...(before.inside ?? []), before.at[1]];
    if (isSame)
      out[out.length - 1] = {
        ...before,
        at: [before.at[0], p.at[1]],
        ...(inside ? { inside } : {}),
        ...(conducts ? { conducts } : {}),
      };
    else out.push(p);
  }
  // A relation that only rises or only falls has one root where its sign changes, and none elsewhere.
  return out.map((p) => {
    if (!p.way) return p;
    const [a, b] = p.at.map((x) => signAt(asked, x));
    if (!a || !b) return { ...p, why: { kind: 'near-zero', at: p.at[a ? 1 : 0] } };
    return { ...p, roots: a === b ? 0 : 1 };
  });
}

/** What is shown of the roots over one stretch. */
function read(asked: PartsAsked, at: Range): Part {
  const { pass, of, known, directionOf } = asked;
  const spans = spansOver(pass, of, at, known);
  const by = (): Pick<Part, 'past'> => {
    const { past: end } = spans;
    return end
      ? { past: { device: end.device, axis: end.axis, end: end.end, side: end.side } }
      : {};
  };
  let why: StretchReason;
  try {
    const { value, slope } = spans.relation(of);
    if (hasOneSign(slope)) return { at, way: slope[0] > 0 ? 1 : -1, ...by() };
    if (hasOneSign(value)) return { at, roots: 0, ...by() };
    why = spans.past?.reach ?? { kind: 'both-ways', at, ...spans.turning() };
  } catch (e) {
    if (!(e instanceof NoSpan)) throw e;
    why = (e as NoSpan<StretchReason>).reason;
  }
  const outside = spans.outside(directionOf);
  return outside === undefined
    ? { at, why }
    : { at, roots: 0, needs: why, ...leftOut(outside, at) };
}

/** A stretch that a transistor's region leaves out (Part.outside). */
const leftOut = (
  { device, by }: NonNullable<ReturnType<SpanPass['outside']>>,
  [lo, hi]: Range,
): Pick<Part, 'outside' | 'conducts' | 'turned'> => ({
  outside: device,
  ...(by === 'vdsat' ? { conducts: hi - lo } : {}),
  ...(by === 'turned' ? { turned: device } : {}),
});

/** The smallest range about `around` that holds the root of the relation for every value that the others
 *  can have, where the relation has one root in `within`. Undefined where none is shown to, and where
 *  `around` lies outside `within`. */
export function rangeOfRoot(asked: PartsAsked, around: Range, within: Range): Range | undefined {
  // A search can land outside the part that holds the one root.
  if (around[0] > within[1] || around[1] < within[0]) return undefined;
  const whole = within[1] - within[0];
  for (let more = Math.max(around[1] - around[0], whole * 1e-12); more < whole; more *= 4) {
    const at: Range = [
      Math.max(around[0] - more, within[0]),
      Math.min(around[1] + more, within[1]),
    ];
    const [a, b] = at.map((x) => signAt(asked, x));
    if (a && b && a !== b) return at;
  }
  return undefined;
}
