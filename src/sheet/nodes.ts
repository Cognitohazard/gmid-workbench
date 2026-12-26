// The netlist that a format-version-2 sheet declares: which node each terminal of each sized device
// sits on, and which nodes the sheet holds. This file has the contract of the format, which says what
// keys a document of each version may carry, and the lints of the netlist itself, such as a misspelt
// node, a short, or a diode flag that the nodes contradict. Validation raises them. flat.ts opens the
// netlist of a whole tree, voltages.ts gives each node its voltage, and wiring.ts checks the result.
//
// A format-version-2 key is read only in a document of format version 2: in the earlier format,
// where validation refuses it, it is never half-read. Pure and deterministic; zero DOM.

import { partsOf, reach, treeOf, type Level, type SheetTree } from './structure';
import type { EntryAbout, NetlistAbout, PlacementFault, QAWarning } from '../types';
import { CONSTANTS } from '../constants';
import {
  ANALYSIS_SHAPES,
  DEVICE_NAMES,
  EARLIER_BLOCK_KEYS,
  ELEMENT_KEYS,
  ELEMENT_KINDS,
  FILE_VERSION,
  FORMAT_VERSION,
  GROUND,
  IDENTIFIER,
  NODE_KEYS,
  PARAM_CONVENTIONS,
  PROVIDE_SEP,
  TERMINALS,
  WIRING_BLOCK_KEYS,
  WIRING_DOC_KEYS,
  WIRING_VAR_KEYS,
  deviceName,
  isObject,
  parses,
  type SheetBlock,
  type SheetDoc,
  type SheetElement,
} from './types';
import {
  AXIS_GIVENS,
  asLines,
  belowOf,
  formatOf,
  isDiodePlacement,
  inNamesOfSheet,
  isLine,
  isSelector,
  membersOf,
  namesProvided,
  ownLine,
  placementsOf,
  transistorOf,
  type LinedSheet,
  type Member,
  type TransistorLine,
} from './lines';
export { formatOf, placementsOf, wiredDiode } from './lines';
import { DEFAULT_SETTINGS } from './settings';
import { flattened, nodesOfPart, placedDevices, statesWiring, wireOk } from './flat';

/** How far apart two statements of one voltage may be before they disagree [V]: the default of
 *  Settings.closureTol, 10 mV, which says why. */
export const NODE_TOL = DEFAULT_SETTINGS.closureTol;

/** How large a wire's current residual may be, as a fraction of the largest current meeting there,
 *  before it is raised as a warning: the default of Settings.kclTolRel, which says why. */
export const KCL_TOL_REL = DEFAULT_SETTINGS.kclTolRel;

// ---------------------------------------------------------------------------------------------
// Placements
// ---------------------------------------------------------------------------------------------

/** Whether a sheet wires its own device. */
const wiresOwnDevice = (doc: LinedSheet): boolean =>
  formatOf(doc) === 2 && placementsOf(doc.nodes) !== undefined;

// ---------------------------------------------------------------------------------------------
// The format contract
// ---------------------------------------------------------------------------------------------

/** The format versions that this app reads, for a refusal of another one. A block of an earlier sheet
 *  can't be a sheet file, and neither can a sheet that is read as an earlier one. */
export const versionsRead = (declared: unknown, isBlock = false): string =>
  isBlock || declared === FILE_VERSION
    ? String(FORMAT_VERSION)
    : `${FORMAT_VERSION} or ${FILE_VERSION}`;

/** That a format version is not one this app reads, and which ones it does: the one sentence every
 *  refusal of a format is written in. */
export const unreadFormat = (v: unknown): string =>
  `format version ${JSON.stringify(v)} is not one this app reads (it reads documents with no ` +
  `format version, and format version ${versionsRead(v)})`;

/** What becomes of a document in a format this app does not read, wherever it is met. */
const KEPT_AS_STORED =
  ' — the document is not imported or evaluated; a stored copy is kept as it was stored';

/**
 * Whether a raw parsed document is in a format this app reads — before a loader rebuilds it, since
 * a format it does not read must not be rebuilt key by key (that would drop whatever the newer
 * format added and keep a version number that no longer describes the result). Such a document is
 * refused at import; a stored one is kept as it was stored, opened with the reason, and not
 * evaluated. Pure; reads the one field.
 */
export function sheetFormat(raw: unknown): {
  format: 'earlier' | 2 | 'unknown';
  reason?: string;
} {
  const format = isObject(raw) ? formatOf(raw) : 'earlier';
  if (format !== 'unknown') return { format };
  return {
    format,
    reason: `${unreadFormat((raw as Record<string, unknown>).formatVersion)}${KEPT_AS_STORED}`,
  };
}

/** Why a block key no format reads is refused, and what replaces it: the gate `wiring` of
 *  documents written before the netlist. The same words reach validation and the loader. */
export const earlierKeyFix = (k: string): string =>
  `"${k}" is not read in any format — a block's device names the nodes it sits on under "nodes" in ` +
  `format version ${FORMAT_VERSION}`;

/** The keys of `keys` an object carries. */
const present = (obj: unknown, keys: readonly string[]): string[] =>
  isObject(obj) ? keys.filter((k) => obj[k] !== undefined) : [];

