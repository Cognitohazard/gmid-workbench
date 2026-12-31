// Flat ESLint config for the three packages: the pure-TS core (src/) with the command beside it (cli/), the
// circuit drawing (drawing/src) and the Svelte 5 web app (web/src, web/e2e). Style/formatting is prettier's job — this lints for
// correctness smells only, so the rule set stays close to the recommended presets.
import tseslint from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';

/**
 * The files that read the names in an expression, each with its reason. Every other file asks the tree
 * of the sheet (SheetNames in src/sheet/meaning.ts) what a name stands for and what depends on what,
 * so one rule answers both. A file that needs such an answer calls the tree and is not added here.
 */
const READS_NAMES = {
  'src/expr/index.ts': 'finds the names',
  'src/derive/width.ts': 'reads the definition of a derived quantity',
  'src/sheet/meaning.ts':
    'gives each name its meaning, and makes the graph of what depends on what',
  'src/sheet/calculate.ts': 'evaluates an expression, with the value of each name from the graph',
  'src/sheet/scalar.ts': 'evaluates an expression on values it is given',
  'src/sheet/circuit.ts': 'lists what a block whose sheet is not known would provide',
  'src/sheet/types.ts': 'puts the operating axes in order, which are not in the graph',
  'src/sheet/report.ts': 'says which name leaves an expression without a number',
  'src/sheet/items.ts': 'says which name leaves an expression without a number',
  'src/sheet/rangeset.ts': 'says which name leaves the value of a range end without a number',
  'src/sheet/solvecontext.ts': 'lists the names that a relation shows on the screen',
  'src/sheet/validate.ts':
    'finds a form that an expression is written in, and gives reasons in the order of the names',
  'src/sheet/properties.ts': 'reads the definition of a derived quantity',
  'src/derive/index.ts': 'reads the definition of a derived quantity',
  'src/derive/availability.ts': 'reads the definition of a derived quantity',
  'src/derive/readernotes.ts': 'reads the definition of a derived quantity',
  'src/lookup/index.ts': 'reads the definition of a derived quantity',
  'src/lookup/points.ts': 'reads the definition of a derived quantity',
  'src/qa/index.ts': 'reads the definition of a derived quantity',
  'src/series/index.ts': 'reads the definition of a derived quantity',
  'src/netlist/readers.ts': 'reads the definition of a derived quantity',
  'src/netlist/values.ts': 'evaluates a value of a SPICE netlist',
  'src/netlist/describe.ts': 'shows the expression that ties two sizes',
  'src/picker/index.ts': 'finds the requirements whose limit is a typed target',
  'src/sheet/file/convert/convert.ts': 'reads a sheet of the earlier form, which has no tree',
  'src/sheet/file/convert/oldlines.ts': 'reads a sheet of the earlier form, which has no tree',
};

/** The parts of the sheet file. Every other file takes what it needs from the index of the folder, so the
 *  screen and a script have the same functions. A test can read the example sheets. */
const VERSION_3 = {
  group: ['**/sheet/file/*', './file/*', '!**/*.fixtures'],
  message: 'Take this from src/sheet/file/index.ts, which is sheetFile outside the core.',
};

/** The conversion of a sheet of the earlier form. The type of its report is free to use. */
const CONVERSION = {
  group: ['./convert', './convert/*'],
  importNames: ['convertSheet'],
  message: 'Open a sheet with openSheet, which converts a sheet of the earlier form.',
};

