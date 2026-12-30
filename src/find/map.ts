// The map of two choices: for each value of the first, the stretches of the second at which every hard
// requirement passes, and what fails beyond each end of them. The other choices stay as they are. Each
// row is one search over the second choice (ChoiceSearch), so an edge is a value at which the complete
// design was checked. Where only the second is a length, the rows are values of the second instead: a
// length has only the values that the tables store, and the other choice can then have any value along
// each of them. The length that the sheet has now is one more value, so that the map shows on which side
// of an edge the design is, but the designs that the map names have stored lengths. Pure; zero DOM.

import {
  groupDevices,
  pointProbe,
  type CharacterizedDevice,
  type DeviceLookup,
  type PointProbe,
} from '../corners';
import {
  MARGIN_SNAP_REL,
  nameIn,
  namedResults,
  sampleValue,
  type LinedSheet,
  type RunOptions,
  type SheetVar,
} from '../sheet';
import type { ConditionKey, DeviceTable } from '../types';
import { costOf, costValue } from '../sheet/goal';
import {
  middle,
  placeFor,
  searchedIn,
  withLength,
  type Place,
  type SearchedRange,
  type Steps,
} from './places';
import { movable, nearValues, type NearValues } from './range';
import { Readings, type DesignState, type Values } from './readings';
import type { Limit, NoValue } from './result';
import { ClearPart, joined, readsOn, type Span } from './room';
import { ChoiceSearch, type End, type Stretch, type Way } from './step';

/** One choice of the map. */
export interface MapAxis {
  readonly name: string;
  /** The values that were searched. Absent where nothing gives the choice a range. */
  readonly searched?: SearchedRange;
  /** Why the range holds no value. */
  readonly none?: NoValue;
}

/** One end of a stretch that passes. */
export interface MapEnd {
  /** The last value that passes. */
  readonly at: number;
  /** What fails one step beyond it, and the value there. Absent where the range that was searched ends
   *  there. */
  readonly by?: Limit;
  readonly beyond?: number;
}

/** A stretch of one choice that passes at one value of the other. */
export interface MapPiece {
  readonly ends: readonly [MapEnd, MapEnd];
  /** Where the stretch does not go on in the row before it or in the row after it: what fails there in
   *  the middle of the stretch, and the value of that row (`beyond`). Known once the map is finished. */
  readonly sides: readonly [MapSide | undefined, MapSide | undefined];
}

/** What ends a stretch in the row before it or after it. */
export interface MapSide extends MapEnd {
  /** The values of the choice of the rows from there on, in the middle of the stretch, that miss by about the error
   *  of the table. Absent where each row is a length, because no value between two of them was simulated. */
  readonly near?: NearValues[number];
}

/** One choice at one value of the other (ChoiceMap.rowsOf): the stretches that pass, the lowest first,
 *  or why no value that was tried passes. */
export interface MapRow {
  readonly at: number;
  readonly pieces: readonly MapPiece[];
  readonly none?: NoValue;
  /** The values outside the stretches that miss by about the error of the table. Known last (edgesLeft). */
  readonly near?: NearValues;
}

/** One design that was calculated for the map. */
export interface MapPair {
  readonly x: number;
  readonly y: number;
  /** `open`: no checked point fails, and some were not asked. */
  readonly state: DesignState;
  /** Its gate area [m²]. Absent where a transistor has no size. */
  readonly area?: number;
  /** Its supply current [A]. Absent where it is not known. */
  readonly current?: number;
  /** Its value of each of ChoiceMap.results, at the design point. Null where it has none. */
  readonly values: readonly (number | null)[];
}

/** One of the designs that the map names. */
export interface MapDesign extends Omit<MapPair, 'state'> {
  /** What fails there. Absent where every requirement passes at every checked point. */
  readonly by?: Limit;
  /** The ratio by which both choices can move at the same time, in any combination, before a
   *  requirement fails: 1.14 is 14 % up and down. It is read from the rows. Absent where a value is not
   *  above zero, and where the design is outside the map or not finished. */
  readonly room?: number;
}