/**
 * The format contract for one document (not its children — validation recurses into those, and
 * each document states its own version). No version: the earlier format, and every key format 2
 * adds is an error naming the fix. In either format, a block that still carries the gate `wiring`
 * written before the netlist is an error naming the migration: that key is read by no format. Any
 * other version: refused (see sheetFormat).
 */
export function formatProblems(from: SheetDoc | LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const err = (message: string, location: string, about?: EntryAbout): void => {
    out.push({
      rule: 'sheet-format',
      severity: 'error',
      message,
      location,
      ...(about ? { about } : {}),
    });
  };
  const format = formatOf(from);
  if (format === 'unknown') {
    err(`${unreadFormat(from.formatVersion)}${KEPT_AS_STORED}`, 'formatVersion');
    return out;
  }
  const doc = asLines(from);
  // The block as the file writes it: a line has only the keys that it reads.
  const blocks = membersOf(doc).map((m) => ({ name: m.name, keys: isLine(m) ? m.block : m }));
  const params = Array.isArray(doc.params) ? doc.params : [];
  for (const b of blocks)
    for (const k of present(b.keys, EARLIER_BLOCK_KEYS))
      err(`block "${b.name}": ${earlierKeyFix(k)}`, b.name, {
        kind: 'entry',
        field: k,
        problem: 'earlier-key',
      });
  if (format === 'earlier') {
    const later = (key: string, where: string, location: string): void =>
      err(
        `${where}"${key}" belongs to format version ${FORMAT_VERSION} — add "formatVersion": ` +
          `${FORMAT_VERSION} to this document to use it`,
        location,
        { kind: 'entry', field: key, problem: 'later-key' },
      );
    for (const k of present(doc, WIRING_DOC_KEYS)) later(k, '', k);
    for (const b of blocks)
      for (const k of present(b.keys, WIRING_BLOCK_KEYS)) later(k, `block "${b.name}": `, b.name);
    for (const p of params)
      for (const k of present(p, WIRING_VAR_KEYS)) later(k, `param "${p.name}": `, p.name);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Carrying the netlist through a loader
// ---------------------------------------------------------------------------------------------

/** A JSON-shaped value copied, so the loaded document shares nothing with the parsed one. */
const copied = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** An object's members whose key is allowed, copied; every other key is recorded in `lost` as
 *  `at.key` and dropped. */
function keptKeys(
  obj: Record<string, unknown>,
  allowed: (k: string) => boolean,
  at: string,
  lost?: string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (allowed(k)) out[k] = copied(v);
    else lost?.push(`${at}.${k}`);
  }
  return out;
}

/** A map's values that pass `ok`; every other one is recorded in `lost` as `at.key` and dropped. */
function keptValues<T>(
  obj: Record<string, unknown>,
  ok: (v: unknown) => v is T,
  at: string,
  lost?: string[],
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (ok(v)) out[k] = v;
    else lost?.push(`${at}.${k}`);
  }
  return out;
}

/** A list's items that pass `keep` (which may reshape them); every other one is recorded in `lost`
 *  as `at[i]` and dropped. */
function keptItems<T>(
  list: readonly unknown[],
  keep: (x: unknown, i: number) => T | undefined,
  at: string,
  lost?: string[],
): T[] {
  return list.flatMap((x, i) => {
    const kept = keep(x, i);
    if (kept !== undefined) return [kept];
    lost?.push(`${at}[${i}]`);
    return [];
  });
}

const isString = (v: unknown): v is string => typeof v === 'string';

function carriedNodes(raw: unknown, at: string, lost: string[] | undefined): unknown {
  if (raw === undefined) return undefined;
  const one = (p: Record<string, unknown>, where: string) =>
    keptKeys(p, (k) => NODE_KEYS.has(k), where, lost);
  if (isObject(raw)) return one(raw, at);
  if (Array.isArray(raw) && raw.every(isObject)) return raw.map((p, i) => one(p, `${at}[${i}]`));
  lost?.push(at);
  return undefined;
}

/**
 * For a loader that rebuilds a sheet document field by field: the format-version-2 keys of one raw
 * document, carried over as written — validation is what names a malformed member, so a document
 * never reloads cleaner than the core reads it. A piece of the wrong shape to carry at all (a
 * `levels` that is not an object, an element that is not one) is recorded in `lost` and dropped,
 * so an import that collects losses refuses the document instead of quietly rewriting it.
 */
export function carriedDocWiring(o: Record<string, unknown>, lost?: string[]): Partial<SheetDoc> {
  const out: Partial<SheetDoc> = {};
  if (typeof o.formatVersion === 'number' && Number.isFinite(o.formatVersion))
    out.formatVersion = o.formatVersion;
  else if (o.formatVersion !== undefined) lost?.push('formatVersion');
  const nodes = o.nodes === 'none' ? 'none' : carriedNodes(o.nodes, 'nodes', lost);
  if (nodes !== undefined) out.nodes = nodes as SheetDoc['nodes'];
  if (isObject(o.levels)) out.levels = keptValues(o.levels, isString, 'levels', lost);
  else if (o.levels !== undefined) lost?.push('levels');
  if (Array.isArray(o.elements))
    out.elements = keptItems(
      o.elements,
      (e, i) =>
        isObject(e)
          ? (keptKeys(
              e,
              (k) => ELEMENT_KEYS.has(k),
              `elements[${i}]`,
              lost,
            ) as unknown as SheetElement)
          : undefined,
      'elements',
      lost,
    );
  else if (o.elements !== undefined) lost?.push('elements');
  if (Array.isArray(o.ports))
    out.ports = keptItems(o.ports, (w) => (isString(w) ? w : undefined), 'ports', lost);
  else if (o.ports !== undefined) lost?.push('ports');
  if (Array.isArray(o.analyses))
    out.analyses = keptItems(
      o.analyses,
      (a, i) => {
        if (!isObject(a)) return undefined;
        const shape = ANALYSIS_SHAPES[a.kind as string];
        const allowed = (k: string): boolean =>
          !shape || shape.required.includes(k) || shape.optional.includes(k);
        return keptKeys(a, allowed, `analyses[${i}]`, lost) as unknown as NonNullable<
          SheetDoc['analyses']
        >[number];
      },
      'analyses',
      lost,
    );
  else if (o.analyses !== undefined) lost?.push('analyses');
  if (isObject(o.feedback)) out.feedback = keptValues(o.feedback, isString, 'feedback', lost);
  else if (o.feedback !== undefined) lost?.push('feedback');
  return out;
}

