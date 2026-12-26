// A SPICE file as its circuits: every subcircuit that it defines, and the lines outside them, each
// with its parts, parameters and models as written. It follows ngspice, and the comments with which
// xschem marks the top circuit. It knows no process and opens no other file.

import { spiceModelFacts } from '../sheet/spiceprocess';
import { bipolarInName, mosCall } from './otherpart';
import { definitionOf, modelOf, openedBy, partOf } from './parts';
import { openedAt, statements, wordsOf, type Word } from './text';
import type { Definition, PartLine, SpiceCircuitSummary, SpiceFile, Statement } from './types';

/** The statements that describe no circuit: analyses, outputs, starting values and options. The second
 *  line has those that only other simulators know, such as the `.backanno` that LTspice writes. */
const UNUSED = new RegExp(
  '^\\.(ac|dc|tran|op|noise|tf|sens|disto|pz|sp|hb|pss|save|print|plot|probe|four|fourier|meas|measure|ic|nodeset|temp|width|step|data|enddata|title|end|csparam|func|option|options|opt|include|inc|incl|lib' +
    '|acmatch|dcmatch|fft|lin|stim|graph|wave|net|backanno|savebias|loadbias|ferret|mc|wcase|watch|protect|prot|unprotect|unprot)$',
);

/** The directories in which an installed open process keeps its models and its standard cells. */
const PROCESS_FILES = /\/libs\.(tech|ref)\//;

/** The analyses that name the source they move, as a statement or as a command of ngspice. */
const MOVES = /^\.?(dc|tf|noise|alter)\s/i;

export const definition = (name: string, outer?: Definition): Definition => ({
  name,
  ports: [],
  params: new Map(),
  models: new Map(),
  parts: [],
  unread: [],
  inner: new Map(),
  ...(outer ? { outer } : {}),
});

/** Whether the first line of a file reads as a part and not as a title: it has a parameter, a value
 *  that no title is likely to end with, the name of a subcircuit or a model of the file, or a node that
 *  the other parts use too. */
function looksLikePart(st: Statement, root: Definition): boolean {
  const p = partOf(st, root);
  if ('reason' in p) return false;
  const value = /[VIRCL]/.test(p.letter) && p.value !== undefined && /\d/.test(p.value);
  const joined = new Set(['0', ...root.parts.flatMap((o) => o.nodes.map((w) => w.toLowerCase()))]);
  return (
    p.given.size > 0 ||
    (value && (/\d/.test(p.name) || !/^\d+$/.test(p.value!))) ||
    (p.model !== undefined && !!(definitionOf(p.model, root) ?? modelOf(p.model, root))) ||
    (/\d/.test(p.name) && p.nodes.some((w) => joined.has(w.toLowerCase())))
  );
}

/** Whether a part is one transistor: an `M`, or a call on four nodes that opens no subcircuit. A process names
 *  the model of such a call as a transistor, or the call has a length and a width. Neither the name of the model
 *  nor the ports in the file may say something else. `kind` is what is known of the model. */
export function isTransistor(p: PartLine, def: Definition, kind: string | undefined): boolean {
  if (p.letter === 'M') return true;
  if (!/[XN]/.test(p.letter) || p.nodes.length !== 4) return false;
  if (openedBy(p, def)) return false;
  if (kind !== undefined) return kind === 'mos';
  const stated = p.letter === 'X' ? definitionOf(p.model!, def) : undefined;
  if (stated && !mosCall(p.nodes, stated.ports)) return false;
  return p.given.has('l') && p.given.has('w') && !bipolarInName(p.model!);
}

/** Whether a part is one transistor, by what the process cards say of its model. */
const known = (p: PartLine, def: Definition): boolean =>
  isTransistor(p, def, p.model === undefined ? undefined : spiceModelFacts(p.model)?.kind);

/** The transistors of each definition, those of the subcircuits it calls included, and its calls. */
function summaries(root: Definition): SpiceCircuitSummary[] {
  type Sum = { transistors: number; calls: Set<Definition> };
  const sums = new Map<Definition, Sum>();
  const of = (d: Definition): Sum => {
    const hit = sums.get(d);
    if (hit) return hit;
    const sum: Sum = { transistors: 0, calls: new Set() };
    // Entered before its calls are counted, so a circuit that calls itself is counted once.
    sums.set(d, sum);
    let transistors = 0;
    for (const p of d.parts) {
      const called = p.letter === 'X' ? definitionOf(p.model!, d) : undefined;
      if (called) sum.calls.add(called);
      if (known(p, d)) transistors++;
      else if (called) transistors += of(called).transistors;
    }
    sum.transistors = transistors;
    return sum;
  };
  return [root, ...root.inner.values()]
    .filter((d) => d !== root || d.parts.length || d.name)
    .map((d) => {
      const { transistors, calls } = of(d);
      return {
        name: d.name,
        ...(d === root ? { top: true as const } : {}),
        ports: d.ports,
        transistors,
        calls: [...calls].map((c) => c.name),
      };
    });
}

