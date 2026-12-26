// The device tables as Settings lists them: first those in each folder of the designer, then the files that were
// chosen alone, and last those that the browser keeps itself. Each device is one row, which opens to its
// conditions. Pure: StoredTables.svelte draws the list.

import { formatQuantity } from '@gmid/mostab-core';
import { plural } from './importscreen';

/** One table, at one condition. */
export interface TableItem {
  readonly key: string;
  /** The name of the file that it was imported from. */
  readonly fileName?: string;
  /** Its condition, as the header's chips name it. */
  readonly condition: string;
  /** The size of its values. */
  readonly bytes: number;
  readonly importedAt?: number;
  /** Kept after a reload. */
  readonly stored: boolean;
  /** Its folder, or the file that was chosen alone. Absent where the browser has its values. */
  readonly place?: string;
}
/** The tables of one device in one group. */
export interface DeviceItem {
  readonly uid: string;
  readonly name: string;
  readonly tables: readonly TableItem[];
}
export interface TableGroup {
  readonly kind: 'folder' | 'files' | 'browser';
  /** The id of the folder, or the kind of any other group. */
  readonly id: string;
  /** The name of the folder. */
  readonly folder?: string;
  readonly devices: readonly DeviceItem[];
}

/** The groups that have a table. */
export function tableGroups(
  devices: readonly DeviceItem[],
  folders: readonly { readonly id: string; readonly name: string }[],
): TableGroup[] {
  const groupOf = (
    head: Omit<TableGroup, 'devices'>,
    isIn: (place: string | undefined) => boolean,
  ): TableGroup => ({
    ...head,
    devices: devices
      .map((d) => ({ ...d, tables: d.tables.filter((t) => isIn(t.place)) }))
      .filter((d) => d.tables.length),
  });
  const isFolder = (place: string | undefined): boolean => folders.some((f) => f.id === place);
  return [
    ...folders.map(({ id, name }) =>
      groupOf({ kind: 'folder', id, folder: name }, (place) => place === id),
    ),
    groupOf({ kind: 'files', id: 'files' }, (place) => place !== undefined && !isFolder(place)),
    groupOf({ kind: 'browser', id: 'browser' }, (place) => place === undefined),
  ].filter((g) => g.devices.length);
}

export const tablesOf = ({ devices }: TableGroup): TableItem[] => devices.flatMap((d) => d.tables);

/** The size of the tables that are kept. */
export const keptBytes = (tables: readonly TableItem[]): number =>
  tables.reduce((n, t) => n + (t.stored ? t.bytes : 0), 0);

const SESSION = 'this session only';
/** A size with at most three digits before the unit, and one after the point where it is short. */
export function sizeText(bytes: number): string {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(bytes || 1)) - 1);
  return formatQuantity(Math.round(bytes / step) * step, 'B');
}

/** What a row of the group `kind` says of its tables: how many, and what the browser keeps of them. */
export function countText(tables: readonly TableItem[], kind: TableGroup['kind']): string {
  const session = tables.filter((t) => !t.stored).length;
  const kept = kind === 'browser' && session < tables.length ? [sizeText(keptBytes(tables))] : [];
  const only = !session ? [] : [session < tables.length ? `${session} ${SESSION}` : SESSION];
  // The keep box of a folder says it for all of its tables.
  return [
    plural(tables.length, 'table', 'tables'),
    ...kept,
    ...(kind === 'folder' ? [] : only),
  ].join(' · ');
}
/** The name of the row of `t` among `tables`: its condition. Two tables at one condition also show their files. */
export function rowName(t: TableItem, tables: readonly TableItem[]): string {
  const isOnly = tables.filter((o) => o.condition === t.condition).length === 1;
  return isOnly || !t.fileName ? t.condition : `${t.condition} · ${t.fileName}`;
}
/** What the row of one table says in the place of its size. */
export const itemText = (t: TableItem, kind: TableGroup['kind']): string =>
  t.stored || kind === 'folder' ? sizeText(t.bytes) : SESSION;