/** A named result of the sheet over a map. */
export interface MapResult {
  readonly name: string;
  readonly unit?: string;
  readonly span?: Span;
}

/** The map of two choices (choiceMap). */
export interface ChoiceMap {
  readonly x: MapAxis;
  readonly y: MapAxis;
  /** The choice that has one value in each row. The stretches of a row are values of the other one. */
  readonly rowsOf: 'x' | 'y';
  /** The rows, the lowest value first. */
  readonly rows: readonly MapRow[];
  /** How many more rows are known to be needed. Zero where the map is finished. */
  readonly rowsLeft: number;
  /** How many rows are not compared with the error of the table yet (MapRow.near). That comes last, and it changes
   *  nothing else. */
  readonly edgesLeft: number;
  /** Every design that was calculated. */
  readonly pairs: readonly MapPair[];
  /** The named results of the sheet, in the order of MapPair.values, each with its smallest and its
   *  largest value over the pairs that pass or are open. */
  readonly results: readonly MapResult[];
  /** The smallest and the largest gate area of the same pairs [m²]. */
  readonly area?: Span;
  /** The design that the sheet has now. */
  readonly typed?: MapDesign;
  /** What the goal of the sheet makes least: the supply current times the gate area [A·m²], or the gate area alone
   *  [m²] where no current is known. Absent where the sheet has no goal, where the goal is about a length of the map,
   *  and until a design has it. */
  readonly goal?: 'current-area' | 'area';
  /** The design that the goal prefers among those that were found, once the map is finished. */
  readonly best?: MapDesign;
  /** The design with the most room that was found, once the map is finished. */
  readonly roomiest?: MapDesign;
}

export interface MapOptions extends Pick<RunOptions, 'settings'> {
  /** Called with the map so far: before the first row, and each time a further row is done. */
  readonly onRow?: (map: ChoiceMap) => void;
}

/** Two rows this part of their value apart are close enough to say where the clear part ends, and to
 *  compare what they cost. Two designs of a row are close enough where their costs are. */
const FINE = 0.01;
/** A row whose cheapest design that was calculated costs up to this part more than the cheapest of all can have a
 *  cheaper one between two of its designs. */
const CAN_BE_BEST = 0.05;
/** How much less room is tried where a corner of it fails. */
const LESS_ROOM = 0.9;

/** The two places, or the axes that say why there are none. Each is what the tables hold with the other
 *  choice in the middle of its range, so a typed value of one does not move the range of the other. */
function placesOf(
  probe: PointProbe,
  [x, y]: readonly [SheetVar, SheetVar],
): readonly [Place | NoValue | undefined, Place | NoValue | undefined] {
  const at = (p: SheetVar, place: Place | NoValue | undefined): Values =>
    place && 'steps' in place ? { [p.name]: middle(place.steps) } : {};
  const py = placeFor(probe, y, at(x, placeFor(probe, x)));
  return [placeFor(probe, x, at(y, py)), py];
}

const axisOf = (name: string, place: Place | NoValue | undefined): MapAxis => ({
  name,
  ...(!place ? {} : 'why' in place ? { none: place } : { searched: searchedIn(place) }),
});

/** What the rows of a map say, with where each choice was searched. */
type MapRows = Pick<ChoiceMap, 'x' | 'y' | 'rowsOf' | 'rows'>;

/** Two values or two axes of a map, the one that has one value in each row first. The same call gives
 *  back the first choice first. */
export const inRowOrder = <T>(
  rowsOf: ChoiceMap['rowsOf'],
  [x, y]: readonly [T, T],
): readonly [T, T] => (rowsOf === 'x' ? [x, y] : [y, x]);

/** Whether the map can name a value of a choice: any value, and of a length one that the tables store. */
const isNamed = ({ lengths }: SearchedRange, v: number): boolean => lengths?.includes(v) ?? true;

/** The stretches of a row, each from the first to the last value that the map can name. */
const namedSpans = ({ pieces }: MapRow, along: SearchedRange): Span[] =>
  pieces.map(spanOf).flatMap(([lo, hi]): Span[] => {
    const own = along.lengths?.filter((l) => l >= lo && l <= hi) ?? [lo, hi];
    return own.length ? [[own[0], own[own.length - 1]]] : [];
  });