/** The format-version-2 keys of one raw block, carried as carriedDocWiring carries a document's,
 *  and the keys a block no longer carries in any format (EARLIER_BLOCK_KEYS), copied as they are
 *  so validation can say how to migrate them; `at` is the block's path in the loader's loss report
 *  (`blocks[2].`). */
export function carriedBlockWiring(
  o: Record<string, unknown>,
  at: string,
  lost?: string[],
): Partial<SheetBlock> {
  const out: Partial<SheetBlock> = {};
  const nodes = carriedNodes(o.nodes, `${at}nodes`, lost);
  if (nodes !== undefined) out.nodes = nodes as SheetBlock['nodes'];
  if (isObject(o.ports))
    out.ports = keptValues(
      o.ports,
      (v): v is string | null => typeof v === 'string' || v === null,
      `${at}ports`,
      lost,
    );
  else if (o.ports !== undefined) lost?.push(`${at}ports`);
  for (const k of EARLIER_BLOCK_KEYS)
    if (o[k] !== undefined) (out as Record<string, unknown>)[k] = copied(o[k]);
  return out;
}

/** A raw param's axis-sign marker, carried where it is one of the words it may be. */
export function carriedConvention(
  o: Record<string, unknown>,
  at: string,
  lost?: string[],
): { convention?: 'axis-sign' } {
  if (o.convention === undefined) return {};
  if (typeof o.convention === 'string' && PARAM_CONVENTIONS.has(o.convention))
    return { convention: o.convention as 'axis-sign' };
  lost?.push(`${at}convention`);
  return {};
}

// ---------------------------------------------------------------------------------------------
// The structural lints
// ---------------------------------------------------------------------------------------------

/** What the lints of one document share: where they report, and every wire the document names. */
interface LintContext {
  doc: LinedSheet;
  members: readonly Member[];
  say: (
    severity: 'error' | 'warning',
    message: string,
    location: string,
    about?: NetlistAbout,
    entry?: EntryAbout,
  ) => void;
  err: (message: string, location: string, about?: NetlistAbout) => void;
  /** Every wire named at this level, with what names it and how — the incidence rule counts
   *  terminals, element ends and a block's port map, and exempts imposed wires and ports; the gate
   *  rule asks whether anything but gates touches a wire. */
  touches: Map<string, { by: string; gate: boolean }[]>;
  touch: (w: string, by: string, gate?: boolean) => void;
  /** Reports a misspelt wire and says so; false for a wire spelt as one. */
  badWire: (w: unknown, where: string, location: string, device?: string) => boolean;
  imposed: Set<string>;
  ports: Set<string>;
  elementNames: Set<string>;
}

/** A key of the document that must be a list: reported when it is anything else, and its items. */
function listAt(
  ctx: LintContext,
  key: 'elements' | 'ports' | 'analyses',
  message: string,
): unknown[] {
  const raw: unknown = ctx.doc[key];
  if (raw !== undefined && !Array.isArray(raw)) ctx.err(message, key);
  return Array.isArray(raw) ? raw : [];
}

/** One device's `nodes`: spelling, shorts, and one operating point for every placement. */
function placementProblems(
  ctx: LintContext,
  raw: unknown,
  who: string,
  location: string,
  line: TransistorLine | undefined,
  device: string,
): void {
  const { err, say } = ctx;
  const placed = (fault: PlacementFault): NetlistAbout => ({
    problem: 'placement',
    devices: [device],
    placement: fault,
  });
  const list = placementsOf(raw) ?? [];
  list.forEach((placement, i) => {
    const p = placement as unknown as Record<string, unknown>;
    const at = list.length > 1 ? `${who}, placement ${i}` : who;
    const index = list.length > 1 ? { index: i } : {};
    for (const t of TERMINALS) {
      if (p[t] === undefined)
        err(
          `${at}: nodes names no ${t} — every terminal sits on a node`,
          location,
          placed({ fault: 'no-wire', terminal: t, ...index }),
        );
      else if (!ctx.badWire(p[t], at, location, device))
        ctx.touch(p[t] as string, `${at} ${t}`, t === 'g');
    }
    if (typeof p.d === 'string' && p.d === p.s && !line?.capacitor)
      err(`${at}: drain and source are both on node ${p.d}, which shorts the device`, location, {
        problem: 'short',
        wires: [p.d],
        devices: [device],
      });
    if (typeof p.g === 'string' && p.g === p.s && p.intent !== 'off')
      say(
        'warning',
        `${at}: gate and source are both on node ${p.g}, which holds vgs at 0 — a device that ` +
          `is off. Say so with intent: "off" if that is meant`,
        location,
      );
  });
  const diodes = list.filter(isDiodePlacement).length;
  if (diodes && diodes < list.length)
    err(
      `${who}: some placements put the gate on the drain node and some do not — one sizing is one ` +
        `operating point, so a diode-connected device and a device that is not are separate blocks`,
      location,
      placed({ fault: 'mixed-diode' }),
    );
}

