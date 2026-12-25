// Check the structure of the code (npm run structure):
//   - a file imports only from its own layer and from the layers below it (scripts/layers.mjs);
//   - no files import each other in a circle;
//   - no file and no exported function is unused (Knip, set up in knip.json).
// Test files and fixtures are left out of the first two. Knip follows the imports of the web app too,
// so it needs the packages of web/ installed.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { ALLOWED_CIRCLES, ALLOWED_IMPORTS, LAYERS } from './layers.mjs';

/** The folders with the sources of the three packages and of the command that draws a netlist. */
const SOURCES = ['src', 'drawing/src', 'cli', 'web/src'];
/** The packages that others import by name. Each one lists its entry files in its package.json. */
const PACKAGES = ['.', 'drawing'];

const isFile = (path) => existsSync(path) && statSync(path).isFile();

/** The file that each package name stands for, such as `@gmid/mostab-core`. */
function packageEntries(root) {
  const entries = new Map();
  for (const folder of PACKAGES) {
    const manifest = join(root, folder, 'package.json');
    if (!isFile(manifest)) continue;
    const { name, exports } = JSON.parse(readFileSync(manifest, 'utf8'));
    for (const [path, file] of Object.entries(exports)) {
      entries.set(name + path.slice(1), join(folder, file));
    }
  }
  return entries;
}

