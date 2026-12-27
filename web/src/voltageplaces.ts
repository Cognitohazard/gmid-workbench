// The places of the boxes, the texts and the lines of the view Voltages, in CSS pixels at a root size of
// 16 px.
//
// The scale is the same everywhere in a picture. A text that has no room in its box stands beside it, and
// the names of two nodes at almost one voltage move apart.

import { formatDisplay, millivoltText } from '@gmid/mostab-core';
import { nodeName } from './filerows';
import {
  bottom,
  top,
  type NodeLabel,
  type SourceBox,
  type TransistorBox,
  type VoltageBox,
  type VoltagePicture,
} from './voltages';

/** What a text is written as: a name, a number, or small grey words. */
export type TextKind = 'name' | 'value' | 'note';
/** The width of a text on the screen. */
export type Measure = (text: string, kind: TextKind) => number;

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export interface TextPiece {
  readonly text: string;
  readonly kind: TextKind;
}
export type TextLine = readonly TextPiece[];
/** A line from one point to another. */
export type Stroke = readonly [x1: number, y1: number, x2: number, y2: number];

export interface PlacedText extends Rect {
  readonly lines: readonly TextLine[];
  /** Whether the number is hatched, because there is none. */
  readonly isWaiting: boolean;
  readonly isFail: boolean;
  /** From the box to a text that stands beside it. */
  readonly leader?: Stroke;
}
export interface PlacedBox extends Rect {
  readonly box: VoltageBox;
  readonly isFail: boolean;
  /** The part that V_DSAT takes. */
  readonly filled?: Rect;
  /** The voltage that is missing up to V_DSAT, over the part beyond the drain. */
  readonly missing?: Rect;
  readonly text: PlacedText;
}
export interface PlacedLabel extends Rect {
  readonly node: string;
  readonly name: string;
  readonly volts: string;
  /** From the name to its voltage, where the name moved. */
  readonly leader?: Stroke;
}
export interface Tick {
  readonly y: number;
  readonly text: string;
}
export interface PlacedPicture {
  readonly isBias: boolean;
  readonly width: number;
  readonly height: number;
  readonly boxes: readonly PlacedBox[];
  readonly labels: readonly PlacedLabel[];
  readonly links: readonly Stroke[];
  readonly ticks: readonly Tick[];
}

/** The scale, with the room over and under it for a name at its end. */
const SCALE = { width: 40, height: 470, room: 10 } as const;
const LINE = { name: 18, value: 18, note: 15 } as const;
const LABEL = { height: 15, room: 4 } as const;
/** From the edge of a box to its text. */
const INSET = 7;
/** The gap between two branches: of one part, of the signal path, and of bias. */
const GAP = { shared: 8, own: 14, bias: 14, toBias: 22 } as const;
/** The widest slots, and how wide one of a bias branch is beside one of the signal path. */
const WIDEST = { signal: 148, bias: 112 } as const;
const BIAS_SHARE = 0.75;
/** From the edge of a slot to the line of a current source, and from there to its text. */
const SOURCE = { x: 8, text: 9 } as const;
/** The room beside a box for a line to its text. */
const LEADER = 9;
/** The least height of the dots over a voltage that is missing. */
const LEAST_DOTS = 5;

const last = <T>(xs: readonly T[]): T => xs[xs.length - 1];
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
export const voltText = (v: number): string => formatDisplay(v, 'V', undefined, false, true);

// ---------------------------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------------------------

interface Words {
  readonly name?: string;
  /** Beside the name, or under it. */
  readonly value?: string;
  /** Under the name, on as many lines as it takes. */
  readonly note?: string;
  /** What is left of the note where there is little room. */
  readonly shortNote?: string;
  readonly isWaiting?: boolean;
  readonly isFail?: boolean;
}

function transistorWords(b: TransistorBox): Words {
  const { name, saturation } = b;
  if (saturation?.isOff) return { name, note: 'off' };
  const vds = b.upper - b.lower;
  if (vds < 0) return { name, value: voltText(vds), isFail: true };
  if (!saturation) return { name, isWaiting: true };
  const { vdsat, region } = saturation;
  if (vdsat === undefined) return { name, note: 'V_DSAT not in table' };
  const inside = (by: number): Words => ({ name, note: `triode, ${millivoltText(by)} inside` });
  if (!region) return vds < vdsat ? inside(vdsat - vds) : { name };
  const { is, margin, isOutside, shortOfHtml } = region;
  if (margin === undefined) return { name, isWaiting: true };
  // Exactly at the edge of its region, a transistor passes, though the margin can round to less than 0.
  const left = isOutside ? margin : Math.max(0, margin);
  if (is === 'saturation')
    return { name, value: millivoltText(left), isFail: isOutside || shortOfHtml !== undefined };
  if (!isOutside) return inside(left);
  return { name, note: `${millivoltText(-margin)} outside triode`, isFail: true };
}

