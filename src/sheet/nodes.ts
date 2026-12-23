// The netlist a format-version-2 sheet declares — which wire each terminal of each sized device
// sits on, and which wires the sheet holds — and the DC consistency check that reads it after
// sizing. Four parts:
//
//  - the format contract: which keys a document of each version may carry;
//  - the structural lints on the netlist itself (a misspelt wire, a short, a diode flag the wires
//    contradict), raised by validation;
//  - the structural diode: a placement whose gate and drain share a wire is diode-connected, and
//    is sized on the table's vds = vgs diagonal exactly as `diode: true` is;
//  - the DC walk, run on every evaluated sheet that declares wiring: each placement states its
//    gate, drain and body voltages above its source, each imposed wire its level; the walk finds
//    where those statements close into loops, reports each loop's residual, and derives every
//    other wire's level FOR CHECKING. Kirchhoff's laws are stated and propagated in one bounded
//    pass: nothing here iterates, nothing is solved, and no level it derives is fed back into
//    the design. A loop that does not close is reported with both of its claims; which claim is
//    wrong is the author's to say.
//
// A format-version-2 key is read only in a document of format version 2: in the earlier format,
// where validation refuses it, it is never half-read.
//
// Pure and deterministic; zero DOM. Every verdict is independent of the order relations are
// declared in: relations are ordered by a total canonical key before anything reads them.

import type {
  DeviceTable,
  EntryAbout,
  NetlistAbout,
  PlacementFault,
  QAWarning,
  Scope,
} from '../types';
import { compileExpr, metaScalars } from '../derive';
import { scalarScope, type ExprNode as Node } from '../expr';
import { UNIT_SPACE, andList, formatQuantity } from '../units';
import { percentText, quantityText } from './quantity';
import { CONSTANTS } from '../constants';
import {
  ANALYSIS_SHAPES,
  DEVICE_NAMES,
  EARLIER_BLOCK_KEYS,
  ELEMENT_KEYS,
  ELEMENT_KINDS,
  FORMAT_VERSION,
  GROUND,
  IDENTIFIER,
  MAX_BLOCK_DEPTH,
  META_PUBLISHED,
  NODE_KEYS,
  OWN_DEVICE,
  PARAM_CONVENTIONS,
  PATH_SEP,
  PROVIDE_SEP,
  TERMINALS,
  WIRING_BLOCK_KEYS,
  WIRING_DOC_KEYS,
  WIRING_VAR_KEYS,
  blockOverride,
  childPath,
  deviceName,
  isObject,
  namesOf,
  parses,
  providePrefix,
  providedNames,
  splitProvide,
  type DeviceNodes,
  type DevicePoint,
  type NodesReport,
  type SheetBlock,
  type SheetBlockReport,
  type SheetDoc,
  type SheetElement,
  type SheetGivens,
  type SheetResult,
  type SheetVar,
  type SelectorDevice,
  type SelectorSource,
  type WiringValues,
} from './types';
import {
  add,
  atomPoly,
  canon,
  constPoly,
  constantOf as constantValue,
  hasOpaque,
  linearForm,
  normalize,
  normalizeSrc,
  parseExpr,
  rankOf,
  scale,
  selectorRoot,
  type Poly,
} from './linear';
import { DEFAULT_SETTINGS, type Settings } from './settings';

/** How far apart two statements of one voltage may be before they disagree [V]: the default of
 *  Settings.closureTol, 10 mV, which says why. */
export const NODE_TOL = DEFAULT_SETTINGS.closureTol;

/** How large a wire's current residual may be, as a fraction of the largest current meeting there,
 *  before it is raised as a warning: the default of Settings.kclTolRel, which says why. */
export const KCL_TOL_REL = DEFAULT_SETTINGS.kclTolRel;

/** How a wire is spelt: an identifier, without the separator that joins a child's names to its
 *  block. */
const wireOk = (w: unknown): w is string =>
  typeof w === 'string' && IDENTIFIER.test(w) && !w.includes(PROVIDE_SEP);

/** The reference wire every imposed level is measured from. Spelt so it sorts before every wire name
 *  and cannot be one. */
export const REF = '(ref)';

// ---------------------------------------------------------------------------------------------
// Placements
// ---------------------------------------------------------------------------------------------

/** The placements a `nodes` value carries — one, or a list — read without trusting its shape:
 *  undefined for `"none"`, for absence, and for anything that is not an object or a list of them.
 *  Members are whatever was written; validation is what names a malformed one. */
export function placementsOf(n: unknown): DeviceNodes[] | undefined {
  if (Array.isArray(n))
    return n.every(isObject) && n.length ? (n as unknown as DeviceNodes[]) : undefined;
  return isObject(n) ? [n as unknown as DeviceNodes] : undefined;
}

/** Whether one placement puts its gate on its drain wire. */
const isDiodePlacement = (p: Record<string, unknown> | DeviceNodes): boolean =>
  typeof p.g === 'string' && p.g === p.d;

/** Whether `nodes` put every placement's gate on its drain wire — a diode connection stated by the
 *  wires themselves. False for a list that mixes the two, which validation refuses. */
export function wiredDiode(n: unknown): boolean {
  const ps = placementsOf(n);
  return !!ps && ps.every(isDiodePlacement);
}

/** A block's `nodes` as its parent's format reads them: nothing, in a parent of the earlier format. */
export const blockWires = (parent: SheetDoc, block: SheetBlock): unknown =>
  formatOf(parent) === 2 ? block.nodes : undefined;

/** The wires the device `doc` sizes sits on: its own document's `nodes`, else the composing
 *  block's (`byBlock`, read through blockWires) — the one statement of where a device's wires
 *  are written. */
function deviceWires(doc: SheetDoc, byBlock?: unknown): DeviceNodes[] | undefined {
  return (formatOf(doc) === 2 ? placementsOf(doc.nodes) : undefined) ?? placementsOf(byBlock);
}

/** Whether the device `doc` sizes is diode-connected by its wires alone: every placement puts its
 *  gate on its drain wire, and its givens say nothing about a diode connection. One predicate,
 *  read by the sizing (structuralDiodes) and by validation. */
export const structuralDiode = (doc: SheetDoc, byBlock?: unknown): boolean =>
  !!doc.givens && doc.givens.diode === undefined && wiredDiode(deviceWires(doc, byBlock));

/** Whether a document wires its own device. */
const wiresOwnDevice = (doc: SheetDoc): boolean =>
  formatOf(doc) === 2 && placementsOf(doc.nodes) !== undefined;

/** Into a wire, the sign of a device's current at one terminal: an n device draws its current in at
 *  the drain and returns it at the source, a p device the other way. */
export const currentInto = (polarity: 'n' | 'p' | undefined, t: 'd' | 's'): 1 | -1 =>
  (polarity === 'p') === (t === 'd') ? 1 : -1;

// ---------------------------------------------------------------------------------------------
// The format contract
// ---------------------------------------------------------------------------------------------

/** The format a document is written in: the earlier one (no version), 2, or one this engine does
 *  not read. */
export function formatOf(doc: { formatVersion?: unknown }): 'earlier' | 2 | 'unknown' {
  const v = doc.formatVersion;
  return v === undefined ? 'earlier' : v === FORMAT_VERSION ? 2 : 'unknown';
}

/** That a format version is not one this app reads, and which ones it does: the one sentence every
 *  refusal of a format is written in. */
export const unreadFormat = (v: unknown): string =>
  `format version ${JSON.stringify(v)} is not one this app reads (it reads documents with no ` +
  `format version, and format version ${FORMAT_VERSION})`;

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

/** How a script drafts the netlist a sheet written without one needs: named in the messages that
 *  ask for it, since the app itself has no control that does it. */
const MIGRATION_HINT =
  'a script can draft the nodes from the givens with proposeWiring and write them into a ' +
  'format-version-2 copy with applyWiringProposal (see "Scripting the core" in the README)';

/** Why a block key no format reads is refused, and what replaces it: the gate `wiring` of
 *  documents written before the netlist. The same words reach validation and the loader. */
export const earlierKeyFix = (k: string): string =>
  `"${k}" is not read in any format — a block's device names the nodes it sits on under "nodes" in ` +
  `format version ${FORMAT_VERSION}; ${MIGRATION_HINT}`;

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
export function formatProblems(doc: SheetDoc): QAWarning[] {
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
  const format = formatOf(doc);
  if (format === 'unknown') {
    err(`${unreadFormat(doc.formatVersion)}${KEPT_AS_STORED}`, 'formatVersion');
    return out;
  }
  const blocks = Array.isArray(doc.blocks) ? doc.blocks : [];
  const params = Array.isArray(doc.params) ? doc.params : [];
  for (const b of blocks)
    for (const k of present(b, EARLIER_BLOCK_KEYS))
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
      for (const k of present(b, WIRING_BLOCK_KEYS)) later(k, `block "${b.name}": `, b.name);
    for (const p of params)
      for (const k of present(p, WIRING_VAR_KEYS)) later(k, `param "${p.name}": `, p.name);
  }
  return out;
}

/**
 * The document with every structural diode stated as one: a device whose placements all put the
 * gate on the drain wire — its own `nodes`, or its block's — and whose givens say nothing about a
 * diode connection gets `diode: true`, so the sizing reads its table along the vds = vgs diagonal
 * BEFORE sizing, on the existing diode path. Only an absent flag is filled in: one the author
 * wrote stays as written, and validation reports it where it contradicts the wires. Returns the
 * same object where there is nothing to fill in, so a document without wiring — or in the earlier
 * format, which has none — passes through untouched. Structural, and applied wherever a document
 * is evaluated.
 */
export function structuralDiodes(doc: SheetDoc): SheetDoc {
  const walk = (d: SheetDoc, byBlock: unknown): SheetDoc => {
    const givens =
      d.givens && structuralDiode(d, byBlock) ? { ...d.givens, diode: true } : undefined;
    let changed = givens !== undefined;
    const blocks = Array.isArray(d.blocks)
      ? d.blocks.map((b) => {
          if (!b?.doc) return b;
          const kid = walk(b.doc, blockWires(d, b));
          if (kid === b.doc) return b;
          changed = true;
          return { ...b, doc: kid };
        })
      : d.blocks;
    if (!changed) return d;
    return { ...d, ...(givens ? { givens } : {}), ...(blocks ? { blocks } : {}) };
  };
  return walk(doc, undefined);
}

/** The bias-axis givens — the expressions a selector multiplies. */
const AXIS_GIVENS = ['vgs', 'vds', 'vsb'] as const;

/** Whether `p`, a param of `doc`, is a declared axis-sign selector (format version 2 only). */
const isSelector = (doc: SheetDoc, p: SheetVar | undefined): boolean =>
  !!p && p.convention === 'axis-sign' && formatOf(doc) === 2;

/** Whether a document carries wiring keys of its own: its own device's wires, an imposed level, an
 *  element, or a block it wires (`nodes`) or connects through ports — read without regard to its
 *  format. */
function carriesWiring(doc: SheetDoc): boolean {
  return (
    placementsOf(doc.nodes) !== undefined ||
    (isObject(doc.levels) && Object.keys(doc.levels).length > 0) ||
    (Array.isArray(doc.elements) && doc.elements.length > 0) ||
    (Array.isArray(doc.blocks) &&
      doc.blocks.some((b) => b?.nodes !== undefined || b?.ports !== undefined))
  );
}

/** Whether a document states wiring of its own (see carriesWiring) in the format that has it. */
const statesWiring = (doc: SheetDoc): boolean => formatOf(doc) === 2 && carriesWiring(doc);

/**
 * Whether a child's wiring joins its parent's walk — one statement of the rule, read by the
 * evaluation and by the walk (which reads the child's wires as its own). It does wherever the
 * child states wiring: the child's declared ports are the parent wires its block's port map names,
 * and every other wire of the child is its own, spelt `block__wire`. A child never runs a walk of
 * its own — only the top of a tree does — so a parent that composes one states wiring itself and
 * connects it through ports, or validation refuses it (composedWiringProblems); in a refused tree
 * the child's wiring joins a walk that does not run. A document in any format but version 2 states
 * no wiring and is never joined.
 */
export const flattened = (child: SheetDoc | undefined): boolean => !!child && statesWiring(child);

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
  doc: SheetDoc;
  blocks: SheetBlock[];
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

