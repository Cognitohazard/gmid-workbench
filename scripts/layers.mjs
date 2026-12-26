// The layers of the code, and the imports that break a rule of scripts/structure.mjs and stay
// allowed. The two lists of allowed cases only get shorter: the check also refuses a case that is
// in a list and no longer in the code.

/**
 * The layers, lowest first. A file imports only from its own layer and from the layers below it. A
 * part is a file, or a folder with everything in it. A new file or folder that no part covers is
 * refused, so its author decides where it belongs.
 */
export const LAYERS = [
  {
    name: 'basics',
    parts: [
      'src/types.ts',
      'src/constants.ts',
      'src/namespace.ts',
      'src/condition.ts',
      'src/decimal.ts',
      'src/finger.ts',
      'src/formerhash.ts',
      'src/hash.ts',
      'src/units',
      'src/expr',
      'src/grid',
      'src/parse',
    ],
  },
  {
    name: 'tables and one device',
    parts: [
      'src/read',
      'src/derive',
      'src/lookup',
      'src/device',
      'src/qa',
      'src/import',
      'src/tablefile',
      'src/series',
      'src/demo',
    ],
  },
  {
    name: 'a sheet and its circuit',
    parts: ['src/sheet', 'src/netlist', 'src/smallsignal', 'src/content.ts', 'drawing/src'],
  },
  {
    name: 'several conditions, and routines that try values',
    parts: ['src/corners', 'src/find', 'src/picker'],
  },
  { name: 'the public API', parts: ['src/index.ts'] },
  { name: 'the app and the command', parts: ['web/src', 'cli'] },
];

/** The imports from a higher layer that stay allowed. */
export const ALLOWED_IMPORTS = [
  { file: 'src/qa/index.ts', imports: 'src/corners/index.ts' },
  { file: 'src/qa/index.ts', imports: 'src/netlist/tablelines.ts' },
];

/** The groups of files that import each other in a circle and stay allowed. */
export const ALLOWED_CIRCLES = [
  ['src/units/display.ts', 'src/units/index.ts'],
  ['src/derive/availability.ts', 'src/derive/index.ts', 'src/derive/readernotes.ts'],
  ['src/sheet/forms.ts', 'src/sheet/voltages.ts'],
  [
    'src/sheet/capacitance.ts',
    'src/sheet/gate.ts',
    'src/sheet/laws.ts',
    'src/sheet/plan.ts',
    'src/sheet/relations.ts',
    'src/sheet/structure.ts',
    'src/sheet/units.ts',
  ],
];