/** The sheet's own device's `nodes`, and each member's: what wires which device, never twice. */
function memberWiringProblems(ctx: LintContext): void {
  const { doc, err } = ctx;
  if (doc.nodes !== undefined && doc.nodes !== 'none') {
    const own = ownLine(doc);
    if (!own)
      err(
        `"nodes" on a document names the nodes its own device sits on, and this document sizes no ` +
          `device — connect a child's device from its block instead`,
        'nodes',
      );
    placementProblems(ctx, doc.nodes, deviceName('givens'), 'nodes', own, 'givens');
  }
  for (const b of ctx.members) {
    const who = `block "${b.name}"`;
    const child = isLine(b) ? undefined : b.doc;
    const ports = isLine(b) ? undefined : b.ports;
    // A child that wires itself joins this sheet's walk through its ports, and must say where each
    // goes; one that does not is wired by its block's nodes. Never both.
    if (b.nodes !== undefined && ports !== undefined)
      err(
        `${who}: carries both nodes and ports — nodes connect a child that does not connect itself, ports ` +
          `connect one that does; keep the one that fits the child`,
        b.name,
      );
    // (A sheet that states no wiring of its own, or declares "none", is refused for composing such
    // a child by composedWiringProblems, which names the ports itself.)
    const theirs: unknown = child?.ports;
    if (
      b.nodes === undefined &&
      ports === undefined &&
      statesWiring(doc) &&
      doc.nodes !== 'none' &&
      flattened(child) &&
      Array.isArray(theirs) &&
      theirs.length
    )
      err(
        `${who}: the child connects itself and declares ports ${theirs.map((w) => `"${String(w)}"`).join(', ')}, ` +
          `so its wiring joins this sheet's — map each port in ports, to a node here or to null for ` +
          `one left open`,
        b.name,
      );
    if (b.nodes === undefined) continue;
    if (belowOf(b) && !transistorOf(b))
      err(
        `${who}: "nodes" names the nodes a child's device sits on, and this child sizes no device`,
        b.name,
      );
    if (child && wiresOwnDevice(child))
      err(
        `${who}: the child connects its own device (its own nodes), so this block cannot connect it ` +
          `again — connect the child through its ports instead`,
        b.name,
      );
    placementProblems(ctx, b.nodes, who, b.name, transistorOf(b), b.name);
  }
}

/** Elements: each end is a terminal for the incidence rule; values are checked for shape here and
 *  for what they read by validation (see configEligibility). */
function elementProblems(ctx: LintContext): void {
  const { err } = ctx;
  for (const [i, e] of listAt(ctx, 'elements', 'elements must be a list').entries()) {
    const where = `component ${isObject(e) && typeof e.name === 'string' ? `"${e.name}"` : i}`;
    if (!isObject(e)) {
      err(`${where}: a component is an object {name, kind, between, value}`, 'elements');
      continue;
    }
    for (const k of Object.keys(e))
      if (!ELEMENT_KEYS.has(k)) err(`${where}: unknown key "${k}"`, 'elements');
    if (typeof e.name !== 'string' || !IDENTIFIER.test(e.name))
      err(`${where}: name must be an identifier`, 'elements');
    else if (ctx.elementNames.has(e.name)) err(`${where}: the name is used twice`, 'elements');
    else ctx.elementNames.add(e.name);
    if (!ELEMENT_KINDS.has(e.kind as string))
      err(
        `${where}: kind must be one of ${[...ELEMENT_KINDS].join(', ')}, got ${JSON.stringify(e.kind)}`,
        'elements',
      );
    if (!Array.isArray(e.between) || e.between.length !== 2)
      err(`${where}: between must name two nodes [from, to]`, 'elements');
    else
      for (const w of e.between)
        if (!ctx.badWire(w, where, 'elements')) ctx.touch(w as string, where);
    const v = e.value;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) err(`${where}: value must be finite`, 'elements');
      else if (e.kind === 'R' && !(v > 0))
        err(`${where}: a resistance must be greater than 0`, 'elements');
      else if (e.kind === 'C' && !(v >= 0))
        err(`${where}: a capacitance must not be negative`, 'elements');
    } else if (typeof v !== 'string' || !parses(v))
      err(`${where}: value must be a number or an expression that parses`, 'elements');
  }
}

/** Parts that are not supported: each terminal joins its node, as that of a component does. */
function unsupportedProblems(ctx: LintContext): void {
  for (const { name, nodes } of ctx.doc.unsupported ?? []) {
    const where = `part "${name}"`;
    for (const w of Object.values(nodes))
      if (!ctx.badWire(w, where, 'elements')) ctx.touch(w, where);
  }
}