/** One device's `nodes`: shape, spelling, shorts, and agreement with the device's diode flag. */
function placementProblems(
  ctx: LintContext,
  raw: unknown,
  who: string,
  location: string,
  givens: SheetGivens | undefined,
  device: string,
): void {
  const { err, say } = ctx;
  const placed = (fault: PlacementFault): NetlistAbout => ({
    problem: 'placement',
    devices: [device],
    placement: fault,
  });
  const list = placementsOf(raw);
  if (!list) {
    err(
      `${who}: nodes must be one placement {d, g, s, b} or a non-empty list of them` +
        (location === 'nodes' ? ', or "none"' : ''),
      location,
      placed({ fault: 'shape', ...(location === 'nodes' ? { none: true as const } : {}) }),
    );
    return;
  }
  list.forEach((placement, i) => {
    const p = placement as unknown as Record<string, unknown>;
    const at = list.length > 1 ? `${who}, placement ${i}` : who;
    const index = list.length > 1 ? { index: i } : {};
    for (const k of Object.keys(p))
      if (!NODE_KEYS.has(k))
        err(
          `${at}: nodes has unknown key "${k}" — a placement names d, g, s and b`,
          location,
          placed({ fault: 'unknown-key', key: k, ...index }),
        );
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
    if (p.intent !== undefined && p.intent !== 'off')
      err(
        `${at}: intent may only be "off", got ${JSON.stringify(p.intent)}`,
        location,
        placed({ fault: 'intent', value: p.intent, ...index }),
      );
    if (typeof p.d === 'string' && p.d === p.s)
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
  if (!givens) return;
  const diodeFlag: unknown = givens.diode;
  if (diodes === list.length && diodeFlag === false)
    err(
      `${who}: the nodes put the gate on the drain node, which is a diode connection, but the ` +
        `givens say diode: false — drop the flag, or move the gate`,
      location,
      { problem: 'diode-flag', devices: [device], diodeFlag: false },
    );
  if (diodes === 0 && diodeFlag === true)
    err(
      `${who}: the givens say diode: true, but the nodes put the gate on node ${String(list[0]?.g)} ` +
        `and the drain on node ${String(list[0]?.d)} — a diode connection is the gate on the drain ` +
        `node. Drop the flag, or connect it as one`,
      location,
      { problem: 'diode-flag', devices: [device], diodeFlag: true },
    );
}

/** The sheet's own device's `nodes`, and each block's: what wires which device, never twice. */
function blockWiringProblems(ctx: LintContext): void {
  const { doc, err } = ctx;
  if (doc.nodes !== undefined && doc.nodes !== 'none') {
    if (!doc.givens)
      err(
        `"nodes" on a document names the nodes its own device sits on, and this document sizes no ` +
          `device — connect a child's device from its block instead`,
        'nodes',
      );
    placementProblems(ctx, doc.nodes, deviceName('givens'), 'nodes', doc.givens, 'givens');
  }
  for (const b of ctx.blocks) {
    if (!b) continue;
    const who = `block "${b.name}"`;
    // A child that wires itself joins this sheet's walk through its ports, and must say where each
    // goes; one that does not is wired by its block's nodes. Never both.
    if (b.nodes !== undefined && b.ports !== undefined)
      err(
        `${who}: carries both nodes and ports — nodes connect a child that does not connect itself, ports ` +
          `connect one that does; keep the one that fits the child`,
        b.name,
      );
    // (A sheet that states no wiring of its own, or declares "none", is refused for composing such
    // a child by composedWiringProblems, which names the ports itself.)
    const theirs: unknown = b.doc?.ports;
    if (
      b.nodes === undefined &&
      b.ports === undefined &&
      statesWiring(doc) &&
      doc.nodes !== 'none' &&
      flattened(b.doc) &&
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
    if (b.doc && !b.doc.givens)
      err(
        `${who}: "nodes" names the nodes a child's device sits on, and this child sizes no device`,
        b.name,
      );
    if (b.doc && wiresOwnDevice(b.doc))
      err(
        `${who}: the child connects its own device (its own nodes), so this block cannot connect it ` +
          `again — connect the child through its ports instead`,
        b.name,
      );
    placementProblems(ctx, b.nodes, who, b.name, b.doc?.givens, b.name);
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
  for (const b of ctx.blocks) {
    if (!b || b.ports === undefined) continue;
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
  for (const [w, e] of Object.entries(isObject(levels) ? levels : {})) {
    if (w === GROUND) {
      err(`levels: "${GROUND}" is the reference at 0 and is not listed`, 'levels');
      continue;
    }
    if (ctx.badWire(w, 'levels', 'levels')) continue;
    ctx.imposed.add(w);
    if (typeof e !== 'string' || !parses(e))
      err(`levels "${w}": the node voltage must be an expression that parses`, 'levels');
    if (!ctx.touches.has(w) && !ctx.ports.has(w))
      err(
        `levels holds node ${w}, which no terminal, component or port of this sheet names`,
        'levels',
        { problem: 'level-unnamed', wires: [w] },
      );
  }
}

/** Feedback: each entry names a node this sheet holds and a port of it, the input the loop drives. */
function feedbackProblems(ctx: LintContext): void {
  const fb: unknown = ctx.doc.feedback;
  if (fb === undefined) return;
  if (!isObject(fb)) {
    ctx.err('feedback must map each imposed node to the port the loop drives', 'feedback');
    return;
  }
  const drivenBy = new Map<string, string>();
  for (const [w, input] of Object.entries(fb)) {
    if (!ctx.imposed.has(w))
      ctx.err(
        `feedback: "${w}" is not a node this sheet holds — a loop outside the sheet holds a node ` +
          `listed in levels`,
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
    else if (drivenBy.has(input))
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
 *  missing that device. */
function incidenceProblems(ctx: LintContext): void {
  const open = (w: string): boolean => w !== GROUND && !ctx.imposed.has(w) && !ctx.ports.has(w);
  for (const [w, by] of ctx.touches)
    if (open(w) && by.length < 2)
      ctx.err(
        `node ${w} is named by one terminal only (${by[0].by}) — a node joins two terminals or ` +
          `more, or has an imposed voltage in levels, or is a port; a misspelt name is the usual cause`,
        'nodes',
        { problem: 'one-terminal', wires: [w] },
      );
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
    ...ctx.blocks.filter((b) => b?.nodes !== undefined).map((b) => `block "${b.name}" nodes`),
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
    ...(doc.givens ? DEVICE_NAMES : []),
    ...ctx.blocks.flatMap((b) => (b ? providedNames(b) : [])),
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
  const read = new Set(
    [
      ...selectorReads(doc, [], doc.givens),
      ...ctx.blocks.flatMap((b) => (b?.doc ? selectorReads(doc, [b], b.doc.givens) : [])),
    ]
      .filter((r) => r.chain.length === 0)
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

/**
 * The structural lints on one document's netlist (format version 2 only; validation recurses
 * into children). Shapes and spelling only — every wire named, nothing misspelt, no short, the
 * diode flag agreeing with the wires — so a sheet is never reported as wiring-checked when its
 * wiring could not be read. Whether an imposed level may be held at all is a question about the
 * whole tree and is asked by validation (see levelEligibility); everything that needs numbers is
 * the DC walk's.
 */
export function nodesProblems(doc: SheetDoc): QAWarning[] {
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
    blocks: Array.isArray(doc.blocks) ? doc.blocks : [],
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
  blockWiringProblems(ctx);
  elementProblems(ctx);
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

/** One sized device of a sheet tree, and the wires it sits on as they are written. */
interface TreeDevice {
  /** `givens` for the top sheet's own device, else its block path (PATH_SEP between blocks). */
  name: string;
  givens: SheetGivens;
  /** The blocks from the top sheet down to the sheet that sizes the device. */
  chain: SheetBlock[];
  /** The index of each of those blocks in its parent's `blocks` — where its evaluation report is. */
  at: number[];
  /** The placements: the sizing sheet's own `nodes`, else the composing block's (see deviceWires). */
  placements?: DeviceNodes[];
  /** Whether a `nodes` entry is written for the device, well formed or not: one that is not well
   *  formed is that entry's own finding, not a device that names no wires. */
  written: boolean;
  /** The block path of the sheet the placements are written in: the sizing sheet's own for its own
   *  `nodes`, the composing sheet's for a block's. For a device that names none, the sheet whose
   *  walk asks after it: its own where it is the top or joins its parent's walk, else its parent. */
  placedIn: string;
}

/** Every sized device of `doc`'s tree in preorder (see TreeDevice) — the one enumeration of "a
 *  device's wires are its own `nodes`, otherwise its block's", read by the refusal of an unwired
 *  tree, by the walk, and by validation's held-gate rule. A document that declares
 *  `nodes: "none"` is not a circuit: nothing below it is listed, nor its own device unless the
 *  block composing it wires it. */
function treeDevices(doc: SheetDoc): TreeDevice[] {
  const out: TreeDevice[] = [];
  const visit = (d: SheetDoc, chain: SheetBlock[], at: number[], parent?: SheetDoc): void => {
    const none = formatOf(d) === 2 && d.nodes === 'none';
    const path = chain.map((b) => b.name).join(PATH_SEP);
    const block = chain[chain.length - 1];
    const blockRaw = parent && block ? blockWires(parent, block) : undefined;
    const byBlock = blockRaw !== undefined ? placementsOf(blockRaw) : undefined;
    if (d.givens && !(none && !byBlock)) {
      const own = formatOf(d) === 2 ? placementsOf(d.nodes) : undefined;
      const written = (formatOf(d) === 2 && d.nodes !== undefined) || blockRaw !== undefined;
      const ownWalk = !parent || flattened(d);
      out.push({
        name: path || 'givens',
        givens: d.givens,
        chain,
        at,
        written,
        ...((own ?? byBlock) ? { placements: own ?? byBlock } : {}),
        placedIn:
          own || (!byBlock && ownWalk)
            ? path
            : chain
                .slice(0, -1)
                .map((b) => b.name)
                .join(PATH_SEP),
      });
    }
    if (none || chain.length >= MAX_BLOCK_DEPTH) return;
    (Array.isArray(d.blocks) ? d.blocks : []).forEach((b, i) => {
      if (b?.doc) visit(b.doc, [...chain, b], [...at, i], d);
    });
  };
  visit(doc, [], []);
  return out;
}

/** Every sized device in `doc`'s tree that names no wires, by block path (`givens` for the sheet's
 *  own; see treeDevices). */
export const unwiredDevices = (doc: SheetDoc): string[] =>
  treeDevices(doc)
    .filter((d) => !d.placements && !d.written)
    .map((d) => d.name);

/**
 * The refusal of a sheet that names no wiring, raised at the top of a tree. A sheet either names
 * the wires every sized device sits on, or declares `nodes: "none"` when it is not a circuit; there
 * is no third state in which wiring is simply not checked, and the rule has no off switch.
 */
export function wiringRefusal(doc: SheetDoc): QAWarning[] {
  const unwired = unwiredDevices(doc);
  if (!unwired.length) return [];
  return [
    {
      rule: 'sheet-nodes',
      severity: 'error',
      message:
        `this sheet names no wiring for ${unwired.map(deviceName).join(', ')} — every sized device ` +
        `names the nodes it sits on, or the sheet declares nodes: "none" when it is not a ` +
        `circuit; ${MIGRATION_HINT}` +
        (formatOf(doc) === 'earlier' ? `; wiring needs "formatVersion": ${FORMAT_VERSION}` : ''),
      location: 'nodes',
      about: { kind: 'netlist', problem: 'unwired', devices: unwired },
    },
  ];
}

/** The ports a child declares, as written (strings only). */
const declaredPorts = (child: SheetDoc): string[] =>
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
export function composedWiringProblems(doc: SheetDoc): QAWarning[] {
  const format = formatOf(doc);
  if (format === 'unknown') return [];
  const none = format === 2 && doc.nodes === 'none';
  const own = statesWiring(doc);
  if (own && !none) return [];
  const out: QAWarning[] = [];
  for (const b of Array.isArray(doc.blocks) ? doc.blocks : []) {
    if (!b?.doc || !statesWiring(b.doc)) continue;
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

// ---------------------------------------------------------------------------------------------
// The devices a walk reads
// ---------------------------------------------------------------------------------------------

/** The value of an expression in a scope, or undefined where it is not a string, does not
 *  evaluate, or is not finite. */
function valueIn(src: unknown, scope: Scope): number | undefined {
  if (typeof src !== 'string') return undefined;
  try {
    const v = compileExpr(src).eval(scope);
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** The directions of a table's axes, read once per table (they depend on nothing else). */
/** Each table's axis directions by axis name, worked out once per table (see axisDirection). */
const AXIS_DIRECTION = new WeakMap<DeviceTable, Map<string, 1 | -1 | undefined>>();

/** The direction of a table's axis `name`: +1 where it holds no negative value, -1 where it holds
 *  no positive one (a signed p export), undefined where it holds both or is absent. The one rule
 *  the wiring walk reads the vgs axis by (DevicePoint.axis) and the region check the vds axis. */
export function axisDirection(table: DeviceTable, name: string): 1 | -1 | undefined {
  let byAxis = AXIS_DIRECTION.get(table);
  if (!byAxis) AXIS_DIRECTION.set(table, (byAxis = new Map()));
  if (byAxis.has(name)) return byAxis.get(name);
  const values = table.grid.axes.find((a) => a.name === name)?.values;
  let dir: 1 | -1 | undefined;
  if (values?.length) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of values) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    dir = lo >= 0 ? 1 : hi <= 0 ? -1 : undefined;
  }
  byAxis.set(name, dir);
  return dir;
}

const AXIS_CACHE = new WeakMap<DeviceTable, { axis?: 1 | -1; bodyAxis: 1 | -1 }>();

/** The direction of a table's vgs axis (axisDirection; see DevicePoint.axis), and of its vsb axis
 *  (-1 where it holds a negative value, +1 otherwise — a magnitude, or no vsb axis at all; see
 *  DevicePoint.bodyAxis). */
function axesOf(table: DeviceTable | undefined): { axis?: 1 | -1; bodyAxis: 1 | -1 } {
  if (!table) return { bodyAxis: 1 };
  const cached = AXIS_CACHE.get(table);
  if (cached) return cached;
  const axis = axisDirection(table, 'vgs');
  const vsb = table.grid.axes.find((a) => a.name === 'vsb')?.values;
  let bodyAxis: 1 | -1 = 1;
  if (vsb) for (const v of vsb) if (v < 0) bodyAxis = -1;
  const out = { ...(axis !== undefined ? { axis } : {}), bodyAxis };
  AXIS_CACHE.set(table, out);
  return out;
}

/**
 * One sized device as the wiring walk reads it (see DevicePoint), from its sheet's finished
 * evaluation: the sized gate-source voltage, the drain and body voltages the givens state —
 * evaluated against the finished scope — and its current and sensitivities. Undefined when the
 * device did not size or a stated voltage does not evaluate. A diode connection's drain voltage is
 * its gate-source voltage.
 */
function devicePoint(
  doc: SheetDoc,
  res: SheetResult,
  table: DeviceTable | undefined,
): DevicePoint | undefined {
  const s = res.sizing;
  const g = doc.givens;
  if (!g || !s?.ok || !Number.isFinite(s.vgs) || !Number.isFinite(s.id)) return undefined;
  const scope = scalarScope(res.values);
  const vds = g.diode === true ? s.vgs : valueIn(g.vds, scope);
  const vsb = g.vsb === undefined ? 0 : valueIn(g.vsb, scope);
  if (vds === undefined || vsb === undefined) return undefined;
  const sensitivities: Partial<Record<'gm' | 'gds' | 'gmb', number>> = {};
  for (const q of ['gm', 'gds', 'gmb'] as const)
    if (Number.isFinite(res.values[q])) sensitivities[q] = res.values[q];
  return {
    vgs: s.vgs,
    vds,
    vsb,
    id: Math.abs(s.id),
    ...sensitivities,
    ...axesOf(table),
    polarity: doc.polarity === 'p' ? 'p' : 'n',
    ...(doc.polarity !== 'p' && doc.polarity !== 'n' ? { polarityAssumed: true as const } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// The DC walk
// ---------------------------------------------------------------------------------------------

/** The canonical order of relation kinds: the synthetic ground relation first. */
export const RELATION_KINDS = { ground: 0, placement: 1, element: 2, anchor: 3 } as const;

/**
 * One relation of the walk: V(a) - V(b) = value, its two wires in sorted order (the value's sign
 * normalized to that orientation; a == b for a relation from a wire to itself). Its key — the wire
 * pair, the kind, the instance path of the sheet that declares it, then the tie (a placement's
 * device, index and terminal pair; an element's name; an anchor's wire as authored) — is total, so
 * nothing anywhere falls back to the order relations were written in.
 */
export interface WalkRelation {
  a: string;
  b: string;
  value: number;
  kind: number;
  inst: string;
  tie: string;
  label: string;
  /** The value as a linear form over params and device quantities (see linearForm). */
  sym: Poly;
  /** For a placement relation: whose, which pair, and the sensitivity that converts a voltage
   *  error on it to a fractional current error (gm/ID, gds/ID or gmb/ID). */
  terminal?: { device: string; pair: 'gs' | 'ds' | 'bs'; sensitivity?: number };
}

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
const relCmp = (x: WalkRelation, y: WalkRelation): number =>
  cmp(x.a, y.a) || cmp(x.b, y.b) || x.kind - y.kind || cmp(x.inst, y.inst) || cmp(x.tie, y.tie);

/** A relation V(from) - V(to) = value, oriented to its sorted wire pair. */
export function relation(
  from: string,
  to: string,
  value: number,
  sym: Poly,
  rest: Omit<WalkRelation, 'a' | 'b' | 'value' | 'sym'>,
): WalkRelation {
  if (cmp(from, to) <= 0) return { a: from, b: to, value, sym, ...rest };
  return { a: to, b: from, value: -value, sym: scale(sym, -1), ...rest };
}

/** One biconnected block of the relation graph, with its canonical spanning tree. */
export interface WalkBlock {
  wires: string[];
  relations: WalkRelation[];
  /** Local potentials, for residuals inside this block only. */
  phi: Map<string, number>;
  /** Each tree wire's parent and the relation to it. */
  parent: Map<string, { wire: string; rel: WalkRelation }>;
  chords: { rel: WalkRelation; residual: number; row: Poly; cycle: WalkRelation[] }[];
  consistent: boolean;
  closureError: number;
}

/** What the walk found: its blocks, the level of every wire a seed reaches through blocks that
 *  close, the wires reached only through a block that does not, and the groups no seed reaches. */
export interface WalkResult {
  blocks: WalkBlock[];
  levels: Map<string, { level: number; seed: boolean; via: string[] }>;
  tainted: string[];
  floating: string[][];
}

/** A linear form with every coefficient below this size dropped: what is left of a cancellation
 *  that rounding did not quite finish. */
const SYM_ZERO = 1e-12;

/** The weighted sum of linear forms, less what rounding left of a cancellation. */
function combine(terms: [Poly, number][]): Poly {
  let out: Poly = new Map();
  for (const [p, k] of terms) out = add(out, p, k);
  for (const [m, c] of out) if (Math.abs(c) < SYM_ZERO) out.delete(m);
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

/** The relation graph the walk reads: relations in key order, wires sorted, and each wire's
 *  relations to other wires in key order. */
interface WalkGraph {
  rels: WalkRelation[];
  wires: string[];
  adj: Map<string, number[]>;
  other: (i: number, w: string) => string;
}

/** The biconnected blocks of the graph (Tarjan), each as its relation indices in key order, in
 *  order of each block's first relation. Parallel relations are distinct edges, so a pair of wires
 *  joined twice is one block with a chord; a relation from a wire to itself is a block of its own:
 *  one chord, no tree. */
function biconnectedBlocks(g: WalkGraph): number[][] {
  const disc = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: number[] = [];
  const edgeBlocks: number[][] = [];
  let time = 0;
  const dfs = (u: string, via: number): void => {
    disc.set(u, ++time);
    low.set(u, time);
    for (const i of g.adj.get(u) ?? []) {
      if (i === via) continue;
      const v = g.other(i, u);
      if (!disc.has(v)) {
        stack.push(i);
        dfs(v, i);
        low.set(u, Math.min(low.get(u) as number, low.get(v) as number));
        if ((low.get(v) as number) >= (disc.get(u) as number)) {
          const block: number[] = [];
          let e: number;
          do {
            e = stack.pop() as number;
            block.push(e);
          } while (e !== i);
          edgeBlocks.push(block);
        }
      } else if ((disc.get(v) as number) < (disc.get(u) as number)) {
        stack.push(i);
        low.set(u, Math.min(low.get(u) as number, disc.get(v) as number));
      }
    }
  };
  for (const w of g.wires) if (!disc.has(w)) dfs(w, -1);
  g.rels.forEach((r, i) => {
    if (r.a === r.b) edgeBlocks.push([i]);
  });
  for (const b of edgeBlocks) b.sort((x, y) => x - y);
  return edgeBlocks.sort((x, y) => x[0] - y[0]);
}

/** Breadth-first from `start` over wires and blocks: each block a wire belongs to is offered to
 *  `enter` (with the wire it is reached through), and the wires of every block it accepts are
 *  queued once. */
function bfsBlocks(
  start: string,
  wireBlocks: ReadonlyMap<string, number[]>,
  blockWires: readonly string[][],
  enter: (k: number, from: string) => boolean,
): void {
  const queued = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const u = queue.shift() as string;
    for (const k of wireBlocks.get(u) ?? []) {
      if (!enter(k, u)) continue;
      for (const w of blockWires[k])
        if (!queued.has(w)) {
          queued.add(w);
          queue.push(w);
        }
    }
  }
}

/** The relations of a spanning tree on the path between two of its wires, from `from` up to their
 *  common ancestor and down to `to`. */
function treePathRels(
  parent: ReadonlyMap<string, { wire: string; rel: WalkRelation }>,
  from: string,
  to: string,
): WalkRelation[] {
  const up = (w: string): string[] => {
    const out = [w];
    for (let x = w; parent.has(x); x = (parent.get(x) as { wire: string }).wire)
      out.push((parent.get(x) as { wire: string }).wire);
    return out;
  };
  const a = up(from);
  const b = up(to);
  const common = a.find((w) => b.includes(w)) as string;
  const relOf = (w: string): WalkRelation => (parent.get(w) as { rel: WalkRelation }).rel;
  return [
    ...a.slice(0, a.indexOf(common)).map(relOf),
    ...b.slice(0, b.indexOf(common)).map(relOf).reverse(),
  ];
}

/** One block's spanning tree, grown breadth-first from `root` taking relations in key order, with
 *  every chord's residual and fundamental cycle; it closes when every residual is within `tol`. */
function spanBlock(
  g: WalkGraph,
  edges: number[],
  wires: string[],
  root: string,
  tol: number,
): WalkBlock {
  const phi = new Map<string, number>([[root, 0]]);
  const phiSym = new Map<string, Poly>([[root, new Map()]]);
  const parent = new Map<string, { wire: string; rel: WalkRelation }>();
  const tree = new Set<number>();
  const inBlock = new Set(edges);
  const queue = [root];
  while (queue.length) {
    const u = queue.shift() as string;
    for (const i of g.adj.get(u) ?? []) {
      if (!inBlock.has(i) || tree.has(i)) continue;
      const v = g.other(i, u);
      if (phi.has(v)) continue;
      const r = g.rels[i];
      // V(a) - V(b) = value: stepping from a to b subtracts it, from b to a adds it.
      const k = u === r.a ? -1 : 1;
      phi.set(v, (phi.get(u) as number) + k * r.value);
      phiSym.set(
        v,
        combine([
          [phiSym.get(u) as Poly, 1],
          [r.sym, k],
        ]),
      );
      parent.set(v, { wire: u, rel: r });
      tree.add(i);
      queue.push(v);
    }
  }
  const chords = edges
    .filter((i) => !tree.has(i))
    .map((i) => {
      const rel = g.rels[i];
      const residual = (phi.get(rel.a) ?? 0) - (phi.get(rel.b) ?? 0) - rel.value;
      const row = combine([
        [phiSym.get(rel.a) ?? new Map(), 1],
        [phiSym.get(rel.b) ?? new Map(), -1],
        [rel.sym, -1],
      ]);
      // The fundamental cycle: the chord and the tree path between its ends.
      return {
        rel,
        residual,
        row,
        cycle: [...treePathRels(parent, rel.a, rel.b), rel].sort(relCmp),
      };
    });
  const closureError = Math.max(0, ...chords.map((c) => Math.abs(c.residual)));
  return {
    wires,
    relations: edges.map((i) => g.rels[i]),
    phi,
    parent,
    chords,
    consistent: closureError <= tol,
    closureError,
  };
}

/**
 * The walk over a set of relations and seeds (gnd and each imposed wire, at the level it is held
 * at). Pure, and independent of the order the relations arrive in.
 *
 * The relation graph (wires plus the virtual reference) is decomposed into biconnected blocks —
 * unique, so membership depends on nothing but the graph. In each block a spanning tree is grown
 * breadth-first, taking relations in key order, from the block's canonically first seed; a block
 * with no seed grows from the wire through which it attaches toward a seed, and a block in a
 * component with no seed from its first wire. Every relation not in the tree is a chord, and its
 * residual r = V(a) - V(b) - value, read off the tree's local potentials, is that loop's misfit. A
 * block is consistent when every chord is within `tol` (Settings.closureTol); its closure error is
 * its largest |r|.
 *
 * Levels are then reported, never fitted: a seed at its authored level, whatever its block's tree
 * says; every other wire by walking the trees from the canonically first seed that reaches it
 * through consistent blocks, entering each block at the reported level of the wire it shares with
 * the last. A wire a seed reaches only through a block that does not close is tainted and gets no
 * value; a component with no seed is one floating degree of freedom.
 */
export function dcWalk(
  input: readonly WalkRelation[],
  seeds: ReadonlyMap<string, number>,
  tol: number = NODE_TOL,
): WalkResult {
  const rels = [...input].sort(relCmp);
  const wires = [...new Set([...rels.flatMap((r) => [r.a, r.b]), ...seeds.keys()])].sort(cmp);
  const seedOrder = [...seeds.keys()].sort(cmp);
  // Adjacency over the relations that join two different wires, in key order.
  const adj = new Map<string, number[]>(wires.map((w) => [w, []]));
  rels.forEach((r, i) => {
    if (r.a === r.b) return;
    adj.get(r.a)?.push(i);
    adj.get(r.b)?.push(i);
  });
  const g: WalkGraph = {
    rels,
    wires,
    adj,
    other: (i, w) => (rels[i].a === w ? rels[i].b : rels[i].a),
  };
  const edgeBlocks = biconnectedBlocks(g);

  // Components, for seeds and floating groups.
  const comps = unionFind();
  for (const r of rels) comps.union(r.a, r.b);
  const find = comps.find;

  const blockWires = edgeBlocks.map((b) =>
    [...new Set(b.flatMap((i) => [rels[i].a, rels[i].b]))].sort(cmp),
  );
  const wireBlocks = new Map<string, number[]>(wires.map((w) => [w, []]));
  edgeBlocks.forEach((b, k) => {
    if (rels[b[0]].a === rels[b[0]].b) return; // a self-relation joins nothing
    for (const w of blockWires[k]) wireBlocks.get(w)?.push(k);
  });

  // The wire each seedless block is entered through, walking the block-cut tree from each
  // component's canonically first seed.
  const entry = new Map<number, string>();
  const reachedFirst = new Set<string>();
  for (const s of seedOrder) {
    if (reachedFirst.has(find(s))) continue;
    reachedFirst.add(find(s));
    const seen = new Set<number>();
    bfsBlocks(s, wireBlocks, blockWires, (k, u) => {
      if (seen.has(k)) return false;
      seen.add(k);
      entry.set(k, u);
      return true;
    });
  }

  const blocks = edgeBlocks.map((b, k) => {
    const ws = blockWires[k];
    return spanBlock(g, b, ws, ws.find((w) => seeds.has(w)) ?? entry.get(k) ?? ws[0], tol);
  });

  // Reported levels.
  const levels = new Map<string, { level: number; seed: boolean; via: string[] }>();
  for (const s of seedOrder) levels.set(s, { level: seeds.get(s) as number, seed: true, via: [] });
  const entered = new Set<number>();
  for (const s of seedOrder)
    bfsBlocks(s, wireBlocks, blockWires, (k, u) => {
      const blk = blocks[k];
      if (entered.has(k) || !blk.consistent) return false;
      entered.add(k);
      const at = levels.get(u) as { level: number; via: string[] };
      for (const w of blk.wires)
        if (!levels.has(w))
          levels.set(w, {
            level: at.level + (blk.phi.get(w) as number) - (blk.phi.get(u) as number),
            seed: false,
            via: [...at.via, ...treePathRels(blk.parent, u, w).map((r) => r.label)],
          });
      return true;
    });

  const seededComps = new Set(seedOrder.map(find));
  const visible = wires.filter((w) => w !== REF);
  const tainted = visible.filter((w) => seededComps.has(find(w)) && !levels.has(w));
  const groups = new Map<string, string[]>();
  for (const w of visible)
    if (!seededComps.has(find(w))) groups.set(find(w), [...(groups.get(find(w)) ?? []), w]);
  levels.delete(REF);
  return { blocks, levels, tainted, floating: [...groups.values()] };
}

/** The constraints a walk's loops state beyond the sizing, counted by rank (see NodesReport.dof).
 *  A row that reduces to zero is a symbolic identity and is dropped; a row that merely holds at
 *  this point is kept and reported as satisfied (within `tol`, Settings.closureTol). An undecided
 *  term is named by `display` where it has a name for a reader, by its canonical spelling
 *  otherwise. */
export function dofOf(
  walk: WalkResult,
  display: (atom: string) => string | undefined = () => undefined,
  tol: number = NODE_TOL,
): NodesReport['dof'] {
  const rows = walk.blocks.flatMap((b) =>
    b.chords.filter((c) => c.row.size > 0).map((c) => ({ ...c, opaque: hasOpaque(c.row) })),
  );
  const ordered = [...rows.filter((r) => !r.opaque), ...rows.filter((r) => r.opaque)];
  const { independent } = rankOf(ordered.map((r) => r.row));
  const kept = independent.map((i) => ordered[i]);
  const undecided = [
    ...new Set(
      kept
        .filter((r) => r.opaque)
        .flatMap((r) => [...r.row.keys()].filter((m) => m.startsWith('~'))),
    ),
  ].map((m) => display(m) ?? m.slice(2, -1));
  return {
    proven: kept.filter((r) => !r.opaque).length,
    bound: kept.length,
    constraints: kept.map((r) => ({
      relations: r.cycle.map((c) => c.label),
      residual: r.residual,
      satisfied: Math.abs(r.residual) <= tol,
      proven: !r.opaque,
    })),
    undecided,
  };
}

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
export const volts = (v: number): string => quantityText(v, 'V', 4);

/** A current as a reader reads one: an SI prefix, `10 µA` rather than `0.00001 A`. */
export function amps(i: number): string {
  return formatQuantity(i, 'A');
}

/** A device the walk reads, at any level of the walk. */
interface WiredDevice {
  /** `givens` for the walk's own device; else the block path, dots between blocks. */
  name: string;
  /** Its placements' wires as the walk names them, through the port maps of the sheets it sits
   *  in. */
  wires: DeviceNodes[];
  givens: SheetGivens;
  point?: DevicePoint;
  why?: string;
  /** The blocks from the walk's sheet down to the sheet that sizes the device: where its own names
   *  resolve. */
  chain: SheetBlock[];
  /** The instance path of the sheet that declares the device's wires. */
  inst: string;
}

/** One sheet of the walk: the walk's own, or one whose wiring joins it (see flattened). */
interface WalkLevel {
  chain: SheetBlock[];
  doc: SheetDoc;
  report?: {
    blocks?: SheetBlockReport[];
    terminals?: DevicePoint;
    wiringValues?: WiringValues;
    sizing?: SheetResult['sizing'];
  };
  /** The instance path, dots between blocks; `''` for the walk's own sheet. */
  inst: string;
  /** A wire of this sheet as the walk names it. */
  rename: (w: string) => string;
}

/**
 * Read an expression anywhere in the walk as a polynomial over canonical atoms — the normalization
 * the rank count needs. `chain` is the path of blocks from the walk's sheet to the sheet the
 * expression is written in. A param of the walk's own sheet is itself (an input there, whatever a
 * parent wires into it); a param a parent overrides is the override, read where the parent writes
 * it; any other param is `block__name` along its path; a device quantity is the device's
 * (`vgs`, `block__vgs`), except a gate, drain or body voltage the device's givens state, which is
 * the stated expression; an equation, and anything else, is an opaque term. Constants fold.
 */
function symbolsOf(
  root: SheetDoc,
  rootValues: Record<string, number>,
  ids?: Map<string, string>,
  literals?: Map<string, string>,
  constantAt?: (name: string, chain: readonly SheetBlock[]) => number | null | undefined,
) {
  const docAt = (chain: readonly SheetBlock[]): SheetDoc =>
    chain.length ? (chain[chain.length - 1].doc as SheetDoc) : root;
  /** A parent's override of `name` at the end of `chain` (see blockOverride). */
  const overrideOf = (chain: readonly SheetBlock[], name: string): string | undefined =>
    chain.length ? blockOverride(chain[chain.length - 1], name) : undefined;
  const visiting = new Set<string>();
  const guarded = (key: string, read: () => Poly): Poly => {
    if (visiting.has(key)) return atomPoly(`cycle(${key})`);
    visiting.add(key);
    try {
      return read();
    } finally {
      visiting.delete(key);
    }
  };
  /** A named constant's value where `chain` ends: the table's, for a scalar the level's table
   *  gives (`T`, `UT`); null where that table is not resolved, so the value is not known; else the
   *  expression scope's. */
  const constantOf = (name: string, chain: readonly SheetBlock[]): number | null => {
    const v = constantAt?.(name, chain);
    return v === undefined ? CONSTANTS[name] : v;
  };
  /** Whether `name`, read where `chain` ends, is a named constant rather than a name of the sheet. */
  const isConstant = (name: string, chain: readonly SheetBlock[]): boolean => {
    const d = docAt(chain);
    return (
      hasConstant(name) &&
      !d.params.some((q) => q.name === name) &&
      !d.equations.some((e) => e.name === name)
    );
  };
  /** One shared symbol per constant value: two values that agree within a relative 1e-12 are one,
   *  so rounding cannot part two spellings of the same constant. */
  const shared: { value: number; symbol: string }[] = [];
  /** The form of a parsed expression. Where numbers are decisions (`literals`), every named
   *  constant is folded to its number. Then the terms made only of named constants and numbers
   *  (`UT`, `10*UT`, `k*T/q*23`, `-UT*(-23)`) are summed and moved to one shared symbol keyed by
   *  their value: no decision of the designer's, the same wherever that value is written, so it
   *  cancels as a param's name does. A constant in a product or a quotient with anything else
   *  (`n*UT`) stays its number, and a term of numbers alone stays a number written here. */
  const fromNode = (node: Node, chain: readonly SheetBlock[]): Poly => {
    let p = normalize(node, (n) => resolve(n, chain));
    if (!literals) return p;
    let total = 0;
    for (const t of constantTerms(node, (n) => isConstant(n, chain))) {
      const v = constantValue(normalize(t.node, (n) => resolve(n, chain)));
      if (v === undefined) return p;
      total += t.sign * v;
    }
    if (total === 0 || !Number.isFinite(total)) return p;
    let symbol = shared.find(
      (c) => Math.abs(c.value - total) <= 1e-12 * Math.max(Math.abs(c.value), Math.abs(total)),
    )?.symbol;
    if (symbol === undefined) {
      symbol = `${CONSTANT_SYMBOL}${shared.length}`;
      shared.push({ value: total, symbol });
    }
    literals.set(`constant ${symbol}`, symbol);
    p = add(
      p,
      new Map([
        ['', -total],
        [symbol, total],
      ]),
    );
    const left = p.get('');
    if (left !== undefined && Math.abs(left) <= 1e-12 * Math.abs(total)) p.delete('');
    return p;
  };
  /** `p` with its constant term read as a decision of its own, written at `place` (see
   *  statedTwice): one atom per place, so numbers written at two places never cancel. Only where
   *  the reader asked for it (`literals`); else `p` itself. */
  const keyed = (p: Poly, place: string | undefined): Poly => {
    const c = p.get('');
    if (!literals || place === undefined || c === undefined) return p;
    let atom = literals.get(place);
    if (atom === undefined) literals.set(place, (atom = `lit__${literals.size}`));
    const out = new Map(p);
    out.delete('');
    out.set(atom, c);
    return out;
  };
  const srcIn = (src: string, chain: readonly SheetBlock[], place?: string): Poly => {
    const node = parseExpr(src);
    return keyed(node ? fromNode(node, chain) : normalizeSrc(src, (n) => resolve(n, chain)), place);
  };
  const resolve = (name: string, chain: readonly SheetBlock[]): Poly | undefined => {
    const d = docAt(chain);
    const pre = providePrefix(chain);
    const atom = (spelt: string, id: string): Poly => {
      ids?.set(spelt, `${id}${levelPath(chain)}${name}`);
      return atomPoly(spelt);
    };
    if (d.params.some((q) => q.name === name)) {
      const over = overrideOf(chain, name);
      return over !== undefined
        ? guarded(`${pre}${name}`, () =>
            srcIn(over, chain.slice(0, -1), overridePlace(chain, name)),
          )
        : atom(`${pre}${name}`, 'p:');
    }
    if (d.equations.some((e) => e.name === name)) return atom(`eq(${pre}${name})`, 'e:');
    const split = splitProvide(name);
    if (split) {
      const kid = (Array.isArray(d.blocks) ? d.blocks : []).find((b) => b.name === split[0]);
      if (kid?.doc && (kid.doc.provides ?? []).includes(split[1]))
        return resolve(split[1], [...chain, kid]);
      return atomPoly(`sub(${pre}${name})`);
    }
    // A table scalar that is a physical constant (`UT`, `T`) is the table's value of it, set by the
    // table and no decision of the designer's: its number, as a constant's is (see fromNode).
    if (literals && hasConstant(name)) {
      const v = constantOf(name, chain);
      // A table scalar of a table that is not resolved is not known: a term that reads it is not
      // one the count can read.
      return v === null ? atomPoly(`unknown(${pre}${name})`) : constPoly(v);
    }
    if (d.givens && DEVICE_NAMES.has(name)) {
      const given = (d.givens as unknown as Record<string, unknown>)[name];
      if ((AXIS_GIVENS as readonly string[]).includes(name) && typeof given === 'string')
        return guarded(`${pre}#${name}`, () => srcIn(given, chain, givenPlace(chain, name)));
      return atom(`${pre}${name}`, 'd:');
    }
    // Not a name of this sheet: an expression constant, or an unresolved term (see Resolver).
    return hasConstant(name) ? undefined : atomPoly(`unresolved(${pre}${name})`);
  };
  /** A param's value where `chain` ends: through each override up to the walk's sheet, whose
   *  evaluated values are known; a param nothing overrides below it is its own value. */
  const valueAt = (name: string, chain: readonly SheetBlock[]): number | undefined => {
    const p = docAt(chain).params.find((q) => q.name === name);
    if (!p) return undefined;
    const over = overrideOf(chain, name);
    if (over !== undefined) {
      const up = chain.slice(0, -1);
      return valueIn(over, {
        resolve: (n) => (up.length ? valueAt(n, up) : rootValues[n]),
      });
    }
    return chain.length ? p.value : (rootValues[name] ?? p.value);
  };
  return { srcIn, resolve, valueAt, docAt, overrideOf, keyed, fromNode };
}

/** Where a parent's override of `name` is written: the block entry at the end of `chain`. */
const overridePlace = (chain: readonly SheetBlock[], name: string): string =>
  `set ${levelPath(chain)}${name}`;

/** Where a device's given `key` is written: the givens of the sheet at the end of `chain`. */
const givenPlace = (chain: readonly SheetBlock[], key: string): string =>
  `given ${levelPath(chain)}${key}`;

/**
 * The additive terms of an expression made only of named constants and numbers, with at least one
 * constant (`UT`, `10*UT`, `k*T/q*23`, `-UT*(-23)`), each with the sign the sum gives it.
 */
function constantTerms(
  node: Node,
  isConstant: (name: string) => boolean,
): { node: Node; sign: number }[] {
  const out: { node: Node; sign: number }[] = [];
  /** Whether a term reads only numbers and constants, and how many constants. */
  const only = (n: Node): number | undefined => {
    if (n.type === 'Literal') return typeof n.value === 'number' ? 0 : undefined;
    if (n.type === 'Identifier') return isConstant(n.name) ? 1 : undefined;
    if (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+'))
      return only(n.argument);
    if (n.type === 'BinaryExpression' && ['*', '/', '^'].includes(n.operator)) {
      const a = only(n.left);
      const b = only(n.right);
      return a === undefined || b === undefined ? undefined : a + b;
    }
    return undefined;
  };
  const term = (n: Node, sign: number): void => {
    if (n.type === 'BinaryExpression' && (n.operator === '+' || n.operator === '-')) {
      term(n.left, sign);
      term(n.right, n.operator === '-' ? -sign : sign);
      return;
    }
    if (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+')) {
      term(n.argument, n.operator === '-' ? -sign : sign);
      return;
    }
    if ((only(n) ?? 0) > 0) out.push({ node: n, sign });
  };
  term(node, 1);
  return out;
}

/** Whether `name` is a physical constant of the expression scope. */
const hasConstant = (name: string): boolean =>
  Object.prototype.hasOwnProperty.call(CONSTANTS, name);

/** The prefix of the shared symbol a named constant is read as where numbers are decisions. */
const CONSTANT_SYMBOL = 'const__';

/** A block chain as the structural analysis names its level: `''` at the top, `in.` below. */
const levelPath = (chain: readonly SheetBlock[]): string =>
  chain.map((b) => `${b.name}${PATH_SEP}`).join('');

/**
 * Every declared axis-sign selector the bias axes of the device sized at the end of `chain` read —
 * anywhere in them, and through each parent's override up to `root` — with the chain of the sheet
 * that declares it. The one statement of which selectors a device reads: validation asks whether
 * each declared one is read, the evaluation whether a device reads its parent's, and the walk what
 * value each takes.
 */
function selectorReads(
  root: SheetDoc,
  chain: readonly SheetBlock[],
  givens: SheetGivens | undefined,
): { name: string; chain: readonly SheetBlock[] }[] {
  const docAt = (c: readonly SheetBlock[]): SheetDoc =>
    c.length ? (c[c.length - 1].doc as SheetDoc) : root;
  const reads = (
    src: unknown,
    c: readonly SheetBlock[],
  ): { name: string; chain: readonly SheetBlock[] }[] =>
    namesOf(src).flatMap((n) => {
      const d = docAt(c);
      const p = (Array.isArray(d.params) ? d.params : []).find((q) => q.name === n);
      if (!p) return [];
      if (isSelector(d, p)) return [{ name: n, chain: c }];
      const over = c.length ? blockOverride(c[c.length - 1], n) : undefined;
      return over !== undefined ? reads(over, c.slice(0, -1)) : [];
    });
  return givens ? AXIS_GIVENS.flatMap((k) => reads(givens[k], chain)) : [];
}

/**
 * Every declared axis-sign selector a device's bias axes read, with the value it takes there:
 * each must be the axis direction of the table the device is sized on. One error per selector and
 * device.
 */
function selectorProblems(
  devices: readonly {
    name: string;
    givens: SheetGivens;
    point?: Pick<DevicePoint, 'axis'>;
    chain: SheetBlock[];
  }[],
  root: SheetDoc,
  sym: ReturnType<typeof symbolsOf>,
): QAWarning[] {
  const out: QAWarning[] = [];
  for (const dev of devices) {
    const pt = dev.point;
    if (!pt) continue;
    const seen = new Set<string>();
    // A table that records its direction sets the selector itself (selectorSources), and tables
    // that disagree are a conflict raised where the value is set: the check holds a selector only
    // to a table that records none, where the typed value is what the engine reads.
    if (pt.axis !== undefined) continue;
    for (const r of selectorReads(root, dev.chain, dev.givens)) {
      const v = sym.valueAt(r.name, r.chain);
      if (v === pt.axis || seen.has(r.name)) continue;
      seen.add(r.name);
      out.push({
        rule: 'sheet-nodes',
        severity: 'error',
        message:
          `param "${r.name}" is an axis-sign selector, so its value is the axis direction of the ` +
          `table every device using it is sized on (+1 N-style, -1 a signed p export) — it is ${v}, ` +
          `and ${deviceName(dev.name)} is sized on a table whose vgs axis runs ` +
          `${pt.axis === 1 ? 'positive (+1)' : pt.axis === -1 ? 'negative (-1)' : 'both ways'}`,
        location: 'nodes',
        // A value that is not +1 or -1 is also the selector's own entry that is not well formed:
        // that finding, from validation, takes the place of this one on the selector's item.
        about: { kind: 'netlist', problem: 'selector', devices: [dev.name], param: r.name },
      });
    }
  }
  return out;
}

/**
 * The axis-sign selectors `doc` declares, each with where its value comes from: the vgs axis
 * direction of the tables of the devices that read it (its own device on `table`, a block's on the
 * table its binding resolves to, else its parent's), as the engine reads a table scalar such as
 * T or w. A selector no device reads keeps its typed value. Empty on a document in the earlier
 * format, which declares no selectors.
 */
export function selectorSources(
  doc: SheetDoc,
  table: DeviceTable | undefined,
  resolve: ((id: string) => DeviceTable | undefined) | undefined,
  depth = 0,
): SelectorSource[] {
  const declared = doc.params.filter((p) => isSelector(doc, p));
  if (!declared.length) return [];
  const reading = new Map<string, SelectorDevice[]>(declared.map((p) => [p.name, []]));
  const visit = (d: SheetDoc, chain: SheetBlock[], t: DeviceTable | undefined): void => {
    if (d.givens && t) {
      const device = chain.map((b) => b.name).join(PATH_SEP) || 'givens';
      for (const r of selectorReads(doc, chain, d.givens)) {
        const list = r.chain.length === 0 ? reading.get(r.name) : undefined;
        if (list && !list.some((x) => x.device === device))
          list.push({ device, table: t.id.device, sign: axisDirection(t, 'vgs') });
      }
    }
    // Only the blocks the evaluation sizes (evalBlocks): one named once, whose sheet it reads,
    // within the nesting limit, and whose binding resolves.
    if (depth + chain.length >= MAX_BLOCK_DEPTH) return;
    const seen = new Set<string>();
    for (const b of Array.isArray(d.blocks) ? d.blocks : []) {
      if (!b?.doc || !b.name?.trim() || seen.has(b.name) || formatOf(b.doc) === 'unknown') continue;
      seen.add(b.name);
      const bt = b.device !== undefined ? resolve?.(b.device) : t;
      if (bt) visit(b.doc, [...chain, b], bt);
    }
  };
  visit(doc, [], table);
  return declared.map((p): SelectorSource => {
    const devices = reading.get(p.name) ?? [];
    const signs = new Set(devices.flatMap((x) => (x.sign === undefined ? [] : [x.sign])));
    if (signs.size > 1) return { name: p.name, from: 'conflict', declared: p.value, devices };
    const [sign] = signs;
    return sign === undefined
      ? { name: p.name, from: 'declared', value: p.value, devices }
      : { name: p.name, from: 'table', value: sign, declared: p.value, devices };
  });
}

/** The levels of one walk: its own sheet and, recursively, every sheet whose wiring joins it.
 *  `res` gives each sheet's evaluation report; without it the levels say only how the walk names
 *  each sheet's wires. */
function walkLevels(doc: SheetDoc, res?: WalkLevel['report']): WalkLevel[] {
  const out: WalkLevel[] = [];
  const enroll = (lv: WalkLevel, depth: number): void => {
    out.push(lv);
    if (depth >= MAX_BLOCK_DEPTH) return;
    (Array.isArray(lv.doc.blocks) ? lv.doc.blocks : []).forEach((b, i) => {
      if (!b?.doc || !flattened(b.doc)) return;
      const chain = [...lv.chain, b];
      const prefix = providePrefix(chain);
      const declared: unknown = b.doc.ports;
      const ports = new Set(Array.isArray(declared) ? declared : []);
      const map = isObject(b.ports) ? b.ports : {};
      const rename = (w: string): string => {
        if (w === GROUND) return GROUND;
        const to = ports.has(w) ? map[w] : undefined;
        return typeof to === 'string' ? lv.rename(to) : `${prefix}${w}`;
      };
      enroll(
        {
          chain,
          doc: b.doc,
          report: lv.report?.blocks?.[i],
          inst: childPath(lv.inst, b.name),
          rename,
        },
        depth + 1,
      );
    });
  };
  enroll({ chain: [], doc, report: res, inst: '', rename: (w) => w }, 0);
  return out;
}

/** The evaluation report at an index path below a result. */
const reportAt = (res: WalkLevel['report'], at: readonly number[]): WalkLevel['report'] =>
  at.reduce<WalkLevel['report']>((r, i) => r?.blocks?.[i], res);

/** Why a device's relations could not be formed. */
const whyUnread = (givens: SheetGivens, sized: boolean | undefined): string => {
  if (sized === false) return 'the device is not sized';
  if (givens.vds === undefined && givens.diode !== true) return 'the sheet gives it no vds';
  const read = [
    ...(givens.diode === true ? [] : ['vds']),
    ...(givens.vsb === undefined ? [] : ['vsb']),
  ];
  return `its ${read.join(' or its ')} gives no number`;
};

/**
 * The devices one walk reads — the walk's own sheet's and every sheet whose wiring joins it, each
 * device on the wires it is placed on, renamed into the walk's names — and the devices among them
 * that name no wires, both in name order. Each device's point comes from the evaluation report at
 * its block, the walk's own from `res` itself.
 */
function collectDevices(
  doc: SheetDoc,
  levels: readonly WalkLevel[],
  res?: WalkLevel['report'],
): { devices: WiredDevice[]; unwired: string[] } {
  const renameOf = new Map(levels.map((lv) => [lv.inst, lv.rename]));
  const devices: WiredDevice[] = [];
  const unwired: string[] = [];
  for (const td of treeDevices(doc)) {
    const rename = renameOf.get(td.placedIn);
    // Placed in a sheet this walk does not read: one that states no wiring under a parent that
    // does, which composedWiringProblems or wiringRefusal refuses.
    if (!rename) continue;
    if (!td.placements) {
      unwired.push(td.name);
      continue;
    }
    const report = reportAt(res, td.at);
    const point = report?.terminals;
    devices.push({
      name: td.name,
      wires: td.placements.map((n) => ({
        d: rename(n.d),
        g: rename(n.g),
        s: rename(n.s),
        b: rename(n.b),
      })),
      givens: td.givens,
      point,
      why: point ? undefined : whyUnread(td.givens, report?.sizing?.ok),
      chain: td.chain,
      inst: td.placedIn,
    });
  }
  // Every list below follows the devices, so they are taken in name order, never document order.
  devices.sort((x, y) => cmp(x.name, y.name));
  unwired.sort(cmp);
  return { devices, unwired };
}

/** The gate wires of the device `device` (`givens`, or a block of `doc`) as `doc` names them — a
 *  child that wires itself through its port map — or undefined where its wires are not written in
 *  `doc`'s walk. */
export function deviceGateWires(doc: SheetDoc, device: string): string[] | undefined {
  const { devices } = collectDevices(doc, walkLevels(doc));
  const dev = devices.find((d) => d.name === device);
  return dev ? [...new Set(dev.wires.map((n) => n.g))] : undefined;
}

/** How an opaque term the rank count could not read is named to a reader: the expression it was
 *  read from, where it was written, rather than its canonical spelling. */
class OpaqueNames {
  private readonly display = new Map<string, string>();
  named(p: Poly, src: string, where: string): Poly {
    for (const m of p.keys())
      if (m.startsWith('~') && !this.display.has(m)) this.display.set(m, `${src} (${where})`);
    return p;
  }
  get(atom: string): string | undefined {
    return this.display.get(atom);
  }
}

/** The physical sign of a device's vgs and vds values — a p device on a table in N-style convention
 *  stores magnitudes, so its physical terminal differences are the negatives — or why it cannot be
 *  read. */
function physicalSign(pt: Pick<DevicePoint, 'polarity' | 'axis'>, who: string): 1 | -1 | string {
  if (pt.polarity === 'p') {
    if (pt.axis === undefined)
      return (
        `the wiring check leaves out ${who}, because it is p-channel and its table holds vgs of ` +
        `both signs. Load a table whose vgs runs one way`
      );
    return pt.axis === -1 ? 1 : -1;
  }
  if (pt.axis === -1)
    return (
      `the wiring check leaves out ${who}, because it is n-channel and its table holds no positive ` +
      `vgs. Bind it to an n-channel table`
    );
  return 1;
}

/** A bias axis as the rank count reads it: through a declared axis-sign selector multiplying the
 *  whole expression, replaced by its validated value where it matches the table's axis direction
 *  `axis` (see SheetVar.convention). */
function axisForm(
  sym: ReturnType<typeof symbolsOf>,
  names: OpaqueNames,
  axis: 1 | -1 | undefined,
  src: string | undefined,
  chain: readonly SheetBlock[],
  where: string,
  place: string,
): Poly {
  if (src === undefined) return new Map();
  const node = parseExpr(src);
  if (!node) return names.named(linearForm(sym.srcIn(src, chain, place)), src, where);
  if (node.type === 'Identifier') {
    const over = sym.overrideOf(chain, node.name);
    if (over !== undefined)
      return axisForm(
        sym,
        names,
        axis,
        over,
        chain.slice(0, -1),
        where,
        overridePlace(chain, node.name),
      );
  }
  const owner = sym.docAt(chain);
  const root = selectorRoot(node, (n) =>
    isSelector(
      owner,
      owner.params.find((q) => q.name === n),
    ),
  );
  if (root) {
    const v = sym.valueAt(root.name, chain);
    if ((v === 1 || v === -1) && v === axis) {
      const inner = sym.fromNode(root.inner, chain);
      return names.named(linearForm(sym.keyed(scale(inner, v * root.sign), place)), src, where);
    }
  }
  return names.named(linearForm(sym.srcIn(src, chain, place)), src, where);
}

/** The signs that turn a device's gate, drain and body voltages, as its table states them, into
 *  physical differences above its source — `m` for the gate and drain (physicalSign), `k` for the
 *  body — or why they cannot be read. */
function terminalSigns(
  pt: Pick<DevicePoint, 'polarity' | 'axis' | 'bodyAxis'>,
  who: string,
): { m: 1 | -1; k: 1 | -1 } | string {
  const m = physicalSign(pt, who);
  if (typeof m === 'string') return m;
  // The body's direction, from the table's own vsb axis: a magnitude puts a p device's body
  // above its source and an n device's below it; a signed vsb axis follows the vgs one.
  const k: 1 | -1 = pt.bodyAxis === -1 ? (-m as 1 | -1) : pt.polarity === 'p' ? 1 : -1;
  return { m, k };
}

/** A device's gate, drain and body voltages as linear forms over params and device quantities, as
 *  its givens state them on a table whose vgs axis runs `axis` (see axisForm): a gate voltage the
 *  givens do not state is the device's own `vgs`, and a diode's drain voltage is its gate's. */
function terminalForms(
  dev: Pick<WiredDevice, 'name' | 'givens' | 'chain'>,
  sym: ReturnType<typeof symbolsOf>,
  names: OpaqueNames,
  axis: 1 | -1 | undefined,
): { gs: Poly; ds: Poly; bs: Poly } {
  const at = (key: string): string => `${deviceName(dev.name)} ${key}`;
  const form = (src: string | undefined, key: string): Poly =>
    axisForm(sym, names, axis, src, dev.chain, at(key), givenPlace(dev.chain, key));
  const gs =
    dev.givens.vgs !== undefined
      ? form(dev.givens.vgs, 'vgs')
      : atomPoly(`${providePrefix(dev.chain)}vgs`);
  return {
    gs,
    ds: dev.givens.diode === true ? gs : form(dev.givens.vds, 'vds'),
    bs: form(dev.givens.vsb, 'vsb'),
  };
}

/** A device's three relations per placement — its gate, drain and body voltage above its source —
 *  or, where they cannot be formed, why not. */
function deviceRelations(
  dev: WiredDevice,
  sym: ReturnType<typeof symbolsOf>,
  names: OpaqueNames,
): WalkRelation[] | string {
  const pt = dev.point;
  if (!pt) return `the wiring check leaves out ${deviceWords(dev.name)}, because ${dev.why}`;
  const signs = terminalSigns(pt, deviceWords(dev.name));
  if (typeof signs === 'string') return signs;
  const { m, k } = signs;
  const { gs: vgsForm, ds: vdsForm, bs: vsbForm } = terminalForms(dev, sym, names, pt.axis);
  const sens = (q: number | undefined): number | undefined =>
    q !== undefined && pt.id > 0 ? q / pt.id : undefined;
  return dev.wires.flatMap((n, idx) => {
    const tag = dev.wires.length > 1 ? `[${idx}]` : '';
    const rel = (
      x: string,
      y: string,
      value: number,
      sform: Poly,
      pair: 'gs' | 'ds' | 'bs',
      sensitivity: number | undefined,
    ): WalkRelation =>
      relation(x, y, value, sform, {
        kind: RELATION_KINDS.placement,
        inst: dev.inst,
        tie: `${dev.name}#${String(idx).padStart(4, '0')}:${pair}`,
        label: `${dev.name}${tag}.${pair}`,
        terminal: {
          device: dev.name,
          pair,
          ...(sensitivity !== undefined ? { sensitivity } : {}),
        },
      });
    return [
      rel(n.g, n.s, m * pt.vgs, scale(vgsForm, m), 'gs', sens(pt.gm)),
      rel(n.d, n.s, m * pt.vds, scale(vdsForm, m), 'ds', sens(pt.gds)),
      rel(n.b, n.s, k * pt.vsb, scale(vsbForm, k), 'bs', sens(pt.gmb)),
    ];
  });
}

/** A current-carrying element, read once the walk has given its ends a level. */
interface Carrier {
  kind: 'I' | 'R';
  from: string;
  to: string;
  value?: number;
  name: string;
}

/** What the walk's sheets hold: each imposed level as an anchor to the reference, each voltage
 *  element as a relation, the current-carrying elements for the balance, and the ports. */
interface Anchors {
  anchors: WalkRelation[];
  elementRels: WalkRelation[];
  imposedWires: Set<string>;
  /** Wires a voltage element holds against another. */
  sourced: Set<string>;
  carriers: Carrier[];
  /** Every port, for the floating rule. */
  openPorts: Set<string>;
  /** The walk's own ports, which the balance leaves out. */
  ownPorts: Set<string>;
}

/**
 * The names of the resistors of `doc` that carry no DC current because of how they are wired, such as
 * a nulling resistor in series with a compensation capacitor. One end of each is on a node where
 * every other component is a capacitor. That node is no port, has no imposed voltage, and touches no
 * transistor and no block. Both ends are then at one DC voltage, whatever the value.
 */
export function resistorsWithoutDcCurrent(doc: SheetDoc): Set<string> {
  const out = new Set<string>();
  const elements = (Array.isArray(doc.elements) ? doc.elements : []).filter(
    (e): e is SheetElement => isObject(e) && Array.isArray(e.between) && e.between.length === 2,
  );
  if (!elements.some((e) => e.kind === 'R')) return out;
  const outside = new Set<unknown>([GROUND, ...(Array.isArray(doc.ports) ? doc.ports : [])]);
  for (const w of Object.keys(isObject(doc.levels) ? doc.levels : {})) outside.add(w);
  // A block is connected by its nodes, or by the map of its ports where it wires itself.
  const blocks = Array.isArray(doc.blocks) ? doc.blocks : [];
  for (const joins of [doc.nodes, ...blocks.flatMap((b) => [b?.nodes, b?.ports])])
    for (const at of Array.isArray(joins) ? joins : [joins])
      if (isObject(at)) for (const w of Object.values(at)) outside.add(w);
  for (const e of elements) {
    if (e.kind !== 'R' || e.between[0] === e.between[1]) continue;
    const deadEnd = e.between.some((w) => {
      if (outside.has(w)) return false;
      const others = elements.filter((x) => x !== e && x.between.includes(w));
      return others.length > 0 && others.every((x) => x.kind === 'C');
    });
    if (deadEnd) out.add(e.name);
  }
  return out;
}

/** Imposed levels, voltage sources, and what the current balance needs to know of the elements, each
 *  level and element value read from the evaluation report of the sheet that has it. */
function levelAnchors(
  levels: readonly WalkLevel[],
  sym: ReturnType<typeof symbolsOf>,
  names: OpaqueNames,
  unresolved: string[],
): Anchors {
  const out: Anchors = {
    anchors: [],
    elementRels: [],
    imposedWires: new Set([GROUND]),
    sourced: new Set(),
    carriers: [],
    openPorts: new Set(),
    ownPorts: new Set(),
  };
  for (const lv of levels) {
    const root = lv.inst === '';
    const where = (x: string): string => (root ? x : childPath(lv.inst, x));
    const declared: unknown = lv.doc.ports;
    for (const w of Array.isArray(declared) ? declared : [])
      if (typeof w === 'string') {
        out.openPorts.add(lv.rename(w));
        if (root) out.ownPorts.add(w);
      }
    const held: unknown = lv.doc.levels;
    for (const [w, e] of Object.entries(isObject(held) ? held : {})) {
      if (w === GROUND || !wireOk(w)) continue;
      const wire = lv.rename(w);
      out.imposedWires.add(wire);
      const v = lv.report?.wiringValues?.levels[w];
      if (v === undefined) {
        unresolved.push(
          `the wiring check does not impose the voltage of node ${where(w)}, because the voltage that the sheet gives for it is not a number`,
        );
        continue;
      }
      const form =
        typeof e === 'string'
          ? names.named(
              linearForm(sym.srcIn(e, lv.chain, `level ${lv.inst} ${w}`)),
              e,
              where(`levels.${w}`),
            )
          : new Map();
      out.anchors.push(
        relation(wire, REF, v, form, {
          kind: RELATION_KINDS.anchor,
          inst: lv.inst,
          tie: w,
          label: where(`levels.${w}`),
        }),
      );
    }
    const idle = resistorsWithoutDcCurrent(lv.doc);
    for (const e of Array.isArray(lv.doc.elements) ? lv.doc.elements : []) {
      if (!isObject(e) || !Array.isArray(e.between) || e.between.length !== 2) continue;
      const [a, b] = e.between as unknown[];
      if (!wireOk(a) || !wireOk(b)) continue;
      const from = lv.rename(a);
      const to = lv.rename(b);
      const value =
        typeof e.value === 'number' ? e.value : lv.report?.wiringValues?.elements[e.name as string];
      const known = value !== undefined && Number.isFinite(value) ? value : undefined;
      const kind = e.kind as SheetElement['kind'];
      switch (kind) {
        case 'V': {
          out.sourced.add(from).add(to);
          if (known === undefined) {
            unresolved.push(
              `the wiring check leaves out component ${where(String(e.name))}, because its value gives no number`,
            );
            break;
          }
          const form =
            typeof e.value === 'string'
              ? names.named(
                  linearForm(sym.srcIn(e.value, lv.chain, `element ${lv.inst} ${String(e.name)}`)),
                  e.value,
                  where(String(e.name)),
                )
              : sym.keyed(constPoly(known), `element ${lv.inst} ${String(e.name)}`);
          out.elementRels.push(
            relation(from, to, known, form, {
              kind: RELATION_KINDS.element,
              inst: lv.inst,
              tie: String(e.name),
              label: where(String(e.name)),
            }),
          );
          break;
        }
        case 'R':
          if (idle.has(e.name as string)) {
            // No DC current, so no drop: the wiring puts both of its ends at one voltage.
            out.elementRels.push(
              relation(from, to, 0, new Map(), {
                kind: RELATION_KINDS.element,
                inst: lv.inst,
                tie: String(e.name),
                label: where(String(e.name)),
              }),
            );
            break;
          }
          out.carriers.push({ kind, from, to, value: known, name: where(String(e.name)) });
          break;
        case 'I':
          out.carriers.push({ kind, from, to, value: known, name: where(String(e.name)) });
          break;
        case 'C':
          // A capacitor carries no current at DC.
          break;
        default: {
          // A kind validation does not accept is no element; a kind added to the set must be read here.
          const unread: never = kind;
          void unread;
        }
      }
    }
  }
  return out;
}

/** The voltage of a transistor that a relation of each terminal pair states. */
const PAIR_WORDS = {
  gs: 'gate-source voltage',
  ds: 'drain-source voltage',
  bs: 'source-body voltage',
} as const;

/** The terminals that each pair is between. */
const PAIR_ENDS = {
  gs: 'gate and the source',
  ds: 'drain and the source',
  bs: 'source and the body',
} as const;

/** A statement of the wiring in words: a device's voltage, the voltage the sheet imposes on a node,
 *  or a component. The ground relation states nothing of its own. A device that is `named` already
 *  is "that device". */
const statementOf = (r: WalkRelation, named?: string): string | undefined => {
  if (r.kind === RELATION_KINDS.ground) return undefined;
  if (r.kind === RELATION_KINDS.anchor)
    return `the imposed voltage of node ${r.a === REF ? r.b : r.a}`;
  if (!r.terminal) return `component ${r.label}`;
  const { pair, device } = r.terminal;
  const placement = /\[(\d+)\]\.\w+$/.exec(r.label);
  return (
    `the ${PAIR_WORDS[pair]} of ${device === named ? 'that device' : deviceWords(device)}` +
    (placement ? ` at placement ${placement[1]}` : '')
  );
};

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A device as a sentence names it. */
const deviceWords = (d: string): string =>
  d === OWN_DEVICE ? 'the device of this sheet' : `transistor ${d}`;

/** Voltages as differences, all in one unit: millivolts where the largest is under a volt. */
const differences = (...vs: number[]): string[] =>
  Math.max(...vs.map(Math.abs)) < 1
    ? vs.map((v) => `${quantityText(v * 1e3, undefined, 4)}${UNIT_SPACE}mV`)
    : vs.map(volts);

/** Each block that does not close: the report's entries, with every loop of it, and the warning,
 *  which gives both claims of the loop that misses by the most and what to do. */
function closureWarnings(
  walk: WalkResult,
  seeds: ReadonlyMap<string, number>,
  tol: number,
): { disputes: NodesReport['disputes']; messages: string[] } {
  const disputes: NodesReport['disputes'] = [];
  const messages: string[] = [];
  /** Where the two parts of a loop put one node: against ground, or `v` above another node. */
  const puts = (r: WalkRelation, v: readonly [number, number]): readonly [string, string] => {
    if (r.a === REF || r.b === REF) {
      const [node, sign] = r.a === REF ? [r.b, -1] : [r.a, 1];
      return [`node ${node} at ${volts(sign * v[0])}`, `it at ${volts(sign * v[1])}`];
    }
    const by = differences(Math.abs(v[0]), Math.abs(v[1]));
    const side = (k: 0 | 1): string =>
      v[k] === 0
        ? `at the voltage of node ${r.b}`
        : `${by[k]} ${v[k] > 0 ? 'above' : 'below'}${k ? '' : ` node ${r.b}`}`;
    return [`node ${r.a} ${side(0)}`, `it ${side(1)}`];
  };
  for (const blk of walk.blocks) {
    if (blk.consistent) continue;
    const failing = blk.chords.filter((c) => Math.abs(c.residual) > tol);
    disputes.push({
      relations: blk.relations.map((r) => r.label),
      closureError: blk.closureError,
      chords: blk.chords.map((c) => ({ relation: c.rel.label, residual: c.residual })),
      seeds: blk.wires.filter((w) => seeds.has(w)),
    });
    const claim = (c: (typeof failing)[number]): string => {
      const [apart, limit] = differences(Math.abs(c.residual), tol);
      const missed = `The difference is ${apart}, and the limit is ${limit}.`;
      // Both ends on one node: the statement alone is the loop.
      if (c.rel.a === c.rel.b) {
        const [value] = differences(Math.abs(c.rel.value));
        const t = c.rel.terminal;
        return t
          ? `The ${PAIR_ENDS[t.pair]} of ${deviceWords(t.device)} are both on node ${c.rel.a}, but its ` +
              `${PAIR_WORDS[t.pair]} is ${value}. ${missed}`
          : `Both ends of ${statementOf(c.rel)} are on node ${c.rel.a}, but its voltage is ${value}. ${missed}`;
      }
      const others = c.cycle.filter((r) => r !== c.rel);
      // "That device" is clear only where the sentence names no other one.
      const own = c.rel.terminal?.device;
      const only = others.every((r) => !r.terminal || r.terminal.device === own) ? own : undefined;
      const rest = others.flatMap((r) => statementOf(r, only) ?? []);
      const [first, second] = puts(c.rel, [c.rel.value, c.rel.value + c.residual]);
      const one = c.cycle.filter((r) => r.terminal);
      const t = one.length === 1 ? one[0].terminal : undefined;
      const estimate =
        t?.sensitivity !== undefined
          ? ` To first order, this changes the current of ${deviceWords(t.device)} by ` +
            `${percentText(100 * t.sensitivity * Math.abs(c.residual))}.`
          : '';
      return (
        `${capital(statementOf(c.rel) ?? 'ground')} puts ${first}. ` +
        `${capital(rest.length ? andList(rest) : 'the rest of the loop')} ` +
        `${rest.length > 1 ? 'put' : 'puts'} ${second}. ` +
        `${missed}${estimate}`
      );
    };
    // The loop that misses by the most is told in full. Of the others, the reader needs how many
    // there are, and the statements that every loop reads: a wrong one is usually among them.
    const [worst, ...others] = [...failing].sort(
      (x, y) => Math.abs(y.residual) - Math.abs(x.residual),
    );
    const shared = worst.cycle
      .filter((r) => others.every((c) => c.cycle.includes(r)))
      .flatMap((r) => statementOf(r) ?? []);
    const more = others.length
      ? ` ${others.length} more ${others.length > 1 ? 'loops do' : 'loop does'} not close.` +
        (shared.length
          ? ` ${capital(andList(shared))} ${shared.length > 1 ? 'are' : 'is'} in ` +
            `${others.length > 1 ? `all ${failing.length}` : 'both'} loops.`
          : '')
      : '';
    messages.push(
      `The wiring does not close, so the sizes do not belong to one circuit. ${claim(worst)}${more} ` +
        (worst.rel.a === worst.rel.b
          ? `Correct the nodes, or ${statementOf(worst.rel)}.`
          : `Derive one of these voltages from the others, or let the engine solve the voltage of a ` +
            `node on the loop.`),
    );
  }
  return { disputes, messages };
}

/** The current balance at every wire a drain or source terminal sits on — the report's sums, the
 *  warnings for those raised (a residual past `tolRel` of the largest current there,
 *  Settings.kclTolRel), and the notes for wires left unbalanced. */
function currentBalance(
  devices: readonly WiredDevice[],
  held: Anchors,
  walk: WalkResult,
  tolRel: number,
): { balance: NodesReport['balance']; messages: string[]; notes: string[] } {
  const branchesAt = new Map<string, { terminal: string; current?: number }[]>();
  const branch = (w: string, terminal: string, current: number | undefined): void => {
    const list = branchesAt.get(w) ?? [];
    list.push({ terminal, current });
    branchesAt.set(w, list);
  };
  for (const dev of devices)
    dev.wires.forEach((n, idx) => {
      const tag = dev.wires.length > 1 ? `[${idx}]` : '';
      const id = dev.point?.id;
      for (const t of ['d', 's'] as const)
        branch(
          n[t],
          `${dev.name}${tag}.${t}`,
          id === undefined ? undefined : currentInto(dev.point?.polarity, t) * id,
        );
    });
  // Elements, by the direction their `between` states: current flows from `from` to `to` inside
  // the element, so it leaves the `from` wire and arrives at the `to` wire. An ideal current source
  // carries its value; a resistor carries the difference of its ends' levels over its resistance,
  // where the walk gave both ends a level, and an unknown current otherwise, which leaves both of
  // its wires unbalanced.
  const unknownAt = new Map<string, string>();
  for (const el of held.carriers) {
    let current = el.value;
    if (el.kind === 'R') {
      const vf = walk.levels.get(el.from)?.level;
      const vt = walk.levels.get(el.to)?.level;
      current =
        el.value !== undefined && el.value > 0 && vf !== undefined && vt !== undefined
          ? (vf - vt) / el.value
          : undefined;
      if (current === undefined)
        for (const w of [el.from, el.to])
          unknownAt.set(
            w,
            `resistor ${el.name} has an end with no trusted voltage, so its current is unknown`,
          );
    }
    branch(el.from, el.name, current === undefined ? undefined : -current);
    branch(el.to, el.name, current);
  }
  const balance: NodesReport['balance'] = [];
  const messages: string[] = [];
  const notes: string[] = [];
  // A device whose document declares no channel type has its current run the n way; the balance
  // below rests on that, so it says so.
  for (const dev of devices)
    if (dev.point?.polarityAssumed && dev.wires.length) {
      const who = deviceName(dev.name);
      notes.push(
        `${who[0].toUpperCase()}${who.slice(1)} declares no polarity, so its current is taken to ` +
          `enter at the drain and leave at the source, as an n-channel device's; declare ` +
          `"polarity" to state it.`,
      );
    }
  for (const [w, list] of [...branchesAt].sort(([x], [y]) => cmp(x, y))) {
    if (held.ownPorts.has(w)) continue;
    if (list.some((b) => b.current === undefined)) {
      const why = unknownAt.get(w);
      if (why) notes.push(`Node ${w} is not balanced: ${why}.`);
      continue;
    }
    const branches = list
      .map((b) => ({ terminal: b.terminal, current: b.current as number }))
      .sort((x, y) => cmp(x.terminal, y.terminal));
    const residual = branches.reduce((sum, b) => sum + b.current, 0);
    // A wire a level or a voltage element holds: what does not balance is what its source supplies.
    const isImposed = held.imposedWires.has(w) || held.sourced.has(w);
    // At an imposed wire where every current flows the same way, what does not balance is the current
    // the source holding the wire delivers: a supply's or ground's, or an output's the application
    // holds with one device on it — the netlist does not say which. Where currents both arrive and
    // leave, a sum is an imbalance the source hides (raised below); a wire a voltage element sets
    // carries that element's current.
    const mixed = branches.some((b) => b.current > 0) && branches.some((b) => b.current < 0);
    const delivers = isImposed && !held.sourced.has(w) && !mixed;
    balance.push({
      wire: w,
      residual,
      imposed: isImposed,
      branches,
      ...(delivers ? { delivered: -residual } : {}),
    });
    const largest = Math.max(...branches.map((b) => Math.abs(b.current)));
    if (!(Math.abs(residual) > tolRel * largest)) continue;
    const listed = branches.map((b) => `${b.terminal} ${amps(b.current)}`).join(', ');
    const share = `${percentText((100 * Math.abs(residual)) / largest)} of the largest; reported past ${percentText(100 * tolRel)}`;
    if (!isImposed)
      messages.push(
        `the currents at node ${w} do not balance: ${listed} sum to ${amps(residual)} ` +
          `flowing into the node (${share}) — a current with nowhere to go, or one current given to ` +
          `two devices`,
      );
    // An imposed wire where currents arrive and leave — an output the application holds — hides an
    // imbalance in the source that imposes it. A rail, where every current flows the same way, is the
    // supply current, and a wire a voltage element sets is that element's current: both are
    // reported above and not raised.
    else if (!held.sourced.has(w) && mixed)
      messages.push(
        `node ${w} has an imposed voltage, and the currents its devices meet there do not balance: an ideal source ` +
          `supplies ${amps(-residual)} (${listed}; ${share}) — the source holding ` +
          `the node makes up a current the devices do not agree on`,
      );
  }
  return { balance, messages, notes };
}

/** Placements of one sizing share one operating point only where the walk shows it, every voltage
 *  within `tol` (Settings.closureTol) of placement 0's — the report's verdicts and the warnings for
 *  those that do not. */
function placementRule(
  devices: readonly WiredDevice[],
  walk: WalkResult,
  tol: number,
): { placements: NodesReport['placements']; messages: string[]; unchecked: string[] } {
  const placements: NodesReport['placements'] = [];
  const messages: string[] = [];
  const unchecked: string[] = [];
  for (const dev of devices) {
    if (dev.wires.length < 2 || !dev.point) continue;
    const at = (w: string): number | undefined => walk.levels.get(w)?.level;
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
          (walk.tainted.includes(wire as string)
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

/** The findings the blocks below a result reported in their own wiring checks. */
export const childFindingsOf = (res: { blocks?: readonly SheetBlockReport[] }): number =>
  (res.blocks ?? []).reduce((sum, b) => sum + (b.nodes?.findings ?? 0), 0);

/**
 * The walk over one sheet and every sheet whose wiring joins it: their relations, the walk, then
 * the warnings, the rank count, the current balance and the placement rule, as one report.
 * `ownPoint` is the walk's own device as its own evaluation read it; every other device's point,
 * imposed level and element value comes from the evaluation report of the sheet that has it. The
 * walk's own sheet is read the same way, through a report carrying its device point and its held
 * levels and element values (wiringValuesOf) — which reads an element only by its name, as
 * validation requires every element to have. Its tolerances are `settings.closureTol` and
 * `settings.kclTolRel`.
 */
export function nodesCheck(
  doc: SheetDoc,
  res: SheetResult,
  ownPoint: DevicePoint | undefined,
  settings: Settings = DEFAULT_SETTINGS,
): { report: NodesReport; warnings: QAWarning[] } {
  const warnings: QAWarning[] = [];
  const raise = (message: string, severity: 'warning' | 'error' = 'warning'): void => {
    warnings.push({ rule: 'sheet-nodes', severity, message, location: 'nodes' });
  };
  const own = {
    ...res,
    ...(ownPoint ? { terminals: ownPoint } : {}),
    wiringValues: wiringValuesOf(doc, res),
  };
  const levels = walkLevels(doc, own);
  const sym = symbolsOf(doc, res.values);
  const { devices, unwired } = collectDevices(doc, levels, own);
  const names = new OpaqueNames();
  const unresolved: string[] = [];
  const rels: WalkRelation[] = [];
  for (const dev of devices) {
    const formed = deviceRelations(dev, sym, names);
    if (typeof formed === 'string') unresolved.push(formed);
    else rels.push(...formed);
  }
  warnings.push(...selectorProblems(devices, doc, sym));

  const held = levelAnchors(levels, sym, names, unresolved);
  rels.push(...held.elementRels, ...held.anchors);
  const grounded = rels.some((r) => r.a === GROUND || r.b === GROUND);
  if (grounded)
    rels.push(
      relation(REF, GROUND, 0, new Map(), {
        kind: RELATION_KINDS.ground,
        inst: '',
        tie: '',
        label: GROUND,
      }),
    );
  // Seeds: gnd at 0 where it is in the walk, and each imposed wire at its level — the canonically
  // first statement of it, where several sheets hold one wire.
  const seeds = new Map<string, number>();
  if (grounded) seeds.set(GROUND, 0);
  for (const a of [...held.anchors].sort(relCmp)) if (!seeds.has(a.b)) seeds.set(a.b, -a.value);

  const { closureTol, kclTolRel } = settings;
  const walk = dcWalk(rels, seeds, closureTol);
  const closure = closureWarnings(walk, seeds, closureTol);
  for (const m of closure.messages) raise(m);
  // A group that reaches a port is not floating: its other end is outside the sheet.
  for (const group of walk.floating) {
    if (group.some((w) => held.openPorts.has(w))) continue;
    raise(
      group.length > 1
        ? `Nodes ${andList(group)} float, because neither ground nor an imposed voltage reaches ` +
            `them. Impose a voltage on one of them, or connect one to a node that has a voltage.`
        : `Node ${group[0]} floats, because neither ground nor an imposed voltage reaches it. ` +
            `Impose a voltage on it, or connect it to a node that has a voltage.`,
    );
  }
  for (const u of unresolved) raise(`${capital(u)}.`);
  const currents = currentBalance(devices, held, walk, kclTolRel);
  for (const m of currents.messages) raise(m);
  const shared = placementRule(devices, walk, closureTol);
  for (const m of shared.messages) raise(m);

  const dof = dofOf(walk, (atom) => names.get(atom), closureTol);
  const notes: string[] = [];
  if (walk.blocks.some((b) => b.chords.length)) notes.push(CLOSURE_NOTE);
  if (dof.proven > 0)
    notes.push(
      `The wiring states ${dof.proven} constraint${dof.proven > 1 ? 's' : ''} beyond the sizing ` +
        `(over-determined by ${dof.proven}, counted from the linear equations alone)` +
        `${dof.constraints.every((c) => c.satisfied) ? ', each holding at this design point' : ''}. ` +
        `Each is resolved by giving a device on a shared gate node the other's vgs, by solving the ` +
        `node with a designConstraint or solveFor, or by keeping it as an explicit check.`,
    );
  if (dof.bound > dof.proven)
    notes.push(
      `Up to ${dof.bound - dof.proven} further constraint${dof.bound - dof.proven > 1 ? 's' : ''} could ` +
        `not be decided: ${dof.undecided.join('; ')}.`,
    );
  notes.push(...currents.notes);

  // One warning per message: a selector that fails its check is read by several bias axes.
  const unique = warnings.filter(
    (w, i) => warnings.findIndex((v) => v.message === w.message) === i,
  );
  const findings = unique.length + childFindingsOf(res);
  const report: NodesReport = {
    state: findings ? 'checked-with-findings' : 'checked-clean',
    levels: Object.fromEntries([...walk.levels].sort(([x], [y]) => cmp(x, y))),
    tainted: walk.tainted,
    floating: walk.floating,
    disputes: closure.disputes,
    closureError: Math.max(0, ...walk.blocks.map((b) => b.closureError)),
    dof,
    balance: currents.balance,
    placements: shared.placements,
    unresolved,
    unwired,
    findings,
    notes,
  };
  // What the check could not compare is no finding against the wiring, so it is not counted.
  const unchecked = shared.unchecked.map((message): QAWarning => {
    return { rule: 'sheet-nodes', severity: 'info', message, location: 'nodes' };
  });
  return { report, warnings: [...unique, ...unchecked] };
}

// ---------------------------------------------------------------------------------------------
// The wires a solved param sits between
// ---------------------------------------------------------------------------------------------

/** How many levels one wire keeps, each read along a different path from gnd or an imposed wire (see
 *  solvedWiring) — the shortest paths first. A loop that does not close by its forms alone (a
 *  relation a solve makes hold) would otherwise give a wire a new form on every turn around it. */
const FORMS_PER_WIRE = 8;

/** A wire one wire is joined to through a device's channel (see SolvedWire). */
export interface ChannelNeighbour {
  wire: string;
  /** The device whose channel joins the two, as findings name it. */
  device: string;
}

/** One solved param that is the level of a wire (see solvedWiring). */
export interface SolvedWire {
  /** The wires whose level the param is, in name order. */
  wires: string[];
  /** The wires the channels of the devices on them join them to, from below and from above: the
   *  source of an n device whose drain is on the wire and the drain of a p device whose source is
   *  on it are below it; the drain of an n device whose source is on it and the source of a p
   *  device whose drain is on it are above it. In name order. */
  below: ChannelNeighbour[];
  above: ChannelNeighbour[];
}

/** What a sheet's wiring says about the params it solves, read from the netlist and the givens
 *  alone (see solvedWiring). */
export interface SolvedWiring {
  /** Each solved param that is the level of a wire, by name. */
  wires: Map<string, SolvedWire>;
  /** Each wire's level as the wiring states it: linear forms over the sheet's params and its
   *  devices' quantities, each read along a path of relations from gnd or an imposed wire, the
   *  shortest first and at most FORMS_PER_WIRE of them. */
  forms: Map<string, Poly[]>;
  /** Each imposed wire (`levels`), by its name in the walk: the expression it is held at and the
   *  block path of the sheet that holds it, so a caller can read that expression against the
   *  document it evaluates — a gate held at a hold's value in a corner check. */
  imposed: Map<string, { expr: string; path: string[] }>;
}

/** A loop of the wiring whose statements are all fixed before anything is searched: wires one
 *  statement too many sets (see statedTwice). */
export interface StatedTwice {
  /** The wires the loop runs through, by name, gnd included where it is on it. */
  wires: string[];
  /** The statements around the loop, as the wiring check labels them: an imposed level
   *  (`levels.out`), a placement's terminal pair (`in.ds`, `givens.gs`), an element by its name.
   *  Ground, the reference, is none. */
  relations: string[];
}

/**
 * The loops of a sheet's wiring that state a wire twice, read before the sheet is evaluated: each
 * loop whose relations, written as linear forms over params and device quantities, read only
 * unknowns that `fixed` says are fixed before any search — a typed value, an equation or device
 * quantity of typed values — counted by rank, one per independent loop. Nothing the engine solves
 * can make such a loop hold: two of its statements set one wire. A loop that reads a solved value,
 * or a term the count cannot read as linear (`abs`, a product), is left to the wiring check, which
 * reads it at the evaluated design (dofOf).
 *
 * `fixed` is asked with the structural analysis's unknown ids (`p:V_x`, `e:in.gain`, `d:vgs`).
 * `tableAt` gives the table the device at the end of a block chain is sized on: the direction of its
 * axes sets the sign of its relations, and a device whose signs cannot be read forms none. Values do
 * not enter: every relation is formed at zero, since the count reads only the forms. Empty for a
 * sheet that runs no wiring check of its own.
 */
export function statedTwice(
  doc: SheetDoc,
  tableAt: (chain: readonly SheetBlock[]) => DeviceTable | undefined,
  fixed: (id: string) => boolean,
): StatedTwice[] {
  if (!statesWiring(doc) || doc.nodes === 'none') return [];
  const zero = (d: SheetDoc): WalkLevel['report'] => {
    const held: unknown = d.levels;
    return {
      wiringValues: {
        levels: Object.fromEntries(Object.keys(isObject(held) ? held : {}).map((w) => [w, 0])),
        elements: Object.fromEntries(
          (Array.isArray(d.elements) ? d.elements : []).flatMap((e) =>
            isObject(e) && typeof e.name === 'string' ? [[e.name, 0]] : [],
          ),
        ),
      },
    };
  };
  const levels = walkLevels(doc).map((lv) => ({ ...lv, report: zero(lv.doc) }));
  const ids = new Map<string, string>();
  // Each number written at one place is a decision of its own: two places that write one value
  // state it twice, as two typed params would.
  const literals = new Map<string, string>();
  // A table scalar that is a constant (`T`, `UT`) is the value of the table the level is evaluated
  // on; where the level names a table that is not resolved, it is not known (null). A constant no
  // table gives is the expression scope's.
  const named = tableAt([]) !== undefined;
  const constantAt = (name: string, chain: readonly SheetBlock[]): number | null | undefined => {
    const table = tableAt(chain);
    if (!META_PUBLISHED.has(name)) return undefined;
    if (!table) return named || chain.some((b) => b.device !== undefined) ? null : undefined;
    return metaScalars(table.meta)[name];
  };
  const sym = symbolsOf(doc, {}, ids, literals, constantAt);
  const written = new Set<string>();
  const names = new OpaqueNames();
  const rels: WalkRelation[] = [];
  for (const dev of collectDevices(doc, levels).devices) {
    const owner = sym.docAt(dev.chain);
    const point: DevicePoint = {
      vgs: 0,
      vds: 0,
      vsb: 0,
      id: 0,
      ...axesOf(tableAt(dev.chain)),
      polarity: owner.polarity === 'p' ? 'p' : 'n',
    };
    ids.set(`${providePrefix(dev.chain)}vgs`, `d:${levelPath(dev.chain)}vgs`);
    const formed = deviceRelations({ ...dev, point }, sym, names);
    if (typeof formed !== 'string') rels.push(...formed);
  }
  const held = levelAnchors(levels, sym, names, []);
  rels.push(...held.elementRels, ...held.anchors);
  const seeds = new Map<string, number>();
  if (rels.some((r) => r.a === GROUND || r.b === GROUND)) {
    rels.push(
      relation(REF, GROUND, 0, new Map(), {
        kind: RELATION_KINDS.ground,
        inst: '',
        tie: '',
        label: GROUND,
      }),
    );
    seeds.set(GROUND, 0);
  }
  for (const a of held.anchors) if (!seeds.has(a.b)) seeds.set(a.b, 0);
  for (const atom of literals.values()) written.add(atom);
  const settled = (m: string): boolean => {
    if (m === '' || written.has(m)) return true;
    const id = ids.get(m);
    return id !== undefined && fixed(id);
  };
  const loops = dcWalk(rels, seeds).blocks.flatMap((b) =>
    b.chords.filter((c) => c.row.size > 0 && [...c.row.keys()].every(settled)),
  );
  return rankOf(loops.map((c) => c.row)).independent.map((i) => ({
    wires: [...new Set(loops[i].cycle.flatMap((r) => [r.a, r.b]))]
      .filter((w) => w !== REF)
      .sort(cmp),
    // The ground relation is the reference, not a statement of the author's.
    relations: loops[i].cycle.filter((r) => r.kind !== RELATION_KINDS.ground).map((r) => r.label),
  }));
}

/** The value of a linear form whose every atom `valueOf` can read, or undefined where it reads one
 *  it cannot (or the form is not linear). */
export function linearValue(
  p: Poly,
  valueOf: (atom: string) => number | undefined,
): number | undefined {
  let sum = 0;
  for (const [m, c] of p) {
    if (m === '') {
      sum += c;
      continue;
    }
    const v = m.startsWith('[') ? undefined : valueOf(m);
    if (v === undefined || !Number.isFinite(v)) return undefined;
    sum += c * v;
  }
  return sum;
}

/**
 * Each of `atoms` — a param by its name in the walk, `L_d` on the top sheet or `bias__L_MB5` in the
 * block `bias` — that is a device's length somewhere in the tree: the device's given `L`, read
 * through every override above it, is exactly that param. With the chain of blocks down to each
 * device it sets, so a caller can read the length axis of the table each is sized on. Read from the
 * givens alone; no table is needed to say which params set a length.
 */
export function lengthsSetBy(doc: SheetDoc, atoms: readonly string[]): Map<string, SheetBlock[][]> {
  const out = new Map<string, SheetBlock[][]>();
  if (!atoms.length) return out;
  const want = new Map(atoms.map((a) => [canon(atomPoly(a)), a]));
  const sym = symbolsOf(doc, Object.fromEntries(doc.params.map((p) => [p.name, p.value])));
  const walk = (d: SheetDoc, chain: SheetBlock[]): void => {
    if (chain.length > MAX_BLOCK_DEPTH) return;
    const L = d.givens?.L;
    if (typeof L === 'string') {
      const atom = want.get(canon(sym.srcIn(L, chain)));
      if (atom !== undefined) out.set(atom, [...(out.get(atom) ?? []), chain]);
    }
    for (const b of Array.isArray(d.blocks) ? d.blocks : [])
      if (isObject(b) && b.doc) walk(b.doc, [...chain, b]);
  };
  walk(doc, []);
  return out;
}

/**
 * What the wiring of `doc` says about the params named in `solved` — the params the sheet solves —
 * read from the netlist and the givens alone, before anything is evaluated: which of them is the
 * level of a wire, and which wires the devices on that wire put it between. A solved param is the
 * level of a wire when the wiring states that wire's level, along some path of relations from gnd
 * or an imposed wire, as exactly that param — the pair's source whose body bias is `V_tail` on a
 * grounded body, a diode's drain whose drain-source voltage from the supply is `VDD - V_nmir`. The
 * relations are the walk's own (a device's gate, drain and body voltage above its source, a held
 * wire's level, a voltage element), as linear forms; a p device's voltages take their direction
 * from the table it is sized on, which `tableAt` gives for the chain of blocks down to the sheet
 * that sizes it. A device whose direction cannot be read relates nothing. Undefined where the
 * sheet names no wiring.
 */
export function solvedWiring(
  doc: SheetDoc,
  tableAt: (chain: readonly SheetBlock[]) => DeviceTable | undefined,
  solved: readonly string[],
): SolvedWiring | undefined {
  if (!statesWiring(doc) || doc.nodes === 'none') return undefined;
  const key = wiringSignature(doc, tableAt, solved);
  const known = WIRING_READS.get(key);
  if (known) return known;
  const read = readSolvedWiring(doc, tableAt, solved);
  if (WIRING_READS.size >= WIRING_READS_KEPT)
    WIRING_READS.delete(WIRING_READS.keys().next().value as string);
  WIRING_READS.set(key, read);
  return read;
}

/** The readings solvedWiring has made, by what each read (wiringSignature), the most recent last.
 *  A sweep evaluates one structure at every sample, and a sized design's runs share theirs, so a
 *  reading is made once per structure rather than once per solve; the oldest goes past
 *  WIRING_READS_KEPT. The readings are never modified once made. */
const WIRING_READS = new Map<string, SolvedWiring>();
const WIRING_READS_KEPT = 64;

/** Everything solvedWiring reads of a document, as one string: the netlist, the givens that state
 *  a device's terminal voltages, every override and provide the forms resolve through, the param
 *  names (and an axis-sign selector's value, which a form reads), the direction of each table a
 *  device is sized on, and the params solved. Param values, widths, currents, prose and checks are
 *  left out — nothing the reading depends on. */
function wiringSignature(
  doc: SheetDoc,
  tableAt: (chain: readonly SheetBlock[]) => DeviceTable | undefined,
  solved: readonly string[],
): string {
  const tables: string[] = [];
  const visit = (d: SheetDoc, chain: SheetBlock[]): void => {
    const a = axesOf(tableAt(chain));
    tables.push(`${chain.map((b) => b.name).join(PATH_SEP)}:${a.axis ?? 0}/${a.bodyAxis}`);
    if (chain.length >= MAX_BLOCK_DEPTH) return;
    for (const b of Array.isArray(d.blocks) ? d.blocks : [])
      if (b?.doc) visit(b.doc, [...chain, b]);
  };
  visit(doc, []);
  const AXES = ['vgs', 'vds', 'vsb', 'diode'];
  const shape = JSON.stringify(doc, function (this: unknown, k: string, v: unknown) {
    if (k === 'givens' && isObject(v))
      return Object.fromEntries(AXES.filter((a) => a in v).map((a) => [a, v[a]]));
    if (k === 'params' && Array.isArray(v))
      return v.map((p: SheetVar) =>
        isSelector(this as SheetDoc, p) ? [p.name, p.value] : (p?.name ?? null),
      );
    if (k === 'equations' && Array.isArray(v)) return v.map((e: { name?: unknown }) => e?.name);
    if (
      k === 'description' ||
      k === 'note' ||
      k === 'title' ||
      k === 'checks' ||
      k === 'operatingRange' ||
      k === 'operatingAxes' ||
      k === 'analyses'
    )
      return undefined;
    return v;
  });
  return `${shape}|${tables.join(',')}|${solved.join(',')}`;
}

/** solvedWiring's reading itself, made once per structure. */
function readSolvedWiring(
  doc: SheetDoc,
  tableAt: (chain: readonly SheetBlock[]) => DeviceTable | undefined,
  solved: readonly string[],
): SolvedWiring {
  const levels = walkLevels(doc);
  const sym = symbolsOf(doc, Object.fromEntries(doc.params.map((p) => [p.name, p.value])));
  const names = new OpaqueNames();
  const rels: { a: string; b: string; sym: Poly }[] = [];
  const channels: { device: string; polarity: 'n' | 'p'; d: string; s: string }[] = [];
  for (const dev of collectDevices(doc, levels).devices) {
    const polarity = sym.docAt(dev.chain).polarity === 'p' ? 'p' : 'n';
    for (const n of dev.wires) channels.push({ device: dev.name, polarity, d: n.d, s: n.s });
    const axes = axesOf(tableAt(dev.chain));
    const signs = terminalSigns({ polarity, ...axes }, deviceName(dev.name));
    if (typeof signs === 'string') continue;
    const f = terminalForms(dev, sym, names, axes.axis);
    for (const n of dev.wires)
      rels.push(
        { a: n.g, b: n.s, sym: scale(f.gs, signs.m) },
        { a: n.d, b: n.s, sym: scale(f.ds, signs.m) },
        { a: n.b, b: n.s, sym: scale(f.bs, signs.k) },
      );
  }
  // Each imposed wire's level, and each voltage element, as the walk reads them (see levelAnchors).
  const imposedWires = new Map<string, { expr: string; path: string[] }>();
  for (const lv of levels) {
    const held: unknown = lv.doc.levels;
    for (const [w, e] of Object.entries(isObject(held) ? held : {}))
      if (w !== GROUND && wireOk(w) && typeof e === 'string') {
        rels.push({ a: lv.rename(w), b: REF, sym: linearForm(sym.srcIn(e, lv.chain)) });
        if (!imposedWires.has(lv.rename(w)))
          imposedWires.set(lv.rename(w), { expr: e, path: lv.chain.map((b) => b.name) });
      }
    for (const e of Array.isArray(lv.doc.elements) ? lv.doc.elements : []) {
      if (!isObject(e) || e.kind !== 'V' || !Array.isArray(e.between)) continue;
      const [a, b] = e.between as unknown[];
      if (!wireOk(a) || !wireOk(b)) continue;
      const v = e.value;
      const form =
        typeof v === 'string' ? linearForm(sym.srcIn(v, lv.chain)) : constPoly(Number(v));
      rels.push({ a: lv.rename(a), b: lv.rename(b), sym: form });
    }
  }
  rels.push({ a: GROUND, b: REF, sym: new Map() });

  // Each wire's forms, breadth first from the reference: a relation V(a) - V(b) = f reads a's
  // level as b's plus f, and b's as a's less f.
  const adj = new Map<string, { to: string; f: Poly; k: 1 | -1 }[]>();
  const edge = (from: string, to: string, f: Poly, k: 1 | -1): void => {
    if (from === to || to === REF) return;
    adj.set(from, [...(adj.get(from) ?? []), { to, f, k }]);
  };
  for (const r of rels) {
    edge(r.b, r.a, r.sym, 1);
    edge(r.a, r.b, r.sym, -1);
  }
  const found = new Map<string, Map<string, Poly>>();
  let frontier: [string, Poly][] = [[REF, new Map()]];
  while (frontier.length) {
    const next: [string, Poly][] = [];
    for (const [w, f] of frontier)
      for (const e of adj.get(w) ?? []) {
        const g = add(f, e.f, e.k);
        const at = found.get(e.to) ?? new Map<string, Poly>();
        const key = canon(g);
        if (at.has(key) || at.size >= FORMS_PER_WIRE) continue;
        at.set(key, g);
        found.set(e.to, at);
        next.push([e.to, g]);
      }
    frontier = next;
  }
  const forms = new Map([...found].map(([w, at]) => [w, [...at.values()]]));

  const wires = new Map<string, SolvedWire>();
  for (const q of solved) {
    const on = [...forms]
      .filter(([, fs]) => fs.some((f) => canon(f) === canon(atomPoly(q))))
      .map(([w]) => w)
      .sort(cmp);
    if (!on.length) continue;
    const below = new Map<string, ChannelNeighbour>();
    const above = new Map<string, ChannelNeighbour>();
    for (const c of channels) {
      if (c.d === c.s) continue;
      const high = c.polarity === 'n' ? c.d : c.s;
      const low = c.polarity === 'n' ? c.s : c.d;
      if (on.includes(high) && !on.includes(low))
        below.set(`${low}|${c.device}`, { wire: low, device: c.device });
      if (on.includes(low) && !on.includes(high))
        above.set(`${high}|${c.device}`, { wire: high, device: c.device });
    }
    const sorted = (m: Map<string, ChannelNeighbour>): ChannelNeighbour[] =>
      [...m.entries()].sort(([x], [y]) => cmp(x, y)).map(([, v]) => v);
    wires.set(q, { wires: on, below: sorted(below), above: sorted(above) });
  }
  return { wires, forms, imposed: imposedWires };
}

// ---------------------------------------------------------------------------------------------
// The wiring part of an evaluation
// ---------------------------------------------------------------------------------------------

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
export function unwalkedReport(doc: SheetDoc, childFindings = 0): NodesReport | undefined {
  const format = formatOf(doc);
  if (format === 'earlier')
    return carriesWiring(doc) ? notEvaluated(childFindings, EARLIER_FORMAT_NOTE) : undefined;
  if (format !== 2) return undefined;
  if (doc.nodes === 'none') return notApplicable(childFindings);
  return statesWiring(doc) ? notEvaluated(childFindings, NO_ANSWER_NOTE) : undefined;
}

/** The wiring part of a node's evaluation where its point has no answer: the run with the report
 *  unwalkedReport gives in place of a walk — none where the report is its parent's to give (see
 *  parentReports). */
export function withoutWalk<
  T extends { blocks?: readonly SheetBlockReport[]; nodes?: NodesReport },
>(doc: SheetDoc, res: T, mode: WiringMode = STANDALONE): T {
  if (parentReports(doc, mode)) return res;
  const nodes = unwalkedReport(doc, childFindingsOf(res));
  return nodes ? { ...res, nodes } : res;
}

/** Whether a block's device reads a declared axis-sign selector of its parent through the block's
 *  overrides — so the parent asks for the device's operating point, to check the selector against
 *  the table the device is sized on. */
export const readsParentSelector = (parent: SheetDoc, block: SheetBlock): boolean =>
  !!block.doc?.givens &&
  selectorReads(parent, [block], block.doc.givens).some((r) => r.chain.length === 0);

/** How a node's parent asks for its wiring: `wired` — the parent's walk reads this sheet's device
 *  (the block names its wires, or the parent checks a selector against it); `flattened` — this
 *  sheet's wiring joins the parent's walk (see flattened). */
export interface WiringMode {
  wired: boolean;
  flattened: boolean;
}

/** How the top of a tree asks for its wiring: it runs its own walk, the only one in the tree. */
export const STANDALONE: WiringMode = { wired: false, flattened: false };

/** Whether a node's own wiring report is its parent's to give: its wiring joins the parent's walk,
 *  or it is in the earlier format, which reads no wiring key, and the parent reads only its device
 *  point. The one rule withNodes and withoutWalk both leave a node's report out by. */
const parentReports = (doc: SheetDoc, mode: WiringMode): boolean =>
  mode.flattened || (mode.wired && formatOf(doc) === 'earlier');

/**
 * The wiring part of one node's evaluation, run on its finished result. Where its parent reads it,
 * the result carries this sheet's device point; where its wiring joins the parent's walk, its held
 * levels and element values too, and it runs no walk of its own. Otherwise, a sheet that states
 * wiring is walked here, with every descendant whose wiring joins it — only ever the top of a
 * tree, since a child that states wiring always joins its parent's walk (see flattened); one that
 * declares `nodes: "none"`, states none, or is read by its parent has its declared selectors held
 * to the tables they are read on — every device of its own (the parent checks the one it reads)
 * and every child device it reads. A document in the earlier format reads no wiring key: one that
 * carries some is reported not evaluated. Warnings are appended; nothing else in the result moves,
 * except that a refusal — a selector the table contradicts — closes feasibility. The walk reads its
 * tolerances from `settings`.
 */
export function withNodes(
  doc: SheetDoc,
  res: SheetResult,
  table: DeviceTable | undefined,
  mode: WiringMode,
  settings: Settings = DEFAULT_SETTINGS,
): SheetResult {
  const format = formatOf(doc);
  if (format === 'unknown') return res;
  const selectors =
    format === 2 && (Array.isArray(doc.params) ? doc.params : []).some((p) => isSelector(doc, p));
  const point =
    doc.givens && (mode.wired || mode.flattened || wiresOwnDevice(doc) || selectors)
      ? devicePoint(doc, res, table)
      : undefined;
  let out: SheetResult =
    (mode.wired || mode.flattened) && point ? { ...res, terminals: point } : res;
  if (mode.flattened) return { ...out, wiringValues: wiringValuesOf(doc, res) };
  if (format === 'earlier') return withoutWalk(doc, out, mode);
  let warnings: QAWarning[];
  if (statesWiring(doc) && doc.nodes !== 'none') {
    const checked = nodesCheck(doc, res, point, settings);
    out = { ...out, nodes: checked.report };
    warnings = checked.warnings;
  } else {
    if (doc.nodes === 'none') out = { ...out, nodes: notApplicable(childFindingsOf(res)) };
    const devices: {
      name: string;
      givens: SheetGivens;
      point?: DevicePoint;
      chain: SheetBlock[];
    }[] = [];
    if (doc.givens && point && !mode.wired)
      devices.push({ name: 'givens', givens: doc.givens, point, chain: [] });
    (Array.isArray(doc.blocks) ? doc.blocks : []).forEach((b, i) => {
      const t = res.blocks?.[i]?.terminals;
      if (b?.doc?.givens && t)
        devices.push({ name: b.name, givens: b.doc.givens, point: t, chain: [b] });
    });
    warnings = devices.length ? selectorProblems(devices, doc, symbolsOf(doc, res.values)) : [];
  }
  if (!warnings.length) return out;
  return {
    ...out,
    warnings: [...out.warnings, ...warnings],
    ...(warnings.some((w) => w.severity === 'error') ? { feasible: false } : {}),
  };
}

/** A sheet's imposed levels and element values, evaluated in its own finished scope (see
 *  WiringValues). */
function wiringValuesOf(doc: SheetDoc, res: SheetResult): WiringValues {
  const scope = scalarScope(res.values);
  const levels: Record<string, number> = {};
  const raw: unknown = doc.levels;
  for (const [w, e] of Object.entries(isObject(raw) ? raw : {})) {
    const v = valueIn(e, scope);
    if (v !== undefined) levels[w] = v;
  }
  const elements: Record<string, number> = {};
  for (const e of Array.isArray(doc.elements) ? doc.elements : []) {
    if (!isObject(e) || typeof e.name !== 'string') continue;
    const v = typeof e.value === 'number' ? e.value : valueIn(e.value, scope);
    if (v !== undefined && Number.isFinite(v)) elements[e.name] = v;
  }
  return { levels, elements };
}