/** The code of a file. For a Svelte file it is each script block, on the lines where it stands. */
function codeOf(file) {
  const text = readFileSync(file, 'utf8');
  if (!file.endsWith('.svelte')) return text;
  const newlines = (part) => part.replace(/[^\n]/g, '');
  let code = '';
  let end = 0;
  for (const m of text.matchAll(/(<script(?:"[^"]*"|'[^']*'|[^>"'])*>)([\s\S]*?)<\/script\s*>/g)) {
    code += newlines(text.slice(end, m.index) + m[1]) + m[2] + ';';
    end = m.index + m[0].length;
  }
  return code;
}

/** What a file imports or passes on, as it is written: the path, its line, and if it is only types. */
function importsIn(file) {
  const source = ts.createSourceFile(file, codeOf(file), ts.ScriptTarget.Latest, true);
  const found = [];
  const add = (node, path, typeOnly) => {
    if (!path || !ts.isStringLiteralLike(path)) return;
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    found.push({ path: path.text, line, typeOnly });
  };
  const allTypes = (names) =>
    !!names &&
    (ts.isNamedImports(names) || ts.isNamedExports(names)) &&
    names.elements.length > 0 &&
    names.elements.every((e) => e.isTypeOnly);
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const typeOnly = clause?.isTypeOnly || (!clause?.name && allTypes(clause?.namedBindings));
      add(node, node.moduleSpecifier, !!typeOnly);
    } else if (ts.isExportDeclaration(node)) {
      add(node, node.moduleSpecifier, node.isTypeOnly || allTypes(node.exportClause));
    } else if (ts.isImportTypeNode(node)) {
      add(node, ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined, true);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node, node.arguments[0], false);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Every import between the sources: the file, the file that it imports, the line, and if it is only types. */
function readImports(root) {
  const entries = packageEntries(root);
  const resolve = (from, path) => {
    if (!path.startsWith('.')) return entries.get(path);
    // A worker is imported with a query, as in './sheet.worker.ts?worker'.
    const plain = join(dirname(from), path.split('?')[0]);
    return [
      plain,
      `${plain}.ts`,
      plain.replace(/\.js$/, '.ts'),
      `${plain}.svelte`,
      join(plain, 'index.ts'),
    ].find((p) => isFile(join(root, p)));
  };
  const files = SOURCES.filter((folder) => existsSync(join(root, folder)))
    .flatMap((folder) =>
      readdirSync(join(root, folder), { recursive: true }).map((name) => join(folder, name)),
    )
    .filter((f) => /\.(ts|svelte)$/.test(f) && !/\.(test|fixtures|d)\.ts$/.test(f))
    .sort();
  const imports = files.flatMap((file) =>
    importsIn(join(root, file)).flatMap(({ path, line, typeOnly }) => {
      const to = resolve(file, path);
      return to && to !== file ? [{ file, to, line, typeOnly }] : [];
    }),
  );
  return { files, imports };
}

/** What breaks the order of the layers. */
function layerFaults({ files, imports }, layers, allowed) {
  const rankOf = (file) =>
    layers.findIndex(({ parts }) => parts.some((p) => file === p || file.startsWith(`${p}/`)));
  const faults = files
    .filter((file) => rankOf(file) < 0)
    .map(
      (file) =>
        `${file} is in no layer.\n` +
        '  Add it, or its folder, to LAYERS in scripts/layers.mjs, in the lowest layer that has everything it imports.',
    );
  const upward = new Map();
  for (const one of imports) {
    const [from, to] = [rankOf(one.file), rankOf(one.to)];
    const key = `${one.file} ${one.to}`;
    if (from >= 0 && to > from && !upward.has(key)) upward.set(key, { ...one, from, rank: to });
  }
  const isAllowed = (one) => allowed.some((a) => a.file === one.file && a.imports === one.to);
  for (const one of upward.values()) {
    if (isAllowed(one)) continue;
    faults.push(
      `${one.file}:${one.line} imports ${one.to}, which is in a higher layer.\n` +
        `  ${one.file} is in the layer "${layers[one.from].name}", and ${one.to} is in "${layers[one.rank].name}".\n` +
        '  Move the part that both need down, to the layer of the file that imports it or lower. ' +
        'If it is already defined lower, import it from there. ' +
        'If neither is possible, ask the reviewer if this file belongs in a higher layer.',
    );
  }
  for (const a of allowed) {
    if (upward.has(`${a.file} ${a.imports}`)) continue;
    faults.push(
      `${a.file} no longer imports ${a.imports} from a higher layer.\n` +
        '  Remove this case from ALLOWED_IMPORTS in scripts/layers.mjs.',
    );
  }
  for (const part of layers.flatMap((l) => l.parts)) {
    if (files.some((file) => file === part || file.startsWith(`${part}/`))) continue;
    faults.push(`${part} has no source file.\n  Remove it from LAYERS in scripts/layers.mjs.`);
  }
  return faults;
}

/** The groups of files that all reach each other through imports, by Tarjan's algorithm. */
function circlesOf(graph) {
  const index = new Map();
  const low = new Map();
  const stack = [];
  const circles = [];
  const visit = (file) => {
    index.set(file, index.size);
    low.set(file, index.get(file));
    stack.push(file);
    for (const to of graph.get(file)?.keys() ?? []) {
      if (!index.has(to)) {
        visit(to);
        low.set(file, Math.min(low.get(file), low.get(to)));
      } else if (stack.includes(to)) {
        low.set(file, Math.min(low.get(file), index.get(to)));
      }
    }
    if (low.get(file) !== index.get(file)) return;
    const group = stack.splice(stack.indexOf(file));
    if (group.length > 1) circles.push(group.sort());
  };
  for (const file of graph.keys()) if (!index.has(file)) visit(file);
  return circles;
}

/** The shortest way along the imports from one file to another. */
function shortestPath(graph, from, to) {
  const paths = [[from]];
  const seen = new Set([from]);
  for (const path of paths) {
    const last = path.at(-1);
    if (last === to) return path;
    for (const next of graph.get(last)?.keys() ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      paths.push([...path, next]);
    }
  }
  return undefined;
}

/** The files that import each other in a circle. An import of only types is gone when the code is
 *  built, so it makes no circle. */
function circleFaults({ files, imports }, allowed) {
  const graph = new Map(files.map((file) => [file, new Map()]));
  for (const { file, to, line, typeOnly } of imports) {
    const of = graph.get(file);
    if (!typeOnly && !of.has(to)) of.set(to, line);
  }
  const circles = circlesOf(graph);
  const holds = (group, part) => part.every((file) => group.includes(file));
  const faults = [];
  for (const circle of circles) {
    if (allowed.some((group) => holds(group, circle))) continue;
    // The shortest loop with an import that is not inside one allowed group.
    const inOneGroup = (a, b) => allowed.some((group) => holds(group, [a, b]));
    const loop = circle
      .flatMap((file) =>
        [...graph.get(file).keys()]
          .filter((to) => circle.includes(to) && !inOneGroup(file, to))
          .map((to) => [file, ...shortestPath(graph, to, file)]),
      )
      .reduce((a, b) => (b.length < a.length ? b : a));
    const steps = loop
      .slice(1)
      .map((to, i) => `    ${loop[i]}:${graph.get(loop[i]).get(to)} imports ${to}`);
    const others = circle.filter((file) => !loop.includes(file));
    faults.push(
      `${loop.length - 1} files import each other in a circle.\n${steps.join('\n')}\n` +
        (others.length ? `  In the same circle: ${others.join(', ')}\n` : '') +
        '  Move the part that they share into a file of its own, or pass the value in as an argument. ' +
        'If a file needs only types from another one, write "import type".',
    );
  }
  for (const group of allowed) {
    if (circles.some((circle) => holds(circle, group))) continue;
    const left = circles.filter((circle) => holds(group, circle));
    faults.push(
      `These files are no longer all in one circle: ${group.join(', ')}\n` +
        (left.length
          ? `  In ALLOWED_CIRCLES in scripts/layers.mjs, replace the group with what is left: ${left.map((c) => c.join(', ')).join('; and ')}`
          : '  Remove the group from ALLOWED_CIRCLES in scripts/layers.mjs.'),
    );
  }
  return faults;
}

/** What breaks the rules on layers and circles in the sources under `root`, each with what to do. */
export function structureFaults(root, { layers, allowedImports, allowedCircles }) {
  const code = readImports(root);
  return [...layerFaults(code, layers, allowedImports), ...circleFaults(code, allowedCircles)];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const faults = structureFaults(root, {
    layers: LAYERS,
    allowedImports: ALLOWED_IMPORTS,
    allowedCircles: ALLOWED_CIRCLES,
  });
  for (const fault of faults) console.error(`${fault}\n`);
  console.log(
    faults.length ? `Layers and circles: ${faults.length} to fix.` : 'Layers and circles: passed.',
  );

  const knip = spawnSync(
    process.execPath,
    [
      join(root, 'node_modules/knip/bin/knip.js'),
      '--include=exports,files',
      '--treat-config-hints-as-errors',
    ],
    { cwd: root, stdio: 'inherit' },
  );
  if (knip.status === 0) console.log('Unused code: passed.');
  else if (knip.status === 1) {
    console.error(
      '\nUnused code: nothing uses the files or exports that Knip lists above.\n' +
        '  Delete each one, with the code that only it uses. If its own file uses an export, remove only the word "export".\n' +
        '  If a tool starts a listed file by its path, add that file to "entry" in knip.json.\n' +
        '  If Knip lists a configuration hint, correct that line of knip.json.',
    );
  } else console.error('\nKnip did not finish. Run npm ci at the root and in web/, and try again.');
  process.exitCode = faults.length || knip.status !== 0 ? 1 : 0;
}
