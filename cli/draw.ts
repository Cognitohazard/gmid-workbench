// The command that draws a netlist: `node dist/draw.mjs amp.sp amp.svg`. It writes the schematic to a file
// and prints the report as JSON, so that a program can read what the netlist left open. An error goes to
// the standard error output.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { schematicOf, type SchematicOptions } from './schematic';

const USAGE = `Usage: node draw.mjs <netlist> <picture.svg> [options]

Draws the schematic of a SPICE or CDL netlist, and prints a report as JSON.

  --circuit <name>   The circuit to draw. Without it, the command takes the largest one
                     that no other circuit calls.
  --nmos <model>     This model is an n-channel transistor. You can repeat the option.
  --pmos <model>     This model is a p-channel transistor. You can repeat the option.
  --sizes            Writes the size of each part under its name: W/L of a transistor in µm
                     and its number of copies, or the value of a component.
  --no-symmetry      Matched transistors can stand off the axis of their amplifier, where
                     that makes the lines shorter.
  --no-gate-lines    No line runs through a transistor to join the gates of a row.
  --line-jumps       A small arc takes a line over each line that it crosses and does not join.
  --help             Shows this text.

The exit code is 0 where the picture was drawn and shows what was read, 1 where it does
not or nothing was drawn, and 2 for a mistake in the arguments. A line of the netlist
that the picture leaves out is in the report, under "unread".
`;

interface Asked extends SchematicOptions {
  readonly netlist: string;
  readonly picture: string;
}

/** What the arguments ask for, or nothing where they ask for the usage. It throws on a mistake in them. */
function askedBy(args: string[]): Asked | undefined {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      circuit: { type: 'string' },
      nmos: { type: 'string', multiple: true, default: [] },
      pmos: { type: 'string', multiple: true, default: [] },
      sizes: { type: 'boolean', default: false },
      'no-symmetry': { type: 'boolean', default: false },
      'no-gate-lines': { type: 'boolean', default: false },
      'line-jumps': { type: 'boolean', default: false },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return undefined;
  const [netlist, picture, ...more] = positionals;
  if (picture === undefined || more.length)
    throw new Error('Give the netlist and the file for the picture.');
  return {
    netlist,
    picture,
    ...(values.circuit === undefined ? {} : { circuit: values.circuit }),
    types: Object.fromEntries([
      ...values.nmos.map((model) => [model, 'n'] as const),
      ...values.pmos.map((model) => [model, 'p'] as const),
    ]),
    sizes: values.sizes,
    style: {
      symmetry: !values['no-symmetry'],
      gateLines: !values['no-gate-lines'],
      lineJumps: values['line-jumps'],
    },
  };
}

/** What `work` gives. Where it throws, the command ends with its message, `more` and an exit code. */
function orEnd<T>(work: () => T, code: number, more = ''): T {
  try {
    return work();
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n${more}`);
    process.exit(code);
  }
}

const asked = orEnd(() => askedBy(process.argv.slice(2)), 2, `\n${USAGE}`);
if (asked) {
  const { netlist, picture, ...options } = asked;
  const text = orEnd(() => readFileSync(netlist, 'utf8'), 1);
  const { svg, report, problem } = schematicOf(text, options);
  if (svg !== undefined) orEnd(() => writeFileSync(picture, svg), 1);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (problem !== undefined) {
    process.stderr.write(`${problem}\n`);
    process.exitCode = 1;
  }
} else process.stdout.write(USAGE);