/** Ports — the wires a parent may connect, exempt from incidence since the other end is outside —
 *  and each block's port map, which is exact: every port the child declares, mapped to a wire here
 *  or to null. */
function portProblems(ctx: LintContext): void {
  const { err } = ctx;
  for (const w of listAt(ctx, 'ports', 'ports must be a list of nodes')) {
    if (ctx.badWire(w, 'ports', 'ports')) continue;
    if (ctx.ports.has(w as string)) err(`ports: "${w}" is listed twice`, 'ports');
    ctx.ports.add(w as string);
  }
  for (const b of ctx.members) {
    if (isLine(b) || b.ports === undefined) continue;
    const who = `block "${b.name}"`;
    const map: unknown = b.ports;
    if (!isObject(map)) {
      err(`${who}: ports must map each of the child's ports to a node, or to null`, b.name);
      continue;
    }
    for (const v of Object.values(map))
      if (v !== null && !ctx.badWire(v, who, b.name)) ctx.touch(v as string, `${who} port`);
    if (!b.doc) continue; // a reference: its ports arrive with it, and are checked then
    const declared: unknown = b.doc.ports;
    const theirs = new Set(
      Array.isArray(declared) ? declared.filter((x) => typeof x === 'string') : [],
    );
    for (const k of Object.keys(map))
      if (!theirs.has(k))
        err(`${who}: ports maps "${k}", which the child does not declare as a port`, b.name);
    for (const k of theirs)
      if (!Object.prototype.hasOwnProperty.call(map, k))
        err(
          `${who}: ports does not map the child's port "${k}" — every port is mapped, to a node or to ` +
            `null for one left open`,
          b.name,
        );
  }
}

/** Imposed wires: spelt, not gnd, and named by something on the sheet. */
function levelProblems(ctx: LintContext): void {
  const { err } = ctx;
  const levels: unknown = ctx.doc.levels;
  if (levels !== undefined && !isObject(levels))
    err('The key levels is not well formed. Give each node its voltage there.', 'levels');
  const { toFind = [] } = ctx.doc;
  const found = toFind.map((w): [string, unknown] => [w, undefined]);
  for (const [w, e] of [...Object.entries(isObject(levels) ? levels : {}), ...found]) {
    if (w === GROUND) {
      err(`levels: "${GROUND}" is the reference at 0 and is not listed`, 'levels');
      continue;
    }
    if (ctx.badWire(w, 'levels', 'levels')) continue;
    ctx.imposed.add(w);
    if (!toFind.includes(w) && (typeof e !== 'string' || !parses(e)))
      err(`levels "${w}": the node voltage must be an expression that parses`, 'levels');
    if (!ctx.touches.has(w) && !ctx.ports.has(w) && !ctx.doc.voltagesRead?.includes(w))
      // In a sheet file, the supply can come before the first part on it, and every number is right without it.
      ctx.say(
        ctx.doc.fromFile ? 'warning' : 'error',
        ctx.doc.fromFile
          ? `Nothing connects to node ${w}, so its voltage has no effect. Connect a part to the node, ` +
              `correct the name ${w}, or remove its voltage.`
          : `levels holds node ${w}, which no terminal, component or port of this sheet names`,
        'levels',
        { problem: 'level-unnamed', wires: [w] },
      );
  }
}

/** Feedback: each entry names a node this sheet holds and a port of it, the input the loop drives. One
 *  loop drives an input, and it can hold two nodes where one requirement reads both, such as the mean of
 *  two outputs. */
function feedbackProblems(ctx: LintContext): void {
  const fb: unknown = ctx.doc.feedback;
  if (fb === undefined) return;
  if (!isObject(fb)) {
    ctx.err('feedback must map each imposed node to the port the loop drives', 'feedback');
    return;
  }
  // The nodes whose voltage each requirement reads.
  const reached = Object.keys(ctx.doc.required ?? {}).map((left) =>
    treeOf(ctx.doc).nodesRead(left),
  );
  const isReached = (...nodes: string[]): boolean =>
    reached.some((read) => nodes.every((w) => read.includes(w)));
  const drivenBy = new Map<string, string>();
  for (const [w, input] of Object.entries(fb)) {
    if (!ctx.imposed.has(w) && !isReached(w))
      ctx.err(
        ctx.doc.fromFile
          ? `feedback: no statement gives the voltage of node "${w}", which the loop holds — ` +
              `impose V(${w}), or add a requirement that reads it`
          : `feedback: "${w}" is not a node this sheet holds — a loop outside the sheet holds a ` +
              `node listed in levels`,
        'feedback',
      );
    if (typeof input !== 'string' || !ctx.ports.has(input))
      ctx.err(
        `feedback "${w}": the loop drives an input, which is one of this sheet's ports, got ` +
          JSON.stringify(input),
        'feedback',
      );
    else if (input === w)
      ctx.err(`feedback "${w}": the loop drives another port than the node it holds`, 'feedback');
    else if (drivenBy.has(input) && !isReached(drivenBy.get(input)!, w))
      ctx.err(
        `feedback: "${drivenBy.get(input)}" and "${w}" both name ${input} — one loop drives an input`,
        'feedback',
      );
    else drivenBy.set(input, w);
  }
}