/** The circuits that the file can be about, and the one to open first (SpiceFile). */
function candidatesOf(
  circuits: SpiceCircuitSummary[],
  root: Definition,
): Pick<SpiceFile, 'proposed' | 'candidates'> {
  const withTransistors = circuits.filter((c) => c.transistors);
  const called = new Set(circuits.flatMap((c) => c.calls.filter((n) => n !== c.name)));
  const uncalled = withTransistors.filter((c) => !called.has(c.name));
  const [pick] = [...(uncalled.length ? uncalled : withTransistors)].sort(
    (a, b) => b.transistors - a.transistors,
  );
  if (!pick) {
    // A subcircuit can have ports and no content, where it only states the ports of a part.
    const filled = [root, ...root.inner.values()].find((d) => d.parts.length) ?? circuits[0];
    return { ...(filled ? { proposed: filled.name } : {}), candidates: [] };
  }
  // A testbench holds sources and calls, and no transistor of its own.
  const isBench =
    root.parts.some((p) => /[VI]/.test(p.letter)) && !root.parts.some((p) => known(p, root));
  /** The circuits that `c` stands for: those in a testbench, with the testbench where it has several. */
  const meant = (c: SpiceCircuitSummary): SpiceCircuitSummary[] => {
    const inside = withTransistors.filter((i) => c.top && isBench && c.calls.includes(i.name));
    return inside.length === 1 ? inside : [c, ...inside];
  };
  const candidates = new Set((uncalled.length ? uncalled : [pick]).flatMap(meant));
  return { proposed: meant(pick)[0].name, candidates: [...candidates].map((c) => c.name) };
}

/**
 * Read a SPICE file as ngspice and xschem write it. Each line of the file is a comment, or it is
 * used, or it is counted as unused, or it is listed as unread with its reason. `spiceCircuit` opens
 * one of its circuits.
 */
