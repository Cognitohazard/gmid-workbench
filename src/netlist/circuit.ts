// One circuit of a SPICE file as a flat list of parts: every subcircuit that the file defines is
// opened, every node is named by one key, and every size is a number in SI units where the file and
// the process determine it. What they do not determine is a question or a note, never a guess.

import { onSpan } from '../sheet/axisreads';
import { spiceModelFacts, type SpiceModelFacts } from '../sheet/spiceprocess';
import { bipolarCall } from './otherpart';
import { definitionOf, modelOf } from './parts';
import { isTransistor } from './read';
import { calledFrame, frameOf, lookUp, reading, type Frame } from './values';
import type {
  CircuitElement,
  CircuitQuestion,
  CircuitRemark,
  CircuitTransistor,
  CircuitValue,
  Definition,
  PartLine,
  SpiceCircuit,
  SpiceFile,
  Statement,
} from './types';

/** The most parts that a circuit is opened into. */
const MAX_PARTS = 20000;

/** The sizes that a transistor can have [m]. A length outside them was written in another unit. */
const SIZE_RANGE = { L: [1e-9, 1e-3], W: [1e-9, 0.1] } as const;

/** The unit [m] that puts the length `L` into the range of its table, where only one does. */
export function unitByTable(L?: number, lengths?: readonly [number, number]): number | undefined {
  if (L === undefined || !lengths) return undefined;
  const [unit, other] = [1, 1e-6].filter((u) => onSpan(L * u, lengths));
  return other === undefined ? unit : undefined;
}

/** The parameters of a transistor whose meaning is the same in every process, the areas and distances
 *  that no size depends on included. */
export const COMMON =
  /^(l|w|nf|ng|m|mult|ad|as|pd|ps|nrd|nrs|sa|sb|sd|sca|scb|scc|ic|temp|dtemp|off)$/;

const ONE: CircuitValue = { text: '1', value: 1 };

/** The product of two counts; a count that is one leaves the other as it is. */
function times(a: CircuitValue, b: CircuitValue): CircuitValue {
  if (a.value === 1) return b;
  if (b.value === 1) return a;
  const text = `${a.text} * ${b.text}`;
  return a.value !== undefined && b.value !== undefined
    ? { text, value: a.value * b.value }
    : { text };
}

/** How many parts and calls `def` opens into, counted up to MAX_PARTS. */
function partCount(def: Definition, open: ReadonlySet<Definition> = new Set()): number {
  let n = 0;
  for (const p of def.parts) {
    const called = p.letter === 'X' ? definitionOf(p.model!, def) : undefined;
    n += 1 + (called && !open.has(called) ? partCount(called, new Set([...open, def])) : 0);
    if (n > MAX_PARTS) break;
  }
  return n;
}

/** Whether a subcircuit only gives one part another name, as many processes do for a transistor. */
function isOnePart(def: Definition, open: ReadonlySet<Definition> = new Set()): boolean {
  const [only, ...more] = def.parts;
  if (!only || more.length || open.has(def)) return false;
  const called = only.letter === 'X' ? definitionOf(only.model!, def) : undefined;
  return !called || isOnePart(called, new Set([...open, def]));
}

/** The key of a node by its name as written (CircuitNode.key). */
export const keyOf = (raw: string): string => {
  const key = raw.toLowerCase();
  return key === 'gnd' || key === 'gnd!' ? '0' : key;
};

/** Whether a node is the same one in every circuit of the file: ground, a `.global` node, or a net
 *  with an exclamation mark behind its name. The schematic editor of Virtuoso names a global net so,
 *  and CDL then declares it in a comment. */
export const isGlobalNode = (key: string, file: SpiceFile): boolean =>
  key === '0' || file.globals.has(key) || key.endsWith('!');

/**
 * Open the circuit `name` of a file (SpiceCircuitSummary.name). `facts` says what is known of a model
 * that the file does not define; by default the process cards. To answer a question of the result, pass
 * facts that hold the answer too. `call` is a call of the circuit at the top level. With it, the
 * circuit has the parameters and the copies that the call gives, and otherwise those of the circuit
 * itself. With `closed`, each call inside it that has more than one part stays one part of the result.
 * Undefined where the file has no such circuit.
 */