/** Incidence: a wire joins two terminals, or is held, or is a port — one terminal on a wire of its
 *  own is nearly always a misspelt name. And a wire only gates touch draws no current and is set by
 *  nothing on the sheet: the walk would read its level off one gate's vgs and report it clean, so
 *  something holds it, drives it (a diode, a bias device, a port to whatever does), or the sheet is
 *  missing that device. In a sheet file the gm/ID of a transistor on it can set it, so the count of the
 *  statements says whether something does (count.ts). What a part that is not supported needs at its
 *  nodes is not known, so neither rule reads a node of one. */
function incidenceProblems(ctx: LintContext): void {
  const onPart = new Set(
    ctx.doc.unsupported?.flatMap((part) => nodesOfPart(ctx.doc, part).map(({ node }) => node)),
  );
  const open = (w: string): boolean =>
    w !== GROUND && !ctx.imposed.has(w) && !ctx.ports.has(w) && !onPart.has(w);
  for (const [w, by] of ctx.touches)
    if (open(w) && by.length < 2)
      ctx.err(
        `node ${w} is named by one terminal only (${by[0].by}) — a node joins two terminals or ` +
          `more, or has an imposed voltage in levels, or is a port; a misspelt name is the usual cause`,
        'nodes',
        { problem: 'one-terminal', wires: [w] },
      );
  if (ctx.members.some((m) => isLine(m) && inNamesOfSheet(m))) return;
  for (const [w, by] of ctx.touches)
    if (open(w) && by.length > 1 && by.every((t) => t.gate))
      ctx.say(
        'warning',
        `Only gates connect to node ${w}, so nothing sets its voltage. Impose a voltage on it, make ` +
          `it a port, or connect the device that drives it.`,
        'nodes',
      );
}

/** An abstract sheet has no wiring at all. */
function noneExclusivity(ctx: LintContext): void {
  const { doc } = ctx;
  if (doc.nodes !== 'none') return;
  const also = [
    ...(['levels', 'elements', 'analyses', 'feedback'] as const).filter(
      (k) => doc[k] !== undefined,
    ),
    ...ctx.members.filter((b) => b.nodes !== undefined).map((b) => `block "${b.name}" nodes`),
  ];
  if (also.length)
    ctx.err(
      `nodes: "none" says this sheet is not a circuit, so it carries no wiring — drop ${also.join(', ')}, ` +
        `or drop "none"`,
      'nodes',
    );
}

/** Analyses: shapes, and names that collide with nothing else in the sheet's namespace. */
function analysisProblems(ctx: LintContext): void {
  const { doc, err } = ctx;
  const analyses = listAt(ctx, 'analyses', 'analyses must be a list');
  const taken = new Set<string>([
    ...(Array.isArray(doc.params) ? doc.params : []).map((p) => p.name),
    ...(Array.isArray(doc.equations) ? doc.equations : []).map((e) => e.name),
    ...ctx.elementNames,
    ...Object.keys(CONSTANTS),
    ...(ownLine(doc) ? DEVICE_NAMES : []),
    ...ctx.members.flatMap(namesProvided),
  ]);
  const wires = new Set([...ctx.touches.keys(), ...ctx.imposed, ...ctx.ports, GROUND]);
  for (const [i, a] of analyses.entries()) {
    const where = `analysis ${isObject(a) && typeof a.name === 'string' ? `"${a.name}"` : i}`;
    if (!isObject(a)) {
      err(`${where}: an analysis is an object with a name and a kind`, 'analyses');
      continue;
    }
    const shape = ANALYSIS_SHAPES[a.kind as string];
    if (!shape) {
      err(
        `${where}: kind must be one of ${Object.keys(ANALYSIS_SHAPES).join(', ')}, got ${JSON.stringify(a.kind)}`,
        'analyses',
      );
      continue;
    }
    for (const k of Object.keys(a))
      if (!shape.required.includes(k) && !shape.optional.includes(k))
        err(`${where}: a ${a.kind} analysis has no key "${k}"`, 'analyses');
    for (const k of shape.required)
      if (a[k] === undefined) err(`${where}: ${k} is required`, 'analyses');
    if (typeof a.name !== 'string' || !IDENTIFIER.test(a.name))
      err(`${where}: name must be an identifier`, 'analyses');
    else if (taken.has(a.name))
      err(
        `${where}: the name is already a param, equation, device quantity, provided name, constant or component`,
        'analyses',
      );
    else taken.add(a.name);
    for (const k of ['in', 'out'] as const) {
      if (a[k] === undefined || !shape.required.includes(k)) continue;
      const m = a[k];
      if (!isObject(m) || Object.keys(m).length === 0) {
        err(`${where}: ${k} maps at least one node to a number`, 'analyses');
        continue;
      }
      for (const [w, c] of Object.entries(m)) {
        if (!wires.has(w))
          err(`${where}: ${k} names node ${w}, which this sheet does not`, 'analyses');
        if (typeof c !== 'number' || !Number.isFinite(c))
          err(`${where}: ${k}["${w}"] must be a finite number`, 'analyses');
      }
    }
    if (a.kind === 'impedance' && a.node !== undefined && !wires.has(a.node as string))
      err(`${where}: names node ${String(a.node)}, which this sheet does not`, 'analyses');
    if (a.at !== undefined) {
      const ok =
        typeof a.at === 'number'
          ? Number.isFinite(a.at) && a.at > 0
          : typeof a.at === 'string' && parses(a.at);
      if (!ok)
        err(`${where}: at must be a positive frequency, a number or an expression`, 'analyses');
    }
    if (a.as !== undefined && !(shape.as ?? []).includes(a.as as string))
      err(`${where}: as must be one of ${(shape.as ?? []).join(', ')}`, 'analyses');
    if (a.breakdown !== undefined && typeof a.breakdown !== 'boolean')
      err(`${where}: breakdown must be true or false`, 'analyses');
  }
}