/** The clear part of a map, where both choices are above zero, so that a ratio of them has a meaning.
 *  Its first value is the one of the rows. A length counts up to the last stored one that passes. */
function clearPartOf({ x, y, rowsOf, rows }: MapRows): ClearPart | undefined {
  const [over, along] = inRowOrder(rowsOf, [x.searched, y.searched]);
  if (!over || !along || !(over.lo > 0) || !(along.lo > 0)) return undefined;
  const named = rows.filter((r) => isNamed(over, r.at));
  return new ClearPart(
    named.map((r) => ({ x: r.at, pieces: namedSpans(r, along) })),
    readsOn(over.scale),
    readsOn(along.scale),
  );
}

/** The ratio by which both choices can move around a design at the same time, in any combination,
 *  before a requirement fails: 1.14 is 14 % up and down. It is read from the rows of `map`, so it is 1
 *  where the design is not in the clear part. Undefined where a value is not above zero, and outside the
 *  map. */
export function roomAt(map: MapRows, x: number, y: number): number | undefined {
  const inside = ({ searched }: MapAxis, v: number): boolean =>
    searched !== undefined && v >= searched.lo && v <= searched.hi;
  return inside(map.x, x) && inside(map.y, y)
    ? clearPartOf(map)?.around(...inRowOrder(map.rowsOf, [x, y]))
    : undefined;
}

/**
 * The map of the choices `names` of `doc`, the first one across. Each row is one value of the first
 * choice, with every stretch of the second at which each hard requirement passes at every point that
 * runConditions checks. The rows are the values that the feasible range of the first choice tries, and
 * more of them where the clear part begins or ends. With one length on the map, each row is one length
 * (ChoiceMap.rowsOf), and the typed length has a row too. Then come the design that the goal of the sheet
 * prefers and the one with the most room. A single table stands for a device with one condition. Without `keys`, every
 * condition of the device is checked. A choice is named by its name or by its address in the design, such as
 * `M1.gm_id`, and the axes have it as it was named. Pure; never throws.
 */
export function choiceMap(
  names: readonly [x: string, y: string],
  doc: LinedSheet,
  device: CharacterizedDevice | DeviceTable,
  keys?: readonly ConditionKey[],
  deviceOf: DeviceLookup = () => undefined,
  base?: ConditionKey,
  { onRow, ...opts }: MapOptions = {},
): ChoiceMap {
  const primary = 'conditions' in device ? device : groupDevices([device])[0];
  const asked = keys ?? primary.keys;
  const probe = pointProbe(doc, primary, asked, deviceOf, base, opts);
  const params = movable(probe.doc);
  const [x, y] = names.map((at) => params.find((p) => p.name === nameIn(probe.doc, at)));
  const places = x && y && x !== y ? placesOf(probe, [x, y]) : [undefined, undefined];
  const [px, py] = places;
  if (!x || !y || !px || !py || 'why' in px || 'why' in py)
    return {
      x: axisOf(names[0], px),
      y: axisOf(names[1], py),
      rowsOf: 'x',
      rows: [],
      rowsLeft: 0,
      edgesLeft: 0,
      pairs: [],
      results: [],
    };
  const rowsOf = py.length && !px.length ? 'y' : 'x';
  return new Mapping(
    probe,
    rowsOf,
    inRowOrder(rowsOf, [x, y]),
    inRowOrder(rowsOf, [px, py]),
    inRowOrder(rowsOf, names),
    onRow,
  ).run();
}

/** Two rows next to each other, by their places, that need another one between them. */
interface Gap {
  readonly lo: number;
  readonly hi: number;
}

/** The design of a row that costs the least among those that were calculated. The first of its two values is the
 *  one of the row. */
interface Cheapest {
  readonly x: number;
  readonly y: number;
  readonly cost: number;
  /** The calculated designs on both sides of it in the same stretch. */
  readonly beside: readonly { readonly y: number; readonly cost: number }[];
}

