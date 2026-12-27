// The transistor of an open sheet that the Viewer shows. Each open sheet with a circuit lists its
// transistors here. The Viewer reads the one that is picked, and it changes a value of it through the
// sheet, so the sheet stays the one place where a design is kept.

import type { AnyTable, Limit, SheetResult, SizingReport } from '@gmid/mostab-core';
import type { Snippet } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type { ChoiceHost } from './choiceHost.svelte';
import { defaultBias, GM_ID, LENGTH_AXIS, SWEEP_AXIS } from './dashboard';
import type { FileHost } from './fileHost.svelte';
import { idOf } from './filefields';
import { againstDrawing, type TransistorRow } from './filerows';
import type { FileValues } from './filevalues';
import type { LimitWords } from './LimitName.svelte';
import type { SheetPoint } from './sizing.svelte';
import {
  viewedTransistors,
  viewedValue,
  type ViewedTransistor,
  type ViewedValue,
} from './transistorview';

/** What the Viewer reads from an open sheet. */
export interface ViewedSheet {
  readonly title: string;
  readonly host: FileHost;
  /** The numbers of the design, and the result that they are from. */
  readonly values: FileValues;
  readonly result: SheetResult | undefined;
  /** Whether the numbers are of the sheet as it is now. */
  readonly isCurrent: boolean;
  /** The feasible range of each choice, as the Sensitivity tab has it. */
  readonly choices: ChoiceHost;
  readonly limitOf: (l: Limit) => LimitWords;
  /** The line under the title of the sheet, and what its headings say of the table errors. */
  readonly line: Snippet;
  readonly tableError: Snippet;
  /** The table of a transistor at the condition that the sheet shows. */
  tableOf(transistor: string): AnyTable | undefined;
  /** Shows a row or a field of its Design tab, with the cursor there. With `opensForm`, the form of a
   *  transistor opens too. */
  goTo(id: string, opensForm?: boolean): void;
}

export interface Viewed {
  readonly sheet: ViewedSheet;
  readonly transistor: ViewedTransistor;
}

/** One entry of the list of transistors. */
export interface ViewerEntry extends Viewed {
  readonly key: string;
  readonly label: string;
}

const rowsOf = ({ host }: ViewedSheet): TransistorRow[] =>
  host.rows.groups.flatMap((g) => g.rows) ?? [];

const sizingOf = ({ result }: ViewedSheet, name: string): SizingReport | undefined =>
  result?.blocks?.find((b) => b.name === name)?.sizing;

/** What the point of a transistor has with its drain and its source exchanged, `v` in place of what the sheet has as
 *  drawn. Its table is read there where its current flows against the drawing. */
function exchanged({ channel }: SizingReport, quantity: string, v: number): number {
  if (!channel) return v;
  if (quantity === SWEEP_AXIS) return channel.vgs;
  return channel.bias?.[quantity] ?? (['id', 'id_w'].includes(quantity) ? Math.abs(v) : v);
}

/** Which transistor of which open sheet the Viewer shows. */
export class SheetViewer {
  readonly #sheets = new SvelteMap<string, ViewedSheet>();
  readonly #show: { viewer(): void; sheet(id: string): void };
  #picked = $state.raw<{ sheet: string; name: string }>();

  constructor(show: {
    /** Brings the Viewer on the screen. */
    viewer(): void;
    /** Brings an open sheet on the screen. */
    sheet(id: string): void;
  }) {
    this.#show = show;
  }