/** Axis-sign selectors: declared, exactly +1 or -1, and read by a bias axis. */
function selectorDeclProblems(ctx: LintContext): void {
  const { doc, err } = ctx;
  const params = Array.isArray(doc.params) ? doc.params : [];
  // The selectors of this sheet some bias axis reads: its own device's, or a child's through the
  // child's override.
  const tree = treeOf(doc);
  const read = new Set(
    [tree.top, ...tree.top.kids.values()]
      .flatMap((lv) => selectorReads(tree, lv))
      .filter((r) => r.at === tree.top)
      .map((r) => r.name),
  );
  for (const p of params) {
    const c: unknown = p.convention;
    if (c === undefined) continue;
    if (typeof c !== 'string' || !PARAM_CONVENTIONS.has(c)) {
      ctx.say(
        'error',
        `param "${p.name}": convention must be "axis-sign", got ${JSON.stringify(c)}`,
        p.name,
        undefined,
        { kind: 'entry', field: 'convention', value: c, problem: 'convention' },
      );
      continue;
    }
    if (p.value !== 1 && p.value !== -1)
      ctx.say(
        'error',
        `param "${p.name}" is an axis-sign selector, so its value is exactly +1 (an N-style table) or ` +
          `-1 (a signed p export), got ${p.value}`,
        p.name,
        undefined,
        { kind: 'entry', field: 'value', value: p.value, problem: 'sign' },
      );
    if (!read.has(p.name))
      err(
        `param "${p.name}" is declared an axis-sign selector, but no bias-axis expression (a vgs, vds ` +
          `or vsb given) reads it`,
        p.name,
      );
  }
}

/** The findings of the netlist check on the nodes that only one terminal names, through a whole tree. A
 *  node inside a block has the path of the block in its name. */
export const oneTerminalNodes = (levels: Iterable<Level>): NetlistAbout[] =>
  [...levels].flatMap(({ at, path, member }) =>
    isLine(at) || member?.placed !== undefined
      ? []
      : nodesProblems(at).flatMap(({ about }) =>
          about?.kind === 'netlist' && about.problem === 'one-terminal'
            ? [{ problem: about.problem, wires: about.wires!.map((w) => `${path}${w}`) }]
            : [],
        ),
  );

/**
 * The structural lints on the netlist of one sheet (format version 2 only; validation recurses
 * into children). Shapes and spelling only — every wire named, nothing misspelt, no short — so a sheet
 * is never reported as wiring-checked when its
 * wiring could not be read. Whether an imposed level may be held at all is a question about the
 * whole tree and is asked by validation (see levelEligibility); everything that needs numbers is
 * the DC walk's.
 */
