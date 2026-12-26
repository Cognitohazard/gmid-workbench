// The command for device tables: `node dist/table.mjs pack nfet.csv` makes the file that the app reads part by
// part, nfet.gmid, and `node dist/table.mjs csv nfet.gmid` gives the CSV again. An error goes to the standard
// error output.

import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import {
  csvOf,
  importMostab,
  openTableFile,
  tableFileOf,
  tableFileStart,
  tableIn,
  valuesHash,
  type Bytes,
  type DeviceTable,
  type ImportError,
} from '../src';

const USAGE = `Usage: node table.mjs pack <table.csv>...
       node table.mjs csv <table.gmid>...

pack makes a table file (.gmid) from each CSV of a device table, and writes it beside
the CSV. The app opens such a file at once and reads only the parts that it needs.
The command reads the file back and compares every number before it gives the file its
name. The CSV stays.

csv gives the CSV of each table file again, with every header line and every number.
It does not replace a file that is there.

The exit code is 0 where every file was made, 1 where one was not, and 2 for a mistake
in the arguments.
`;

/** How much of a file is written at a time. Node writes no more than 2 GB at once. */
const PIECE = 2 ** 28;

/** A file that is open to be read. */
function reading<T>(path: string, use: (file: Bytes) => T): T {
  const fd = openSync(path, 'r');
  try {
    const { size } = fstatSync(fd);
    return use({
      length: size,
      subarray: (from, to) => {
        const out = new Uint8Array(to - from);
        let done = 0;
        while (done < out.length) {
          const n = readSync(fd, out, done, Math.min(PIECE, out.length - done), from + done);
          if (n === 0) break;
          done += n;
        }
        return out.subarray(0, done);
      },
    });
  } finally {
    closeSync(fd);
  }
}

/** Writes a file under another name, and gives it its own name when `check` finds no fault in it. A run that
 *  stops leaves no file that looks complete. */
function write(path: string, pieces: Iterable<Uint8Array>, check: (path: string) => void): void {
  const part = `${path}.part`;
  try {
    const fd = openSync(part, 'w');
    try {
      for (const piece of pieces)
        for (let at = 0; at < piece.length;)
          at += writeSync(fd, piece, at, Math.min(PIECE, piece.length - at));
    } finally {
      closeSync(fd);
    }
    check(part);
    renameSync(part, path);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}

const refused = (errors: readonly ImportError[]): Error =>
  new Error(errors.map((e) => e.message).join(' '));

/** Uses the table of a table file, whose parts are read when they are asked for. */
const opening = <T>(path: string, use: (table: DeviceTable) => T): T =>
  reading(path, (file) => {
    const start = tableFileStart(file.subarray(0, 64));
    if (!start.ok) throw refused(start.errors);
    const opened = openTableFile(file.subarray(0, start.size), file.length, {
      filename: basename(path),
    });
    if (!opened.ok) throw refused(opened.errors);
    const { table, at } = opened;
    return use(
      tableIn(table, {
        read: (from, to) => file.subarray(at + from, at + to) as Uint8Array<ArrayBuffer>,
        isInMemory: false,
      }),
    );
  });

/** The name of the file beside `path` with another ending. */
const beside = (path: string, ending: string): string =>
  path.replace(/(\.mostab)?\.[^./\\]+$/i, '') + ending;

/** Makes the table file of a CSV. */
function pack(path: string): string {
  const table = reading(path, (file) => {
    const result = importMostab(file, { filename: basename(path) });
    if (!result.ok) throw refused(result.errors);
    return result.dataset.tables[0];
  });
  const target = beside(path, '.gmid');
  write(target, tableFileOf(table), (made) =>
    opening(made, (back) => {
      // A copy of the grid doesn't have the hash of the import, so this one comes from the values in the file.
      if (valuesHash({ ...back.grid }) !== valuesHash(table.grid))
        throw new Error('The numbers in the new file are not those of the CSV.');
    }),
  );
  return target;
}

/** Makes the CSV of a table file. */
function unpack(path: string): string {
  const target = beside(path, '.csv');
  if (existsSync(target)) throw new Error(`${target} is there already.`);
  opening(path, (table) => {
    const encoder = new TextEncoder();
    const pieces = function* (): Generator<Uint8Array> {
      for (const text of csvOf(table)) yield encoder.encode(text);
    };
    write(target, pieces(), () => {});
  });
  return target;
}

const COMMANDS = new Map([
  ['pack', pack],
  ['csv', unpack],
]);

/** Runs the command, and gives its exit code. */
function run(args: string[]): number {
  let command: ((path: string) => string) | undefined;
  let paths: string[];
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { help: { type: 'boolean' } },
    });
    if (values.help) {
      process.stdout.write(USAGE);
      return 0;
    }
    const [name = '', ...rest] = positionals;
    command = COMMANDS.get(name);
    paths = rest;
    if (!command) throw new Error(`Say pack or csv first${name ? `, and not ${name}` : ''}.`);
    if (!paths.length) throw new Error('Name one file or more.');
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  let code = 0;
  for (const path of paths) {
    try {
      process.stdout.write(`${command(path)}\n`);
    } catch (e) {
      process.stderr.write(`${path}: ${(e as Error).message}\n`);
      code = 1;
    }
  }
  return code;
}

process.exitCode = run(process.argv.slice(2));