export function spiceCircuit(
  file: SpiceFile,
  name: string,
  facts: (model: string) => SpiceModelFacts | undefined = spiceModelFacts,
  call?: PartLine,
  closed = false,
): SpiceCircuit | undefined {
  const { root, globals } = file;
  const top =
    root.inner.get(name.toLowerCase()) ??
    (name.toLowerCase() === root.name.toLowerCase() ? root : undefined);
  if (!top) return undefined;

  const out: SpiceCircuit = {
    name: top.name,
    ...(top === root ? { top: true as const } : {}),
    ports: [],
    nodes: [],
    transistors: [],
    elements: [],
    others: [],
    questions: [],
    unread: [],
    notes: [],
    complete: true,
  };
  const remark = (
    to: CircuitRemark[],
    { line, text }: Statement,
    reason: string,
    more: Pick<CircuitRemark, 'wiring'> = {},
  ): void => {
    if (!to.some((r) => r.line === line && r.reason === reason))
      to.push({ line, text, reason, ...more });
  };
  const note = (st: Statement, reason: string): void => remark(out.notes, st, reason);
  const wiringNote = (st: Statement, reason: string): void =>
    remark(out.notes, st, reason, { wiring: true });

  const known = new Set<string>();
  const node = (key: string, as: string): string => {
    if (!known.has(key)) out.nodes.push({ key, name: as });
    known.add(key);
    return key;
  };
  /** A node that the file declares as global, which wins over a port of the same name. */
  const isGlobal = (key: string): boolean => key === '0' || globals.has(key);

  const questions = new Map<string, CircuitQuestion>();
  const ask = (q: CircuitQuestion['ask'], model: string, part: string, example?: string): void => {
    const id = `${q} ${model.toLowerCase()}`;
    const open = questions.get(id);
    if (open) open.parts.push(part);
    else
      questions.set(id, {
        ask: q,
        model,
        parts: [part],
        ...(example !== undefined ? { example } : {}),
      });
  };

  /** The names without a value, and the first line that reads one. */
  const missing = new Set<string>();
  let reader: Statement | undefined;
  /** The value of `src`, which is `what` in a note. */
  const valued = (st: Statement, what: string, src: string, frame: Frame): CircuitValue => {
    const { text, value, missing: names, unsure } = reading(src, frame);
    if (value !== undefined) return { text, value };
    for (const n of names) missing.add(n);
    if (names.length) reader ??= st;
    else if (!unsure)
      note(st, `The app cannot calculate ${what} from its expression. Write it as a number.`);
    return { text };
  };

  const rootFrame = frameOf(root);
  const scale = file.scale === undefined ? 1 : reading(file.scale, rootFrame).value;
  /** The transistors that have mult and no m, and those with a size that the process does not have, by
   *  model. Each cause gives one note at the first line that has it. */
  let copied: { st: Statement; parts: string[] } | undefined;
  const impossible = new Map<string, { st: Statement; parts: Set<string>; example: string }>();
  /** The bipolar transistors with a terminal that the file does not name, by model and number of nodes. `reads`
   *  has what each node is read as, and `why` the reason. */
  const assumed = new Map<string, { st: Statement; parts: string[]; reads: string; why: string }>();
  /** The parameters, and the ports under a global name, that a note is already written for. */
  const strange = new Set<string>();
  const hidden = new Set<string>();

  const transistor = (
    p: PartLine,
    def: Definition,
    frame: Frame,
    full: string,
    nodes: string[],
    copies: CircuitValue,
  ): CircuitTransistor => {
    const model = p.model!;
    const stated = modelOf(model, def);
    const fact = facts(model);
    const polarity = stated?.polarity ?? fact?.polarity;
    if (!polarity) ask('channel', model, full);

    const sizeOf = (key: string, what: string): CircuitValue | undefined => {
      const src = p.given.get(key);
      return src === undefined ? undefined : valued(p, `${what} of ${full}`, src, frame);
    };
    const written = { L: sizeOf('l', 'L'), W: sizeOf('w', 'W') };
    const fingers =
      sizeOf('nf', 'the number of fingers') ?? sizeOf('ng', 'the number of fingers') ?? ONE;

    const mult = p.given.get('mult');
    if (mult !== undefined && !p.given.has('m') && reading(mult, frame).value !== 1)
      (copied ??= { st: p, parts: [] }).parts.push(full);
    if (!stated && !spiceModelFacts(model))
      for (const k of p.given.keys())
        if (!COMMON.test(k) && k !== fact?.copies && !strange.has(k)) {
          strange.add(k);
          note(p, `${full} has the parameter ${k}, and the tool does not use it.`);
        }

    // The unit of L and W: what the process or the designer says, otherwise metres times the scale
    // option, unless the sizes are then impossible. The lengths of the table can tell it then.
    const over = (k: 'L' | 'W'): boolean =>
      written[k]?.value !== undefined && written[k].value * (scale ?? 1) > SIZE_RANGE[k][1];
    let unit = fact?.unit ?? scale;
    if (fact?.unit === undefined && (scale === undefined || over('L') || over('W'))) {
      unit = unitByTable(written.L?.value, fact?.lengths);
      if (unit === undefined) ask('unit', model, full, (written.L ?? written.W)?.text);
    }
    const size = (k: 'L' | 'W'): CircuitValue | undefined => {
      const v = written[k];
      if (!v || v.value === undefined || unit === undefined) return v && { text: v.text };
      const metres = v.value * unit;
      if (metres >= SIZE_RANGE[k][0] && metres <= SIZE_RANGE[k][1])
        return { text: v.text, value: metres };
      const key = model.toLowerCase();
      const found = impossible.get(key) ?? { st: p, parts: new Set(), example: `${k}=${v.text}` };
      impossible.set(key, found);
      found.parts.add(full);
      return { text: v.text };
    };
    const L = size('L');
    let W = size('W');
    // Simulators take W as the total of the fingers for a model that the file states itself.
    const width = fact?.width ?? (stated ? 'all-fingers' : undefined);
    if (W && fingers.value !== 1) {
      if (!width) {
        ask('width', model, full);
        W = { text: W.text };
      } else if (width === 'one-finger') W = times(W, fingers);
    }
    const [d, g, s, b] = nodes;
    // `m` is counted already, as for every part.
    const own = fact?.copies && fact.copies !== 'm' && p.given.get(fact.copies);
    return {
      name: full,
      model,
      ...(polarity ? { polarity } : {}),
      nodes: { d, g, s, b },
      ...(L ? { L } : {}),
      ...(W ? { W } : {}),
      fingers,
      copies: own
        ? times(copies, valued(p, `the number of copies of ${full}`, own, frame))
        : copies,
      line: p.line,
      text: p.text,
    };
  };

  /** How many of a part stand in parallel, where `above` counts the calls that hold it. A subcircuit
   *  with a parameter m of its own uses it inside. Otherwise m counts copies. */
  const copiesOf = (
    p: PartLine,
    called: Definition | undefined,
    above: CircuitValue,
    frame: Frame,
    full: string,
  ): CircuitValue => {
    const own = p.given.get('m');
    return own === undefined || called?.params.has('m')
      ? above
      : times(above, valued(p, `the number of copies of ${full}`, own, frame));
  };

  /** The global nodes that the parts of `def` and of its calls are on, by key, with their names. */
  const globalsOf = (
    def: Definition,
    found = new Map<string, string>(),
    seen = new Set<Definition>(),
  ): Map<string, string> => {
    if (seen.has(def)) return found;
    seen.add(def);
    const ports = new Set(def.ports.map(keyOf));
    for (const p of def.parts) {
      for (const raw of p.nodes) {
        const key = keyOf(raw);
        if (isGlobal(key) || (isGlobalNode(key, file) && !ports.has(key)))
          if (!found.has(key)) found.set(key, raw);
      }
      const called = p.letter === 'X' ? definitionOf(p.model!, def) : undefined;
      if (called) globalsOf(called, found, seen);
    }
    return found;
  };

  /** Add the parts of `def` to the result. `path` is the calls that lead to it, each with a dot,
   *  `ports` the nodes that its ports stand for, and `above` the copies of those calls. */
  const open = (
    def: Definition,
    frame: Frame,
    path: string,
    ports: ReadonlyMap<string, string>,
    above: CircuitValue,
    holders: ReadonlySet<Definition>,
  ): void => {
    for (const r of def.unread) remark(out.unread, r, r.reason);
    const nodeOf = (raw: string): string => {
      const key = keyOf(raw);
      if (isGlobal(key)) return node(key, raw);
      const local = isGlobalNode(key, file) ? '' : path;
      return ports.get(key) ?? node(local.toLowerCase() + key, local + raw);
    };
    for (const p of def.parts) {
      const full = path + p.name;
      const at = { line: p.line, text: p.text };
      const defined = p.letter === 'X' ? definitionOf(p.model!, def) : undefined;
      // A process writes a bipolar transistor as a call. The file can have its ports without its content.
      const isEmpty =
        !defined ||
        (!(defined.parts.length || defined.unread.length) &&
          defined.ports.length === p.nodes.length);
      const kind = isEmpty && p.model !== undefined ? facts(p.model)?.kind : undefined;
      const bipolar =
        /[XN]/.test(p.letter) && kind === undefined && isEmpty
          ? bipolarCall(p.model!, p.nodes, defined?.ports)
          : undefined;
      const called = bipolar ? undefined : defined;
      const copies = copiesOf(p, called, above, frame, full);

      if (called) {
        if (called.ports.length !== p.nodes.length) {
          const n = `${full} has ${counted(p.nodes.length, 'node')}, and ${called.name} has ${counted(called.ports.length, 'port')}.`;
          remark(out.unread, p, n);
          continue;
        }
        if (holders.has(called)) {
          remark(out.unread, p, `${full} calls ${called.name} from inside ${called.name}.`);
          continue;
        }
        const extra = [...p.given.keys()].find((k) => k !== 'm' && !called.params.has(k));
        if (extra !== undefined)
          note(p, `${p.name} gives the parameter ${extra}, and ${called.name} does not have it.`);
        const map = new Map<string, string>();
        called.ports.forEach((port, i) => {
          const outer = nodeOf(p.nodes[i]);
          const key = keyOf(port);
          map.set(key, outer);
          if (isGlobal(key) && outer !== key && !hidden.has(`${called.name} ${key}`)) {
            hidden.add(`${called.name} ${key}`);
            wiringNote(
              p,
              `${port} is a global node, so ${called.name} uses it in place of its port ${port}.`,
            );
          }
        });
        if (closed && !isOnePart(called) && root.inner.get(called.name.toLowerCase()) === called) {
          // The global nodes of the circuit inside are terminals of the part too.
          const reached = new Map(called.ports.map((port) => [keyOf(port), port]));
          for (const [key, as] of globalsOf(called))
            if (!reached.has(key)) reached.set(key, key === '0' ? 'gnd' : as);
          const nodes = [...reached].map(([key, as]) =>
            isGlobal(key) ? node(key, as) : (map.get(key) ?? node(key, as)),
          );
          const { name: model } = called;
          const named = { model, ports: [...reached.values()] };
          out.others.push({ name: full, kind: 'X', nodes, ...named, copies, ...at });
          continue;
        }
        const inside = calledFrame(called, frame, p.given, full);
        for (const name of inside.unsure)
          note(
            p,
            `${p.name} sets ${name} from a name that ${called.name} has too. Use another name in one of them.`,
          );
        open(called, inside.frame, `${full}.`, map, copies, new Set([...holders, called]));
        continue;
      }

      const nodes = (bipolar ?? p).nodes.map(nodeOf);
      if (bipolar) {
        if (bipolar.assumed) {
          const key = `${p.model!.toLowerCase()} ${nodes.length}`;
          const why = defined
            ? `the ports of ${defined.name} do not name them`
            : `the file does not define ${p.model}`;
          const reads = listed(bipolar.assumed, 4);
          const found = assumed.get(key) ?? { st: p, parts: [], reads, why };
          assumed.set(key, found);
          found.parts.push(full);
        }
        out.others.push({ name: full, kind: 'Q', nodes, model: p.model, copies, ...at });
        continue;
      }
      if (isTransistor(p, def, kind)) {
        out.transistors.push(transistor(p, def, frame, full, nodes, copies));
        continue;
      }
      const letter = /[XN]/.test(p.letter) && (kind === 'R' || kind === 'C') ? kind : p.letter;
      // A name in the place of the value of an R, C or L is a parameter where the file gives one, and
      // otherwise a model.
      const byName =
        /[RCL]/.test(p.letter) &&
        p.value === undefined &&
        p.model !== undefined &&
        !modelOf(p.model, def) &&
        lookUp(p.model, frame) !== undefined;
      const model = p.model === undefined || byName ? {} : { model: p.model };
      const src = byName ? p.model : p.value;
      if (/[RCLVI]/.test(letter) && nodes.length >= 2) {
        out.elements.push({
          name: full,
          kind: letter as CircuitElement['kind'],
          between: [nodes[0], nodes[1]],
          ...(nodes.length > 2 ? { body: nodes.slice(2) } : {}),
          ...model,
          ...(src === undefined ? {} : { value: valued(p, `the value of ${full}`, src, frame) }),
          ...(p.varies ? { varies: true as const } : {}),
          copies,
          ...at,
        });
      } else {
        const type = p.model === undefined ? undefined : modelOf(p.model, def)?.type;
        const typed = type === undefined ? {} : { type };
        out.others.push({ name: full, kind: p.letter, nodes, ...model, ...typed, copies, ...at });
      }
    }
  };

  if (partCount(top) > MAX_PARTS) {
    remark(out.unread, top.parts[0], `${top.name || 'The top level'} has too many parts to open.`);
    return { ...out, complete: false };
  }
  const ports = new Map(top.ports.map((raw) => [keyOf(raw), node(keyOf(raw), raw)]));
  out.ports = [...ports.values()];
  const topFrame =
    top === root
      ? rootFrame
      : call
        ? calledFrame(top, rootFrame, call.given, call.name).frame
        : frameOf(top, rootFrame);
  open(
    top,
    topFrame,
    '',
    ports,
    call ? copiesOf(call, top, ONE, rootFrame, call.name) : ONE,
    new Set([top]),
  );

  // What a call gives the circuit is not seen when it is opened by itself.
  if (top !== root && !call)
    for (const def of [root, ...root.inner.values()])
      for (const p of def.parts) {
        if (p.letter !== 'X' || definitionOf(p.model!, def) !== top) continue;
        const frame = def === root ? rootFrame : frameOf(def, rootFrame);
        const other = [...top.params].find(([k, src]) => {
          const given = p.given.get(k);
          if (given === undefined || given === src) return false;
          const value = reading(given, frame).value;
          return value === undefined || value !== reading(src, topFrame).value;
        });
        if (other)
          note(
            p,
            `${p.name} calls ${top.name} with another value of ${other[0]}. The sizes here use the value in ${top.name} itself.`,
          );
      }
  if (copied) {
    const { st, parts } = copied;
    const [have, each] = parts.length > 1 ? ['have', 'each'] : ['has', 'it'];
    const what = `${have} mult and no m, so ${each} is one transistor`;
    note(st, `${listed(parts, 2)} ${what}. Write m for parallel copies.`);
  }
  for (const { st, parts, example } of impossible.values())
    note(st, `${example} is no size of this process. Check the units of ${listed([...parts], 6)}.`);
  for (const { st, parts, reads, why } of assumed.values())
    wiringNote(
      st,
      `The nodes of ${listed(parts, 2)} are read as ${reads}, because ${why}. ` +
        'For another order, name the ports c, b, e and s in a .subckt line.',
    );
  if (reader) {
    const fix =
      missing.size > 1 ? 'Paste the lines that set them.' : 'Paste the line that sets it.';
    const { line, text } = reader;
    const reason = `The file gives no value for ${listed([...missing], 2, 'other name')}. ${fix}`;
    out.notes.push({ line, text, reason, missing: [...missing] });
  }
  const names = new Set<string>();
  for (const p of [...out.transistors, ...out.elements, ...out.others]) {
    const key = p.name.toLowerCase();
    if (names.has(key))
      wiringNote(p, `Two components have the name ${p.name}. Give one of them another name.`);
    names.add(key);
  }
  out.questions = [...questions.values()];
  out.notes.sort((a, b) => a.line - b.line);
  out.unread.sort((a, b) => a.line - b.line);
  out.complete = !out.unread.length;
  return out;
}

/** Names as a list. Of more than `most` names it has the first ones and counts the others. */
function listed(names: readonly string[], most: number, other = 'other'): string {
  const shown =
    names.length > most ? [...names.slice(0, most), counted(names.length - most, other)] : names;
  const last = shown.at(-1)!;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${last}` : last;
}

const counted = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;