export function nodesProblems(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const say = (
    severity: 'error' | 'warning',
    message: string,
    location: string,
    about?: NetlistAbout,
    entry?: EntryAbout,
  ): void => {
    out.push({
      rule: 'sheet-nodes',
      severity,
      message,
      location,
      ...(about ? { about: { kind: 'netlist', ...about } } : entry ? { about: entry } : {}),
    });
  };

  const err = (message: string, location: string, about?: NetlistAbout): void =>
    say('error', message, location, about);
  const touches = new Map<string, { by: string; gate: boolean }[]>();
  const ctx: LintContext = {
    doc,
    members: membersOf(doc),
    say,
    err,
    touches,
    touch: (w, by, gate = false) => {
      if (!wireOk(w)) return;
      const list = touches.get(w) ?? [];
      list.push({ by, gate });
      touches.set(w, list);
    },
    badWire: (w, where, location, device) => {
      if (wireOk(w)) return false;
      err(
        typeof w === 'string' && w.includes(PROVIDE_SEP)
          ? `${where}: node ${w} contains "${PROVIDE_SEP}", which joins a child's names to its block`
          : `${where}: a node is named by an identifier (letters, digits, _), got ${JSON.stringify(w)}`,
        location,
        {
          problem: 'wire-name',
          wires: [typeof w === 'string' ? w : (JSON.stringify(w) ?? String(w))],
          ...(device ? { devices: [device] } : {}),
        },
      );
      return true;
    },
    imposed: new Set(),
    ports: new Set(),
    elementNames: new Set(),
  };
  memberWiringProblems(ctx);
  elementProblems(ctx);
  unsupportedProblems(ctx);
  portProblems(ctx);
  levelProblems(ctx);
  feedbackProblems(ctx);
  incidenceProblems(ctx);
  noneExclusivity(ctx);
  analysisProblems(ctx);
  selectorDeclProblems(ctx);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The devices of a tree, and the refusal of a tree that names no wiring
// ---------------------------------------------------------------------------------------------

/** Every sized device in `doc`'s tree that names no wires, by block path (`givens` for the sheet's
 *  own; see treeDevices). */
export const unwiredDevices = (doc: SheetDoc | LinedSheet): string[] =>
  placedDevices(treeOf(asLines(doc)).levels.values())
    .filter((d) => !d.placements && !d.written)
    .map((d) => d.name);

/**
 * The refusal of a sheet that names no wiring, raised at the top of a tree. A sheet either names
 * the wires every sized device sits on, or declares `nodes: "none"` when it is not a circuit; there
 * is no third state in which wiring is simply not checked, and the rule has no off switch.
 */
export function wiringRefusal(doc: SheetDoc | LinedSheet): QAWarning[] {
  const unwired = unwiredDevices(doc);
  if (!unwired.length) return [];
  return [
    {
      rule: 'sheet-nodes',
      severity: 'error',
      message:
        `this sheet names no wiring for ${unwired.map(deviceName).join(', ')} — every sized device ` +
        `names the nodes it sits on, or the sheet declares nodes: "none" when it is not a ` +
        `circuit` +
        (formatOf(doc) === 'earlier' ? `; wiring needs "formatVersion": ${FORMAT_VERSION}` : ''),
      location: 'nodes',
      about: { kind: 'netlist', problem: 'unwired', devices: unwired },
    },
  ];
}

/** The ports a child declares, as written (strings only). */
const declaredPorts = (child: LinedSheet): string[] =>
  Array.isArray(child.ports) ? child.ports.filter((w): w is string => typeof w === 'string') : [];

/**
 * The refusal of a sheet that composes a child stating wiring without stating its own. A child's
 * wiring is checked only as part of its parent's walk, through the port map that says which wire
 * of the parent each of its ports is; a parent that states no wiring, or declares
 * `nodes: "none"` — though it contains the child's circuit — leaves that check with nothing to
 * read. So a document that composes such a child states wiring itself, in format version 2, and
 * connects the child through the block's `ports`, each port mapped (portProblems holds a written
 * map to exactly that). One error per such block, naming the child and the ports left unmapped.
 *
 * A block that references a library sheet and has not been resolved carries no child to judge:
 * the rule is applied where the reference is resolved — runSheet and the condition runs validate
 * the resolved document.
 */
export function composedWiringProblems(from: SheetDoc | LinedSheet): QAWarning[] {
  const format = formatOf(from);
  if (format === 'unknown') return [];
  const doc = asLines(from);
  const none = format === 2 && doc.nodes === 'none';
  const own = statesWiring(doc);
  if (own && !none) return [];
  const out: QAWarning[] = [];
  for (const b of doc.blocks) {
    if (!b.doc || !statesWiring(b.doc)) continue;
    const map = isObject(b.ports) ? b.ports : {};
    const unmapped = declaredPorts(b.doc).filter(
      (w) => !Object.prototype.hasOwnProperty.call(map, w),
    );
    // How to connect the child, where its block does not yet: every port it declares mapped, or
    // an empty map for a child that declares none. Nothing to add where its ports are all mapped.
    const many = unmapped.length > 1;
    const connect = unmapped.length
      ? `: connect it through the block's ports, mapping its ${many ? 'ports' : 'port'} ` +
        `${unmapped.map((w) => `"${w}"`).join(', ')} to ${many ? 'nodes' : 'a node'} here ` +
        `(or to null for one left open)`
      : b.ports === undefined
        ? `: connect it through the block's ports (an empty map, {}, where it declares none)`
        : '';
    out.push({
      rule: 'sheet-nodes',
      severity: 'error',
      message: none
        ? `block "${b.name}": the child states wiring, so this sheet contains a circuit and ` +
          `cannot declare nodes: "none" — state this sheet's wiring instead${connect}`
        : `block "${b.name}": the child states wiring and this sheet states none, so the child's ` +
          `wiring would be checked against nothing — a child's wiring is checked as part of its ` +
          `parent's${connect}` +
          (format === 'earlier' ? `; wiring needs "formatVersion": ${FORMAT_VERSION}` : ''),
      location: b.name,
    });
  }
  return out;
}

/** A union-find over string keys: each key's representative, and the join of two sets. */
export function unionFind(): {
  find: (x: string) => string;
  union: (x: string, y: string) => void;
} {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r) as string;
    for (let y = x; y !== r;) {
      const next = parent.get(y) as string;
      parent.set(y, r);
      y = next;
    }
    return r;
  };
  const union = (x: string, y: string): void => {
    const rx = find(x);
    const ry = find(y);
    if (rx !== ry) parent.set(ry, rx);
  };
  return { find, union };
}

/**
 * Every declared axis-sign selector the bias axes of the device sized at a level read — anywhere in
 * them, and through each parent's override — with the level of the sheet that declares it. The one
 * statement of which selectors a device reads: validation asks whether each declared one is read, the
 * evaluation whether a device reads its parent's, and the walk what value each takes.
 */
export function selectorReads(tree: SheetTree, at: Level): { name: string; at: Level }[] {
  const declared = (id: string): { name: string; at: Level } | undefined => {
    const { kind, path, name } = partsOf(id);
    const lv = tree.levels.get(path) as Level;
    const p = kind === 'param' && lv.params.find((q) => q.name === name);
    return p && isSelector(lv, p) ? { name, at: lv } : undefined;
  };
  const stated = AXIS_GIVENS.flatMap((k) => tree.reads(at.line?.states[k]?.written, at.path).ids);
  const read = reach(stated, (id) => (declared(id) ? undefined : tree.passed(id)?.ids));
  return [...read].flatMap((id) => declared(id) ?? []);
}