export function readSpice(text: string): SpiceFile {
  const root = definition('');
  const file: SpiceFile = {
    circuits: [],
    candidates: [],
    unused: 0,
    unusedLines: [],
    files: [],
    unread: [],
    root,
    globals: new Set(),
  };
  /** The subcircuits that are open, innermost last, each with the statement that opened it. */
  const open: { def: Definition; st: Statement }[] = [];
  /** The lines of each definition that state its parts, read once every model is known. */
  const lines = new Map<Definition, Statement[]>([[root, []]]);
  /** The words of the analyses, which name the sources that they move. */
  const moved = new Set<string>();
  let conditions = 0;
  let control = false;
  const all = statements(text);
  const spectre = all.find((st) => /^simulator\s+lang\s*=\s*spectre\b/i.test(st.text));
  if (spectre) {
    const reason = 'This is a Spectre netlist, which is not read yet. Write the netlist as SPICE.';
    root.unread.push({ ...spectre, reason });
    return { ...file, unread: root.unread };
  }
  // The first line of a file is its title, unless a statement stands there, as in a file made to be
  // included in another.
  const firstLine = text.split(/\r\n|\r|\n/, 1)[0].trim();
  const title = all[0]?.line === 1 && !/^(\.|\*)/.test(firstLine) ? all.shift() : undefined;

  for (const st of all) {
    const def = open[open.length - 1]?.def ?? root;
    const unread = (reason: string): void => void def.unread.push({ ...st, reason });
    const word = /^\S*/.exec(st.text)![0].toLowerCase();
    if (MOVES.test(st.text)) for (const w of st.text.toLowerCase().split(/[\s,()]+/)) moved.add(w);
    const unused = (): void => {
      file.unused++;
      file.unusedLines.push(st.line);
    };
    if (control || word === '.control') {
      unused();
      control = word !== '.endc';
      continue;
    }
    if (word === '**.subckt') {
      const words = openedAt(wordsOf(st.text) ?? [], 2);
      root.name ||= words[1]?.text ?? '';
      if (!root.ports.length) root.ports = plainOf(words.slice(2));
      continue;
    }
    if (word === '.if') conditions++;
    if (word === '.endif') conditions = Math.max(0, conditions - 1);
    if (/^\.(if|elseif|else|endif)$/.test(word) || UNUSED.test(word)) {
      unused();
      if (/^\.(include|inc|incl|lib)$/.test(word)) {
        const [, name, section] = wordsOf(st.text) ?? [];
        const path = (name?.text ?? '').replace(/^["']|["']$/g, '');
        const library = section !== undefined || PROCESS_FILES.test(path);
        file.files.push({ ...st, path, ...(library ? { library } : {}) });
        // Inside a subcircuit, a file that is no library adds parts to it.
        if (open.length && !library)
          unread('This line reads parts from another file. Paste them in its place.');
      } else if (/^\.(option|options|opt)$/.test(word))
        file.scale = wordsOf(st.text)?.find((w) => w.key === 'scale')?.text ?? file.scale;
      continue;
    }
    if (conditions) {
      unread(
        'The line stands between .if and .endif, which are not read. Keep only the lines that apply.',
      );
      continue;
    }
    if (!word.startsWith('.')) {
      lines.get(def)!.push(st);
      continue;
    }
    const words = wordsOf(st.text);
    if (!words) {
      unread('A parenthesis, a brace or a quotation mark is not closed.');
      continue;
    }
    switch (word) {
      case '.subckt':
      case '.macro': {
        const [, name, ...rest] = openedAt(words, 2);
        if (!name || name.key !== undefined) {
          unread('A subcircuit needs a name.');
          break;
        }
        const sub = definition(name.text, def);
        // CDL can write a slash between the inputs and the outputs.
        sub.ports = plainOf(rest).filter((w) => w !== '/');
        for (const w of rest) if (w.key !== undefined) sub.params.set(w.key, w.text);
        lines.set(sub, []);
        const key = name.text.toLowerCase();
        const first = def.inner.get(key);
        if (first)
          first.unread.push({
            ...st,
            reason: `The file defines ${name.text} twice, and the first definition is used.`,
          });
        else def.inner.set(key, sub);
        open.push({ def: sub, st });
        break;
      }
      case '.ends':
      case '.eom':
        if (!open.pop()) unread('This line closes a subcircuit, and none is open.');
        break;
      case '.param':
      case '.params':
      case '.parameters': {
        const stray = words.slice(1).find((w) => w.key === undefined);
        if (stray)
          unread(`The word ${stray.text} is not understood. Put an expression in quotation marks.`);
        if (words.some((w) => w.key !== undefined && !/^[a-z_]/.test(w.key)))
          unread('A parameter needs a name.');
        // A value with a word after it may be half of an expression, so it is not read.
        words.forEach((w, i) => {
          if (w.key !== undefined && !(words[i + 1] && words[i + 1].key === undefined))
            def.params.set(w.key, w.text);
        });
        break;
      }
      case '.model': {
        const name = words[1]?.text.toLowerCase().replace(/\.\d+$/, '');
        const type = /^\w*/.exec(words[2]?.text.toLowerCase() ?? '')![0];
        if (!name || !type) {
          unread('A model needs a name and a type.');
          break;
        }
        const p = /^p(mos|soi)/.test(type) || (type === 'vdmos' && /\bpchan\b/i.test(st.text));
        const mos = /^[np](mos|soi)|^vdmos$/.test(type);
        // Of two models with one name, ngspice uses the first.
        if (!def.models.has(name))
          def.models.set(name, { type, ...(mos ? { polarity: p ? 'p' : 'n' } : {}) });
        break;
      }
      case '.global':
        for (const w of plainOf(words.slice(1))) file.globals.add(w.toLowerCase());
        break;
      default:
        unread(`The statement ${word} is not known.`);
    }
  }
  for (const { def, st } of open)
    def.unread.push({
      ...st,
      reason: `The subcircuit ${def.name} has no .ends line. Add it after its last part.`,
    });
  for (const [def, sts] of lines)
    for (const st of sts) {
      const p = partOf(st, def);
      if ('reason' in p) def.unread.push({ ...st, reason: p.reason });
      else def.parts.push(p);
    }
  if (title && looksLikePart(title, root))
    root.unread.push({
      ...title,
      reason: 'SPICE takes the first line as the title. If it is a component, put a line above it.',
    });
  for (const p of root.parts)
    if (/[VI]/.test(p.letter) && moved.has(p.name.toLowerCase())) p.varies = true;
  file.unread = [...lines.keys()].flatMap((d) => d.unread).sort((a, b) => a.line - b.line);
  file.circuits = summaries(root);
  return { ...file, ...candidatesOf(file.circuits, root) };
}

/** The words that stand alone, `params:` left out. */
function plainOf(words: Word[]): string[] {
  return words.flatMap((w) => (w.key === undefined && !/^params:$/i.test(w.text) ? [w.text] : []));
}