export default tseslint.config(
  {
    ignores: [
      'dist/',
      'web/dist/',
      'data/',
      '.pdk/',
      '.pdkgen/',
      'release/',
      'web/test-results/',
      'web/playwright-report/',
      'tools/',
    ],
  },
  ...tseslint.configs.recommended,
  ...svelte.configs.recommended,
  {
    // .svelte components AND .svelte.ts rune modules are parsed by svelte-eslint-parser;
    // give it the TS parser for <script lang="ts"> blocks and TS module syntax.
    files: [
      'web/src/**/*.svelte',
      'web/src/**/*.svelte.ts',
      'web/src/**/*.svelte.js',
      'web/e2e/**/*.svelte',
    ],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    rules: {
      // `_`-prefixed parameters are the codebase's deliberate unused-arg idiom.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // Every {@html} in this app funnels through labels.ts (qLabel/qFormula), whose
      // contract is "always safe for {@html} — unknown input is HTML-escaped". The
      // sanitizer lives in ONE module rather than per-site suppressions; review any
      // new {@html} against that contract.
      'svelte/no-at-html-tags': 'off',
      // Panels render small, order-stable lists (params, rules, legend chips) where
      // index-keyed {#each} is the deliberate idiom; keys would add noise, not safety.
      'svelte/require-each-key': 'off',
    },
  },
  {
    // A value joins its unit with a no-break space (UNIT_SPACE), which a reviewer cannot see in
    // source: write it as UNIT_SPACE, the escape \u00a0 or &nbsp;, never as the character.
    files: [
      'src/**/*.ts',
      'cli/**/*.ts',
      'drawing/src/**/*.ts',
      'web/src/**/*.ts',
      'web/src/**/*.svelte',
      'web/e2e/**/*.ts',
    ],
    rules: {
      'no-irregular-whitespace': [
        'error',
        { skipStrings: false, skipTemplates: false, skipComments: false, skipRegExps: false },
      ],
    },
  },
  {
    files: ['src/**/*.ts', 'web/src/**/*.ts', 'web/src/**/*.svelte'],
    ignores: ['**/*.test.ts', '**/*.fixtures.ts', ...Object.keys(READS_NAMES)],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          "ImportSpecifier[imported.name='namesOf']",
          "MemberExpression[property.name='names'][object.property.name='compiled']",
          "MemberExpression[property.name='names'][object.name='compiled']",
          "MemberExpression[property.name='names'][object.callee.name='compileExpr']",
          "MemberExpression[property.name='names'][object.callee.property.name='compile']",
        ].map((selector) => ({
          selector,
          message:
            'Ask the names of the sheet (SheetNames) what an expression reads. READS_NAMES in eslint.config.js lists the files that read the names themselves.',
        })),
      ],
    },
  },
  {
    files: ['src/**/*.ts', 'web/src/**/*.ts', 'web/src/**/*.svelte'],
    // Its test asks every question of the web app about the lines of such a file.
    ignores: ['src/sheet/file/**', 'web/src/sheetjobs.test.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [VERSION_3] }] },
  },
  {
    // A sheet of the earlier form is read in one place, which opens it as a sheet file.
    files: ['src/sheet/file/*.ts'],
    ignores: ['src/sheet/file/open.ts', '**/*.test.ts', '**/*.fixtures.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [CONVERSION] }] },
  },
  {
    // The unit check warns of decibels beside a ratio, and the functions that change a file read the
    // same scale of a value. It has one definition, and that reads the names of a file.
    files: ['src/sheet/units.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ ...VERSION_3, group: [...VERSION_3.group, '!./file/scale'] }] },
      ],
    },
  },
  {
    // A message names a statement as the sheet file writes it.
    files: ['src/sheet/laws.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ ...VERSION_3, group: [...VERSION_3.group, '!./file/names'] }] },
      ],
    },
  },
  {
    // A requirement that was typed as a line has a name that follows from the line. The label shows what it
    // limits in place of that name.
    files: ['src/sheet/labels.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ ...VERSION_3, group: [...VERSION_3.group, '!./file/typed'] }] },
      ],
    },
  },
  {
    // Any program can use the circuit drawing by itself, so it reads nothing of the workbench.
    files: ['drawing/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\.(/|$)|vitest$)',
              message: 'The circuit drawing imports only its own files.',
            },
          ],
        },
      ],
    },
  },
  {
    // eval.ts puts a result together from what the searches find, so it reads their files.
    files: ['src/sheet/{search,fromsizes,solvecontext}.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [VERSION_3, { group: ['./eval'] }] }],
    },
  },
);