export function wordsOf(b: VoltageBox): Words {
  if (b.kind === 'transistor') return transistorWords(b);
  if (b.kind === 'diode') return { name: b.name, note: b.words, shortNote: 'diode' };
  if (b.kind === 'unknown') return { name: b.names.join(', ') };
  const vds = b.upper - b.lower;
  return b.kind === 'source'
    ? { value: voltText(vds), isFail: vds < 0 }
    : { name: b.name, value: voltText(vds), isFail: vds < 0 };
}

export const currentText = ({ current }: SourceBox): string | undefined =>
  current === undefined ? undefined : formatDisplay(current, 'A', undefined, false, true);

/** The words of a text on lines that are at most `width` wide. */
function wrapped(text: string, kind: TextKind, width: number, measure: Measure): TextLine[] {
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const longer = `${last(lines)} ${word}`;
    if (lines.length && measure(longer, kind) <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines.map((line) => [{ text: line, kind }]);
}

/** The place of a number that is not there. */
export const HATCH = '\u2003\u2003\u2003';

/** The ways to write the text of a box that is `width` wide inside, the best one first. */
function waysToWrite(b: VoltageBox, width: number, measure: Measure): TextLine[][] {
  const { name, value, note, shortNote, isWaiting } = wordsOf(b);
  const names = name === undefined ? [] : wrapped(name, 'name', width, measure);
  const number = isWaiting ? HATCH : value;
  if (number !== undefined) {
    const piece: TextPiece = { text: number, kind: 'value' };
    const current = b.kind === 'source' ? currentText(b) : undefined;
    const over: TextLine[] = current === undefined ? names : [[{ text: current, kind: 'value' }]];
    const one: TextLine = [...(over[0] ?? []), piece];
    const isShort = current === undefined && over.length === 1 && widthOf([one], measure) <= width;
    return [...(isShort ? [[one]] : []), [...over, [piece]]];
  }
  const under = (text: string): TextLine[] => [...names, ...wrapped(text, 'note', width, measure)];
  return [
    ...(note === undefined ? [names] : [under(note)]),
    ...(shortNote === undefined ? [] : [under(shortNote)]),
  ];
}

const SPACE = 7;
const widthOf = (lines: readonly TextLine[], measure: Measure): number =>
  Math.max(
    ...lines.map((l) => sum(l.map((p) => measure(p.text, p.kind))) + SPACE * (l.length - 1)),
  );
const heightOf = (lines: readonly TextLine[]): number =>
  sum(lines.map((l) => Math.max(...l.map((p) => LINE[p.kind]))));

const labelText = ({ node, volts }: NodeLabel): string => `${nodeName(node)} ${voltText(volts)}`;

// ---------------------------------------------------------------------------------------------
// The places
// ---------------------------------------------------------------------------------------------

/**
 * The picture in `width`. The bias branches get a picture of their own, with its own scale, where all
 * branches don't fit side by side. A picture that is still too wide has the width that it needs.
 */
export function placesOf(
  picture: VoltagePicture,
  width: number,
  measure: Measure,
): PlacedPicture[] {
  const whole = placed(picture, width, measure);
  const isMixed = new Set(picture.slots.map((s) => s.isBias)).size > 1;
  if (whole.width <= width || !isMixed) return [whole];
  return [false, true].map((isBias) => placed(only(picture, isBias), width, measure));
}

/** The branches of the signal path, or those of bias. */
function only(picture: VoltagePicture, isBias: boolean): VoltagePicture {
  const first = picture.slots.findIndex((s) => s.isBias === isBias);
  const isIn = (slot: number): boolean => picture.slots[slot].isBias === isBias;
  const own = <T extends { from: number; to: number }>(xs: readonly T[]): T[] =>
    xs.filter((x) => isIn(x.from)).map((x) => ({ ...x, from: x.from - first, to: x.to - first }));
  return {
    ...picture,
    slots: picture.slots.filter((s) => s.isBias === isBias),
    boxes: own(picture.boxes),
    links: own(picture.links),
    labels: picture.labels.filter((l) => isIn(l.slot)).map((l) => ({ ...l, slot: l.slot - first })),
  };
}

interface Slots {
  readonly x: readonly number[];
  readonly w: readonly number[];
  /** The right edge of the last one. */
  readonly width: number;
}

/** The slots in `width`, each at least as wide as its texts need. `beside` is the room right of a slot
 *  for the texts that stand beside their boxes. */
function slotsIn(
  picture: VoltagePicture,
  width: number,
  measure: Measure,
  beside: ReadonlyMap<number, number>,
): Slots {
  const { slots, boxes, labels } = picture;
  const gaps = slots.map(({ isBias }, i) => {
    if (i === 0) return SCALE.width;
    const isShared = boxes.some((b) => b.from < i && b.to >= i);
    const gap = isShared
      ? GAP.shared
      : isBias
        ? slots[i - 1].isBias
          ? GAP.bias
          : GAP.toBias
        : GAP.own;
    return gap + (beside.get(i - 1) ?? 0);
  });
  const needs = slots.map((_, i) =>
    Math.max(
      ...boxes.filter((b) => b.from === i && b.to === i).map((b) => leastWidth(b, measure)),
      // A name can reach into the gap at its left.
      ...labels
        .filter((l) => l.slot === i)
        .map((l) => measure(labelText(l), 'note') + 2 * LABEL.room - (i ? gaps[i] : 0) + 2),
      0,
    ),
  );
  const at = (share: number): number[] =>
    slots.map(({ isBias }, i) =>
      Math.max(
        needs[i],
        isBias ? Math.min(share * BIAS_SHARE, WIDEST.bias) : Math.min(share, WIDEST.signal),
      ),
    );
  const room = width - sum(gaps) - (beside.get(slots.length - 1) ?? 0);
  let [low, high] = [0, WIDEST.bias / BIAS_SHARE];
  for (let i = 0; i < 20; i++) {
    const middle = (low + high) / 2;
    if (sum(at(middle)) <= room) low = middle;
    else high = middle;
  }
  const w = at(low);
  const x: number[] = [];
  for (let i = 0; i < w.length; i++) x.push((i ? x[i - 1] + w[i - 1] : 0) + gaps[i]);
  return { x, w, width: last(x) + last(w) + (beside.get(slots.length - 1) ?? 0) };
}

/** The width that a box needs for the longest word of its text. */
function leastWidth(b: VoltageBox, measure: Measure): number {
  const words = waysToWrite(b, 0, measure);
  const least = Math.min(...words.map((lines) => widthOf(lines, measure)));
  return least + (b.kind === 'source' ? SOURCE.x + SOURCE.text : 2 * INSET);
}

function placed(picture: VoltagePicture, width: number, measure: Measure): PlacedPicture {
  const { boxes, labels, links } = picture;
  const { low, high } = scaleOf(picture);
  const yOf = (v: number): number =>
    SCALE.room + (SCALE.height * (high - Math.min(high, Math.max(low, v)))) / (high - low || 1);
  // Which texts have no room depends on the widths, and their room beside the boxes takes from these.
  const beside = new Map<number, number>();
  for (;;) {
    const slots = slotsIn(picture, width, measure, beside);
    const names = labelPlaces(labels, slots, yOf, measure);
    const isRoomy = boxes.map((box) => {
      const rect = rectOf(box, slots, yOf);
      const filled = filledOf(box, rect, yOf);
      return { box, rect, filled, text: textIn(box, rect, filled, names, measure) };
    });
    let isWider = false;
    for (const { box, text } of isRoomy) {
      if (text) continue;
      const need = LEADER + widthOf(last(waysToWrite(box, Infinity, measure)), measure);
      if ((beside.get(box.to) ?? 0) >= need) continue;
      beside.set(box.to, need);
      isWider = true;
    }
    if (isWider) continue;
    const texts = textsBeside(isRoomy, measure);
    return {
      isBias: picture.slots.every((s) => s.isBias),
      width: Math.ceil(slots.width),
      height: SCALE.height + 2 * SCALE.room,
      boxes: isRoomy.map(({ box, rect, filled, text }) => ({
        box,
        ...rect,
        isFail: isFailed(box),
        ...(filled ? { filled } : {}),
        ...missingOf(box, rect, yOf),
        text: { ...(text ?? texts.get(box)!), ...marksOf(box) },
      })),
      labels: names,
      links: links.map(({ from, to, volts }) => {
        const y = yOf(volts);
        return [slots.x[from] + slots.w[from], y, slots.x[to], y] as const;
      }),
      ticks: ticksOf(picture, low, high, yOf),
    };
  }
}

const marksOf = (b: VoltageBox): Pick<PlacedText, 'isWaiting' | 'isFail'> => {
  const { isWaiting = false, isFail = false } = wordsOf(b);
  return { isWaiting, isFail };
};
/** Whether a box takes the colour of a failure. A headroom that is only less than the sheet asks for has
 *  the colour in its number. */
const isFailed = (b: VoltageBox): boolean => {
  if (b.kind === 'unknown') return false;
  const { isOff, region } = (b.kind === 'transistor' && b.saturation) || {};
  // A switch that is off can have a voltage of either sign across it.
  return !isOff && (b.upper < b.lower || !!region?.isOutside);
};

/** The voltages at the ends of the scale. A branch whose upper or lower voltage is not known goes to the
 *  end, and the scale gets room for it there. */
function scaleOf({ boxes, low, high }: VoltagePicture): { low: number; high: number } {
  const range = high - low || 1;
  const near = 0.15 * range;
  const isUp = boxes.some((b) => top(b) === Infinity && bottom(b) > high - near);
  const isDown = boxes.some((b) => bottom(b) === -Infinity && top(b) < low + near);
  return { high: isUp ? high + near : high, low: isDown ? low - near : low };
}

/** The steps that a scale can have, each times a power of ten. */
const STEPS = [1, 2, 3, 5, 10];
const MOST_STEPS = 7;

function ticksOf(
  { low: from, high: to }: VoltagePicture,
  low: number,
  high: number,
  yOf: (v: number) => number,
): Tick[] {
  if (from === to) return [];
  const least = (high - low) / MOST_STEPS;
  const power = 10 ** Math.floor(Math.log10(least));
  const step = STEPS.map((s) => s * power).find((s) => s >= least * (1 - 1e-9))!;
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const text = (v: number, of = digits): string => {
    const shown = v.toFixed(of);
    return Number(shown) === 0 ? (0).toFixed(of) : shown.replace('-', '−');
  };
  /** An end of the scale is a voltage of the design, so it has as many digits as that takes. */
  const ends = [from, to].map((v) => {
    const own = String(Number(v.toPrecision(4))).split('.')[1]?.length ?? 0;
    return { y: yOf(v), text: text(v, Math.max(own, digits)) };
  });
  const steps: Tick[] = [];
  for (let k = Math.ceil(low / step); k * step <= high; k++)
    steps.push({ y: yOf(k * step), text: text(k * step) });
  const isFree = (t: Tick): boolean => ends.every((e) => Math.abs(e.y - t.y) > LABEL.height);
  return [...ends, ...steps.filter(isFree)].sort((a, b) => b.y - a.y);
}

function rectOf(b: VoltageBox, slots: Slots, yOf: (v: number) => number): Rect {
  const x = slots.x[b.from];
  const y = yOf(top(b));
  return { x, y, w: slots.x[b.to] + slots.w[b.to] - x, h: yOf(bottom(b)) - y };
}

/** V_DSAT, from the source of a transistor. */
function filledOf(b: VoltageBox, rect: Rect, yOf: (v: number) => number): Rect | undefined {
  const vdsat = b.kind === 'transistor' ? b.saturation?.vdsat : undefined;
  if (b.kind !== 'transistor' || vdsat === undefined || b.upper < b.lower) return undefined;
  const y = yOf(b.isSourceUp ? b.upper : Math.min(b.upper, b.lower + vdsat));
  const end = yOf(b.isSourceUp ? Math.max(b.lower, b.upper - vdsat) : b.lower);
  return { x: rect.x, y, w: rect.w, h: end - y };
}

function missingOf(b: VoltageBox, rect: Rect, yOf: (v: number) => number): { missing?: Rect } {
  if (b.kind !== 'transistor' || b.saturation?.region?.is !== 'saturation') return {};
  const { vdsat, region } = b.saturation;
  if (vdsat === undefined || region.margin === undefined || !region.isOutside) return {};
  const h = Math.max(LEAST_DOTS, yOf(0) - yOf(-region.margin));
  const y = b.isSourceUp ? rect.y + rect.h : rect.y - h;
  return { missing: { x: rect.x, y, w: rect.w, h } };
}

// ── The names of the nodes
/** Values in order, moved as little as it takes to stand `step` apart. */
function apart(values: readonly number[], step: number): number[] {
  const groups: { total: number; n: number }[] = [];
  values.forEach((v, i) => {
    groups.push({ total: v - i * step, n: 1 });
    for (;;) {
      const [b, a] = [groups.at(-1)!, groups.at(-2)];
      if (!a || a.total / a.n <= b.total / b.n) break;
      groups.splice(-2, 2, { total: a.total + b.total, n: a.n + b.n });
    }
  });
  return groups
    .flatMap(({ total, n }) => Array.from({ length: n }, () => total / n))
    .map((v, i) => v + i * step);
}

function labelPlaces(
  labels: readonly NodeLabel[],
  slots: Slots,
  yOf: (v: number) => number,
  measure: Measure,
): PlacedLabel[] {
  return slots.x.flatMap((left, slot) => {
    const own = labels.filter((l) => l.slot === slot).sort((a, b) => b.volts - a.volts);
    const places = apart(
      own.map((l) => yOf(l.volts)),
      LABEL.height,
    );
    return own.map((l, i): PlacedLabel => {
      const w = measure(labelText(l), 'note') + 2 * LABEL.room;
      const x = left + slots.w[slot] - LABEL.room - w;
      const [y, middle] = [yOf(l.volts), places[i]];
      return {
        node: l.node,
        name: nodeName(l.node),
        volts: voltText(l.volts),
        ...{ x, y: middle - LABEL.height / 2, w, h: LABEL.height },
        ...(Math.abs(middle - y) > 1
          ? { leader: [x + w, middle, left + slots.w[slot], y] as const }
          : {}),
      };
    });
  });
}

// ── The texts of the boxes
type Text = Omit<PlacedText, 'isWaiting' | 'isFail'>;
const meet = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The text of a box inside it, clear of the names of the nodes. It stands in the larger part of the box,
 *  if it has room there. */
function textIn(
  b: VoltageBox,
  rect: Rect,
  filled: Rect | undefined,
  names: readonly Rect[],
  measure: Measure,
): Text | undefined {
  const isSource = b.kind === 'source';
  const inset = isSource ? SOURCE.x + SOURCE.text : INSET;
  const width = rect.w - inset - (isSource ? 0 : INSET);
  const [first, second] = partsOf(rect, filled).sort((p, q) => q.h - p.h);
  for (const part of [first, ...(second ? [second, rect] : [])])
    for (const lines of waysToWrite(b, width, measure)) {
      const [w, h] = [widthOf(lines, measure), heightOf(lines)];
      const free = part.h - h;
      // Two pixels keep the text off the edges.
      if (free < 2 || w > width + 1) continue;
      const wanted = isSource ? free / 2 : Math.min(INSET, free / 2);
      for (const y of placesFrom(wanted, free)) {
        const at = { x: rect.x + inset, y: part.y + y, w, h };
        if (!names.some((n) => meet(n, at))) return { ...at, lines };
      }
    }
  return undefined;
}
/** The distances from the top of a part to try: `wanted` first, and then on to both sides. */
function placesFrom(wanted: number, free: number): number[] {
  const steps = Array.from({ length: Math.ceil(free) + 1 }, (_, i) => i);
  return [wanted, ...steps.flatMap((s) => [wanted + s, wanted - s])].filter(
    (y) => y >= 1 && y <= free - 1,
  );
}

/** The open and the filled part of a box. */
function partsOf(rect: Rect, filled: Rect | undefined): Rect[] {
  if (!filled || filled.h >= rect.h - 1) return [rect];
  const isTop = filled.y <= rect.y + 0.5;
  const h = rect.h - filled.h;
  return [filled, { ...rect, y: isTop ? filled.y + filled.h : rect.y, h }];
}

/** The texts without room in their boxes, each beside its box. */
function textsBeside(
  all: readonly { box: VoltageBox; rect: Rect; text?: Text }[],
  measure: Measure,
): Map<VoltageBox, Text> {
  const out = new Map<VoltageBox, Text>();
  const without = all.filter((b) => !b.text);
  for (const slot of new Set(without.map((b) => b.box.to))) {
    const own = without
      .filter((b) => b.box.to === slot)
      .map((b) => {
        const lines = last(waysToWrite(b.box, Infinity, measure));
        const [w, h] = [widthOf(lines, measure), heightOf(lines)];
        const middle = b.rect.y + b.rect.h / 2;
        // A part across this gap has its box here.
        const across = all.filter((o) => o.box.from <= slot && o.box.to > slot).map((o) => o.rect);
        const under = across.filter((r) => r.y + r.h / 2 > middle).map((r) => r.y);
        const over = across.filter((r) => r.y + r.h / 2 < middle).map((r) => r.y + r.h);
        const y = Math.max(Math.min(middle - h / 2, ...under.map((u) => u - h)), 0, ...over);
        return { ...b, lines, w, h, middle, y };
      })
      .sort((a, b) => a.y - b.y);
    const places = apart(
      own.map((o) => o.y),
      Math.max(...own.map((o) => o.h)),
    );
    own.forEach(({ box, rect, lines, w, h, middle }, i) => {
      const edge = rect.x + rect.w;
      const y = places[i];
      const x = edge + LEADER;
      out.set(box, { x, y, w, h, lines, leader: [edge, middle, x - 2, y + LINE.name / 2] });
    });
  }
  return out;
}
