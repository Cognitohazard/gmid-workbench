// The sheets that an earlier version of the app stored, in the format of that time. A conversion leaves
// them as they were, and nothing else reads them. The designer can save or delete each one.

import type { Panel } from './dashboard';
import { readJSON, removeJSON, saveJSON, storedKey } from './storage';

/** The slot of the layout when each sheet had one design, with the ones that the designer kept. Its sheets are
 *  in the present format. */
export const ONE_DESIGN_LAYOUT = storedKey(
  'gmid.dash.v5',
  'the dashboard layout with its sheets, as an earlier version stored it',
);
/** The slots of the layout before that, the newest first. One is read only while each later one is empty.
 *  Their sheets are in an earlier format. */
export const EARLIER_LAYOUTS = [
  storedKey('gmid.dash.v4', 'the dashboard layout with its sheets, in an earlier format'),
  storedKey(
    'gmid.dash.v3',
    'the dashboard layout, with its sheets in its tabs (an earlier format)',
  ),
  storedKey('gmid.dash.v2', 'the dashboard layout, in an earlier format'),
] as const;
/** The sheet files beside the first of them, which were stored apart. */
export const EARLIER_FILES = storedKey(
  'gmid.sheetfiles',
  'the open sheets with a circuit, as an earlier version stored them',
);
/** The slots of My library in earlier versions, the newest first. They have a sheet under `doc`. */
export const EARLIER_LIBRARIES = [
  storedKey('gmid.sheets.v2', 'the sheets in My library, in an earlier format'),
  storedKey('gmid.sheets', 'the sheets in My library, in an earlier format'),
] as const;

/** One sheet as an earlier version stored it. */
export interface EarlierSheet {
  readonly title: string;
  /** Whether it was open. The others were in My library. */
  readonly wasOpen: boolean;
  readonly stored: unknown;
  /** Deletes it. The rest of its slot stays. */
  readonly remove: () => void;
}

type Record = { readonly [key: string]: unknown };
const recordOf = (stored: unknown): Record =>
  typeof stored === 'object' && stored !== null ? (stored as Record) : {};
const listOf = (stored: unknown): readonly unknown[] => (Array.isArray(stored) ? stored : []);

const titleOf = (sheet: unknown, name: unknown): string =>
  [recordOf(sheet).title, name].find((t): t is string => typeof t === 'string' && !!t.trim()) ??
  'Sheet without a name';

/** The newest slot that has something. */
function newest(keys: readonly string[]): { key: string; value: unknown } | undefined {
  for (const key of keys) {
    const slot = readJSON(key);
    if (slot && 'value' in slot) return { key, value: slot.value };
  }
  return undefined;
}

/** The entries of an earlier slot of My library. Each one has the name of a sheet and the sheet. */
const entriesOf = (slot: unknown): readonly { entry: unknown; name: unknown; sheet: unknown }[] =>
  (Array.isArray(slot) ? slot : [slot]).map((entry: unknown) => {
    const { name, doc: sheet = entry } = recordOf(entry);
    return { entry, name, sheet };
  });

/** The sheets of My library as an earlier version stored them, or undefined where it stored none. */
export function earlierLibrary(): readonly { name: unknown; sheet: unknown }[] | undefined {
  const slot = newest(EARLIER_LIBRARIES);
  return slot && entriesOf(slot.value).map(({ name, sheet }) => ({ name, sheet }));
}

function fromLibrary(): EarlierSheet[] {
  const slot = newest(EARLIER_LIBRARIES);
  if (!slot) return [];
  const entries = entriesOf(slot.value);
  return entries.map((own) => {
    const remove = (): void => {
      const left = entries.filter((e) => e !== own).map(({ entry }) => entry);
      if (left.length) saveJSON(slot.key, left);
      else removeJSON(slot.key);
    };
    return {
      title: titleOf(own.sheet, own.name),
      wasOpen: false,
      stored: own.sheet,
      remove,
    };
  });
}

/** The sheets that were open: panels in the list of the sheets, or in a tab before there was a list. */
function fromLayout(): EarlierSheet[] {
  const slot = newest(EARLIER_LAYOUTS);
  if (!slot) return [];
  const layout = recordOf(slot.value);
  const isSheet = (panel: unknown): panel is Pick<Panel, 'id'> & { sheet: unknown } =>
    recordOf(panel).render === 'sheet' && recordOf(panel).sheet !== undefined;
  const without = (panels: unknown, gone: unknown): readonly unknown[] =>
    listOf(panels).filter((p) => p !== gone);
  const panels = [
    ...listOf(layout.sheets),
    ...listOf(layout.tabs).flatMap((tab) => listOf(recordOf(tab).panels)),
  ];
  return panels.filter(isSheet).map((panel) => ({
    title: titleOf(panel.sheet, undefined),
    wasOpen: true,
    stored: panel.sheet,
    remove: () =>
      saveJSON(slot.key, {
        ...layout,
        ...(layout.sheets === undefined ? {} : { sheets: without(layout.sheets, panel) }),
        tabs: listOf(layout.tabs).map((tab) => ({
          ...recordOf(tab),
          panels: without(recordOf(tab).panels, panel),
        })),
      }),
  }));
}

/** Every sheet that an earlier version stored and that is still there. Read it again after one was
 *  deleted. */
export const earlierSheets = (): readonly EarlierSheet[] => [...fromLibrary(), ...fromLayout()];
