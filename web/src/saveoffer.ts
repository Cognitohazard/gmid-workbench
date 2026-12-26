// What the import screen offers for its CSV files: to write their tables as table files. It offers this where the
// browser has no room for the tables, and where a CSV file differs from the table file beside it. Pure: the import
// screen shows the offer, and App.svelte asks for the folder.

import { plural, type ImportRow } from './importscreen';
import type { FoundFile, Place } from './places';
import { sizeText } from './tablelist';

export interface SaveOffer {
  /** The folder of the CSV files. The app asks for one where they are in several, or where the browser can't write
   *  into theirs. */
  readonly folder?: Place;
  /** Why the tables are written. */
  readonly why: string;
  /** Whether some tables are lost with the page where they are not written. */
  readonly isLost: boolean;
}

/** The size of a table file as a share of its CSV. It is between 0.10 and 0.14 for sky130 and gf180mcu, so tables that
 *  fit by this share do fit. */
const SHARE = 0.14;

/** What the bench gives. */
interface Bench {
  /** The most that the browser keeps of all tables, and how much of it is free [bytes]. */
  readonly limit: number;
  readonly room: number;
  /** Whether a CSV file differs from the table file beside it. */
  readonly differs: (csv: FoundFile) => boolean;
}

/** The offer for these rows, or undefined where the browser keeps their tables as they are. */
export function saveOffer(
  rows: readonly ImportRow[],
  { limit, room, differs }: Bench,
): SaveOffer | undefined {
  const csvs = rows.flatMap(({ from }) => (from && !from.opened ? [from] : []));
  const bytes = SHARE * csvs.reduce((n, f) => n + f.file.size, 0);
  const replaced = csvs.filter(differs).length;
  const isLost = bytes > room;
  if (!isLost && !replaced) return undefined;
  const [first, ...others] = new Map(csvs.map(({ place }) => [place.id, place])).values();
  const most =
    bytes > limit ? `keeps at most ${sizeText(limit)}` : `has room for ${sizeText(room)}`;
  const why = [
    ...(replaced ? [`replaces ${plural(replaced, 'file', 'files')}`] : []),
    ...(isLost ? [`about ${sizeText(bytes)}, and this browser ${most}`] : []),
  ].join(' · ');
  const isIn = !others.length && first.isFolder && !!first.handle;
  return { why, isLost, ...(isIn ? { folder: first } : {}) };
}