  /** Lists the transistors of an open sheet, until the function that this gives back is called. */
  publish(id: string, sheet: ViewedSheet): () => void {
    this.#sheets.set(id, sheet);
    return () => {
      if (this.#sheets.get(id) === sheet) this.#sheets.delete(id);
    };
  }

  /** The transistors of the open sheets. */
  readonly entries: readonly ViewerEntry[] = $derived(
    [...this.#sheets].flatMap(([id, sheet]) =>
      sheet.host.rows
        ? viewedTransistors(sheet.host.rows, (name) =>
            sheet.values.numberOf(`${name}.${GM_ID}`),
          ).map((transistor) => ({
            key: JSON.stringify([id, transistor.row.name]),
            label: `${transistor.names.join(', ')} · ${sheet.title}`,
            sheet,
            transistor,
          }))
        : [],
    ),
  );

  /** The entry on the screen. Undefined while the Viewer shows a table without a sheet. */
  readonly shown: ViewerEntry | undefined = $derived.by(() => {
    const { sheet: id, name } = this.#picked ?? {};
    const sheet = id === undefined ? undefined : this.#sheets.get(id);
    return this.entries.find((e) => e.sheet === sheet && e.transistor.names.includes(name!));
  });

  /** Picks an entry of the list, or none. */
  pick(key: string): void {
    const [sheet, name] = key ? (JSON.parse(key) as string[]) : [];
    this.#picked = key ? { sheet, name } : undefined;
  }

  /** Shows the sheet of the transistor that was picked, with the cursor on its name. */
  back(): void {
    const { sheet } = this.shown ?? {};
    const row = sheet && rowsOf(sheet).find(({ name }) => name === this.#picked?.name);
    if (row) sheet.goTo(idOf(row.path));
  }

  /** Shows a transistor of an open sheet in the Viewer. */
  open(sheet: string, name: string): void {
    this.#picked = { sheet, name };
    this.#show.viewer();
  }

  showSheet(id: string): void {
    this.#show.sheet(id);
  }

  /** Whether the Viewer has a transistor of this sheet. */
  isShown(id: string): boolean {
    return this.shown !== undefined && this.shown.sheet === this.#sheets.get(id);
  }
}

export type ViewedPoint = ReturnType<typeof viewedPoint>;

/** The operating point of the transistor that the Viewer shows, and the values that set it. Call once
 *  during component init. */
export function viewedPoint(viewed: () => Viewed | undefined, table: () => AnyTable | undefined) {
  const now = $derived(viewed());
  const row = $derived(now?.transistor.row);
  /** A gm/ID that is tried on the curve and not in the sheet yet. */
  let tried = $state<number>();

  const valueOf = (quantity: string): ViewedValue => {
    const { host, values } = now!.sheet;
    return viewedValue(host.counted, host.rows, row!, quantity, values.howOf, !!sized?.channel);
  };
  const sized = $derived.by(() => {
    const s = now && sizingOf(now.sheet, row!.name);
    return s?.ok ? s : undefined;
  });
  /** The number that the sheet calculated for a quantity of the transistor. */
  const numberOf = (quantity: string, name = row?.name): number | undefined => {
    const v = now?.sheet.values.numberOf(`${name}.${quantity}`);
    return v === undefined || !sized ? v : exchanged(sized, quantity, v);
  };
  /** The length that the sheet states now, which a transistor can take from another one. */
  const statedL = $derived.by((): number | undefined => {
    if (!now) return undefined;
    const rows = rowsOf(now.sheet);
    let at = row;
    // Each step follows one tie, and a sheet can tie transistors in a ring.
    for (let k = 0; at && typeof at.length === 'string' && k < rows.length; k++) {
      const { length } = at;
      at = rows.find((r) => r.name === length);
    }
    if (!at || typeof at.length === 'string') return undefined;
    const { host, values } = now.sheet;
    return viewedValue(host.counted, host.rows, at, LENGTH_AXIS, values.howOf).number;
  });
  const statedGmId = $derived(now && valueOf(GM_ID).number);
  const isOfNow = $derived(!!now?.sheet.isCurrent && tried === undefined);

  const point = $derived.by((): SheetPoint | undefined => {
    if (!now) return undefined;
    const id = sized && exchanged(sized, 'id', sized.id);
    if (sized && isOfNow)
      return { L: sized.L, vgs: exchanged(sized, SWEEP_AXIS, sized.vgs), W: sized.W, id };
    const L = statedL ?? sized?.L;
    if (!sized) return { L };
    // Until the sheet has its new numbers, the point is where its table has the new gm/ID.
    return { L, gm_id: tried ?? statedGmId ?? numberOf(GM_ID), id };
  });

  /** The value of each axis that the table holds. It is the number that the sheet has for the quantity, so
   *  the curves are held where the transistor was sized. */
  const bias = $derived.by((): Record<string, number> | undefined => {
    if (!now) return undefined;
    return Object.fromEntries(
      (table()?.grid.axes ?? [])
        .filter((a) => a.name !== LENGTH_AXIS && a.name !== SWEEP_AXIS)
        .map((a) => [a.name, (sized && numberOf(a.name)) ?? defaultBias(a)]),
    );
  });

  return {
    get now() {
      return now;
    },
    get point() {
      return point;
    },
    get bias() {
      return bias;
    },
    /** Whether the charts and the numbers are ahead of the sheet, which is calculated now or on release. */
    get isPending() {
      return sized !== undefined && !isOfNow;
    },
    /** Whether the sheet gives the transistor a size. */
    get isSized() {
      return sized !== undefined;
    },
    /** Between which nodes the current flows, where that is against the drawing. */
    get flows() {
      const { type, d = '', s = '' } = row?.entry ?? {};
      return sized?.channel && againstDrawing(type, d, s);
    },
    valueOf,
    numberOf,
    get tried() {
      return tried;
    },
    set tried(v: number | undefined) {
      tried = v;
    },
  };
}