/** A row with the search that made it. */
interface SearchedRow {
  readonly row: MapRow;
  readonly search: ChoiceSearch;
  readonly got: readonly Stretch[] | NoValue;
  /** How many points decided when it was made. */
  readonly decided: number;
}

/** The work of one map. Here the first choice, with the values `x`, is the one that has one value in each
 *  row. What it gives back has the two in the order that the map was asked in. */
class Mapping {
  /** What the design point of each design that was calculated gives, by its two values. */
  readonly #designs = new Map<string, Pick<MapPair, 'area' | 'current' | 'values'>>();
  /** The costs of the designs of a row, by its value and the value of the second choice. */
  readonly #costs = new Map<number, Map<number, number>>();
  #goal: ChoiceMap['goal'];
  #results: readonly Omit<MapResult, 'span'>[] = [];
  readonly #readings: Readings;
  readonly #xs: Steps;
  readonly #ys: Steps;
  /** The rows by their place. */
  readonly #rows = new Map<number, SearchedRow>();
  #typed: MapDesign | undefined;
  /** The place of the row through the design that the sheet has, where the rows are no lengths. */
  readonly #through: number | undefined;

  constructor(
    private readonly probe: PointProbe,
    private readonly rowsOf: ChoiceMap['rowsOf'],
    private readonly params: readonly [SheetVar, SheetVar],
    private readonly places: readonly [Place, Place],
    private readonly names: readonly [string, string],
    private readonly onRow: MapOptions['onRow'],
  ) {
    // The middle does not follow the typed values, so they don't decide what is asked first.
    const inTheMiddle = this.#set(middle(places[0].steps), middle(places[1].steps));
    const typed = params.map((p) => p.value);
    const onMap = places.every((p, i) => holds(p, typed[i]));
    [this.#xs, this.#ys] = places.map((p, i) => (onMap ? withLength(p, typed[i]) : p).steps);
    if (onMap && !places[0].length) this.#through = this.#xs.at(typed[0]);
    const { goal } = probe.doc;
    const hasGoal = goal !== 'none' && !params.some((p) => p.name === goal?.length);
    this.#readings = new Readings(probe, inTheMiddle, (values, point, { run: { result } }) => {
      if (point !== 0 || !result) return;
      const { area, current } = costOf(probe.doc, result);
      if (area !== undefined && hasGoal)
        this.#goal ??= current === undefined ? 'area' : 'current-area';
      const isKnown = this.#goal === 'area' || (this.#goal && current !== undefined);
      const cost = isKnown
        ? costValue(this.#goal === 'area' ? { area } : { area, current })
        : undefined;
      if (cost !== undefined) {
        const [x, y] = params.map((p) => values[p.name]);
        this.#costs.set(x, (this.#costs.get(x) ?? new Map<number, number>()).set(y, cost));
      }
      if (!this.#results.length) this.#results = namedResults(probe.doc);
      this.#designs.set(this.#key(values), {
        ...(area === undefined ? {} : { area }),
        ...(current === undefined ? {} : { current }),
        values: this.#results.map(({ name }) => sampleValue(result, name)),
      });
    });
  }

  #set = (x: number, y: number): Values => ({
    [this.params[0].name]: x,
    [this.params[1].name]: y,
  });
  #key = (values: Values): string => this.params.map((p) => values[p.name]).join();

  /** The search over the second choice at a value of the first. */
  #searchAt = (x: number): ChoiceSearch =>
    new ChoiceSearch(this.params[1].name, 'min', this.#readings, this.#ys, {
      [this.params[0].name]: x,
    });

  run(): ChoiceMap {
    const [x, y] = this.params.map((p) => p.value);
    this.onRow?.(this.#map());
    if (Number.isFinite(x) && Number.isFinite(y)) this.#typed = this.#design(x, y);
    // Outwards from the design that the sheet has, so its surroundings come first.
    const { to } = readsOn(this.places[0].scale);
    const { stops, value } = this.#xs;
    const from = to(Number.isFinite(x) ? x : middle(this.places[0].steps));
    const apart = (n: number): number => Math.abs(to(value(n)) - from);
    for (const n of [...stops].sort((a, b) => apart(a) - apart(b))) this.#add(n);
    this.#closeGaps();
    // An edge between two rows is not calculated. A row through the design says on which side of it the
    // design is. It comes after the others, so that they are the same whatever the design is.
    if (this.#through !== undefined && !this.#rows.has(this.#through)) {
      this.#add(this.#through);
      this.#closeGaps();
    }

    const best = this.#best();
    const area = { ...this.#axes(), rows: this.#sorted().map((r) => r.row) };
    const clear = clearPartOf(area);
    const roomiest = clear && this.#roomiest(clear);
    const withRoom = (d: MapDesign): MapDesign => {
      const room = d.by ? undefined : roomAt(area, d.x, d.y);
      return room === undefined ? d : { ...d, room };
    };
    const map = this.#map(true);
    return this.#withNear({
      ...map,
      ...(map.typed ? { typed: withRoom(map.typed) } : {}),
      ...(best ? { best: withRoom(best) } : {}),
      ...(roomiest ? { roomiest } : {}),
    });
  }

  /** The finished map with what lies outside its edges, one row after the other. */
  #withNear(map: ChoiceMap): ChoiceMap {
    const isList = this.places[1].length !== undefined;
    const rows = [...map.rows];
    const places = this.#sorted().map((r) => r.n);
    let done = map;
    rows.forEach((row, i) => {
      const { search, got } = this.#rows.get(places[i])!;
      this.onRow?.({ ...done, edgesLeft: rows.length - i });
      const near = nearValues(search.near(got, isList, true), this.#ys);
      const pieces = row.pieces.map((p) => {
        const [before, after] = p.sides;
        return {
          ...p,
          sides: [
            before && this.#beside(before, places[i], places[i - 1]),
            after && this.#beside(after, places[i], places[i + 1]),
          ] as const,
        };
      });
      rows[i] = { ...row, pieces, ...(near.length ? { near } : {}) };
      done = { ...done, rows: [...rows] };
    });
    return { ...done, edgesLeft: 0 };
  }

  /** The side of a stretch with what lies beyond it, between the row that has the stretch and the next one. */
  #beside(side: MapSide, own: number, next: number): MapSide {
    if (this.places[0].length) return side;
    const [over, along] = this.params;
    const search = new ChoiceSearch(over.name, 'min', this.#readings, this.#xs, {
      [along.name]: side.at,
    });
    const [near] = nearValues([search.nearBetween(own, next)], this.#xs);
    return near.length ? { ...side, near } : side;
  }

  // -- the rows --

  /** The rows, the lowest first, each with its place. */
  #sorted = (): { readonly n: number; readonly row: MapRow }[] =>
    [...this.#rows].map(([n, { row }]) => ({ n, row })).sort((a, b) => a.n - b.n);

  /** Make the row at a place. A point that starts to decide there is asked for the other rows too. */
  #add(n: number): void {
    this.#rows.set(n, this.#rowAt(n));
    const old = (): [number, unknown] | undefined =>
      [...this.#rows].find(([, r]) => r.decided !== this.#readings.deciding.length);
    for (let r = old(); r; r = old()) this.#rows.set(r[0], this.#rowAt(r[0]));
    this.onRow?.(this.#map());
  }

  #rowAt(n: number): SearchedRow {
    const x = this.#xs.value(n);
    const search = this.#searchAt(x);
    const got = search.around(this.#start(n), 'every');
    const { value } = this.#ys;
    const end = ({ at, by }: End, way: Way): MapEnd => {
      const beyond = search.outside(at, way);
      return {
        at: value(at),
        ...(by && beyond !== undefined
          ? { by: search.limit(by, at, way), beyond: value(beyond) }
          : {}),
      };
    };
    const row: MapRow =
      'why' in got
        ? { at: x, pieces: [], none: got }
        : {
            at: x,
            pieces: got.map(([lo, hi]) => ({
              ends: [end(lo, -1), end(hi, 1)],
              sides: [undefined, undefined],
            })),
          };
    return { row, search, got, decided: this.#readings.deciding.length };
  }

  /** Where the search of a row starts: of the values that are always tried, the one nearest the middle
   *  of what the nearest row allows. */
  #start(n: number): number {
    const { stops, at } = this.#ys;
    const [near] = this.#sorted()
      .filter((r) => r.row.pieces.length && r.n !== n)
      .sort((a, b) => Math.abs(a.n - n) - Math.abs(b.n - n));
    if (!near) return stops[stops.length >> 1];
    const [lo, hi] = near.row.pieces
      .map(({ ends }) => ends.map((e) => at(e.at)))
      .reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a));
    const mid = (lo + hi) / 2;
    return stops.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
  }

  /** The design that costs the least among the calculated ones of some rows that pass and that the map can name. */
  #cheapest(rows: readonly MapRow[]): Cheapest | undefined {
    if (!this.#goal) return undefined;
    const [over, along] = this.places.map(searchedIn);
    let best: Cheapest | undefined;
    for (const row of rows) {
      const costs = [...(this.#costs.get(row.at) ?? [])]
        .map(([y, cost]) => ({ y, cost }))
        .filter(({ y }) => isNamed(along, y))
        .sort((a, b) => a.y - b.y);
      for (const [lo, hi] of isNamed(over, row.at) ? namedSpans(row, along) : []) {
        const inside = costs.filter(({ y }) => y >= lo && y <= hi);
        inside.forEach(({ y, cost }, i) => {
          if (best && best.cost <= cost) return;
          const beside = [inside[i - 1], inside[i + 1]].filter((d) => d !== undefined);
          best = { x: row.at, y, cost, beside };
        });
      }
    }
    return best;
  }

  /** The cheapest design that passes at every point. A requirement can fail between two values that were tried. */
  #best(): MapDesign | undefined {
    const rows = this.#sorted().map((r) => r.row);
    for (let found = this.#cheapest(rows); found; found = this.#cheapest(rows)) {
      const design = this.#design(found.x, found.y);
      if (!design.by) return design;
      this.#costs.get(found.x)!.delete(found.y);
    }
    return undefined;
  }

  /** Calculates designs beside the cheapest one of a row until those next to it cost about the same. The least cost
   *  can lie inside a stretch: with a typed gm, more gm/ID takes less current and more width. */
  #narrow(row: MapRow): boolean {
    for (let hasNew = false; ; hasNew = true) {
      const best = this.#cheapest([row]);
      const beside = best?.beside ?? [];
      // The wider gap first: the least cost can lie on the side where the next design costs the same.
      const [n] = beside.some(({ cost }) => cost > best!.cost * (1 + FINE))
        ? beside
            .map(({ y }) => [best!.y, y].map((v) => this.#ys.at(v)).sort((a, b) => a - b))
            .sort(([a, b], [c, d]) => d - c - (b - a))
            .flatMap(([lo, hi]) => this.#between(1, { lo, hi }) ?? [])
        : [];
      if (n === undefined) return hasNew;
      this.#readings.at(this.#set(row.at, this.#ys.value(n)), 0);
    }
  }

  /** Narrows each row that can have the least cost of all. */
  #narrowBest(): void {
    const rows = this.#sorted().map((r) => r.row);
    for (let hasNew = true; hasNew;) {
      const least = this.#cheapest(rows)?.cost ?? NaN;
      hasNew = rows
        .filter((row) => (this.#cheapest([row])?.cost ?? Infinity) <= least * (1 + CAN_BE_BEST))
        .reduce((is, row) => this.#narrow(row) || is, false);
    }
  }

  #closeGaps(): void {
    for (let gap = this.#nextGap(); gap; gap = this.#nextGap()) this.#add(this.#between(0, gap)!);
  }

  /** The next gap to close. The rows are compared by their costs only once every edge is known. */
  #nextGap(): Gap | undefined {
    const [edge] = this.#edgeGaps();
    if (edge) return edge;
    this.#narrowBest();
    return this.#gaps()[0];
  }

  /** Where rows are still missing between two rows next to each other: first where a stretch of one does
   *  not go on in the other, and then on both sides of the least cost. */
  #gaps = (): Gap[] => [...this.#edgeGaps(), ...this.#gapsBeside()];

  /** The gaps with rows that are not close enough yet. */
  #open = (gaps: readonly Gap[]): Gap[] => gaps.filter((g) => this.#between(0, g) !== undefined);

  #edgeGaps(): Gap[] {
    const rows = this.#sorted();
    return this.#open(
      rows
        .slice(1)
        .flatMap((next, i) =>
          alike(rows[i].row, next.row) ? [] : [{ lo: rows[i].n, hi: next.n }],
        ),
    );
  }

  /** The gaps on both sides of the row with the least cost, the wider one first. */
  #gapsBeside(): Gap[] {
    const rows = this.#sorted();
    const best = this.#cheapest(rows.map((r) => r.row));
    const i = rows.findIndex(({ row }) => row.at === best?.x);
    const [before, own, after] = [rows[i - 1], rows[i], rows[i + 1]].map((r) => r?.n);
    const gaps = [
      ...(before === undefined ? [] : [{ lo: before, hi: own }]),
      ...(after === undefined ? [] : [{ lo: own, hi: after }]),
    ];
    return this.#open(i < 0 ? [] : gaps).sort((a, b) => b.hi - b.lo - (a.hi - a.lo));
  }

  /** The place in the middle of a gap of the first or the second choice, or none where its two ends are close
   *  enough. */
  #between(of: 0 | 1, { lo, hi }: Gap): number | undefined {
    const { value, at, ratios, stops } = of ? this.#ys : this.#xs;
    const [a, b] = [value(lo), value(hi)];
    const size = ratios ? a : value(stops[stops.length - 1]) - value(stops[0]);
    // The row through the design can have a place between two whole numbers.
    const [first, last] = [Math.floor(lo) + 1, Math.ceil(hi) - 1];
    if (last < first || b - a <= FINE * size) return undefined;
    const { to, from } = readsOn(this.places[of].scale);
    return Math.min(Math.max(Math.round(at(from((to(a) + to(b)) / 2))), first), last);
  }

  /** How many rows are known to be missing: the values that are always tried, those that halve the gaps
   *  between the rows, and the one through the design. */
  #left(): number {
    const { stops } = this.#xs;
    const missing = (places: readonly number[]): number =>
      places.filter((n) => !this.#rows.has(n)).length;
    const through = this.#through;
    const own = through === undefined || stops.includes(through) ? 0 : missing([through]);
    if (missing(stops)) return missing(stops) + own;
    return this.#gaps().reduce((sum, g) => {
      let rows = 0;
      for (let n = this.#between(0, g); n !== undefined; n = this.#between(0, { ...g, hi: n }))
        rows++;
      return sum + rows;
    }, own);
  }

  // -- the designs --

  /** A design asked at every point. */
  #design(x: number, y: number): MapDesign {
    const search = this.#searchAt(x);
    const n = this.#ys.at(y);
    const by = search.worst(
      n,
      this.probe.points.map((_, p) => p),
    );
    // The place of a typed value gives it back with the noise of a calculation, and it was tried so.
    const tried = this.#set(x, this.#ys.value(n));
    return { ...this.#pair(tried), ...(by ? { by: search.limit(by, n) } : {}) };
  }

  #pair(values: Values): Omit<MapPair, 'state'> {
    const [over, along] = this.params.map((p) => values[p.name]);
    const [x, y] = inRowOrder(this.rowsOf, [over, along]);
    return { x, y, ...(this.#designs.get(this.#key(values)) ?? { values: [] }) };
  }

  #pairs = (): MapPair[] =>
    this.#readings.tried().map(({ values, state }) => ({ ...this.#pair(values), state }));

  /** The design with the most room. The rows give it, and its four corners are then asked at every
   *  point: it has the room at which all of them pass. With a length on the map, the rows are enough. They
   *  hold every stored length, and a corner could lie between two of them. */
  #roomiest(clear: ClearPart): MapDesign | undefined {
    const [xs, ys] = this.places.map((p) => p.length?.stored);
    const most = clear.most(xs, ys);
    if (!most) return undefined;
    const snap = (steps: Steps, v: number): number => steps.value(Math.round(steps.at(v)));
    const [x, y] = [snap(this.#xs, most.x), snap(this.#ys, most.y)];
    const design = this.#design(x, y);
    if (design.by) return undefined;
    const room = clear.around(x, y);
    if (xs || ys) return { ...design, room };
    for (let k = room; k > 1 + FINE / 10; k = 1 + (k - 1) * LESS_ROOM) {
      const pass = [x / k, x * k].every((cx) =>
        [y / k, y * k].every((cy) => !this.#design(cx, cy).by),
      );
      if (pass) return { ...design, room: k };
    }
    return undefined;
  }

  #axes(): Pick<ChoiceMap, 'x' | 'y' | 'rowsOf'> {
    const [over, along] = this.places.map((p, i) => axisOf(this.names[i], p));
    const [x, y] = inRowOrder(this.rowsOf, [over, along]);
    return { x, y, rowsOf: this.rowsOf };
  }

  /** The map so far, with what ends each stretch to its sides once it is `finished`. */
  #map(finished = false): ChoiceMap {
    const rows = this.#sorted().map((r) => r.row);
    const withSides = (row: MapRow, i: number): MapRow => ({
      ...row,
      pieces: row.pieces.map((piece) => ({
        ...piece,
        sides: [this.#side(piece, rows[i - 1]), this.#side(piece, rows[i + 1])],
      })),
    });
    const drawn = finished ? rows.map(withSides) : rows;
    const pairs = this.#pairs();
    const clear = pairs.filter((p) => p.state === 'passes' || p.state === 'open');
    const span = (values: readonly (number | null | undefined)[]): { span?: Span } => {
      const given = values.filter((v) => typeof v === 'number');
      if (!given.length) return {};
      const [lo, hi] = [Math.min(...given), Math.max(...given)];
      // A result that no choice moves differs only by the noise of the calculation.
      const same = hi - lo <= MARGIN_SNAP_REL * Math.max(Math.abs(lo), Math.abs(hi));
      return { span: same ? [lo, lo] : [lo, hi] };
    };
    const area = span(clear.map((p) => p.area)).span;
    return {
      ...this.#axes(),
      rows: drawn,
      rowsLeft: finished ? 0 : this.#left(),
      edgesLeft: rows.length,
      pairs,
      results: this.#results.map((r, i) => ({ ...r, ...span(clear.map((p) => p.values[i])) })),
      ...(area ? { area } : {}),
      ...(this.#goal ? { goal: this.#goal } : {}),
      ...(this.#typed ? { typed: this.#typed } : {}),
    };
  }

  /** What fails in the middle of a stretch in the row `next`, where it does not go on there. */
  #side(piece: MapPiece, next: MapRow | undefined): MapSide | undefined {
    const own = spanOf(piece);
    if (!next || joined([own], next.pieces.map(spanOf)).length) return undefined;
    const { to, from } = readsOn(this.places[1].scale);
    const n = Math.round(this.#ys.at(from((to(own[0]) + to(own[1])) / 2)));
    const search = this.#searchAt(next.at);
    const by = search.worst(n);
    return by && { at: this.#ys.value(n), by: search.limit(by, n), beyond: next.at };
  }
}

const spanOf = ({ ends: [lo, hi] }: MapPiece): Span => [lo.at, hi.at];

/** Whether a value lies in the range where a choice is searched. */
const holds = (place: Place, value: number): boolean => {
  const { lo, hi } = searchedIn(place);
  return value >= lo && value <= hi;
};

/** Whether each stretch of one row goes on in exactly one of the other. */
function alike(a: MapRow, b: MapRow): boolean {
  const [p, q] = [a, b].map((r) => r.pieces.map(spanOf));
  const joins = joined(p, q);
  return (
    p.length === q.length &&
    joins.length === p.length &&
    joins.every(({ pieces: [from, to] }, i) => from === i && to === i)
  );
}
