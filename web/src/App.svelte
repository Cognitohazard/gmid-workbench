<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import {
    andList,
    conditionKeyOf,
    dimensionName,
    conditionOf,
    sameCondition,
    DEFAULT_DIMENSIONS,
    plottableQuantities,
    quantityAvailability,
    unavailableText,
    DERIVED_FORMS,
    metaScalars,
    tableFallbacks,
    noiseSource,
    readsGamma,
    hasCurrentFacts,
    hasCurrentFindings,
    unreadHeader,
    formatQuantity,
    temperatureText,
    validateDevices,
    validateDeviceConditions,
    validateFile,
    conditionLabel,
    conditionText,
    pdkOf,
    EXAMPLES,
    DERIVED_QUANTITIES,
    cloneDoc,
    withParams,
    boundForRun,
    paramLabelOf,
    resolveSheetRefs,
    sheetFile,
    tableAt,
    type ConditionKey,
    type CharacterizedDevice,
    type ConditionDimension,
    type QAWarning,
    type Severity,
    type AnyTable,
    type TableHeader,
    type DeviceLookup,
    type GridHeader,
    type LinedSheet,
    type SheetDoc,
    type CornerSelection,
  } from '@gmid/mostab-core';
  import { APPROX, markedNoiseLabel } from './approx';
  import { arrowStep } from './tabkeys';
  import { baseUnit, escapeHtml } from './labels';
  import { copyAsTyped } from './mathml';
  import AddSheetMenu from './AddSheetMenu.svelte';
  import {
    forgetTables,
    NetlistImport,
    type Imported,
    type NewSheet,
  } from './netlistimport.svelte';
  import { forgetProcessLines } from './processlines.svelte';
  import NetlistScreen from './NetlistScreen.svelte';
  import Panel from './Panel.svelte';
  import Viewer from './Viewer.svelte';
  import { SheetViewer } from './sheetviewer.svelte';
  import { idOf } from './filefields';
  import { disabledWhy } from './disabled';
  import Help from './Help.svelte';
  import Picker from './Picker.svelte';
  import ImportLine from './ImportLine.svelte';
  import LoadMenu from './LoadMenu.svelte';
  import TableLine from './TableLine.svelte';
  import ImportScreen from './ImportScreen.svelte';
  import {
    readSelection,
    rowOfFile,
    TableImport,
    type Joining,
    type NewTable,
    type SaveTo,
    type Selection,
  } from './tableimport.svelte';
  import { TablePlaces, type PlaceState } from './tableplaces.svelte';
  import { baseName, type TableFile } from './tablefiles';
  import { saveOffer, type SaveOffer } from './saveoffer';
  import { linesOf, type LineAct } from './tableline';
  import {
    askToWrite,
    canRemember,
    chooseTarget,
    droppedFiles,
    type FoundFile,
    type Place,
  } from './places';
  import {
    applyRows,
    isAssumed,
    partsBoundTo,
    followCornerKeys,
    notImported,
    plural,
    rowOf,
    withDimensions,
    sentence,
    type Identity,
    type ImportNote,
    type ImportRow,
  } from './importscreen';
  import { CONTROL_HELP } from './help';
  import { loadSettings, saveSettings, applySettings, DEFAULTS, type Settings } from './settings';
  import {
    loadJSON,
    readJSON,
    removeAppKeys,
    removeJSON,
    saveJSON,
    SIZER_KEY,
    KEY_LABELS,
    storedKey,
    watchSaves,
  } from './storage';
  import SettingsPanel, {
    type SettingsSection,
    type PicksRow,
    type SheetRow,
  } from './SettingsPanel.svelte';
  import { tableGroups, type TableItem } from './tablelist';
  import { downloadCsv, downloadTable, outputOf, saveInto } from './tablesave';
  import { resetPickerBudgets, resetSolverSettings } from './solver.svelte';
  import {
    importSheetJSON,
    readSheetFile,
    clearUserSheets,
    droppedUserSheets,
    userSheets,
  } from './sheetlib.svelte';
  import {
    DEFAULT_CORNERS,
    EMPTY_FILE,
    presetDashboard,
    persistedDashboard,
    persistedFiles,
    withStoredFiles,
    sheetTitle,
    sanitizeDashboard,
    type RestoreContext,
    reseatDashboard,
    canPlot,
    deviceKey,
    joinTableName,
    tableNameParts,
    tableNames,
    type TableName,
    tableConditionText,
    formerUid,
    tableName,
    tableUid,
    defaultBias,
    TEMPLATES,
    LENGTH_AXIS,
    SWEEP_AXIS,
    GM_ID,
    type Dashboard,
    type Panel as DashPanel,
    type PanelTemplate,
  } from './dashboard';
  import {
    clearTables,
    deleteTable,
    loadStored,
    loadTable,
    moveTable,
    putEntry,
    putTable,
    savesPending,
    type FilePlace,
    type LoadedTable,
    type TableEntry,
  } from './devstore';
  import { earlierTable, saneTable, type EarlierRecord } from './earliertables';
  import {
    WHY_UNREAD,
    blockBytes,
    clearValues,
    closeValues,
    dropValues,
    holdValues,
    plainHeader,
    renameValues,
    shownTables,
    storedValues,
    unread,
  } from './tablevalues.svelte';
  import { checkTable, renewTable } from './sheetEvaluator.svelte';
  import {
    benchDevices,
    provenanceOf,
    closedTables,
    devicePdk,
    readable,
    deviceEntries,
    deviceOptions,
    deviceLookup,
    deviceRevision,
    entryTableAt,
    isNominal,
    nominalsAfter,
    nominalsOf,
    parseRegistry,
    REGISTRY_VERSION,
    shownAt,
    type DeviceEntry,
    type TableMove,
  } from './families';
  import ProcessSwitch from './ProcessSwitch.svelte';
  import { qaCountParts, qaCountText, qaLines, severityMark, worstSeverity } from './qalines';
  import {
    activeTarget,
    asks,
    bindingFor,
    conditionAsks,
    conditionPickKey,
    landing,
    matchCondition,
    outsideValues,
    pairKey,
    parsePairKey,
    parsePicks,
    pickText,
    planSwitch,
    POLARITY_WORD,
    polarityOf,
    PICKS_KEY,
    processesOf,
    processDeviceChips,
    processKeyOf,
    refusal,
    slotCount,
    withoutTable,
    slotsOf,
    spanText,
    stayText,
    uniqueConditions,
    type Picks,
    type Plan,
    type Process,
    type StoredPicks,
    UNDECLARED,
  } from './processswitch';
  import { devicesNamed, withDevice, type KeptSheet, type PartPath } from './parts';
  import { sheetRefIndex } from './sheetlib.svelte';

  // The device-level core is the single source of truth. Devices are loaded at runtime by
  // importing a mostab file; the app boots EMPTY (no built-in data) and shows a load prompt
  // until the first import.
  // The loaded devices accumulate across imports so any subset can be overlaid for comparison
  // (NMOS vs PMOS, corner vs corner). `device` is the active/primary one — it drives the
  // dashboard, the expression pickers, the bias, and the sizing. It is `undefined` only in
  // the empty boot state, which the template gates behind a load prompt. The overlay set is
  // chart-only and in-memory. A loaded table is either STORED — persisted LOCALLY in IndexedDB
  // (client-only — nothing ever leaves the machine) so a reload restores it — or SESSION-ONLY:
  // held in memory, never written to browser storage, and gone after a reload. The choice is
  // made per import (Settings > Stored data sets the default) and can be changed per table there.
  // Stored data is the visible registry of what is retained — each table says which of the two it
  // is, with its size and import date — with each table's keep box, its Delete and "Remove
  // every table" as the deletion controls; the gear carries a dot while anything is stored.
  // The findings of the data checks follow from what each table says of itself (validateFile), so they always
  // match the active device.
  //
  // The bench holds a table without its values (TableEntry). What needs the values reads them when it
  // needs them (tablevalues.svelte.ts).
  let tables = $state<LoadedTable[]>([]);
  let activeIdx = $state(0);
  let overlayIdx = $state<number[]>([]);
  const active = $derived(tables[activeIdx]);
  const device = $derived(active?.table);
  const overlays = $derived(overlayIdx.map((i) => tables[i]?.table).filter((d) => d !== undefined));
  // ── The transistor of an open sheet that the Viewer shows. Its table is the one that the sheet reads,
  // and the device of the bench stays as it is, because a change of it would change the sheets.
  let transistorSelect = $state<HTMLSelectElement>();
  const sheetViewer = new SheetViewer({
    viewer: () => {
      setView('viewer');
      void tick().then(() => transistorSelect?.focus());
    },
    sheet: (id) => {
      const at = dashboard?.sheets.findIndex((p) => p.id === id) ?? -1;
      if (at < 0) return;
      endImport();
      dashboard!.activeSheet = at;
      setView('sheets');
    },
  });
  const viewed = $derived(sheetViewer.shown);
  /** The table that the Viewer shows. A transistor of a sheet can be without one. */
  const viewerTable = $derived(viewed ? viewed.sheet.tableOf(viewed.transistor.row.name) : device);
  /** The other tables on its charts. The design on a sheet is at one condition. */
  const viewerOverlays = $derived(viewed ? [] : overlays);
  const viewerTables = $derived(viewerTable ? [viewerTable, ...viewerOverlays] : []);
  /** The values of the tables that the Viewer shows. The views stay mounted, so its tables stay while
   *  another view is shown. */
  const valuesFor = shownTables(
    () => (view === 'viewer' ? viewerTables : []),
    () => viewerTables,
  );
  /** What the data checks say of each table. */
  const findings = $derived(tables.map((d) => validateFile(d.table, d.fileName)));
  const warnings = $derived(findings[activeIdx] ?? []);

  // The registry sidecar: load order + active index + each device's nominal designation, so a
  // reload restores the bench exactly (IndexedDB getAll returns key order, which is not load
  // order, and holds no designations at all). It lists STORED tables only, and the active index
  // counts among them: a session-only table leaves no entry in browser storage, and a stored
  // record the registry does not list is a leftover the next boot deletes — so a stored copy a
  // failed delete left behind cannot bring a session-only table back. A designation naming a
  // session-only table is kept, like one naming a removed table: after a reload it reads as
  // unresolved rather than letting the device quietly designate another condition.
  const REG_KEY = storedKey(
    'gmid.tables',
    'which stored tables load, in what order, and each device’s nominal',
  );
  /** The slot of an earlier build. That build cannot open the present store (devstore.ts), so it shows
   *  no table and can write an empty list here. */
  const REG_KEY_BEFORE = storedKey('gmid.devreg', 'which stored tables load, in an earlier format');
  $effect(() => {
    if (tables.length) {
      const kept = tables.filter((d) => d.stored);
      saveJSON(REG_KEY, {
        v: REGISTRY_VERSION,
        // A table that is not restored yet, or that could not be, stays in the list, because the next start
        // deletes every record that is not in it.
        order: [
          ...kept.map((d) => tableUid(d.table)),
          ...(isRestored ? storeSkipped.map((s) => s.key) : (bootReg?.order ?? [])),
        ],
        active: Math.max(0, kept.indexOf(tables[activeIdx])),
        nominalByFamily,
        dimensions,
        names: Object.fromEntries(
          kept.map((d) => [tableUid(d.table), deviceKey(d.table, benchTables)]),
        ),
      });
    }
  });
  // Restore locally persisted tables once at boot, MERGING with anything imported
  // while the IndexedDB read was in flight — neither side may be discarded (an early
  // import used to win outright, and the registry effect would then erase the whole
  // persisted bench on the next reload).
  //
  // The registry (synchronous localStorage) says WHAT the bench holds and in which
  // order; IndexedDB only carries the bulk data. It is read HERE, synchronously at
  // boot, and NOT inside the async restore: an import that lands while the IndexedDB
  // read is in flight rewrites the registry (the effect above), and deletion
  // decisions made against that rewrite would erase the whole prior bench. Script
  // init runs before the UI exists, so nothing can have touched the registry yet.
  // It is authoritative ONLY when it is present and parses as a list of uids: a
  // stored table it does not list is then a leftover (e.g. a clear whose IndexedDB
  // transaction was aborted by an immediate reload) and is deleted. A MISSING or
  // unreadable or malformed registry (blocked localStorage, selectively cleared or
  // corrupted site data) must not read as an intentionally empty bench — then
  // everything sound is restored and nothing is deleted. The registry of an earlier
  // build gives the order and the designations while this build has none of its own,
  // and nothing is deleted by it either.
  // Version 1 stored `{order, active}`; it parses here as a version-2 registry with no
  // designations, which is the whole migration — a bench that designated nothing has nothing
  // to carry over, and the first save writes the versioned shape.
  const ownReg = loadJSON(REG_KEY, parseRegistry, () => null);
  const bootReg = ownReg ?? loadJSON(REG_KEY_BEFORE, parseRegistry, () => null);
  // deviceUid → the condition the bench designates as that device's nominal. Seeded
  // from the registry before the first save effect can run, so a restore never writes an empty
  // set over the stored designations.
  let nominalByFamily = $state<Record<string, ConditionKey>>({
    ...(bootReg?.nominalByFamily ?? {}),
  });
  // The bench's condition dimensions: what a table's condition is made of, in order. Set on the
  // import screen, kept with the registry, and passed to every import and to the grouping.
  let dimensions = $state<ConditionDimension[]>([...(bootReg?.dimensions ?? DEFAULT_DIMENSIONS)]);
  // Characterized devices: the loaded tables regrouped into logical devices, one entry per
  // (process namespace, device name, declared polarity). Identity is derived from the data
  // headers, never assigned here — the bench displays, warns, and designates a nominal
  // condition, but never decides who a table is. Everything a sheet or the picker projects
  // goes through these.
  //
  // The previous grouping is kept so a device nothing touched comes back as the SAME object and
  // everything memoized on it survives. Plain state, not `$state`: it is written from inside the
  // derived purely as that derived's own memo, and nothing reads it as a value.
  let lastDevices: readonly CharacterizedDevice[] = [];
  const devices = $derived.by(() => {
    lastDevices = benchDevices(
      tables.map((d) => d.table),
      nominalByFamily,
      lastDevices,
      dimensions,
    );
    return lastDevices;
  });
  const deviceOf = $derived(deviceLookup(devices));
  const benchTables = $derived(tables.map((d) => d.table));
  const primaryDevice = $derived(device ? deviceOf(tableUid(device)) : undefined);
  /** What the bench can show: one entry for each finger width of each device. */
  const entries = $derived(deviceEntries(devices));
  /** The entry of the active table. */
  const shownEntry = $derived.by(() => {
    const uid = device && tableUid(device);
    return entries.find((e) => e.tables.some((t) => tableUid(t) === uid));
  });
  // Data-trust checks that only exist once several tables claim to be one device (duplicate
  // conditions, disagreeing axes, ranges, widths, provenance). Derived, so they are recomputed
  // on every import, restore, removal and redesignation rather than stored and left to age —
  // but per DEVICE OBJECT, so the redesignation of one device does not re-walk the axis lattice
  // of every other. The cache is weak: a device that regrouped is unreachable and collectable.
  const qaCache = new WeakMap<CharacterizedDevice, QAWarning[]>();
  const deviceQAOf = (f: CharacterizedDevice): QAWarning[] => {
    const hit = qaCache.get(f);
    if (hit) return hit;
    const qa = validateDeviceConditions(f);
    qaCache.set(f, qa);
    return qa;
  };
  const deviceQA = $derived(new Map(devices.map((f) => [f.deviceUid, deviceQAOf(f)])));
  // Cross-device identity warnings (a join grouping refused): bench-level, because no single
  // device can see the sibling it stayed apart from.
  const benchQA = $derived(validateDevices(devices));
  // Null until the first device loads — the dashboard is seeded against a device
  // (presetDashboard needs one). The saved layout in localStorage is
  // restored at that point, so a customized dashboard still survives a reload.
  let dashboard = $state<Dashboard | null>(null);
  const bench = $derived({
    devices,
    deviceOf: Object.assign((binding: string) => readable(deviceOf(binding), unread), {
      nameOf: deviceOf.nameOf,
      byPolarity: deviceOf.byPolarity,
    }),
    primary: readable(primaryDevice, unread),
    // What a composed child's device menu offers: one entry per DEVICE, because a child is bound
    // to a logical device and projected to whichever condition the run fixed.
    options: deviceOptions(devices),
    revision: [primaryDevice?.deviceUid, deviceRevision(devices), ...unread.keys()].join('|'),
    designate,
    // One corner selection for every sheet on the bench, stored with the layout.
    corners: dashboard?.corners ?? DEFAULT_CORNERS,
    setCorners: (c: CornerSelection) => {
      if (dashboard) dashboard.corners = c;
    },
    isClosed: closedTables(devices, unread),
    openLoad: () => loadMenu?.open(),
  });
  // Position of a table in `tables` — the header and the menus show devices and conditions, but
  // select/overlay/remove still address the flat list.
  const indexOfUid = $derived(new Map(tables.map((d, i) => [tableUid(d.table), i])));
  /** How many stored tables are made again at this start, and how many of them are done. */
  let renewing = $state.raw({ done: 0, of: 0 });
  /** How many tables are read whole at one time. */
  const AT_ONCE = 4;
  /** Every stored table is on the bench. */
  let isRestored = $state(false);
  void loadStored().then(async (held) => {
    const skipped: StoreSkip[] = [];
    /** A record that cannot come back is kept as stored and said, never dropped unseen. */
    const skip = (key: string, raw: unknown, why: string, importedAt?: number): undefined => {
      const device = (raw as { id?: { device?: unknown } } | undefined)?.id?.device;
      skipped.push({
        key,
        name: typeof device === 'string' && device ? device : key,
        why,
        importedAt,
      });
    };
    /** The entry of a table without a sound one of this form. An earlier build stored such a table in another
     *  form, and it is stored again here. */
    const renewed = async (key: string): Promise<TableEntry | undefined> => {
      const record = await loadTable(key).catch(() => undefined);
      const { table, importedAt }: EarlierRecord =
        record && 'earlier' in record ? earlierTable(record.earlier) : { table: undefined };
      // Trust nothing: a corrupt/stale record is not rendered — and the bench says so, in the
      // line under the header and in Stored data.
      if (!saneTable(table)) return skip(key, table, 'not a readable table', importedAt);
      try {
        const { table: now, values } = await renewTable(table);
        const made: TableEntry = { table: now, bytes: values.byteLength, importedAt };
        if (await putTable(tableUid(made.table), values, made, key)) return made;
        skip(
          key,
          table,
          'this browser has no room to store it again in a smaller form',
          importedAt,
        );
      } catch {
        skip(key, table, 'it no longer validates', importedAt);
      }
    };
    /** An entry whose answers about the values an earlier build gave, with those of this build. */
    const corrected = async (key: string, entry: TableEntry): Promise<TableEntry | undefined> => {
      const checked = await checkTable(entry.table).catch(() => 'unread' as const);
      if (checked === 'unread') return skip(key, entry.table, WHY_UNREAD.lost, entry.importedAt);
      const made = { ...entry, table: checked };
      const uid = tableUid(made.table);
      void (uid === key ? putEntry(uid, made) : moveTable(key, uid, made));
      return made;
    };
    const found = held?.tables ?? [];
    // The answers about a table in a file of the designer are found again once the file is open (TablePlaces).
    const late = found.filter(
      ({ entry }) => !entry || (!entry.from && !hasCurrentFacts(entry.table)),
    );
    renewing = { done: 0, of: late.length };
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive scratch, discarded below
    const made = new Map<string, TableEntry | undefined>();
    // Each of these tables is read whole, so only as many at a time as the computer has room for.
    const next = late.values();
    const oneAfterAnother = async (): Promise<void> => {
      for (const { key, entry } of next) {
        made.set(key, await (entry ? corrected(key, entry) : renewed(key)));
        renewing = { ...renewing, done: made.size };
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, oneAfterAnother));
    renewing = { done: 0, of: 0 };
    const stored = found.flatMap(({ key, entry: held }) => {
      const entry = made.has(key) ? made.get(key) : held;
      return entry ? [{ key, entry }] : [];
    });
    const pos = new Map(bootReg?.order.map((u, i) => [u, i]) ?? []);
    // Each stored table by its uid, and by the key it was stored under where the current algorithm
    // computes another uid: an earlier build stored a designation by either (nominalsOf).
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive migration scratch, discarded below
    const byUid = new Map<string, AnyTable>();
    // Imports that raced ahead keep their position, stay active, and are never
    // treated as unlisted leftovers; restored tables append behind them, ordered by
    // the STORED key's registry slot (a recomputed uid may not match what the
    // registry recorded; without a registry every rank ties and order is kept).
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive scratch, discarded below
    const have = new Set(tables.map((d) => tableUid(d.table)));
    const restored: { item: LoadedTable; rank: number }[] = [];
    // Every key the store holds, and the uid of each readable record under it: a registry entry
    // matched by neither is a table whose save did not finish.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive scratch, discarded below
    const known = new Set([...have, ...found.map((h) => h.key)]);
    for (const { key, entry } of stored) {
      const uid = tableUid(entry.table);
      // The key of the record, or the one that it had before it was stored again. A page that closed before
      // the registry took the new one leaves the earlier one there.
      const names = [key, uid, formerUid(entry.table) ?? uid];
      for (const name of names) {
        known.add(name);
        byUid.set(name, entry.table);
      }
      if (have.has(uid)) {
        // A fresh import superseded this record; drop a stale-keyed copy. A copy under the current
        // key is the import's to keep or delete (session only), which it has already asked for.
        if (key !== uid) void deleteTable(key);
        continue;
      }
      have.add(uid);
      // The registry recorded the key the table was STORED under; match and delete
      // by that key, never only by the recomputed uid — when the uid algorithm
      // changes, matching on the recomputation would silently drop the whole bench
      // and deleting by it would strand every record under its old key.
      const rank = names.map((name) => pos.get(name)).find((at) => at !== undefined);
      if (ownReg && rank === undefined) {
        void deleteTable(key);
        if (key !== uid) void deleteTable(uid);
        continue;
      }
      // Self-migration: the uid algorithm changed since this was stored — re-key the record; the registry
      // effect above then records the new uids. Only a stored record is ever re-keyed: a session-only
      // table has no record to come back from.
      const item = { ...entry, stored: true };
      if (key !== uid && !made.has(key))
        void (entry.from ? places.store(item, key) : moveTable(key, uid, entry));
      restored.push({ item, rank: rank ?? Number.MAX_SAFE_INTEGER });
    }
    storeSkipped = skipped;
    // A table the registry lists as stored but the store does not hold: its save had not finished
    // when the page closed. It is named, never shown as present. Unknowable when the store could
    // not be read at all, so nothing is said then.
    if (held && bootReg) {
      storeUnsaved = bootReg.order
        .filter((u) => !known.has(u))
        .map((uid) => ({ uid, name: bootReg.names?.[uid] ?? uid }));
    }
    // In the same breath as the tables themselves: the save effect fires as soon as `tables`
    // changes below, and it writes only designated conditions.
    nominalByFamily = { ...nominalsOf(bootReg?.nominalTables ?? {}, byUid), ...nominalByFamily };
    restored.sort((a, b) => a.rank - b.rank);
    const { tables: now, more } = await places.start(
      held?.places ?? new Map(),
      restored.map((r) => r.item),
    );
    isRestored = true;
    if (!restored.length) return;
    const wasEmpty = tables.length === 0;
    // Files can have been chosen while the app looked for the folders.
    const loaded = new Set(tables.map((d) => tableUid(d.table)));
    tables = [...tables, ...now.filter((d) => !loaded.has(tableUid(d.table)))];
    if (wasEmpty) select(Math.min(Math.max(bootReg?.active ?? 0, 0), restored.length - 1));
    void checkAgain();
    void more.then(addFiles);
  });
  /** Check each table again whose findings come from other checks than those of this build: off the page's
   *  thread, and one table after another, because each one is read whole. Until then its findings stay. */
  async function checkAgain(): Promise<void> {
    for (const { table } of tables.filter((d) => !hasCurrentFindings(d.table))) {
      const uid = tableUid(table);
      const checked = await checkTable(table).catch(() => undefined);
      const i = tables.findIndex((d) => tableUid(d.table) === uid);
      if (!checked || i < 0) continue;
      // This build does not read the stored values as the earlier one wrote them, so none of them is used.
      if (checked === 'unread') {
        closeValues(uid, tables[i].from ? 'damaged' : 'lost');
        continue;
      }
      tables[i] = { ...tables[i], table: checked };
      if (tables[i].stored) void putEntry(uid, entryIn(tables[i]));
    }
  }
  /** The entry of a loaded table as the browser can store it: a reactive proxy cannot be cloned. */
  function entryIn(d: LoadedTable): TableEntry {
    const { stored: _stored, ...entry } = $state.snapshot(d) as LoadedTable;
    return entry;
  }
  /** The loaded tables whose values this browser could not read, by name. */
  const lostTables = $derived(
    tables
      .filter((d) => unread.get(tableUid(d.table)) === 'lost')
      .map((d) => deviceKey(d.table, benchTables)),
  );
  /** What an import did not do, a line for each file or table it is about. */
  let importErrors = $state<ImportNote[]>([]);
  /** A stored table that could not be restored: its storage key, the device it names (or the key
   *  when it names none), why, and when it was imported if the record says. Kept as stored, shown
   *  under the header and in Settings > Stored data with a control that deletes it, so nothing
   *  retained is out of sight. */
  type StoreSkip = { key: string; name: string; why: string; importedAt?: number };
  let storeSkipped = $state<StoreSkip[]>([]);
  /** Tables the last session recorded as stored whose save had not finished when it closed. */
  let storeUnsaved = $state<{ uid: string; name: string }[]>([]);
  // A save still running is lost if the page closes now, and so are the files not read yet and the tables that
  // this browser has no room for. The browser asks first.
  $effect(() => {
    const ask = (e: BeforeUnloadEvent): void => {
      if (!savesPending() && !reading.isReading && !tables.some((d) => d.noRoom)) return;
      e.preventDefault();
      // Older browsers show the prompt only when this is set.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  });
  function deleteSkipped(): void {
    for (const s of storeSkipped) void deleteTable(s.key);
    storeSkipped = [];
  }
  let dragging = $state(false);

  // Canonical key → display metadata (static; reused by the picker and sliders).
  const derivedExpr = new Map(DERIVED_QUANTITIES.map((q) => [q.key, q.expr]));

  // Names of the multi-value axes — the only ones worth charting or sweeping.
  const multiAxisNames = (grid: GridHeader) =>
    grid.axes.filter((a) => a.values.length > 1).map((a) => a.name);
  const multiAxes = $derived(viewerTable ? multiAxisNames(viewerTable.grid) : []);

  // Dashboard config (tabs → grids of panels). Restored from a saved layout when one
  // is present and valid for this device, else the device's canonical preset. A device
  // swap re-validates the live layout against the new device (in select()), preserving the
  // user's tabs and panels; panel edits never reseed it.
  // Bumped to .v2 when panels/tabs gained the `auto` origin marker: a layout saved before that
  // has no markers, so a device swap could not tell its canonical panels apart and would
  // duplicate them. Reseeding the preset once on upgrade is cleaner than half-migrating.
  // Bumped to .v3 when the sheet document's keys were renamed: a build from before the rename
  // reads a sheet in the new keys as an empty one and saves it back that way, so the two must
  // not share a slot. The earlier slot is read once, when this one is empty — the loader brings
  // its sheets up to the current keys — and is then left alone for that earlier build.
  // Bumped to .v4 when the sheets left the tabs for a list of their own: a build from before reads
  // a layout in the new shape as one with no sheets and saves it back that way.
  const DASH_KEY = storedKey('gmid.dash.v4', 'the dashboard layout with its sheets');
  // The sheet files (format version 3) have a slot of their own, for the same reason: an earlier build
  // reads a panel that holds one as a sheet that can't be restored.
  const FILES_KEY = storedKey('gmid.sheetfiles', 'the open sheets with a circuit');
  /** The earlier slots, newest first, each read only while every later one is empty. */
  const DASH_KEYS_BEFORE = [
    storedKey(
      'gmid.dash.v3',
      'the dashboard layout, with its sheets in its tabs (an earlier format)',
    ),
    storedKey('gmid.dash.v2', 'the dashboard layout, in an earlier format'),
  ];
  // A saved layout this build could not restore whole: what it lost, and whether the copy that
  // lost it is this build's own slot. While `held`, nothing on the dashboard is saved, so the
  // stored layout stays exactly as it was until the user chooses to keep what was restored
  // (keepLayout). A loss read from the earlier slot is said without holding anything: that slot
  // is never written.
  let layoutLost = $state<{ lost: string[]; held: boolean } | null>(null);
  /** What a stored layout from before the bench held one corner selection is read against: the
   *  condition of the table the stored registry records as active, when that table is loaded, and
   *  the nominal condition of the device being opened and the conditions it holds. */
  const restoreContext = (dev: AnyTable): RestoreContext => {
    const activeUid = bootReg?.order[bootReg.active];
    const active = tables.find((t) => tableUid(t.table) === activeUid)?.table;
    const device = deviceOf(tableUid(dev));
    const nominal = device?.nominal;
    return {
      ...(active ? { active: conditionKeyOf(active.id) } : {}),
      ...(nominal ? { nominal } : {}),
      ...(device ? { loaded: device.keys } : {}),
    };
  };
  const loadDashboard = (dev: AnyTable): Dashboard => {
    const restore = (key: string): { dash: Dashboard | null; lost: string[] } | undefined => {
      const stored = readJSON(key);
      if (stored === undefined) return undefined;
      if ('corrupt' in stored)
        return { dash: null, lost: ['the stored layout is not text this build can read'] };
      const lost: string[] = [];
      const files = key === DASH_KEY ? readJSON(FILES_KEY) : undefined;
      if (files && 'corrupt' in files) lost.push('the open sheets with a circuit');
      const layout =
        files && 'value' in files ? withStoredFiles(stored.value, files.value) : stored.value;
      const dash = sanitizeDashboard(layout, lost, restoreContext(dev));
      if (!dash && !lost.length) lost.push('the stored layout is not a layout this build reads');
      return { dash, lost };
    };
    const now = restore(DASH_KEY);
    if (now?.lost.length) layoutLost = { lost: now.lost, held: true };
    if (now?.dash) return now.dash;
    for (const key of DASH_KEYS_BEFORE) {
      const before = restore(key);
      if (!before) continue;
      if (before.lost.length && !now) layoutLost = { lost: before.lost, held: false };
      return before.dash ?? presetDashboard(dev);
    }
    return presetDashboard(dev);
  };
  /** Keep the layout as restored: it is saved from now on, without the pieces it lost. */
  function keepLayout(): void {
    layoutLost = null;
  }
  const activeTab = $derived(
    dashboard ? (dashboard.tabs[dashboard.activeTab] ?? dashboard.tabs[0]) : undefined,
  );
  /** The axis every panel sweeps on this device: the layout's own where the device sweeps it,
   *  else vgs — said beside the control, while the layout keeps its choice for a device that
   *  does. */
  const sweep = $derived(
    dashboard && multiAxes.includes(dashboard.sweep) ? dashboard.sweep : SWEEP_AXIS,
  );
  // Persist the layout (not the device — that re-seeds on load) so a customized dashboard
  // survives a reload. Best-effort. Never clobber the saved layout with the empty-boot null.
  // A sheet restored with a loss writes back the document as it was stored until it is edited.
  // A layout restored with a loss of its own is not saved at all until the user keeps it.
  $effect(() => {
    if (!dashboard || layoutLost?.held) return;
    saveJSON(DASH_KEY, persistedDashboard(dashboard));
    const files = persistedFiles(dashboard);
    if (files.length) saveJSON(FILES_KEY, files);
    else removeJSON(FILES_KEY);
  });

  // Settings (theme + font sizes, and the default retention of new imports). Applied to the
  // document root and persisted on every change. The whole UI and the canvas chart follow (both
  // read system colours + vars).
  let settings = $state<Settings>(loadSettings());
  // `styleVersion` signals each Panel to chart.restyle() (the chart re-reads its themed colour
  // and tick font from CSS only at construction). It is bumped INSIDE the apply effect, AFTER
  // applySettings has committed color-scheme to the DOM — so the restyle reads the just-applied
  // scheme, not the previous one. (A plain $derived recomputes the instant settings change and
  // let the child restyle effect run first, reading the stale scheme and inverting the ticks.)
  // Only the two canvas-relevant settings (theme + tick font) trigger a bump; UI/title fonts
  // are pure CSS and need no rebuild.
  let styleVersion = $state(0);
  let prevStyleKey = '';
  $effect(() => {
    applySettings(settings);
    saveSettings(settings);
    const key = `${settings.theme}|${settings.fontAxisLabel}`;
    if (key !== prevStyleKey) {
      prevStyleKey = key;
      untrack(() => (styleVersion += 1));
    }
  });

  // ── Retention: whether a table is kept in this browser across reloads.
  // The choice for the next import starts at the setting's default and is changed beside the
  // load control; changing the default in settings resets it to the new default.
  let keepNext = $derived(settings.newTables === 'stored');
  /** A store or delete that did not take effect, said in a line under the header: a table is never
   *  shown as stored when the browser refused the copy, nor as session only while its stored copy
   *  is still there. */
  let storeFailed = $state<string[]>([]);
  /** The keys whose last change the browser did not store, until it stores one or the designer
   *  dismisses the line. A key dismissed stays quiet until a write of it succeeds. */
  let saveFailed = $state<string[]>([]);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive bookkeeping, never rendered
  const saveQuiet = new Set<string>();
  // Written from inside the effects that save, which must not come to depend on it.
  watchSaves((key, stored) =>
    untrack(() => {
      if (stored) {
        saveQuiet.delete(key);
        if (saveFailed.includes(key)) saveFailed = saveFailed.filter((k) => k !== key);
      } else if (!saveQuiet.has(key) && !saveFailed.includes(key))
        saveFailed = [...saveFailed, key];
    }),
  );
  // The latest retention change asked for, per table uid. Writes complete in the order they were
  // asked for, but an outcome that arrives after a newer change to the same table no longer
  // describes it.
  let retentionSeq = 0;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive bookkeeping, never rendered
  const lastRetention = new Map<string, number>();
  /**
   * Make the browser's copy of one table match its retention: store it (with its import date), or
   * delete any stored copy. Of a table in a file of the designer, the browser stores only the place.
   * `hadCopy` says a stored copy is known to exist, so a delete that fails is worth saying; a
   * session-only import of a table that was not stored deletes only to be sure, and a failure there
   * says nothing about a copy.
   */
  function retain(d: LoadedTable, hadCopy: boolean): Promise<boolean> {
    const { table, stored } = d;
    const uid = tableUid(table);
    const seq = ++retentionSeq;
    lastRetention.set(uid, seq);
    const latest = (): boolean => lastRetention.get(uid) === seq;
    const write = async (): Promise<boolean> => {
      if (d.from) return stored ? places.store(d) : deleteTable(uid);
      // The values are in memory until the store holds them, and again before it loses them.
      const values = stored ? await storedValues(table) : await blockBytes(table);
      if (!latest()) return false;
      holdValues(uid, values);
      return stored ? putTable(uid, values, entryIn(d)) : deleteTable(uid);
    };
    const op = write().catch(() => false);
    return op.then((ok) => {
      if (latest() && !d.from && (stored ? ok : !ok && hadCopy)) dropValues(uid);
      // A record under this key that could not be restored has just been replaced or deleted.
      if (ok) storeSkipped = storeSkipped.filter((s) => s.key !== uid);
      // A table loaded again and stored is no longer missing.
      if (ok && stored) storeUnsaved = storeUnsaved.filter((t) => t.uid !== uid);
      if (ok || !latest() || (!stored && !hadCopy)) return ok;
      const live = tables.find((x) => tableUid(x.table) === uid);
      if (!live) return ok;
      live.stored = !stored;
      if (stored) notStored(table);
      else
        storeFailed = [
          ...storeFailed,
          `the stored copy of ${deviceKey(table)} could not be deleted — it is still stored`,
        ];
      return ok;
    });
  }
  /** Switch loaded table `i` between stored and session only, from its keep box in Stored data. */
  function setStored(i: number, stored: boolean): void {
    const d = tables[i];
    if (!d || d.stored === stored) return;
    d.stored = stored;
    delete d.noRoom;
    void retain(d, true);
  }
  /** The most that the browser keeps of all tables together [bytes]. All 99 tables of the open processes in one
   *  finger width take 0.6 GB, and a set that doesn't fit is one of which a second copy takes too much room. */
  const BROWSER_LIMIT = 1e9;
  /** What the browser keeps of the tables, without the one with this uid. */
  const browserBytes = (uid?: string): number =>
    tables
      .filter((d) => d.stored && !d.from && tableUid(d.table) !== uid)
      .reduce((n, d) => n + d.bytes, 0);
  /** Every loaded table, and every stored record that could not be restored, as Stored data
   *  lists them. */
  const settingsTables = $derived.by(() => {
    const loaded = new Map(tables.map((d) => [tableUid(d.table), d]));
    const itemOf = (table: AnyTable): TableItem[] => {
      const d = loaded.get(tableUid(table));
      if (!d) return [];
      const { fileName, bytes, importedAt, stored, from } = d;
      const [key, condition] = [tableUid(table), tableConditionText(table)];
      return [{ key, fileName, condition, bytes, importedAt, stored, place: from?.place }];
    };
    const items = entries.map(({ uid, name, device, tables }) => {
      // Two processes can have a device of the same name.
      const isOne = entries.filter((e) => e.name === name).length === 1;
      return {
        uid,
        name: isOne ? name : `${name} · ${devicePdk(device)}`,
        tables: tables.flatMap(itemOf),
      };
    });
    return tableGroups(
      items,
      places.states.flatMap(({ folder }) => folder ?? []),
    );
  });
  /** What the browser holds, for the dot on the gear and its tooltip. */
  const storedHere = $derived(tables.filter((d) => d.stored && !d.from));
  const storedPlaces = $derived(tables.filter((d) => d.stored && d.from));
  const storedCount = $derived(storedHere.length + storeSkipped.length);
  /** The gear's name: what its dot means, read by a screen reader and shown on hover. */
  const gearName = $derived(
    storedCount
      ? `Settings · ${plural(storedCount, 'table', 'tables')} stored in this browser`
      : storedPlaces.length
        ? `Settings · this browser knows where ${plural(storedPlaces.length, 'table is', 'tables are')}`
        : 'Settings',
  );

  // The bias: a value for every axis that the table sweeps. The fields of the Viewer show and write it,
  // and its charts are held at it. Seeded on a device change only (never on a sweep, tab or panel edit),
  // so the operating point persists.
  // The fields write single keys, which needs $state's deep proxy; a writable $derived yields a plain
  // object whose per-key mutations are not reactive.
  // eslint-disable-next-line svelte/prefer-writable-derived
  let sharedBias = $state<Record<string, number>>({});
  $effect(() => {
    sharedBias = Object.fromEntries(
      (device?.grid.axes ?? [])
        .filter((a) => a.name !== LENGTH_AXIS && a.values.length > 1)
        .map((a) => [a.name, defaultBias(a)]),
    );
  });

  // The derived quantities this device computes by a fallback form rather than their definition
  // (a noise figure without a gmb column), and the 27 °C it is read at when it declares no
  // temperature: the picker shows the form it plots, and the device panel's noise line names them.
  const viewerFallbacks = $derived(viewerTable ? tableFallbacks(viewerTable) : []);
  /** Where this device's thermal-noise figures come from, after "noise: " (markedNoiseLabel). */
  const viewerNoise = $derived(
    viewerTable ? markedNoiseLabel(noiseSource(viewerTable.grid), viewerFallbacks) : '',
  );

  // Picker for panel X/Y: every quantity THIS device resolves along the sweep,
  // including derived ones the width scalar unlocks (id/w).
  const exprOptions = $derived.by(() => {
    const t = viewerTable;
    if (!t || !dashboard) return [];
    const pq = plottableQuantities(t.grid, sweep, Object.keys(metaScalars(t.meta)));
    return [
      ...pq.base.map((k) => ({ value: k, label: `${k} [${baseUnit.get(k)}]` })),
      // A stored column shadows the quantity of the same name it could otherwise derive (a
      // `gamma` column beside `sth`), so it is offered once, as the column.
      ...pq.derived
        .filter((k) => !pq.base.includes(k))
        .map((k) => {
          // What a chart of the name plots on this device: a column the table stores under it
          // (an export's own `ft`, which QA names as a shadow), else the form the table computes
          // it by — a fallback saying so, with the column it lacks.
          if (t.grid.quantities.has(k)) return { value: k, label: `${k} (the table’s column)` };
          const f = viewerFallbacks.find((n) => n.quantity === k);
          const formula = f?.form ?? derivedExpr.get(k);
          const lacks = f ? ` (no ${f.missing.join(' or ')} column)` : '';
          // A γ-model figure is the table's own noise or the estimate, by the table: said here,
          // where it is picked, as on the chart it opens.
          const noise = k !== 'gamma' && readsGamma(k) ? ` (noise: ${viewerNoise})` : '';
          // A form that a missing column forced is a lesser form, so its label starts with ≈.
          const mark = f ? APPROX : '';
          return { value: k, label: `${mark}${k} = ${formula}${lacks}${noise}`, formula };
        }),
      // What the namespace defines that this table cannot compute: listed, not offered, with the
      // column or header it lacks, so a missing quantity is never simply absent.
      ...quantityAvailability(t)
        .filter((a) => !a.available && DERIVED_FORMS.has(a.key))
        .map((a) => ({
          value: a.key,
          label: a.key,
          unavailableHtml: escapeHtml(unavailableText(a) ?? ''),
        })),
    ];
  });
  const defaultFamily = $derived(multiAxes.includes(LENGTH_AXIS) ? LENGTH_AXIS : '');

  // Offer only the templates the active device can actually plot: both axes must resolve against
  // this device + sweep (the same plottability the axis pickers and the Overview preset use), so
  // the no-typing menu never advertises a canonical plot that would open as an erroring panel
  // (e.g. fT / gm·gds on an import with no CGG / GDS column). Keeps each template's original
  // index so `addFromTemplate` still resolves it in TEMPLATES.
  const templateOptions = $derived.by(() => {
    const ok = new Set(exprOptions.filter((o) => !('unavailableHtml' in o)).map((o) => o.value));
    return TEMPLATES.map((t, i) => ({ t, i })).filter(({ t }) => canPlot(t, ok));
  });

  // Dashboard mutations. activeTab / cfg are proxied $state objects, so mutating
  // their fields (or splicing the arrays) is reactive without re-finding by id.
  // Add a panel from a template (the canonical plots) or, with no template, a blank one.
  // A template without its own family fans the device's default (L when present).
  function addPanel(tpl?: PanelTemplate): void {
    if (!activeTab) return;
    activeTab.panels.push({
      id: crypto.randomUUID(),
      xExpr: tpl?.xExpr ?? GM_ID,
      yExpr: tpl?.yExpr ?? 'id',
      family: tpl?.family ?? defaultFamily,
      render: 'chart',
    });
  }
  // Add from the template <select>, then snap it back to its placeholder.
  function addFromTemplate(e: Event): void {
    const sel = e.currentTarget as HTMLSelectElement;
    const i = Number(sel.value);
    if (Number.isInteger(i) && i >= 0 && i < TEMPLATES.length) addPanel(TEMPLATES[i]);
    sel.value = '';
    if (dashMenu) dashMenu.open = false;
  }
  // A sheet panel carries '' axes (so the chart axis guard in sanitizeDashboard keeps
  // it) and, by default, a copy of the first vetted example as its starting doc. The picker
  // hands off through here too, with a library sheet and the values it found.
  //
  // It always pushes a NEW panel, never writes into an existing one: every panel mutation is
  // persisted immediately and there is no undo, so adopting a picker result into a panel the
  // designer had tuned would destroy that work silently.
  //
  // The clone comes FIRST because withParams copies only the params array — the checks, equations
  // and blocks would stay aliased to the library literal that every other panel reads.
  function addSheetPanel(doc: SheetDoc = EXAMPLES[0], params: Record<string, number> = {}): void {
    openSheet({ sheet: withParams(cloneDoc(doc), params) });
  }
  function openSheet(content: Pick<DashPanel, 'sheet' | 'file'>): void {
    if (!dashboard) return;
    dashboard.sheets.push({
      id: crypto.randomUUID(),
      xExpr: '',
      yExpr: '',
      family: '',
      render: 'sheet',
      ...content,
    });
    // A new sheet is shown at once, in its own view.
    endImport();
    dashboard.activeSheet = dashboard.sheets.length - 1;
    setView('sheets');
  }
  /** Sheet files that were loaded before the first table. They open with the bench. */
  let waitingFiles: sheetFile.FileSheet[] = [];
  function openSheetFiles(files: readonly sheetFile.FileSheet[]): void {
    if (dashboard) for (const file of files) openSheet({ file });
    else waitingFiles.push(...files);
  }

  // ── A new sheet from a netlist. Its screen stands in the place of the sheets while it is open.
  const netlist = new NetlistImport(() => bench);
  /** Which import is open, counted from 1. */
  let importing = $state<number>();
  let imports = 0;
  let addMenu = $state<AddSheetMenu>();
  /** What came with each sheet from a netlist, by the id of its panel. It is in memory only. */
  const imported = new SvelteMap<string, Imported>();
  function startImport(): void {
    endImport();
    importing = ++imports;
  }
  function endImport(): void {
    importing = undefined;
    netlist.close();
  }
  function cancelImport(): void {
    endImport();
    addMenu?.focusButton();
  }
  async function openImported(sheet: NewSheet): Promise<void> {
    if (!dashboard) return;
    const before = dashboard.sheets[dashboard.activeSheet]?.id;
    openSheet({ file: sheet.file });
    const { id } = dashboard.sheets[dashboard.activeSheet];
    const undo = (): void => {
      removeSheet(id);
      const at = dashboard?.sheets.findIndex((p) => p.id === before) ?? -1;
      if (at >= 0) dashboard!.activeSheet = at;
      addMenu?.focusButton();
    };
    imported.set(id, { ...sheet, undo });
    await tick();
    document.querySelector<HTMLElement>('.sheetslot:not([hidden]) .filetitle')?.focus();
  }

  function removeSheet(id: string): void {
    if (!dashboard) return;
    imported.delete(id);
    const at = dashboard.sheets.findIndex((p) => p.id === id);
    if (at < 0) return;
    dashboard.sheets = dashboard.sheets.filter((p) => p.id !== id);
    // The sheet shown stays shown: one removed before it moves it down one place.
    if (at < dashboard.activeSheet) dashboard.activeSheet -= 1;
    dashboard.activeSheet = Math.min(
      dashboard.activeSheet,
      Math.max(0, dashboard.sheets.length - 1),
    );
  }
  /** Apply a panel's edit, in the viewer or the sheets view. */
  function changePanel(cfg: DashPanel, patch: Partial<DashPanel>): void {
    // Editing a canonical (auto) panel makes it the user's own, so it survives a device
    // swap instead of being regenerated away (reseatDashboard preserves non-auto panels).
    Object.assign(cfg, patch);
    if (cfg.auto) cfg.auto = false;
    // A dismissed note of what a stored bench ran before is gone, not kept as undefined.
    if ('cornersBefore' in patch && !patch.cornersBefore) delete cfg.cornersBefore;
    // Another sheet in the panel is not the one from the netlist.
    if (patch.sheet || patch.file === EMPTY_FILE) imported.delete(cfg.id);
    if (!cfg.kept?.length) delete cfg.kept;
    // A sheet panel has a document or a file.
    if (patch.file) delete cfg.sheet;
    else if (patch.sheet) delete cfg.file;
    // An edited sheet is the user's document from now on: the stored copy a lossy restore
    // kept in its place (and the record of the loss) give way to it.
    if ((patch.sheet !== undefined || patch.file) && cfg.sheetLost) {
      delete cfg.sheetStored;
      delete cfg.sheetLost;
    }
  }
  function removePanel(id: string): void {
    if (!activeTab) return;
    activeTab.panels = activeTab.panels.filter((p) => p.id !== id);
  }
  function addTab(): void {
    if (!dashboard) return;
    dashboard.tabs.push({
      id: crypto.randomUUID(),
      name: `Tab ${dashboard.tabs.length + 1}`,
      panels: [],
    });
    dashboard.activeTab = dashboard.tabs.length - 1;
  }
  function removeTab(i: number): void {
    if (!dashboard || dashboard.tabs.length <= 1) return;
    dashboard.tabs.splice(i, 1);
    if (dashboard.activeTab >= dashboard.tabs.length)
      dashboard.activeTab = dashboard.tabs.length - 1;
  }
  // Inline tab rename: `renaming` is the index whose label is currently an edit box (-1 = none).
  // Started by double-click or F2, committed (trimmed, non-empty) on Enter/blur, cancelled on
  // Escape. The blur guard (renaming !== i) stops Enter/Escape from committing twice as the input
  // unmounts.
  let renaming = $state(-1);
  let tabsNav = $state<HTMLElement>();
  function endRename(i: number, value: string): void {
    if (dashboard) {
      const name = value.trim();
      if (name !== '') dashboard.tabs[i].name = name;
    }
    renaming = -1;
  }
  function onRenameKey(e: KeyboardEvent, i: number): void {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    if (e.key === 'Enter') endRename(i, (e.currentTarget as HTMLInputElement).value);
    else renaming = -1; // cancel; the blur guard then skips committing
    // Commit/cancel unmounts the edit box; put focus back on the tab button that
    // replaces it, else the keyboard user lands on <body> (inactive tabs are
    // tabindex=-1). Only these keyboard paths refocus — a blur means focus
    // deliberately went elsewhere.
    void tick().then(() => focusTab(i));
  }
  const focusSelect = (node: HTMLInputElement): void => {
    node.focus();
    node.select();
  };
  // Tablist keyboard model: the arrows move the active tab (focus follows), F2 renames it. Only
  // the tab buttons drive this — the add-tab and panel controls beside them in the Charts menu are
  // reached with Tab as usual.
  function focusTab(i: number): void {
    tabsNav?.querySelectorAll<HTMLElement>('[role="tab"]')[i]?.focus();
  }
  function onTabsKey(e: KeyboardEvent): void {
    if (!dashboard || (e.target as HTMLElement).getAttribute('role') !== 'tab') return;
    const next = arrowStep(e, dashboard.activeTab, dashboard.tabs.length);
    if (next !== undefined) {
      dashboard.activeTab = next;
      focusTab(dashboard.activeTab);
    } else if (e.key === 'F2') {
      e.preventDefault();
      renaming = dashboard.activeTab;
    }
  }

  /** The files whose tables are read now. */
  const reading = new TableImport({
    dimensions: () => $state.snapshot(dimensions) as ConditionDimension[],
    add: addTable,
    save: writeCsvTable,
    note: (n) => (importErrors = [...importErrors, n]),
  });

  /** The folders and files of the designer that tables are read from. */
  const places = new TablePlaces({
    tables: () => tables,
    dimensions: () => $state.snapshot(dimensions) as ConditionDimension[],
    replace: (uid, next) => {
      const i = tables.findIndex((d) => tableUid(d.table) === uid);
      if (i >= 0) tables[i] = next;
    },
    notStored: (uid) => {
      const d = tables.find((t) => tableUid(t.table) === uid);
      if (!d) return;
      d.stored = false;
      notStored(d.table);
    },
    add: addFiles,
    opened: () => void checkAgain(),
  });

  /**
   * Import a selection (file picker or drop): a .json is a design sheet for the library
   * (sanitized + persisted by sheetlib); anything else is a device table, in a table file of the app
   * or in a mostab CSV. A multi-corner export is several files, since one file carries one table.
   *
   * The start of every file is read first, and the import screen opens on all of them, where the
   * designer sees each table's device and condition and can change them. The tables of a second selection
   * join the end of a screen that is still open. The files of a confirmed screen are read in the
   * background (`reading`), and each table joins the bench when it is read. A table file whose table is
   * on the bench opens without the screen.
   *
   * Every device table in the selection is kept across reloads or used for this session only, as
   * the keep control said when the files were chosen.
   */
  function loadFiles(chosen: Promise<FoundFile[]>): void {
    const isKept = keepNext;
    selections = selections.catch(() => {}).then(async () => openSelection(await chosen, isKept));
  }
  /** The selections, one after another, so that a slow one keeps its place before the next. */
  let selections = Promise.resolve();
  async function openSelection(files: readonly FoundFile[], isKept: boolean): Promise<void> {
    if (!files.length) return;
    const before = $state.snapshot(dimensions) as ConditionDimension[];
    const { tables: found, refused, others, open } = await places.take(files);
    const { rows: read, sheets, failed: unread } = await readSelection(others, before);
    const rows = [...found.map((f) => rowOfFile(f, before)), ...read];
    const failed = [
      ...refused.map(({ found, errors }) => ({
        name: found.file.name,
        error: errors.map((e) => e.message).join(' '),
      })),
      ...unread,
    ];
    const errors: ImportNote[] = [];
    const opened: sheetFile.FileSheet[] = [];
    for (const { name, text } of sheets) {
      const read = readSheetFile(text);
      if (read && 'file' in read) opened.push(read.file);
      const err = read ? 'refused' in read && read.refused : importSheetJSON(name, text);
      if (err) errors.push(notImported(name, err));
    }
    openSheetFiles(opened);
    if (rows.length || screen?.mode === 'new')
      return showRows(rows, before, isKept, failed, errors);
    // Every table is on the bench, so the first one shows.
    if (open.length === files.length)
      select(tables.findIndex((d) => tableUid(d.table) === open[0]));
    importErrors = [...notImportedFiles(failed), ...errors];
  }
  /** Shows the import screen with these rows, made with the dimensions `before`, or adds them to the open one. */
  function showRows(
    rows: ImportRow[],
    before: readonly ConditionDimension[],
    isKept: boolean,
    failed: Selection['failed'] = [],
    errors: ImportNote[] = [],
  ): void {
    if (screen?.mode === 'new') {
      importScreen?.join(rows, before);
      screen = {
        ...screen,
        failed: [...screen.failed, ...failed],
        errors: [...screen.errors, ...errors],
        stored: screen.stored && isKept,
      };
    } else
      screen = {
        mode: 'new',
        rows: withDimensions(rows, before, dimensions),
        failed,
        errors,
        stored: isKept,
      };
  }
  /** Adds the tables of new files in a place of the bench, which are kept as its other tables are. The screen
   *  opens only for a file that does not say who its table is. */
  function addFiles(files: readonly TableFile[]): void {
    const before = $state.snapshot(dimensions) as ConditionDimension[];
    const at = new Set(files.map((f) => f.found.place.id));
    const isKept = tables.some((d) => d.stored && d.from && at.has(d.from.place));
    const names = ['device', ...before.map((d) => dimensionName(d.name))];
    const rows = files.map((f) => rowOfFile(f, before));
    const isClear = (r: ImportRow): boolean => !names.some((n) => isAssumed(r, n));
    const clear = rows.filter(isClear);
    const { identities } = applyRows(clear, before, []);
    reading.add(clear, identities as Identity[], isKept);
    const others = rows.filter((r) => !isClear(r));
    if (others.length) showRows(others, before, isKept);
  }

  /** The lines about the files of the designer, each with the files that it is about. */
  const fileLines = $derived(
    places.states.flatMap((state) => {
      const names = (of: readonly LoadedTable[]): string[] =>
        of.map((d) => deviceKey(d.table, benchTables));
      const now = {
        folder: state.folder?.name,
        isGone: state.isGone,
        count: state.tables.length,
        closed: names(state.closed),
        missing: names(state.missing),
        damaged: names(state.damaged),
        replaced: state.replaced,
        csvs: state.csvs,
      };
      return linesOf(now, canRemember()).map((line) => ({ line, state }));
    }),
  );
  function actOn(kind: LineAct, state: PlaceState): void {
    if (kind === 'open') void places.open();
    else if (kind === 'folder') loadMenu?.folder();
    else if (kind === 'files') loadMenu?.files();
    else if (kind === 'use') addFiles(places.others(state));
    else if (kind === 'read' && state.folder) void readCsvs(state.folder);
  }
  /** Opens the import screen on the CSV files in a folder that differ from their table files. */
  async function readCsvs(folder: Place): Promise<void> {
    const before = $state.snapshot(dimensions) as ConditionDimension[];
    const { rows, failed } = await readSelection(places.csvs(folder), before);
    showRows(rows, before, keepNext, failed);
  }
  /** Asks where the tables of CSV files go. Undefined where the designer closes the window of the browser or
   *  allows no writing. Call it in the event of a click. */
  async function targetOf({ folder }: SaveOffer): Promise<SaveTo | undefined> {
    if (!canRemember()) return {};
    const target = folder ? (await askToWrite(folder)) && folder : await chooseTarget();
    return target ? { folder: await places.folderOf(target) } : undefined;
  }
  /** Writes the table that a CSV file gave, and gives its table file where it is in a folder. */
  async function writeCsvTable(
    read: NewTable,
    csv: FoundFile,
    { folder }: SaveTo,
  ): Promise<TableFile | undefined> {
    if (!folder) {
      downloadTable({ ...read, name: baseName(csv.path) });
      return undefined;
    }
    const isBeside = folder.id === csv.place.id;
    const name = baseName(isBeside ? csv.path : csv.file.name);
    const file = await saveInto({ ...read, name }, folder, isBeside && places.differs(csv));
    if (isBeside) places.wrote(csv);
    return file;
  }
  /** Whether the bench has tables, and the file of none of them is open. */
  const isNoneOpen = $derived(
    tables.length > 0 && tables.every((d) => unread.get(tableUid(d.table)) === 'closed'),
  );
  const notImportedFiles = (failed: Selection['failed']): ImportNote[] =>
    failed.map((f) => notImported(f.name, f.error));

  /** The import screen, open on the tables of new files or on the loaded ones; null when closed.
   *  Raw state: its rows hold whole tables, which are never edited in place. */
  type Screen =
    | {
        mode: 'new';
        rows: ImportRow[];
        /** The files that give no table. */
        failed: Selection['failed'];
        /** The sheets that were refused, said once the screen is closed. */
        errors: ImportNote[];
        stored: boolean;
      }
    | { mode: 'stored'; rows: (ImportRow & { table: AnyTable })[] };
  let screen = $state.raw<Screen | null>(null);
  let importScreen = $state<ReturnType<typeof ImportScreen>>();

  /** A click or a key says that the designer works on the active table (TableImport.settle). */
  function settle(e: Event): void {
    if (!(e.target as Element | null)?.closest?.('[data-import-line]')) reading.settle();
  }

  /** Adds a table that was read to the bench. */
  function addTable(
    { values, table }: NewTable,
    { stored: isKept, isShown, fileName, opened, isSaved, dimensions: readWith }: Joining,
  ): void {
    const uid = tableUid(table);
    holdValues(uid, values);
    const bytes = values instanceof Blob ? values.size : values.byteLength;
    const fits = browserBytes(uid) + bytes <= BROWSER_LIMIT;
    // A browser that can't find the file again keeps the table itself, as long as it fits.
    const from =
      opened && (opened.found.place.handle || !isKept || !fits) ? places.add(opened) : undefined;
    const stored = isKept && (fits || !!from);
    const added: LoadedTable = {
      table,
      bytes,
      fileName,
      importedAt: Date.now(),
      stored,
      ...(isKept && !stored && !isSaved ? { noRoom: true } : {}),
      ...(from ? { from } : {}),
    };
    // A table already loaded under the same identity is REPLACED IN PLACE (a re-import
    // refreshes it without moving its chip). It takes the retention chosen for this import, like every
    // other table in it.
    const place = placeOf(table);
    const hadCopy = !!tables[place]?.stored;
    // The table that the file held before, on which a sheet can still stand.
    const last = from && tables.find((d) => isSameFile(d.from, from) && d !== tables[place]);
    if (last && place < 0) {
      const old = tableUid(last.table);
      conditionNotes = replaceTables(new Map([[old, added]]));
      forgetTable(old);
    } else if (place < 0) tables.push(added);
    else tables[place] = added;
    if (isShown || tables.length === 1) {
      // select() clears the lines about the import, and this import can already have some.
      const errors = importErrors;
      select(placeOf(table));
      importErrors = errors;
    }
    // A session-only import is never written; it deletes any stored copy of the same table (an
    // earlier import kept it), so nothing of it is left in the browser after this.
    void retain(added, hadCopy);
    // The dimensions of the bench changed while the file was read.
    if (JSON.stringify(readWith) !== JSON.stringify(dimensions))
      void reconditionLoaded(readWith, dimensions, (d) => tableUid(d.table) === uid);
  }

  /** Reopen the import screen on the tables already loaded. */
  function openConditions(): void {
    screen = {
      mode: 'stored',
      rows: tables.map((d, i) =>
        rowOf(deviceKey(d.table, benchTables), d.table, dimensions, { warnings: findings[i] }),
      ),
    };
  }

  const placeOf = (t: AnyTable): number =>
    tables.findIndex((d) => tableUid(d.table) === tableUid(t));
  const isSameFile = (a: FilePlace | undefined, b: FilePlace): boolean =>
    a?.place === b.place && a.path === b.path;

  /**
   * Put the values of a table under its new identity, where they are now: in the store or in memory.
   * Returns whether the store holds them. A table that the browser refuses to store again is for this
   * session only.
   */
  async function moveValues(from: AnyTable, to: TableEntry, stored: boolean): Promise<boolean> {
    const [old, uid] = [tableUid(from), tableUid(to.table)];
    if (uid === old) {
      if (stored) void putEntry(uid, to);
      return stored;
    }
    if (to.from) {
      renameValues(old, uid);
      return stored && (await places.store({ ...to, stored }, old));
    }
    if (!stored || !(await moveTable(old, uid, to))) {
      holdValues(uid, await blockBytes(from));
      if (stored) notStored(to.table);
      stored = false;
    }
    dropValues(old);
    return stored;
  }
  function notStored(t: AnyTable): void {
    storeFailed = [
      ...storeFailed,
      `${deviceKey(t)} could not be stored in this browser (storage is unavailable or full) — it is for this session only`,
    ];
  }

  /** What still names a table whose condition changed and could not follow it, with why. */
  let conditionNotes = $state<string[]>([]);

  /**
   * Apply the screen reopened on the loaded tables. A table whose condition changed takes its new
   * condition in place: its chip stays where it was, its stored copy is replaced by one under the
   * new identity (the old record is deleted only once the new one is written), the nominal
   * designation that named it names it still, and the bench's chosen conditions and base that
   * named the old condition follow it — replaced by the new one when no table on the bench still holds the old,
   * joined by it when one does. A table given another device follows the same rules: the nominal
   * designation that named it moves with it to its new device unless that device already has
   * one (the old device's is dropped when it is left with no table), and a sheet block bound to
   * the old device that no longer resolves, or a sheet's chosen condition the old device no
   * longer holds, is listed. Anything else that named the table is listed as unresolved, with
   * why.
   * Refused, row by row, when the new identity is one another table on the bench already has.
   */
  async function applyConditions(
    rows: readonly { name: string; table: AnyTable }[],
    identities: readonly Identity[],
  ): Promise<(string | undefined)[]> {
    const refused: (string | undefined)[] = rows.map(() => undefined);
    const plan: { row: number; from: AnyTable; to: TableHeader }[] = [];
    // The findings in the values depend on the temperature: such a table is read again, one after another, and
    // nothing changes before all of them are known.
    for (const [i, { table: from }] of rows.entries()) {
      const same = ({ id, meta }: Identity): string => JSON.stringify([id, meta]);
      if (same(identities[i]) === same(from)) continue;
      try {
        let to: TableHeader = { ...plainHeader(from), ...identities[i] };
        if (!hasCurrentFindings(to)) {
          const checked = await checkTable(to, from);
          if (checked === 'unread') throw new Error(`${WHY_UNREAD.lost} ${tableName(from)}`);
          to = checked;
        }
        plan.push({ row: i, from, to });
      } catch (e) {
        refused[i] = (e as Error).message;
      }
    }
    const after = tables.map((d) => tableUid(d.table));
    for (const p of plan) {
      const idx = placeOf(p.from);
      if (idx < 0) refused[p.row] = 'this table is no longer on the bench';
      else after[idx] = tableUid(p.to);
    }
    for (const p of plan)
      if (after.filter((u) => u === tableUid(p.to)).length > 1)
        refused[p.row] ??= `another table on the bench is already ${deviceKey(p.to)}`;
    if (refused.some((e) => e)) return refused;

    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive scratch, discarded below
    const moves = new Map<string, LoadedTable>();
    for (const { from, to } of plan) {
      const d = tables[placeOf(from)];
      if (!d) continue;
      const entry = { ...entryIn(d), table: to };
      moves.set(tableUid(from), { ...entry, stored: await moveValues(from, entry, d.stored) });
    }
    conditionNotes = replaceTables(moves);
    return refused;
  }

  /** Puts each table of `moves` in the place of the one with the uid before it. What named the old table names the
   *  new one then. Gives what could not follow, with why. */
  function replaceTables(moves: ReadonlyMap<string, LoadedTable>): string[] {
    const plan = tables.flatMap(({ table: from }) => {
      const to = moves.get(tableUid(from))?.table;
      return to ? [{ from, to }] : [];
    });
    // The device each moved table belonged to, read before the bench regroups.
    const lookupBefore = deviceOf;
    const deviceBefore = plan.map((p) => lookupBefore(tableUid(p.from)));
    const next = tables.map((d) => moves.get(tableUid(d.table)) ?? d);
    tables = next;

    const notes: string[] = [];
    // A table given another device: what bound the old device is checked against the bench as it now
    // is.
    const moved = plan.flatMap((p, i) => {
      const was = deviceBefore[i];
      const now = deviceOf(tableUid(p.to));
      return was && now && was.deviceUid !== now.deviceUid ? [{ p, was, now }] : [];
    });
    // A designated condition follows the table that had it (nominalsAfter).
    const changes = plan.flatMap((p, i): TableMove[] => {
      const [was, now] = [deviceBefore[i]?.deviceUid, deviceOf(tableUid(p.to))?.deviceUid];
      if (!was || !now) return [];
      return [{ was, now, from: conditionKeyOf(p.from.id), to: conditionKeyOf(p.to.id) }];
    });
    const { nominals, left } = nominalsAfter(nominalByFamily, changes, devices);
    for (const uid of left) {
      const m = moved.find((x) => x.was.deviceUid === uid)!;
      notes.push(
        `device ${m.was.device}: its designated nominal condition ${deviceKey(m.p.to)} now belongs to ${m.now.device} — designate another`,
      );
    }
    nominalByFamily = nominals;
    // A sheet's chosen conditions are read in the active table's device: a chosen condition
    // that device no longer holds, because its table moved away, is listed.
    const primary = next[activeIdx] ? deviceOf(tableUid(next[activeIdx].table)) : undefined;
    const lost = moved.filter(
      (m) =>
        primary?.deviceUid === m.was.deviceUid &&
        !primary.keys.some((k) => sameCondition(k, conditionKeyOf(m.p.from.id))),
    );
    // The bench's chosen conditions and its base follow a condition that changed.
    const sel = dashboard?.corners;
    if (dashboard && sel) {
      let { conditions, base } = sel;
      for (const p of plan) {
        const from = conditionKeyOf(p.from.id);
        const to = conditionKeyOf(p.to.id);
        const held = next.some((d) => sameCondition(conditionKeyOf(d.table.id), from));
        if (conditions !== 'all') conditions = followCornerKeys(conditions, from, to, held);
        if (base && !held && sameCondition(conditionKeyOf(base), from)) base = to;
      }
      dashboard.corners = { ...sel, conditions, ...(base ? { base } : {}) };
      const chosen = [...(conditions === 'all' ? [] : conditions), ...(base ? [base] : [])];
      for (const m of lost)
        if (chosen.some((k) => sameCondition(conditionKeyOf(k), conditionKeyOf(m.p.from.id))))
          notes.push(
            `the corner selection: its chosen condition ${conditionText(m.p.from.id)} is no longer in ${m.was.device} — that table now belongs to ${m.now.device}; choose again`,
          );
    }
    for (const panel of dashboard?.sheets ?? []) {
      const name = (panel.file ?? panel.sheet)?.title || 'untitled sheet';
      const doc = panel.file ? sheetFile.readSheet(panel.file).lines : panel.sheet;
      for (const p of plan) notes.push(...boundParts(`sheet "${name}"`, doc, p));
      for (const m of moved) notes.push(...boundDevice(`sheet "${name}"`, doc, m, lookupBefore));
    }
    for (const lib of userSheets()) {
      for (const p of plan) notes.push(...boundParts(`library sheet "${lib.name}"`, lib.doc, p));
      for (const m of moved)
        notes.push(...boundDevice(`library sheet "${lib.name}"`, lib.doc, m, lookupBefore));
    }
    return notes;
  }

  /** A sheet's parts bound to a table whose identity a change replaced, as unresolved notes. */
  function boundParts(
    where: string,
    doc: SheetDoc | LinedSheet | undefined,
    p: { from: AnyTable; to: AnyTable },
  ): string[] {
    if (tableUid(p.from) === tableUid(p.to)) return [];
    return partsBoundTo(doc, (b) => b === tableUid(p.from)).map(
      ({ kind, path }) =>
        `${where}: ${kind} ${path} is bound to the table ${deviceKey(p.from)}, which is now ${deviceKey(p.to)} — bind the ${kind} to its device again`,
    );
  }

  /** A sheet's parts bound to the device a table left, as `lookupBefore` read the binding, when that
   *  binding no longer resolves. */
  function boundDevice(
    where: string,
    doc: SheetDoc | LinedSheet | undefined,
    m: { p: { from: AnyTable; to: AnyTable }; was: CharacterizedDevice },
    lookupBefore: DeviceLookup,
  ): string[] {
    // A binding to the table itself has a note of its own (boundParts).
    const isLost = (b: string): boolean =>
      b !== tableUid(m.p.from) && !deviceOf(b) && lookupBefore(b)?.deviceUid === m.was.deviceUid;
    return partsBoundTo(doc, isLost).map(
      ({ kind, path }) =>
        `${where}: ${kind} ${path} is bound to the device ${m.was.device}, which no longer has a table — ${deviceKey(m.p.from)} is now ${deviceKey(m.p.to)}; bind the ${kind} to a device again`,
    );
  }

  /**
   * An import that changed the bench's dimension list gives the tables already loaded the same
   * list: a dimension taken out leaves their conditions too, and one added is checked against
   * them, so the screen reopened on the bench shows every value a condition holds. A table that keeps its
   * condition is named in a line. `isAsked` picks the tables.
   */
  async function reconditionLoaded(
    before: readonly ConditionDimension[],
    after: readonly ConditionDimension[],
    isAsked: (d: LoadedTable) => boolean,
  ): Promise<void> {
    const live = after.map((d) => dimensionName(d.name));
    const removed = before.map((d) => dimensionName(d.name)).filter((n) => !live.includes(n));
    const rows = tables
      .filter(isAsked)
      .map((d) => rowOf(deviceKey(d.table, benchTables), d.table, after));
    if (!rows.length) return;
    const applied = applyRows(rows, after, removed);
    const kept = (name: string, why: string): ImportNote => ({
      name,
      what: 'keeps its condition',
      why: sentence(why),
    });
    const errs = applied.rows.flatMap((r) => (r.error ? [kept(r.name, r.error)] : []));
    const refused = errs.length
      ? []
      : await applyConditions(rows, $state.snapshot(applied.identities) as Identity[]);
    errs.push(...refused.flatMap((e, i) => (e ? [kept(rows[i].name, e)] : [])));
    if (errs.length) importErrors = [...importErrors, ...errs];
  }

  // Make device `i` active (overlays cleared). The user's authored panels and tabs are preserved
  // across the swap; only the auto-generated canonical panels are re-seeded for the new device
  // (reseatDashboard). QA follows automatically — `warnings` is derived from the active device.
  function select(i: number): void {
    importErrors = [];
    activeIdx = i;
    overlayIdx = [];
    // First device seeds the dashboard (restoring any saved layout); later swaps reseat the live one.
    dashboard = dashboard
      ? reseatDashboard(dashboard, tables[i].table)
      : loadDashboard(tables[i].table);
    openSheetFiles(waitingFiles.splice(0));
  }

  // Drop a loaded device from the registry; never remove the last or the active one.

  /** The mark a provenance field carries when its file did not declare it (TableMeta.filled). */
  /** A temperature header the table carried and the importer could not read, in the words the
   *  assumed mark gives it. */
  const tempUnread = (t: AnyTable): string | undefined => {
    const h = unreadHeader(t.meta, 'temp');
    return h && `its # ${h[0]}: header reads "${h[1]}", which could not be read`;
  };
  const assumedMark = (t: AnyTable, field: string, why: string): string =>
    t.meta.filled?.includes(field) ? ` (assumed: ${why})` : '';

  /** Designate (or, on the condition that already holds it, un-designate) a device's nominal.
   *  A designation names a CONDITION, so it holds for every finger width, survives a reload and goes
   *  visibly unresolved if the tables there leave — the one thing it must never do is slide to another
   *  corner unannounced. */
  function designate(deviceUid: string, key: ConditionKey): void {
    const { [deviceUid]: current, ...rest } = nominalByFamily;
    nominalByFamily =
      current && sameCondition(current, key) ? rest : { ...rest, [deviceUid]: { ...key } };
  }

  /** The tables of an entry that CAN be overlaid: each one but the active one, which is already the
   *  curve the others are drawn against. */
  const overlayable = (e: DeviceEntry): number[] =>
    e.tables.map((t) => indexOfUid.get(tableUid(t)) ?? -1).filter((i) => i >= 0 && i !== activeIdx);
  const deviceOverlaid = (e: DeviceEntry): boolean => {
    const idx = overlayable(e);
    return idx.length > 0 && idx.every((i) => overlayIdx.includes(i));
  };
  /** Draw the whole corner spread of one entry, or clear it. */
  function toggleDeviceOverlay(e: DeviceEntry): void {
    const idx = overlayable(e);
    overlayIdx = deviceOverlaid(e)
      ? overlayIdx.filter((i) => !idx.includes(i))
      : [...overlayIdx, ...idx.filter((i) => !overlayIdx.includes(i))];
  }

  function removeDevice(i: number): void {
    if (tables.length <= 1 || i === activeIdx) return;
    forgetTable(tableUid(tables[i].table));
    tables = tables.filter((_, k) => k !== i);
    // Shift every index past the removed slot down one to track the shrunk list.
    const shift = (k: number) => (k > i ? k - 1 : k);
    activeIdx = shift(activeIdx);
    overlayIdx = overlayIdx.filter((k) => k !== i).map(shift);
  }

  function forgetTable(uid: string): void {
    dropValues(uid);
    void deleteTable(uid);
  }

  // Forget everything: every loaded device, its overlays, and the locally stored copies.
  // The dashboard layout (localStorage) survives — it holds no characterization data.
  function clearAll(): void {
    reading.stop();
    reading.close();
    places.clear();
    clearValues();
    void clearTables();
    saveJSON(REG_KEY, { v: REGISTRY_VERSION, order: [], active: 0, nominalByFamily: {} });
    removeJSON(REG_KEY_BEFORE);
    // What was typed in the fields of the Viewer is design data too: "forget everything" must
    // leave no retained record the UI can no longer show or delete.
    removeJSON(SIZER_KEY);
    // So are the device picks the process switch remembered.
    savePicks({});
    lastSwitch = null;
    switchPlan = null;
    // So are the solver settings the bench evaluated under: clearing the bench returns them to
    // their defaults and retains nothing.
    resetSolverSettings();
    resetPickerBudgets();
    tables = [];
    activeIdx = 0;
    overlayIdx = [];
    // The designations go with them: they name tables that no longer exist, and "forget
    // everything" must not leave a choice behind that nothing on screen can show or undo.
    nominalByFamily = {};
    dimensions = [...DEFAULT_DIMENSIONS];
    conditionNotes = [];
    screen = null;
    dashboard = null;
    waitingFiles = [];
    endImport();
    imported.clear();
    forgetTables();
    layoutLost = null;
    view = 'viewer';
    importErrors = [];
    storeSkipped = [];
    storeFailed = [];
    storeUnsaved = [];
    saveFailed = [];
  }

  // ── Settings: one panel from the ⚙, with Stored data listing everything this browser keeps.
  let settingsOpen = $state(false);
  let settingsSection = $state<SettingsSection>('stored');
  function openSettings(section?: SettingsSection): void {
    if (section) settingsSection = section;
    settingsOpen = true;
  }
  /** The size of a value in the browser's storage, which has two bytes for each character. */
  const bytesOf = (stored: unknown): number => 2 * JSON.stringify(stored).length;
  /** The sheets on the dashboard, kept in the browser with its layout. */
  const settingsSheets = $derived<SheetRow[]>(
    (dashboard?.sheets ?? []).map((p) => ({
      id: p.id,
      tab: 'Sheets',
      title: sheetTitle(p),
      bytes: bytesOf(p.file ?? p.sheetStored ?? p.sheet ?? null),
      kept: (p.kept ?? []).map(({ at, file }) => ({ at, bytes: bytesOf(file) })),
    })),
  );
  function setStoredByKey(keys: readonly string[], stored: boolean): void {
    for (const [i, d] of tables.entries())
      if (keys.includes(tableUid(d.table))) setStored(i, stored);
  }
  /** Writes these tables to files, and gives why one was not saved. A table that is in a folder then is read from
   *  there, and the browser's copy goes. */
  async function saveTables(
    keys: readonly string[],
    as: 'gmid' | 'csv',
  ): Promise<string | undefined> {
    const saved = tables.filter((d) => keys.includes(tableUid(d.table)));
    try {
      if (as === 'csv') for (const d of saved) await downloadCsv(d);
      else if (!canRemember())
        for (const d of saved) {
          downloadTable(await outputOf(d));
          delete d.noRoom;
        }
      else {
        const target = await chooseTarget();
        if (target) await saveAll(saved, await places.folderOf(target));
      }
    } catch (e) {
      return `Not saved. ${(e as Error).message}`;
    }
  }
  async function saveAll(saved: readonly LoadedTable[], folder: Place): Promise<void> {
    for (const d of saved)
      await places.saved(
        tableUid(d.table),
        await saveInto(await outputOf(d), folder),
        d.stored || keepNext,
      );
  }
  /**
   * Delete one stored table: its stored copy, and the table on the bench. The active table hands
   * the bench to another one first; the last one leaves the bench empty, as at first start. A
   * stored record that could not be restored is only deleted.
   */
  function deleteStoredTable(key: string): void {
    const i = tables.findIndex((d) => tableUid(d.table) === key);
    if (i < 0) {
      storeSkipped = storeSkipped.filter((s) => s.key !== key);
      void deleteTable(key);
      return;
    }
    if (tables.length === 1) {
      forgetTable(key);
      tables = [];
      activeIdx = 0;
      overlayIdx = [];
      dashboard = null;
      layoutLost = null;
      screen = null;
      conditionNotes = [];
      importErrors = [];
      view = 'viewer';
      // The registry is saved only while the bench holds a table: say here that it holds none.
      saveJSON(REG_KEY, { v: REGISTRY_VERSION, order: [], active: 0, nominalByFamily, dimensions });
      return;
    }
    if (i === activeIdx) select(i === 0 ? 1 : 0);
    removeDevice(i);
  }
  /** Remove a sheet from the bench. Refused while the restored layout is held
   *  unsaved: the stored copy would keep the sheet, and it would come back after a reload. */
  function deleteSheetPanel(id: string): void {
    if (!dashboard || layoutLost?.held) return;
    removeSheet(id);
  }
  /** Remove a kept design of a sheet, under the same condition. */
  function deleteKept(id: string, at: number): void {
    const cfg = layoutLost?.held ? undefined : dashboard?.sheets.find((p) => p.id === id);
    if (cfg) changePanel(cfg, { kept: cfg.kept?.filter((k) => k.at !== at) });
  }
  /**
   * Delete everything this app keeps in the browser: the bench as clear all leaves it, and the
   * layout, the imported sheets and the settings too. The empty registry clear all writes is kept
   * until the stored tables are known to be deleted: while it lists nothing, the next start deletes
   * any table left in IndexedDB, so a reload during the delete, or a delete the browser refused,
   * cannot bring a table back. A delete that fails is said, and the registry stays.
   */
  function deleteEverything(): Promise<void> {
    clearAll();
    clearUserSheets();
    forgetProcessLines();
    settings = { ...DEFAULTS };
    removeAppKeys([REG_KEY]);
    return clearTables().then((ok) => {
      if (ok) removeJSON(REG_KEY);
      else
        storeFailed = [
          ...storeFailed,
          'the stored tables could not be deleted from this browser — they will be deleted the next time the page opens',
        ];
    });
  }

  // Toggle device `i` into/out of the overlay set (the active device can't overlay itself).
  function toggleOverlay(i: number): void {
    if (i === activeIdx) return;
    overlayIdx = overlayIdx.includes(i) ? overlayIdx.filter((k) => k !== i) : [...overlayIdx, i];
  }

  // What each chart panel's "overlay another table…" menu offers: per device and finger width, every
  // condition at once, then each condition on its own; the table the bench reads is never offered.
  const overlayMenu = $derived(
    entries
      .map((e) => {
        const idx = overlayable(e);
        return {
          key: e.uid,
          label: e.label,
          all:
            idx.length > 1
              ? { on: deviceOverlaid(e), toggle: () => toggleDeviceOverlay(e) }
              : undefined,
          // The table the bench reads is listed first and cannot be ticked off: it is always
          // drawn, and the entry says so rather than leaving the reader to wonder where it went.
          items: [
            ...(e === shownEntry && activeIdx >= 0 && activeIdx < tables.length
              ? [
                  {
                    key: tableUid(tables[activeIdx].table),
                    label: tableConditionText(tables[activeIdx].table),
                    condition: conditionLabel(tables[activeIdx].table),
                    on: true,
                    toggle: () => {},
                    fixed: 'the table the bench reads is always drawn; overlays are the others',
                  },
                ]
              : []),
            ...idx.map((i) => ({
              key: tableUid(tables[i].table),
              label: tableConditionText(tables[i].table),
              condition: conditionLabel(tables[i].table),
              on: overlayIdx.includes(i),
              toggle: () => toggleOverlay(i),
            })),
          ],
        };
      })
      .filter((g) => g.items.length > 0),
  );

  function onDrop(e: DragEvent): void {
    e.preventDefault();
    dragging = false;
    if (e.dataTransfer) loadFiles(droppedFiles(e.dataTransfer));
  }

  // ── The app's views, one tab each: the viewer (a transistor beside the charts of its table), the design
  // sheets, and the picker (search the library for a design type). Each takes the full width; the picker
  // needs a table, so it is offered once one is loaded.
  type View = 'viewer' | 'sheets' | 'picker';
  const VIEWS: readonly { id: View; label: string; title: string }[] = [
    { id: 'viewer', label: 'Viewer', title: CONTROL_HELP.viewer },
    { id: 'sheets', label: 'Sheets', title: CONTROL_HELP.sheet },
    { id: 'picker', label: 'Picker', title: CONTROL_HELP.picker },
  ];
  // A layout restored or reseated opens on the view it was left on.
  let view = $derived<View>(dashboard?.view ?? 'viewer');
  /** Show a view, and keep it with the layout so a reload opens on it. */
  function setView(v: View): void {
    view = v;
    if (dashboard) dashboard.view = v;
  }

  let viewTabs = $state<HTMLElement>();
  /** The tab strip's keyboard model: the arrows move the selection, and focus follows it. */
  function onViewKey(e: KeyboardEvent): void {
    const next = arrowStep(
      e,
      VIEWS.findIndex((v) => v.id === view),
      VIEWS.length,
    );
    if (next === undefined) return;
    setView(VIEWS[next].id);
    void tick().then(() =>
      viewTabs?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(),
    );
  }

  // ── The QA summary: one line for the active table, open to its findings while it has any and
  // closed when it is clean. A click opens or closes it; choosing another table starts it again
  // from that table's state.
  /** What the active device's nominal condition rests on, where it is not a plain choice: a
   *  designation that no longer resolves, no nominal at all, or an automatic one that rests on a
   *  condition no file declared or passed a table over. Said in the QA line, where the chips that
   *  designate it can answer it. */
  /** What the bench says about a device's nominal condition: unresolved, missing, assumed, or a
   *  declared table passed over. */
  function nominalNotesOf(f: CharacterizedDevice): QAWarning[] {
    const multi = f.keys.length > 1;
    const out: QAWarning[] = [];
    if (f.nominalSource === 'unresolved')
      out.push({
        rule: 'nominal-unresolved',
        severity: 'error',
        message:
          f.unresolvedNominal === 'ambiguous'
            ? `the designated nominal condition of ${f.device} is claimed by more than one table — remove all but one of them`
            : `the designated nominal condition of ${f.device} is not loaded — choose one`,
      });
    // A rule that lands on a condition more than one table claims is not a missing designation:
    // the duplicate-condition finding names it and its fix, and the design is sized there.
    else if (multi && f.nominalSource === 'none' && !f.ambiguousAt)
      out.push({
        rule: 'nominal-none',
        severity: 'warning',
        message: `${f.device} has no nominal condition — designate one`,
      });
    else if (multi && f.nominalAssumed)
      out.push({
        rule: 'nominal-assumed',
        severity: 'info',
        message: `the automatic nominal's ${f.nominalAssumed.join(' and ')} ${f.nominalAssumed.length > 1 ? 'are' : 'is'} assumed — no file of ${f.device} declares its condition; declare it, or designate one`,
      });
    if (multi && f.nominalPassedOver?.length) {
      const n = f.nominalPassedOver.length;
      out.push({
        rule: 'nominal-passed-over',
        severity: 'info',
        message: `${f.nominalPassedOver.map((t) => conditionText(t)).join(', ')} ${n > 1 ? 'are' : 'is'} not chosen as nominal automatically: ${n > 1 ? 'their files do' : 'its file does'} not declare that condition, and another table of ${f.device} declares its own — designate ${n > 1 ? 'one' : 'it'} if it is the nominal`,
      });
    }
    return out;
  }
  const nominalNotes = $derived(primaryDevice ? nominalNotesOf(primaryDevice) : []);
  /** The findings about the other loaded devices, across their conditions and about their
   *  nominal: a sheet bound to one of them reads it even while the bench reads another, so they
   *  are listed too, each naming its device. */
  const otherDeviceNotes = $derived(
    devices
      .filter((f) => f !== primaryDevice)
      .flatMap((f) =>
        [...(deviceQA.get(f.deviceUid) ?? []), ...nominalNotesOf(f)].map((w) =>
          w.message.includes(f.device) ? w : { ...w, message: `${f.device}: ${w.message}` },
        ),
      ),
  );
  /** Imported sheets the library could not take in whole: not offered, kept as stored, and said
   *  here as well as in Settings > Stored data, so a sheet never goes missing without a word. */
  const libraryNotes = $derived<QAWarning[]>([
    ...userSheets().flatMap((u) =>
      u.lost
        ? [
            {
              rule: 'sheet-lost',
              severity: 'warning' as const,
              message: `imported sheet ${u.name} is not offered: the stored copy could not be read whole (${u.lost.join(', ')}); it is kept as stored`,
            },
          ]
        : [],
    ),
    ...droppedUserSheets().map((d) => ({
      rule: 'sheet-dropped',
      severity: 'warning' as const,
      message: `a stored imported sheet is not in the library: ${d.why}`,
    })),
  ]);
  /** Everything QA says about the bench: the active table's own findings, its device's findings
   *  across conditions, the bench's findings across devices, the other devices' findings, and the
   *  imported sheets the library could not take in. The summary
   *  never reads clean while any of them stands. */
  const qaItems = $derived([
    ...warnings,
    ...nominalNotes,
    ...((primaryDevice && deviceQA.get(primaryDevice.deviceUid)) || []),
    ...benchQA,
    ...otherDeviceNotes,
    ...libraryNotes,
  ]);
  /** Every table on the bench by the name the QA strip gives it: device, process and condition,
   *  no two alike (tableNames). */
  const qaNames = $derived(tableNames(tables.map((d) => d.table)));
  const fullName = (p: TableName | undefined): string => (p ? joinTableName(p) : '');
  /** The other loaded tables that carry findings of their own, each by its name, linked from the
   *  open list. */
  const qaOthers = $derived(
    tables.flatMap((t, i) =>
      i !== activeIdx && findings[i].length
        ? [{ i, t, warnings: findings[i], name: fullName(qaNames[i]) }]
        : [],
    ),
  );
  /** The most severe finding the summary counts, for its mark: an error never reads as a warning. */
  const qaWorst = $derived(worstSeverity(qaItems));
  /** The other tables' findings at the right of the line, in a few words that never wrap the line:
   *  one other condition of the same device and process by its condition and count, as the mock
   *  has it ("ff@85: 4 warnings"); else how many other tables have findings. They are named in
   *  full in the open list. */
  const qaOthersText = $derived.by(() => {
    const [o, ...more] = qaOthers;
    if (!o) return '';
    const here = active?.table;
    if (
      !more.length &&
      here &&
      o.t.table.id.device === here.id.device &&
      pdkOf(o.t.table) === pdkOf(here)
    ) {
      // What tells it from the table read now: its finger width, its condition, and its place on the
      // bench where the two claim the same one.
      const own = [qaNames[o.i]?.finger, qaNames[o.i]?.condition].filter(Boolean).join(' · ');
      return `${own}: ${qaCountText(o.warnings)}`;
    }
    return `+${qaOthers.length} ${qaOthers.length === 1 ? 'table' : 'tables'}${qaOthersWorse ? ` · ${qaOthersWorse}` : ''}`;
  });
  /** A worse finding in another table than any in the table read now (a warning or an error where
   *  this one has at most a note, an error where it has a warning), counted in words, so the
   *  closed line never hides it behind a note: "1 warning". Empty where the table read now is
   *  as bad or worse. */
  const qaOthersWorse = $derived.by(() => {
    const rank: Record<Severity, number> = { info: 0, warning: 1, error: 2 };
    const theirs = worstSeverity(qaOthers.flatMap((o) => o.warnings));
    if (!theirs || theirs === 'info' || (qaWorst && rank[qaWorst] >= rank[theirs])) return '';
    const n = qaOthers.reduce(
      (k, o) => k + qaLines(o.warnings).filter((l) => l.severity === theirs).length,
      0,
    );
    return `${n} ${theirs}${n === 1 ? '' : 's'}`;
  });
  /** The same, said whole, for the button's accessible name: its short form on a phone is "+4". */
  const qaOthersLabel = $derived(
    `${qaOthers.length} other ${qaOthers.length === 1 ? 'table' : 'tables'} with findings${qaOthersWorse ? `, ${qaOthersWorse}` : ''}: open the list`,
  );
  /** How many tables were checked: the open list's last line. */
  const qaCheckedText = $derived(
    `${tables.length} ${tables.length === 1 ? 'table' : 'tables'} checked`,
  );
  /** The count on the line, by severity; how the lengths fold ("(4 lengths)") is said in the open
   *  list, so the line keeps its room for the table's name. */
  const qaCount = $derived(qaCountParts(qaItems)[0]);
  /** The whole summary line, for the toggle's tooltip. */
  const qaSummary = $derived(
    device ? `${fullName(qaNames[activeIdx])}: ${qaCountText(qaItems)}` : '',
  );
  /** The QA summary is one line until it is clicked open, whatever it says: the count and the
   *  warning mark say there is something to read, and the list never pushes the bench down on
   *  its own. */
  let qaOpen = $state(false);
  let loadMenu = $state<LoadMenu>();
  let dashMenu = $state<HTMLDetailsElement>();
  let devDetails = $state<HTMLDetailsElement>();
  /** Read another entry, at the condition the bench reads now when it holds one, else at the nominal of
   *  its device, else its first. */
  function pickDevice(uid: string): void {
    const e = entries.find((x) => x.uid === uid);
    if (!e || e === shownEntry) return;
    const { nominal } = e.device;
    const t =
      (device && entryTableAt(e, conditionKeyOf(device.id))) ??
      (nominal && entryTableAt(e, nominal)) ??
      e.tables[0];
    const i = indexOfUid.get(tableUid(t));
    if (i !== undefined) select(i);
  }
  /** The Conditions chips' menu is open. */
  let condMenu = $state(false);
  let condToggle = $state<HTMLButtonElement>();
  /** A menu opened from the keyboard is used from the keyboard: focus its first action. */
  function focusFirst(node: HTMLElement): void {
    node.querySelector<HTMLElement>('button:not([disabled])')?.focus();
  }

  // ── The process switch. The header names the process of the active device; another process is
  // one click away, and the click moves the active device and every block bound by name to a
  // device of the same polarity there (processswitch.ts). The record of the last switch keeps what
  // it wrote, so "switch back" restores exactly that and nothing the designer changed since.
  const processes = $derived(processesOf(devices));
  const activeProcess = $derived(
    primaryDevice ? processes.find((p) => p.key === processKeyOf(primaryDevice)) : undefined,
  );
  const deviceChips = $derived(processDeviceChips(devices, primaryDevice));
  /** Picks remembered per ordered pair of processes. Stored in this browser, listed under ⚙ with
   *  a delete for each, and removed by "Remove every table". */
  let picks = $state<StoredPicks>(loadJSON(PICKS_KEY, parsePicks, () => ({})));
  function savePicks(next: StoredPicks): void {
    picks = next;
    if (Object.keys(next).length) saveJSON(PICKS_KEY, next);
    else removeJSON(PICKS_KEY);
  }
  function forgetPair(k: string): void {
    const { [k]: _drop, ...rest } = picks;
    savePicks(rest);
    // The banner no longer has a remembered pick to speak of.
    if (lastSwitch?.remembered === k) lastSwitch = { ...lastSwitch, remembered: undefined };
  }
  /** The label of a stored pair, by the processes' names where they are loaded. */
  const pairLabel = (k: string): string => {
    const pair = parsePairKey(k);
    const name = (key: string) =>
      processes.find((p) => p.key === key)?.label ?? (key || UNDECLARED);
    return pair ? `${name(pair[0])} → ${name(pair[1])}` : k;
  };
  /** The remembered picks as Settings › Stored data lists them: one row per pair of processes. */
  const rememberedPicks = $derived<PicksRow[]>(
    Object.entries(picks).map(([key, m]) => ({
      key,
      label: pairLabel(key),
      text: Object.entries(m)
        .map(([a, b]) => pickText(a, b))
        .join(', '),
    })),
  );
  /** Every sheet on the bench. */
  const sheetPanels = (): { id: string; doc: KeptSheet }[] =>
    (dashboard?.sheets ?? []).flatMap((p) => {
      const doc = p.file ?? p.sheet;
      return doc ? [{ id: p.id, doc }] : [];
    });
  let switchPlan = $state.raw<Plan | null>(null);
  /** The open plan re-asks the last switch ("change mapping"): confirming it undoes that switch
   *  first, cancelling it leaves the switch as it is. */
  let switchChanging = false;
  type SwitchRecord = {
    from: Process;
    to: Process;
    lines: string[];
    remembered: string | undefined;
    /** Some device had several candidates, or some condition a text value to match, so there is
     *  a mapping to change. */
    asked: boolean;
    writes: { panelId: string; path: PartPath; before: string; after: string }[];
    /** The bench's corner selection as it was, when the switch narrowed it to the conditions the
     *  new process holds, and the conditions it dropped. */
    corners: { before: CornerSelection; dropped: string[] } | undefined;
    activeBefore: string;
    /** The active condition, when the device the bench moved to holds no match for it. */
    unmatched: { at: string; two: boolean } | undefined;
    stays: string[];
    /** The picks this switch was made with, conditions included, offered again by "change
     *  mapping". */
    chosen: Record<string, string>;
    /** The conditions the switch moved, as the plan named them. */
    keys: readonly ConditionKey[];
  };
  let lastSwitch = $state.raw<SwitchRecord | null>(null);

  /** The conditions the bench reads: the active table's, then each one the corner selection
   *  names, the base among them. */
  function benchKeys(): ConditionKey[] {
    const sel = dashboard?.corners;
    const at = benchKey();
    return [
      ...(at ? [at] : []),
      ...(sel && sel.conditions !== 'all' ? sel.conditions : []),
      ...(sel?.base ? [sel.base] : []),
    ];
  }
  function planTo(to: Process, prefer?: Record<string, string>): Plan | undefined {
    if (!primaryDevice || !activeProcess) return undefined;
    const slots = sheetPanels().flatMap((p) => slotsOf(p.id, p.doc));
    const remembered = prefer ?? picks[pairKey(activeProcess.key, to.key)] ?? {};
    return planSwitch(
      devices,
      deviceOf,
      primaryDevice,
      slots,
      activeProcess,
      to,
      remembered,
      benchKeys(),
    );
  }
  function pickProcess(to: Process): void {
    const plan = planTo(to);
    if (!plan) return;
    switchChanging = false;
    if (asks(plan) || refusal(plan)) switchPlan = plan;
    else
      applySwitch(
        plan,
        new Map(plan.rows.map((r) => [r.source.deviceUid, r.pick])),
        plan.remembered,
        false,
        false,
      );
  }
  /** The condition the bench reads now: where the device it moves to is read. */
  const benchKey = (): ConditionKey | undefined => (device ? conditionKeyOf(device.id) : undefined);
  /** The table that a transistor reads at `key`, as the engine projects it: of the device that its
   *  binding `b` names, or of `own` without one, and of its finger width. A binding to one table names
   *  its device, as the engine reads it. */
  function readTable(
    b: string | undefined,
    finger: number | undefined,
    key: ConditionKey | undefined,
    own: CharacterizedDevice | undefined,
    move: (f: CharacterizedDevice) => CharacterizedDevice | undefined = (f) => f,
  ): AnyTable | undefined {
    const f = b === undefined ? undefined : deviceOf(b);
    const on = b === undefined ? own : f && move(f);
    return on && key && tableAt(on, key, finger);
  }
  /** Where the active device lands under these picks, the condition it is read at there, and the
   *  table each binding reads at that condition. */
  function readerUnder(
    plan: Plan,
    chosen: ReadonlyMap<string, CharacterizedDevice | undefined>,
    conditions: Picks,
  ): {
    target: CharacterizedDevice | undefined;
    tableFor: (b: string | undefined, finger: number | undefined) => AnyTable | undefined;
  } {
    const move = (f: CharacterizedDevice): CharacterizedDevice | undefined =>
      plan.rows.some((r) => r.source.deviceUid === f.deviceUid) ? chosen.get(f.deviceUid) : f;
    const target = activeTarget(plan, chosen);
    const at = benchKey();
    const shown = target && at ? shownOn(target, at, conditions).table : undefined;
    const key = shown && conditionKeyOf(shown.id);
    return {
      target,
      tableFor: (b, finger) => readTable(b, finger, key, target, move),
    };
  }
  function outsideUnder(
    plan: Plan,
    chosen: ReadonlyMap<string, CharacterizedDevice | undefined>,
    conditions: Picks,
  ) {
    const { target, tableFor } = readerUnder(plan, chosen, conditions);
    return outsideIn(target, tableFor);
  }
  /** The typed values of every open sheet that lie outside the tables reading them, where `active` is
   *  the active device. */
  function outsideIn(
    active: CharacterizedDevice | undefined,
    tableFor: Parameters<typeof outsideValues>[1],
  ) {
    const refs = sheetRefIndex();
    return (dashboard?.sheets ?? []).flatMap(({ file, sheet }) => {
      const doc = file
        ? sheetFile.readSheet(file).lines
        : sheet && resolveSheetRefs(sheet, refs).doc;
      if (!doc || !active) return [];
      return outsideValues(boundForRun(doc, active, deviceOf), tableFor).map((o) => ({
        ...o,
        param: file ? paramLabelOf(doc, o.param) : o.param,
        sheet: doc.title,
      }));
    });
  }
  function conditionsText(to: Process, target: CharacterizedDevice | undefined): string {
    if (!target) return `${to.label} has no device for the active device to move to.`;
    const which = target.keys.map((k) => conditionText(k)).join(', ');
    return target.keys.length === 1
      ? `${to.label} holds ${target.device} at ${which} only.`
      : `${to.label} holds ${target.device} at ${target.keys.length} conditions (${which}).`;
  }
  /** The table the bench shows on `target` after a switch from the condition `at`: the one at
   *  its match, else the device's nominal, with the reason the match was not taken. */
  function shownOn(
    target: CharacterizedDevice,
    at: ConditionKey,
    conditions: Picks,
  ): { table: AnyTable | undefined; missed: 'none' | 'two' | undefined } {
    const m = matchCondition(at, target, conditions);
    const finger = shownEntry?.finger;
    const landed = landing(target, m, finger);
    if (landed) return { table: landed, missed: undefined };
    const table = shownAt(target, target.nominal, finger) ?? target.conditions[0];
    return { table, missed: m ? 'two' : 'none' };
  }
  /** The bench's conditions that have no match on `target` under `conditions`, as text. */
  function unmatchedOn(
    keys: readonly ConditionKey[],
    target: CharacterizedDevice | undefined,
    conditions: Picks,
  ): string[] {
    if (!target) return [];
    return keys
      .filter((k) => !matchCondition(k, target, conditions))
      .map((k) => conditionText(k))
      .filter((l, i, all) => all.indexOf(l) === i);
  }
  function conditionsUnder(
    plan: Plan,
    chosen: ReadonlyMap<string, CharacterizedDevice | undefined>,
    conditions: Picks,
  ): string {
    const target = activeTarget(plan, chosen);
    const lost = unmatchedOn(plan.keys, target, conditions);
    return (
      conditionsText(plan.to, target) +
      (lost.length
        ? ` ${lost.join(', ')} ${lost.length === 1 ? 'has' : 'have'} no match there.`
        : '')
    );
  }

  /** Confirm the open plan with the designer's picks, against the bench as it is NOW: the plan is
   *  rebuilt, so a block edited, moved or removed while the popover was open is not written over,
   *  and a pick that has since left the bench asks again rather than half-switching. */
  function confirmSwitch(
    picked: ReadonlyMap<string, CharacterizedDevice | undefined>,
    conditions: Picks,
    remember: boolean,
  ): void {
    const open = switchPlan;
    if (!open) return;
    if (switchChanging) switchBack();
    switchChanging = false;
    const uid = new Map([...picked].map(([k, v]) => [k, v?.deviceUid]));
    const fresh = planTo(
      open.to,
      Object.fromEntries([...uid].filter((e) => e[1]) as [string, string][]),
    );
    if (!fresh) return void (switchPlan = null);
    const chosen = new Map(
      fresh.rows.map((r) => [
        r.source.deviceUid,
        r.candidates.length === 1
          ? r.candidates[0]
          : r.candidates.find((c) => c.deviceUid === uid.get(r.source.deviceUid)),
      ]),
    );
    const lost = fresh.rows.some((r) => r.candidates.length > 1 && !chosen.get(r.source.deviceUid));
    // A condition the bench reads now that was not answered (the selection changed while the
    // popover was open) is asked, never taken as no match.
    const unanswered = conditionAsks(fresh.keys, activeTarget(fresh, chosen)).some(
      (a) => !Object.hasOwn(conditions, conditionPickKey(a.dimension, a.value)),
    );
    if (lost || unanswered || refusal(fresh))
      return void (switchPlan = { ...fresh, remembered: { ...fresh.remembered, ...conditions } });
    applySwitch(fresh, chosen, conditions, remember, true);
  }

  /** Moves each part that is still on its device `before` to `after`. Gives the panels of the sheets
   *  that have such parts. */
  function moveParts(writes: SwitchRecord['writes']): DashPanel[] {
    const moved = <S extends KeptSheet>(sheet: S, mine: SwitchRecord['writes']): S =>
      mine.reduce((now, { path, before, after }) => {
        const part = devicesNamed(now).find((x) => x.path.join() === path.join());
        return part?.device === before ? withDevice(now, path, after) : now;
      }, sheet);
    return (dashboard?.sheets ?? []).filter((p) => {
      const mine = writes.filter((w) => w.panelId === p.id);
      if (p.file && mine.length)
        p.file = moved($state.snapshot(p.file) as sheetFile.FileSheet, mine);
      else if (p.sheet && mine.length) p.sheet = moved(p.sheet, mine);
      return mine.length > 0;
    });
  }
  function applySwitch(
    plan: Plan,
    chosen: ReadonlyMap<string, CharacterizedDevice | undefined>,
    conditions: Picks,
    remember: boolean,
    asked: boolean,
  ): void {
    if (!dashboard || !device || refusal(plan)) return;
    const target = activeTarget(plan, chosen);
    const key = conditionKeyOf(device.id);
    const match = (k: ConditionKey): ConditionKey | undefined =>
      target && matchCondition(k, target, conditions);
    const writes: SwitchRecord['writes'] = [];
    for (const r of plan.rows)
      for (const s of r.slots)
        writes.push({
          panelId: s.panelId,
          path: s.path,
          before: s.binding,
          after: bindingFor(r, chosen.get(r.source.deviceUid), plan.to),
        });
    // A switched sheet is the designer's document from now on, as after any edit: a stored copy a
    // lossy restore kept in its place would otherwise be put back over it.
    for (const p of moveParts(writes)) {
      delete p.sheetStored;
      delete p.sheetLost;
    }
    // Each condition the bench chose moves to its match on the device it moves to. One with no
    // match leaves the selection, and a base with none gives way to that device's nominal; the
    // banner names what was dropped, and switch back restores the selection as it was.
    let corners: SwitchRecord['corners'];
    const sel = dashboard.corners;
    if (target && sel) {
      const listed = sel.conditions === 'all' ? [] : sel.conditions;
      const moved = listed.flatMap((k) => {
        const m = match(k);
        return m ? [m] : [];
      });
      const base = sel.base && match(sel.base);
      const dropped = unmatchedOn([...listed, ...(sel.base ? [sel.base] : [])], target, conditions);
      const changed =
        dropped.length > 0 ||
        moved.some((k, i) => !sameCondition(k, listed[i])) ||
        (base !== undefined && sel.base !== undefined && !sameCondition(base, sel.base));
      if (changed) {
        const { base: _was, ...rest } = sel;
        dashboard.corners = {
          ...rest,
          conditions: sel.conditions === 'all' ? 'all' : uniqueConditions(moved),
          ...(base ? { base } : {}),
        };
        corners = { before: $state.snapshot(sel) as CornerSelection, dropped };
      }
    }
    const condAsks = conditionAsks(plan.keys, target);
    const pair = pairKey(plan.from.key, plan.to.key);
    const askedRows = plan.rows.filter((r) => r.candidates.length > 1);
    if (asked && (askedRows.length || condAsks.length)) {
      // Only the devices and conditions asked about here change; a pick kept for another device
      // or condition of the pair stays as it was.
      const kept: Record<string, string> = { ...(picks[pair] ?? {}) };
      for (const r of askedRows) {
        const c = chosen.get(r.source.deviceUid);
        if (remember && c) kept[r.source.deviceUid] = c.deviceUid;
        else delete kept[r.source.deviceUid];
      }
      for (const a of condAsks) {
        const k = conditionPickKey(a.dimension, a.value);
        if (remember && Object.hasOwn(conditions, k)) kept[k] = conditions[k];
        else delete kept[k];
      }
      const { [pair]: _old, ...others } = picks;
      savePicks(Object.keys(kept).length ? { ...others, [pair]: kept } : others);
    }
    const lines = plan.rows.map((r) => {
      const word = POLARITY_WORD[polarityOf(r.source)];
      const c = chosen.get(r.source.deviceUid);
      if (!c)
        return `${word} ${r.source.device} → nothing (${plan.to.label} has no ${word}, so ${withoutTable(r.slots)})`;
      const how =
        r.candidates.length === 1
          ? `the only ${word}`
          : !asked && r.remembered
            ? `remembered pick of ${r.candidates.length}`
            : `your pick of ${r.candidates.length}`;
      const what = [r.active ? 'the active device' : '', slotCount(r.slots)]
        .filter(Boolean)
        .join(', ');
      return `${word} ${r.source.device} → ${c.device} (${how}; ${what})`;
    });
    const condRemembered = (k: string): boolean => Object.hasOwn(plan.remembered, k);
    for (const a of condAsks) {
      const k = conditionPickKey(a.dimension, a.value);
      const to = conditions[k];
      const how = !asked && condRemembered(k) ? 'remembered pick' : 'your pick';
      lines.push(
        to
          ? `${a.dimension} ${a.value} → ${to} (${how})`
          : `${a.dimension} ${a.value} → no match (${how})`,
      );
    }
    const activeBefore = tableUid(device);
    switchPlan = null;
    // The active table moves to the matching condition. With no match, or two tables there, the
    // bench shows the device's nominal, and the banner says why.
    const landed = target && shownOn(target, key, conditions);
    const shown = landed?.table;
    if (shown) {
      const i = indexOfUid.get(tableUid(shown));
      if (i !== undefined) select(i);
    }
    const askedAny = askedRows.length > 0 || condAsks.length > 0;
    const allRemembered =
      askedRows.every((r) => r.remembered) &&
      condAsks.every((a) => condRemembered(conditionPickKey(a.dimension, a.value)));
    lastSwitch = {
      from: plan.from,
      to: plan.to,
      lines,
      remembered: askedAny && picks[pair] && (asked ? remember : allRemembered) ? pair : undefined,
      asked: askedAny,
      writes,
      corners,
      activeBefore,
      unmatched: landed?.missed && { at: conditionText(key), two: landed.missed === 'two' },
      stays: plan.stays.map(stayText),
      chosen: {
        ...Object.fromEntries(
          plan.rows.flatMap((r) => {
            const c = chosen.get(r.source.deviceUid);
            return c ? [[r.source.deviceUid, c.deviceUid]] : [];
          }),
        ),
        ...Object.fromEntries(
          condAsks.flatMap((a) => {
            const k = conditionPickKey(a.dimension, a.value);
            return Object.hasOwn(conditions, k) ? [[k, conditions[k]]] : [];
          }),
        ),
      },
      keys: plan.keys,
    };
  }
  /** Undo the last switch: each binding it wrote goes back where it still reads as written, each
   *  corner set it narrowed is restored, and the active table returns when it is still loaded. */
  function switchBack(): void {
    const rec = lastSwitch;
    if (!rec || !dashboard) return;
    moveParts(rec.writes.map((w) => ({ ...w, before: w.after, after: w.before })));
    if (rec.corners) dashboard.corners = rec.corners.before;
    const i = indexOfUid.get(rec.activeBefore);
    if (i !== undefined) select(i);
    lastSwitch = null;
  }
  /** Ask the last switch's picks again. Nothing moves until the designer confirms; cancelling
   *  leaves the switch as it is. The plan is the one the switch was made from: the bindings as
   *  they were before it, from the active device it left. */
  function changeMapping(): void {
    const rec = lastSwitch;
    const from = rec && deviceOf(rec.activeBefore);
    if (!rec || !from) return;
    const slots = sheetPanels()
      .flatMap((p) => slotsOf(p.id, p.doc))
      .map((s) => {
        const w = rec.writes.find(
          (x) =>
            x.panelId === s.panelId && x.after === s.binding && x.path.join() === s.path.join(),
        );
        return w ? { ...s, binding: w.before } : s;
      });
    const plan = planSwitch(devices, deviceOf, from, slots, rec.from, rec.to, rec.chosen, rec.keys);
    switchChanging = true;
    // Asked again whatever is remembered: the designer asked to change it.
    switchPlan = { ...plan, rows: plan.rows.map((r) => ({ ...r, remembered: false })) };
  }
  /** The typed values outside the tables the bench reads now, for the banner after a switch. */
  const outsideNow = $derived.by(() => {
    if (!lastSwitch) return [];
    const key = benchKey();
    return outsideIn(primaryDevice, (b, finger) => readTable(b, finger, key, primaryDevice));
  });
  // A switch whose process is no longer the bench's (a table selected elsewhere, a clear) has
  // nothing left to undo from the banner.
  $effect(() => {
    if (lastSwitch && activeProcess?.key !== lastSwitch.to.key) lastSwitch = null;
  });
</script>

<!-- The header's condition menu and the viewer row's chart menu close on Escape and on a press
     outside them, as a menu does. -->
<svelte:document oncopy={copyAsTyped} />
<svelte:window
  onfocus={() => void places.lookAgain()}
  onclickcapture={settle}
  onkeydowncapture={settle}
  onkeydown={(e) => {
    if (e.key !== 'Escape') return;
    // Escape hands focus back to the control that opened the menu.
    if (condMenu) condToggle?.focus();
    condMenu = false;
    if (dashMenu?.open) {
      dashMenu.open = false;
      dashMenu.querySelector('summary')?.focus();
    }
    if (devDetails?.open) {
      devDetails.open = false;
      devDetails.querySelector('summary')?.focus();
    }
  }}
  onpointerdown={(e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (condMenu && !t?.closest('.condmenu')) condMenu = false;
    if (dashMenu?.open && !(t && dashMenu.contains(t))) dashMenu.open = false;
    if (devDetails?.open && !(t && devDetails.contains(t))) devDetails.open = false;
  }}
/>

<SettingsPanel
  bind:open={settingsOpen}
  bind:section={settingsSection}
  bind:settings
  tables={settingsTables}
  sheets={settingsSheets}
  sheetsHeld={!!layoutLost?.held}
  onSetStored={setStoredByKey}
  onDeleteTables={(keys) => keys.forEach(deleteStoredTable)}
  onSaveTables={saveTables}
  browserLimit={BROWSER_LIMIT}
  lostTables={storeSkipped}
  onDeleteSheet={deleteSheetPanel}
  onDeleteKept={deleteKept}
  onDeleteEverything={deleteEverything}
  onClearTables={clearAll}
  picks={rememberedPicks}
  onForgetPicks={forgetPair}
/>

<header>
  <h1>gm/ID Workbench</h1>
  {#if primaryDevice && device}
    <span class="vr" aria-hidden="true"></span>
    <ProcessSwitch
      {processes}
      active={activeProcess}
      plan={switchPlan}
      {outsideUnder}
      {conditionsUnder}
      onpick={pickProcess}
      onconfirm={confirmSwitch}
      oncancel={() => {
        switchPlan = null;
        switchChanging = false;
      }}
    />
    <!-- The chips of the devices and of the conditions: one line with the rest at a laptop width,
         the second line of the header at phone width. -->
    <span class="hchips">
      <!-- The devices loaded for the process the bench reads, one chip each. They name what is
         loaded and do nothing on a click: the Device select below picks the one the bench reads. -->
      <span class="hgrp" role="group" aria-labelledby="devices-label" data-header-devices>
        <span class="hlab" id="devices-label">Devices</span>
        {#each deviceChips as d (d.uid)}<span class="chip dev" data-device-chip={d.label}
            >{d.label}</span
          >{/each}
      </span>
      <!-- The conditions the active device is characterized at: the one the bench reads is ringed,
         the nominal is starred, and a click reads another. They are those of the finger width that the
         bench reads. The last chip's menu designates the nominal and opens the conditions of every
         loaded table. -->
      <span class="hgrp" role="group" aria-labelledby="conditions-label" data-header-conditions>
        <span class="hlab" id="conditions-label">Conditions</span>
        <Help text={CONTROL_HELP.deviceConditions} />
        {#each shownEntry?.tables ?? [] as t (tableUid(t))}
          {@const label = conditionLabel(t)}
          {@const nominal = isNominal(primaryDevice, t)}
          {@const reading = tableUid(t) === tableUid(device)}
          <button
            type="button"
            class="chip cond"
            class:on={reading}
            aria-pressed={reading}
            title={`${
              nominal
                ? `the nominal condition${primaryDevice.nominalSource === 'designated' ? '' : ', by the automatic rule'}`
                : 'read the bench at this condition'
            }${provenanceOf(t) ? ` — from ${provenanceOf(t)}` : ''}`}
            onclick={() => {
              const i = indexOfUid.get(tableUid(t));
              if (i !== undefined && !reading) select(i);
            }}
            data-condition={label}
            data-nominal={nominal ? primaryDevice.nominalSource : undefined}
            >{#if nominal}<span class="star" aria-label="nominal">★</span>{/if}{tableConditionText(
              t,
            )}</button
          >
        {/each}
        <span class="condmenu">
          <button
            type="button"
            class="chip cond more"
            aria-expanded={condMenu}
            aria-label="condition actions"
            onclick={() => (condMenu = !condMenu)}
            bind:this={condToggle}
            data-condition-menu>…</button
          >
          {#if condMenu}
            {@const designated =
              isNominal(primaryDevice, device) && primaryDevice.nominalSource === 'designated'}
            <span class="cmenu" role="group" aria-label="condition actions" use:focusFirst>
              <button
                type="button"
                onclick={() => {
                  condMenu = false;
                  designate(primaryDevice.deviceUid, conditionKeyOf(device.id));
                }}
                title={CONTROL_HELP.nominal}
                data-designate={designated ? 'clear' : 'set'}
                >{designated
                  ? `Clear the designation of ${tableConditionText(device)}: the automatic rule chooses the nominal`
                  : `Make ${tableConditionText(device)} the nominal condition`}</button
              >
              <button
                type="button"
                onclick={() => {
                  condMenu = false;
                  openConditions();
                }}
                title="see and change the device and condition of every loaded table"
                data-open-conditions>Conditions of every table…</button
              >
            </span>
          {/if}
        </span>
      </span>
    </span>
  {/if}
  <span class="grow"></span>
  <span class="loadgroup">
    <!-- One file carries one table, so a device's corners arrive as a folder or as a selection of
         files (see loadFiles). -->
    <span class="load" aria-busy={reading.isReading}>
      <LoadMenu bind:this={loadMenu} onFiles={loadFiles} data-load />
    </span>
  </span>
  <button
    class="btn gear"
    aria-label={gearName}
    title={storedCount || storedPlaces.length
      ? `${gearName}${storedCount ? ` (${formatQuantity(browserBytes(), 'B')})` : ''}: opens at Stored data`
      : 'Settings: stored data, solver, appearance and export'}
    onclick={() => openSettings(storedCount || storedPlaces.length ? 'stored' : undefined)}
    data-open-settings
    >⚙{#if storedCount || storedPlaces.length}<span
        class="storedot"
        data-stored-dot
        aria-hidden="true"
      ></span>{/if}</button
  >
</header>

{#if lastSwitch}
  {@const sw = lastSwitch}
  <!-- What the last process switch did, with its undo. Typed values are never changed by it: one
       outside the new tables is named here and marked amber on its field. -->
  <div class="banner info switched" data-switch-banner>
    <span class="g">i</span>
    <p>
      Switched to <span class="v">{sw.to.label}</span>. {sw.lines.join('; ')}.
      {#if sw.stays.length}{sw.stays.join('; ')}.{/if}
      {#if sw.remembered}Remembered for {sw.from.label} → {sw.to.label}.{/if}
      {#if outsideNow.length}
        <b
          >{outsideNow.length === 1
            ? 'One typed value lies'
            : `${outsideNow.length} typed values lie`} outside {sw.to.label}'s tables:</b
        >
        {outsideNow
          .map(
            (o) =>
              `${o.param} ${formatQuantity(o.value, o.unit)} in ${o.sheet} (${o.device}: ${spanText(o)})`,
          )
          .join('; ')}. Everything that reads {outsideNow.length === 1 ? 'it' : 'them'} is withheld.
      {:else}
        Typed lengths and bias voltages fit {sw.to.label}'s tables.
      {/if}
      {conditionsText(sw.to, primaryDevice)}
      {#if sw.unmatched}
        <b data-switch-unmatched
          >{sw.unmatched.two
            ? `${sw.to.label} holds two tables of ${primaryDevice?.device} at the active condition, ${sw.unmatched.at},`
            : `${sw.to.label} holds no match for the active condition, ${sw.unmatched.at},`} so the bench
          shows {primaryDevice?.device}
          at {device ? conditionText(conditionKeyOf(device.id)) : ''}.</b
        >
      {/if}
      {#if sw.corners?.dropped.length}
        Dropped {sw.corners.dropped.join(', ')} from the conditions the bench checks.
      {/if}
    </p>
    <span class="act">
      {#if sw.asked}
        <button class="btn quiet" onclick={changeMapping} data-switch-change>Change mapping</button>
      {/if}
      {#if sw.remembered}
        {@const k = sw.remembered}
        <button
          class="btn quiet"
          onclick={() => {
            forgetPair(k);
            if (lastSwitch) lastSwitch = { ...lastSwitch, remembered: undefined };
          }}
          data-switch-forget>Forget</button
        >
      {/if}
      <button class="btn quiet" onclick={switchBack} data-switch-back
        >Switch back to {sw.from.label}</button
      >
      <button class="btn quiet" onclick={() => (lastSwitch = null)} aria-label="dismiss">×</button>
    </span>
  </div>
{/if}
{#if layoutLost}
  <!-- The saved layout lost tabs or panels on restore. Held: nothing is saved until the user keeps
       what was restored, so the stored layout is still there for a build that reads it. -->
  <div class="qa warning" data-layout-lost>
    {#if layoutLost.held}
      the saved layout could not be restored whole — this build does not read {layoutLost.lost.join(
        ', ',
      )}. The stored layout is kept as it is, and nothing on the dashboard is saved until you
      <button class="btn" onclick={keepLayout} data-layout-keep>keep this layout</button>, which
      saves it without those pieces.
    {:else}
      the earlier saved layout was brought forward without {layoutLost.lost.join(', ')}, which this
      build does not read; that copy is left as it is.
    {/if}
  </div>
{/if}
{#if storeSkipped.length}
  <!-- A stored table that could not be restored is kept, not dropped unseen: it is named here,
       with why, and deleting it is one click in Stored data (Remove every table removes it too). -->
  <div class="qa warning" data-store-skipped>
    {storeSkipped.length === 1 ? 'a stored table' : `${storeSkipped.length} stored tables`} could not
    be restored and {storeSkipped.length === 1 ? 'is' : 'are'} not on the bench:
    {storeSkipped.map((s) => `${s.name} (${s.why})`).join(', ')}. The stored
    {storeSkipped.length === 1 ? 'copy is kept as it is' : 'copies are kept as they are'} —
    <button class="btn" onclick={deleteSkipped} data-store-delete>delete</button>
  </div>
{/if}
{#if storeUnsaved.length}
  <!-- A table recorded as stored that the store does not hold: its save did not finish. -->
  <div class="qa warning" data-store-unsaved>
    the save of {storeUnsaved.map((t) => t.name).join(', ')} did not finish before the page closed, so
    {storeUnsaved.length === 1 ? 'it is' : 'they are'} not on the bench. Load the
    {storeUnsaved.length === 1 ? 'file' : 'files'} again to keep {storeUnsaved.length === 1
      ? 'it'
      : 'them'}.
    <button class="btn" onclick={() => (storeUnsaved = [])}>dismiss</button>
  </div>
{/if}
{#if lostTables.length}
  <!-- A loaded table whose values are gone from the store, for example because another tab deleted them.
       It stays on the bench, and every calculation that needs it says that it has no table. -->
  <div class="qa warning" data-store-unread>
    this browser could not read the stored values of {andList(lostTables)}. Load the {lostTables.length ===
    1
      ? 'file'
      : 'files'} again.
  </div>
{/if}
{#if storeFailed.length}
  <!-- A copy the browser refused, or a delete it refused: the keep box in Stored data already shows
       the outcome, and this line says why it differs from what was asked. -->
  <div class="qa warning" data-store-failed>
    {storeFailed.join(' · ')}
    <button class="btn" onclick={() => (storeFailed = [])}>dismiss</button>
  </div>
{/if}
{#if saveFailed.length}
  <!-- A change that lives in this tab alone. What the browser stored before stays there. -->
  <div class="qa warning" data-save-failed>
    This browser did not store your last change to {andList(
      saveFailed.map((k) => KEY_LABELS[k] ?? k),
    )}. Its storage is full or turned off, so a reload loses the change. Delete stored data to make
    room, or allow storage in the browser. Then make the change again.
    <button class="btn" onclick={() => openSettings('stored')}>Stored data</button>
    <button
      class="btn"
      onclick={() => {
        for (const k of saveFailed) saveQuiet.add(k);
        saveFailed = [];
      }}>dismiss</button
    >
  </div>
{/if}
{#if conditionNotes.length}
  <!-- What named a table by its old identity and could not follow it to its new condition. -->
  <div class="qa warning" data-condition-notes>
    unresolved after the condition change — {conditionNotes.join(' · ')}
    <button class="btn" onclick={() => (conditionNotes = [])}>dismiss</button>
  </div>
{/if}
{#if screen?.mode === 'new'}
  {@const s = screen}
  <ImportScreen
    bind:this={importScreen}
    mode="new"
    rows={s.rows}
    {dimensions}
    bench={[...benchTables, ...reading.waiting]}
    failed={s.failed}
    stored={s.stored}
    offerOf={(rows) =>
      saveOffer(rows, {
        limit: BROWSER_LIMIT,
        room: s.stored ? BROWSER_LIMIT - browserBytes() : Infinity,
        differs: (csv) => places.differs(csv),
      })}
    onconfirm={async (dims, rows, identities, offer) => {
      const save = offer && (await targetOf(offer));
      if (offer && !save) return [];
      const before = dimensions;
      dimensions = dims;
      importErrors = s.errors;
      reading.add(rows, identities, s.stored, s.failed, save);
      screen = null;
      if (JSON.stringify(before) !== JSON.stringify(dims))
        await reconditionLoaded(before, dims, () => true);
      return rows.map(() => undefined);
    }}
    oncancel={() => {
      // What the selection could not import is said even when the batch is not.
      importErrors = [...notImportedFiles(s.failed), ...s.errors];
      screen = null;
    }}
  />
{:else if screen?.mode === 'stored'}
  {@const s = screen}
  <ImportScreen
    mode="stored"
    rows={s.rows}
    {dimensions}
    bench={benchTables}
    onconfirm={async (dims, _, identities) => {
      const refused = await applyConditions(s.rows, identities);
      if (!refused.some((e) => e)) {
        dimensions = dims;
        screen = null;
      }
      return refused;
    }}
    oncancel={() => (screen = null)}
  />
{/if}
<ImportLine {reading} />
{#each fileLines as { line, state }, i (i)}
  <TableLine
    {line}
    onAct={(kind) => actOn(kind, state)}
    onClose={() => state.folder && places.closeCsvs(state.folder)}
  />
{/each}
{#if importErrors.length}
  <!-- One selection can partly succeed: the files that failed are named here even when the
       rest of the batch loaded, one line for each. -->
  <div class="qa error">
    {#each importErrors as e, i (i)}<p><b>{e.name}</b> {e.what}. {e.why}</p>{/each}
    <button class="btn" onclick={() => (importErrors = [])}>dismiss</button>
  </div>
{/if}
{#if device}
  <!-- A finding's mark: a glyph for an error or a warning, a circled letter for a note. Each sits
       centred in the same box, so the marks share a column whatever their width. -->
  {#snippet mark(sev: Severity)}{#if sev === 'info'}<span class="ic">i</span>{:else}{severityMark(
        sev,
      )}{/if}{/snippet}
  <!-- The QA summary: one line, opened on click to the findings. Where the table came from is
       under "details" beside the viewer's device select. -->
  <div class="qa sum" class:open={qaOpen} data-qa>
    <!-- One line, as the mock has it: the table read now by device, process and condition, and
         its count; at the right, in a few words, the other tables with findings. The tables are
         named in full in the open list, so the line never wraps above the views. -->
    <div class="qarow">
      <button
        type="button"
        class="qahead"
        aria-expanded={qaOpen}
        aria-controls="qa-list"
        onclick={() => (qaOpen = !qaOpen)}
        title={`${qaSummary} — the QA findings of the table read now`}
        data-qa-toggle
      >
        <span class="tw" aria-hidden="true">{qaOpen ? '▾' : '▸'}</span>
        <strong>QA</strong>
        <span
          class="g {qaWorst === 'error'
            ? 'fail'
            : qaWorst === 'warning'
              ? 'near'
              : qaWorst
                ? 'note'
                : 'ok'}"
          aria-hidden="true"
          data-qa-mark={qaWorst ?? 'clean'}
          >{#if qaWorst}{@render mark(qaWorst)}{:else}✓{/if}</span
        >
        <span class="qasum"
          ><span class="device" title={fullName(qaNames[activeIdx])} data-device
            ><span class="dname"><bdi>{qaNames[activeIdx]?.device}</bdi></span><span class="drest"
              >{#each ['finger', 'process', 'condition'] as const as part (part)}{#if qaNames[activeIdx]?.[part]}<span
                    class={part}>&nbsp;· {qaNames[activeIdx]?.[part]}</span
                  >{/if}{/each}</span
            ></span
          ><span class="qac" data-qa-count>&nbsp;— {qaCount}</span></span
        >
      </button>
      {#if qaOthers.length}
        <button
          type="button"
          class="qamore {worstSeverity(qaOthers.flatMap((o) => o.warnings))}"
          aria-expanded={qaOpen}
          aria-controls="qa-list"
          onclick={() => (qaOpen = !qaOpen)}
          aria-label={qaOthersLabel}
          data-qa-others
          ><span class="long">{qaOthersText}</span><span class="short"
            >+{qaOthers.length}{qaOthersWorse ? ` · ${qaOthersWorse}` : ''}</span
          ></button
        >
      {/if}
    </div>
    <div id="qa-list" class="qalist" hidden={!qaOpen}>
      {#if !qaItems.length}<span class="w none" data-qa-none
          >No findings for the table read now.</span
        >{/if}
      {#each qaLines(qaItems) as l (l.rule + l.html)}<span
          class="w {l.severity}"
          data-rule={l.rule}
          title={l.title}
          ><span class="g" aria-hidden="true">{@render mark(l.severity)}</span>{@html l.html}</span
        >{/each}
      <!-- The other tables with findings, each by its full name, one click from being read; and
           how many tables were checked. -->
      {#if qaOthers.length}
        <span class="qaothers" data-qa-others-list
          >Other tables:
          {#each qaOthers as o (o.i)}<button
              type="button"
              class="qaother {worstSeverity(o.warnings)}"
              onclick={() => select(o.i)}
              data-qa-other>{o.name}: {qaCountText(o.warnings)}</button
            >{/each}</span
        >
      {/if}
      <span class="qachecked" data-qa-checked>{qaCheckedText}</span>
    </div>
  </div>
{/if}

{#if device}
  <!-- The app's views. Each takes the full width under the bench. -->
  <div class="approw">
    <div
      class="apptabs"
      role="tablist"
      aria-label="views"
      tabindex={-1}
      bind:this={viewTabs}
      onkeydown={onViewKey}
    >
      {#each VIEWS as v (v.id)}
        <button
          type="button"
          role="tab"
          id={`view-${v.id}`}
          class="vtab"
          class:on={view === v.id}
          aria-selected={view === v.id}
          aria-controls={`pane-${v.id}`}
          tabindex={view === v.id ? 0 : -1}
          title={v.title}
          onclick={() => setView(v.id)}
          data-view={v.id}>{v.label}</button
        >
      {/each}
    </div>
    <!-- Opens another sheet; offered where the sheets are. -->
    {#if view === 'sheets'}
      <div class="addsheet">
        <AddSheetMenu
          bind:this={addMenu}
          title={CONTROL_HELP.sheet}
          onNetlist={startImport}
          onEmpty={() => openSheetFiles([EMPTY_FILE])}
          onSheet={addSheetPanel}
        />
      </div>
    {/if}
  </div>
{/if}
<!-- The device that the Viewer shows, and the menu of its charts. -->
{#if dashboard && device && view === 'viewer'}
  {@const d = dashboard}
  <div class="viewbar" class:ofsheet={viewed} data-viewbar>
    {#if sheetViewer.entries.length}
      <label class="vfld"
        ><span class="hlab">Transistor</span>
        <select
          class="sel"
          value={viewed?.key ?? ''}
          title={CONTROL_HELP.viewedTransistor}
          onchange={(e) => sheetViewer.pick(e.currentTarget.value)}
          data-transistor-select
          bind:this={transistorSelect}
        >
          <option value="">none</option>
          {#each sheetViewer.entries as { key, label } (key)}<option value={key}>{label}</option
            >{/each}
        </select>
      </label>
    {/if}
    {#if viewed}
      {@const { sheet } = viewed}
      {#if viewerTable}
        {@const parts = tableNameParts(viewerTable, benchTables)}
        {@const rest = joinTableName({ ...parts, device: '' })}
        <span class="vdev" data-viewed-device
          ><span class="vname">{parts.device}</span>{#if rest}<span class="vrest"
              >&nbsp;· {rest}</span
            >{/if}</span
        >
      {/if}
      <div class="vline">{@render sheet.line()}</div>
      <span class="vlinks">
        {#if !sheet.isCurrent && sheet.result}<span class="vbusy" role="status">updating…</span
          >{/if}
        <button
          type="button"
          class="link"
          data-viewer-undo
          title="Take the last change of the sheet back"
          use:disabledWhy={sheet.host.canUndoChange
            ? null
            : { reason: 'no change to take back', inline: true }}
          onclick={() => sheet.host.undo()}>undo</button
        >
        <button type="button" class="link" data-back-to-sheet onclick={() => sheetViewer.back()}
          >back to sheet</button
        >
      </span>
    {:else}
      <label class="vfld"
        ><span class="hlab">Device</span>
        <select
          class="sel"
          value={shownEntry?.uid}
          onchange={(e) => {
            pickDevice(e.currentTarget.value);
            // A pick that found no table leaves the bench where it was, and the select says so.
            e.currentTarget.value = shownEntry?.uid ?? '';
          }}
          data-device-select
        >
          {#each entries as e (e.uid)}<option value={e.uid}>{e.label}</option>{/each}
        </select>
      </label>
      <!-- Where the table shown came from: its condition, how and when it was characterized, and
         each field its file did not declare, which is the importer's default and says so. Closed
         until clicked, so the row stays one line. -->
      <details class="devdetails" data-device-details bind:this={devDetails}>
        <summary class="btn quiet" title="where the table shown came from">details</summary>
        <dl class="prov" data-provenance>
          <!-- A field the file did not declare is the importer's default, and says so. -->
          <dt>device</dt>
          <dd>
            {device.id.device}{assumedMark(device, 'device', 'no # device:, named after the file')}
          </dd>
          <dt>from</dt>
          <dd data-source>{provenanceOf(device) || 'no provenance declared'}</dd>
          {#each Object.entries(conditionOf(device.id)) as [name, value] (name)}
            {#if name === 'temp'}
              <dt>temp</dt>
              <dd data-temp>
                {temperatureText(value)}{assumedMark(
                  device,
                  'temp',
                  tempUnread(device) ?? 'no # temp:',
                )}
              </dd>
            {:else}
              <dt>{name}</dt>
              <dd>{value}{assumedMark(device, name, `no # ${name}:`)}</dd>
            {/if}
          {/each}
          {#if device.meta.W !== undefined}<dt>char. W</dt>
            <dd>{formatQuantity(device.meta.W, 'm')}</dd>{/if}
          <dt>smallest width</dt>
          <dd data-min-width>
            {device.meta.minWidth === undefined
              ? 'not given'
              : formatQuantity(device.meta.minWidth, 'm')}
          </dd>
          {#if device.meta.simulator}<dt>simulator</dt>
            <dd>{device.meta.simulator}</dd>{/if}
          {#if device.meta.date}<dt>date</dt>
            <dd>{device.meta.date}</dd>{/if}
          {#if device.meta.polarity}<dt>polarity</dt>
            <dd>{device.meta.polarity.device === 'p' ? 'p-channel' : 'n-channel'}</dd>{/if}
          <dt>noise</dt>
          <dd data-noise title={CONTROL_HELP.noiseSource}>
            {viewerNoise}
          </dd>
          {#each Object.entries(device.meta.extra ?? {}) as [k, v]}
            <dt>{k}</dt>
            <dd>{v}</dd>
          {/each}
        </dl>
      </details>
      <span class="grow"></span>
    {/if}
    <!-- What every chart shares, in one menu: the axis they run along, their tabs, and a panel from a
         template or blank. -->
    <details class="dashmenu" data-dash-menu bind:this={dashMenu}>
      <summary class="btn">{activeTab && d.tabs.length > 1 ? activeTab.name : 'Charts'} ▾</summary>
      <div class="dmenu">
        <div
          class="tabs"
          role="tablist"
          aria-label="dashboard tabs"
          tabindex={-1}
          bind:this={tabsNav}
          onkeydown={onTabsKey}
        >
          {#each d.tabs as tab, i}
            {#if renaming === i}
              <input
                class="tab tabedit"
                value={tab.name}
                onkeydown={(e) => onRenameKey(e, i)}
                onblur={(e) => {
                  if (renaming === i) endRename(i, (e.currentTarget as HTMLInputElement).value);
                }}
                use:focusSelect
              />
            {:else}
              <button
                class="tab"
                class:on={i === d.activeTab}
                role="tab"
                aria-selected={i === d.activeTab}
                tabindex={i === d.activeTab ? 0 : -1}
                onclick={() => (d.activeTab = i)}
                ondblclick={() => (renaming = i)}
                title="double-click or F2 to rename">{tab.name}</button
              >
            {/if}
          {/each}
          <button class="tab add" onclick={addTab} title="add tab">+</button>
        </div>
        <select class="btn tpl" onchange={addFromTemplate} title={CONTROL_HELP.template}>
          <option value="" selected>+ panel from…</option>
          {#each templateOptions as { t, i }}<option value={i}>{t.name}</option>{/each}
        </select>
        <button
          class="btn"
          onclick={() => {
            addPanel();
            if (dashMenu) dashMenu.open = false;
          }}
          title="add a blank panel">+ panel</button
        >
        {#if d.tabs.length > 1}
          <button class="btn" onclick={() => removeTab(d.activeTab)}>remove tab</button>
        {/if}
        <div class="sweep">
          <label class="vfld axis"
            ><span class="hlab">Sweep</span>
            <select class="sel" value={sweep} onchange={(e) => (d.sweep = e.currentTarget.value)}>
              {#each multiAxes as ax}<option value={ax}>{ax}</option>{/each}
            </select>
          </label>
          <Help text={CONTROL_HELP.sweep} />
        </div>
        {#if d.sweep !== sweep}<span class="sweepnote" data-sweep-note
            >{d.sweep} is not swept by this device — {sweep} is used, and the layout keeps {d.sweep}</span
          >{/if}
      </div>
    </details>
  </div>
{/if}

<div
  class="main"
  class:dragging
  role="region"
  aria-label="drop tables, a folder with tables or a sheet JSON here to load"
  ondragover={(e) => {
    e.preventDefault();
    dragging = true;
  }}
  ondragleave={() => (dragging = false)}
  ondrop={onDrop}
>
  <!-- Every view stays mounted while a table is loaded, so a search, a sheet or a chart keeps
       its state when the designer looks at another tab; only the selected one is shown. -->
  {#if device}
    <div
      class="pane"
      id="pane-picker"
      role="tabpanel"
      aria-labelledby="view-picker"
      hidden={view !== 'picker'}
    >
      <Picker
        {bench}
        onSettings={() => openSettings('solver')}
        onOpen={(doc, params) => {
          addSheetPanel(doc, params);
          // The Open button is now hidden: keep the keyboard on the views, at the sheets.
          void tick().then(() => document.getElementById('view-sheets')?.focus());
        }}
      />
    </div>
  {/if}
  {#if device && dashboard && activeTab}
    {@const tab = activeTab}
    <div
      class="viewerpane"
      id="pane-viewer"
      role="tabpanel"
      aria-labelledby="view-viewer"
      hidden={view !== 'viewer'}
    >
      {#if isNoneOpen}
        <div class="empty-state" data-empty="not-open">
          <h3>No tables open</h3>
          <div class="acts">
            {#each fileLines as { line: { act }, state }, i (i)}{#if act && state.closed.length}<button
                  class="btn primary"
                  onclick={() => actOn(act.kind, state)}>{act.label}</button
                >{/if}{/each}
          </div>
        </div>
      {:else if viewerTable}<Viewer
          device={viewerTable}
          overlays={viewerOverlays}
          {viewed}
          {valuesFor}
          {bench}
          {sweep}
          {sharedBias}
          {tab}
          families={multiAxes}
          options={exprOptions}
          {styleVersion}
          overlayMenu={viewed ? [] : overlayMenu}
          onLengths={(l) => (tab.lengths = l)}
          onPanel={changePanel}
          onRemove={removePanel}
          onAdd={() => addPanel()}
        />{:else if viewed}
        {@const { row } = viewed.transistor}
        <div class="empty-state" data-empty="no-table">
          <h3>{row.name} has no table</h3>
          <p>Its curves come from a table. Load one, or pick a loaded one in the sheet.</p>
          <div class="acts">
            <LoadMenu onFiles={loadFiles} isMain />
            <button class="btn" onclick={() => viewed.sheet.goTo(idOf(row.path), true)}
              >Pick a table in the sheet</button
            >
          </div>
        </div>
      {/if}
    </div>
    <!-- The design sheets: one shown at a time, chosen by title; every one stays mounted, so each
         keeps its evaluation while another is shown. -->
    {@const dd = dashboard}
    <div
      class="sheetspane"
      id="pane-sheets"
      role="tabpanel"
      aria-labelledby="view-sheets"
      hidden={view !== 'sheets'}
    >
      {#if importing}
        <div class="importpane">
          {#key importing}
            <NetlistScreen {netlist} {bench} onMake={openImported} onCancel={cancelImport} />
          {/key}
        </div>
      {/if}
      {#if dd.sheets.length}
        <div class="grid sheetsgrid" hidden={!!importing}>
          {#each dd.sheets as cfg, i (cfg.id)}
            <div class="sheetslot" hidden={i !== dd.activeSheet}>
              <Panel
                {device}
                {overlays}
                {valuesFor}
                {bench}
                {sweep}
                bias={{}}
                {cfg}
                families={multiAxes}
                options={exprOptions}
                {styleVersion}
                onChange={(patch) => changePanel(cfg, patch)}
                onRemove={() => removeSheet(cfg.id)}
                imported={imported.get(cfg.id)}
                viewer={sheetViewer}
                open={{
                  titles: dd.sheets.map(sheetTitle),
                  active: dd.activeSheet,
                  onOpen: (k) => (dd.activeSheet = k),
                  onNew: openSheet,
                  files: dd.sheets.flatMap((p) =>
                    p.file && p.id !== cfg.id
                      ? [{ id: p.id, title: sheetTitle(p), file: p.file }]
                      : [],
                  ),
                }}
              />
            </div>
          {/each}
        </div>
      {:else if !importing}
        <div class="sheetsempty empty-state" data-empty="no-sheets">
          <h3>No sheets yet</h3>
          <p>
            Start from your own netlist or an example, or let the picker find one for your spec.
          </p>
          <div class="acts">
            <button class="btn primary" onclick={startImport} data-empty-netlist
              >From a netlist…</button
            >
            <button class="btn" onclick={() => addMenu?.openExamples()} data-empty-examples
              >Examples</button
            >
          </div>
        </div>
      {/if}
    </div>
  {:else}
    <!-- The empty bench says what is missing and offers the one action that fills it. -->
    <div class="welcome">
      <div class="empty-state" data-empty="no-tables">
        {#if renewing.of}
          <h2>Your tables are stored again in a smaller form</h2>
          <p role="status" data-store-renewing>
            {renewing.done} of {plural(renewing.of, 'table is', 'tables are')} done. This happens once.
          </p>
        {:else}
          <h2>No tables loaded</h2>
          <p>
            Drop <code>.gmid</code> or mostab <code>.csv</code> files here, or a folder with them. Nothing
            leaves this machine.
          </p>
          <div class="acts">
            <LoadMenu onFiles={loadFiles} isMain data-empty-load />
          </div>
          <p class="hint">
            The app ships with no built-in data. Load your team's characterization tables, or
            generate open-PDK ones (sky130, gf180mcu) with the repository's generator script.
          </p>
        {/if}
      </div>
    </div>
  {/if}
  {#if dragging}<div class="drophint">
      drop tables, a folder with tables or a sheet .json — tables {keepNext
        ? 'are kept after reload'
        : 'are for this session only'}
    </div>{/if}
</div>

<style>
  header {
    position: relative; /* anchors the appearance panel (⚙), pinned top-right below */
    display: flex;
    align-items: center;
    gap: 0.5rem 0.625rem;
    flex-wrap: wrap;
    min-height: var(--h-header);
    /* The page is a column that fits the window: a wrapped header grows rather than shrinking
       under the rows below it. */
    flex-shrink: 0;
    box-sizing: border-box;
    /* right padding reserves the corner the absolutely-positioned ⚙ occupies, so wrapping
       toolbar items never slide under it. */
    padding: 0.25rem 3rem 0.25rem 0.75rem;
    border-bottom: 1px solid var(--rule);
  }
  /* At phone width the header is two lines, as the design draws it: the title, Load and the
     process on the first (the gear keeps its corner), the device and condition chips on the
     second, wrapping only where they do not fit. The
     labels and their help step aside; each control keeps its name for assistive technology. */
  @media (max-width: 600px) {
    header {
      gap: 0.375rem 0.5rem;
    }
    header > .vr,
    header > .grow,
    header :global(.lab),
    .hgrp > .hlab,
    .hgrp > :global(.help),
    .wide {
      display: none;
    }
    .loadgroup {
      order: 1;
    }
    header > :global([data-process-switch]) {
      order: 2;
    }
    header .hchips {
      order: 3;
      flex-basis: 100%;
      display: flex;
      flex-wrap: wrap;
      gap: 0.375rem 0.5rem;
    }
  }
  /* The device and condition chips move as one: where the row cannot hold them, they take the
     next row whole, and break between their groups only on a row of their own. */
  .hchips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.625rem;
    min-width: 0;
  }
  /* Above phone width Load keeps the first row beside the ⚙, whatever wraps: it is pinned in the
     corner, and the right padding reserves its place as it does the ⚙'s. */
  @media (min-width: 601px) {
    header {
      padding-right: calc(3rem + 7.25rem);
    }
    .loadgroup {
      position: absolute;
      top: 0.3125rem;
      right: 3rem;
    }
    /* The first row is as tall as Load, so a wrapped header's first row centres on it. */
    h1 {
      min-height: 1.875rem;
      display: flex;
      align-items: center;
    }
  }
  h1 {
    font-size: 0.875rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    white-space: nowrap;
    margin: 0;
  }
  .viewbar {
    flex-shrink: 0;
    display: flex;
    align-items: baseline;
    gap: 1rem;
    padding: var(--s-1) var(--s-3);
    border-bottom: 1px solid var(--rule);
  }
  /* A long device name gives way, so the row stays one line on a phone. */
  .viewbar > .vfld,
  .viewbar .sel {
    min-width: 0;
  }
  /* The line of the sheet has the room that the others leave, and takes a second line where it needs one. */
  .vline {
    flex: 1 1 0;
    min-width: 0;
  }
  .ofsheet > :is(.vdev, .vline, .vlinks),
  .vline :global(.slead) {
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .vdev,
  .vbusy {
    color: var(--muted);
    white-space: nowrap;
  }
  .vdev {
    display: flex;
    min-width: 0;
  }
  .vname {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .vlinks {
    display: flex;
    gap: var(--s-3);
    white-space: nowrap;
  }
  .viewbar .link {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
  }
  .viewbar .link:hover {
    text-decoration: underline;
  }
  .viewbar .link:global([aria-disabled='true']) {
    color: var(--faint);
    text-decoration: none;
    cursor: default;
  }
  /* On a phone the line stands on its own, between the transistor and the links. */
  @media (max-width: 760px) {
    .viewbar.ofsheet {
      flex-wrap: wrap;
      gap: var(--s-1) var(--s-3);
    }
    .ofsheet > .vfld {
      flex: 1;
    }
    .ofsheet .vline {
      order: 1;
      flex-basis: 100%;
    }
    .ofsheet .vdev {
      order: 2;
      flex: 1;
    }
    .ofsheet .vlinks {
      order: 3;
    }
  }
  .vr {
    width: 1px;
    height: 1.25rem;
    background: var(--rule);
  }
  .hgrp {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--s-1);
  }
  .hgrp .chip.cond {
    cursor: pointer;
    background: none;
  }
  .hgrp .chip.cond:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .star {
    color: var(--near);
    margin-right: var(--s-0);
  }
  .condmenu {
    position: relative;
  }
  .cmenu {
    position: absolute;
    top: calc(100% + var(--s-1));
    left: 0;
    z-index: 25;
    display: flex;
    flex-direction: column;
    min-width: 16rem;
    padding: var(--s-1);
    border: 1px solid var(--rule);
    border-radius: 6px;
    background: var(--bg);
    box-shadow: 0 4px 16px var(--shadow);
  }
  /* On a phone the menu spans the window, so it never opens past the right edge. */
  @media (max-width: 600px) {
    .cmenu {
      position: fixed;
      left: 16px;
      right: 16px;
      top: auto;
      min-width: 0;
    }
  }
  .cmenu button {
    font: var(--t-row);
    text-align: left;
    padding: var(--s-1) var(--s-2);
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--ink);
    cursor: pointer;
  }
  .cmenu button:hover:not(:disabled) {
    background: var(--accent-tint);
  }
  .cmenu button:disabled {
    color: var(--faint);
    cursor: default;
  }
  .hlab {
    font-size: 0.6875rem;
    color: var(--faint);
    font-weight: 600;
    margin-right: var(--s-0);
  }
  .banner.switched {
    margin: var(--s-2) var(--s-3) 0;
    flex-wrap: wrap;
  }
  /* The sentence takes the width; on a narrow window the actions wrap under it. */
  .banner.switched p {
    flex: 1 1 18rem;
  }
  .banner.switched .act {
    flex-wrap: wrap;
  }
  .axis {
    display: inline-flex;
    align-items: baseline;
    gap: 0.3rem;
    color: var(--muted);
  }
  .sweepnote {
    font-size: 0.85em;
    color: var(--muted);
  }
  .axis select {
    font: inherit;
  }
  .sweep {
    display: flex;
    align-items: center;
    gap: var(--s-1);
  }
  .vfld {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
  }
  .dashmenu {
    position: relative;
  }
  .dashmenu > summary {
    list-style: none;
    cursor: pointer;
  }
  .dmenu {
    position: absolute;
    right: 0;
    top: calc(100% + var(--s-1));
    z-index: 25;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: var(--s-1);
    min-width: 14rem;
    padding: var(--s-2);
    border: 1px solid var(--rule);
    border-radius: 6px;
    background: var(--bg);
    box-shadow: 0 4px 16px var(--shadow);
  }
  .dmenu .tabs {
    border-bottom: 0;
    padding: 0;
  }
  .grow {
    flex: 1 1 auto;
  }
  /* The table shown's provenance, opened from "details" beside the device select: a small panel
     of names and values over the charts. */
  .devdetails {
    position: relative;
  }
  .devdetails > summary {
    list-style: none;
  }
  .devdetails > summary::-webkit-details-marker {
    display: none;
  }
  .prov {
    position: absolute;
    left: 0;
    top: calc(100% + 4px);
    z-index: 6;
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 0.15rem 0.7rem;
    min-width: 16rem;
    max-width: min(28rem, calc(100vw - 2rem));
    margin: 0;
    padding: var(--s-2) var(--s-3);
    font-size: 0.8125rem;
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: 6px;
    box-shadow: 0 4px 14px var(--shadow);
  }
  .prov dt {
    color: var(--faint);
  }
  .prov dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  @media (max-width: 600px) {
    .prov {
      position: fixed;
      left: 16px;
      right: 16px;
      top: auto;
      min-width: 0;
      max-width: none;
    }
  }
  .btn {
    cursor: pointer;
    font: inherit;
    color: inherit;
    background: none;
    border: 1px solid var(--field-edge);
    border-radius: 4px;
    padding: 0.15rem 0.5rem;
    /* the header keeps its own control size until it is redrawn on the shared button */
    height: auto;
  }
  /* The keep box sits right after the load button it qualifies, closer than the header's gap. */
  .loadgroup {
    display: inline-flex;
    align-items: baseline;
    gap: 0.45rem;
  }
  .qa {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 0.9rem;
    align-items: baseline;
    padding: 0.3rem 0.75rem;
    border-bottom: 1px solid var(--rule);
    font-family: var(--mono);
    font-size: 0.92em;
  }
  /* A notice in the QA strip's place is not the QA line: no sunk ground. */
  .qa.error,
  .qa.warning {
    background: none;
    font-family: var(--sans);
  }
  .qa.error {
    display: block;
    color: var(--fail);
  }
  .qa.error p {
    margin: 0;
  }
  /* A sentence with an action in it, not a row of findings. */
  .qa.warning {
    display: block;
    color: var(--near);
  }
  /* The summary line: one row the height of a QA line, opening to the findings below it. */
  .qa.sum {
    display: block;
    padding: 0;
    background: var(--sunk);
    font-family: var(--sans);
  }
  /* A hanging indent: a finding that wraps continues under its text, so the column of marks
     stays clear. The indent is the mark's box (app.css .g, 1.2em) and the space after it. */
  .qalist .w {
    display: block;
    flex-basis: 100%;
    padding-left: calc(1.2em + var(--s-1));
    text-indent: calc(-1.2em - var(--s-1));
  }
  .qalist .w .g {
    text-indent: 0;
  }
  .qalist .w.none {
    color: var(--muted);
  }
  .qalist .w .g {
    color: var(--near);
    margin-right: var(--s-1);
  }
  .qalist .w.error .g {
    color: var(--fail);
  }
  /* Every mark sits centred in the status glyph's one box (app.css), so the marks share a
     column whatever their glyph. */
  /* A note's mark: a letter in its own circle, so a note never reads as a warning by colour. */
  .ic {
    display: inline-grid;
    place-items: center;
    width: 1.05em;
    height: 1.05em;
    border: 1px solid currentColor;
    border-radius: 50%;
    font-size: 0.75em;
    font-style: italic;
    font-weight: 600;
    line-height: 1;
    vertical-align: 0.05em;
  }
  .qalist .w.info .g,
  .qahead .g.note {
    color: var(--muted);
  }
  .qa .qalist .w::before {
    content: none;
  }

  /* One line: the toggle, then the other tables' findings in a few words at the right. A name
     too long for a phone is cut at its end; the open list states it whole. */
  .qarow {
    display: flex;
    flex-wrap: nowrap;
    align-items: baseline;
    column-gap: var(--s-3);
    padding-right: var(--s-3);
  }
  .qasum {
    display: flex;
    min-width: 0;
    white-space: nowrap;
  }
  /* The count stays whole, and so do the finger width and the condition that tell the tables
     apart. Only a device name too long for the line gives way, at its start, because the names of
     one process differ at their end. */
  /* The table's name in monospace, as the mock and the condition chips set it. */
  .qasum .device {
    display: flex;
    min-width: 0;
    overflow: hidden;
    font-family: var(--mono);
  }
  .qasum .dname {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    direction: rtl;
  }
  .qasum .drest {
    flex: none;
  }
  .qasum .qac {
    flex: none;
  }
  .qamore .short {
    display: none;
  }
  @media (max-width: 600px) {
    .qamore .long {
      display: none;
    }
    /* A phone's line holds a full name, a condition with its temperature included. */
    .qa.sum {
      font-size: 0.8125rem;
    }
    .qasum .device {
      font-size: 0.6875rem;
    }
    /* The header shows the process right above. */
    .qasum .process {
      display: none;
    }
    .qarow {
      column-gap: var(--s-2);
      padding-right: var(--s-2);
    }
    .qahead {
      gap: var(--s-1);
      padding-inline: var(--s-2) 0;
    }
    .qamore .short {
      display: inline;
    }
  }
  .qamore {
    margin-left: auto;
    flex: 0 0 auto;
    white-space: nowrap;
    font-size: 0.8125rem;
    color: var(--near);
  }
  .qamore.error,
  .qaothers .qaother.error {
    color: var(--fail);
  }
  .qamore.info,
  .qaothers .qaother.info {
    color: var(--muted);
  }
  .qachecked {
    flex-basis: 100%;
    color: var(--muted);
  }
  /* In the open list: the other tables, each by its full name, wrapping between names. */
  .qaothers {
    display: flex;
    flex-basis: 100%;
    flex-wrap: wrap;
    gap: 0 var(--s-3);
    color: var(--muted);
  }
  .qaothers .qaother {
    color: var(--near);
  }
  .qahead {
    display: flex;
    flex: 0 1 auto;
    min-width: 0;
    gap: var(--s-2);
    align-items: baseline;
    min-height: 1.625rem;
    box-sizing: border-box;
    padding: var(--s-1) var(--s-3);
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    /* after the font shorthand, which would reset it: one 26 px line */
    line-height: 1.125rem;
    text-align: left;
    cursor: pointer;
  }
  .qahead:disabled {
    cursor: default;
    color: inherit;
  }
  .qahead:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .qahead strong {
    font-family: var(--sans);
    font-size: 0.6875rem;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .qahead .tw {
    color: var(--muted);
    width: 1em;
  }
  .qahead .g.fail {
    color: var(--fail);
  }
  .qalist {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1) 0.9rem;
    padding: 0 var(--s-3) var(--s-2) 2.25rem;
  }
  /* The app's views: 32 px tabs under the bench. */
  .approw {
    display: flex;
    align-items: flex-end;
    gap: var(--s-2);
    padding-right: var(--s-3);
    border-bottom: 1px solid var(--rule);
    flex-shrink: 0;
  }
  .approw .apptabs {
    flex: 1 1 auto;
    border-bottom: 0;
  }
  .addsheet {
    margin-bottom: 0.1875rem;
  }
  .apptabs {
    display: flex;
    align-items: flex-end;
    gap: var(--s-0);
    height: 2rem;
    box-sizing: border-box;
    flex-shrink: 0;
    padding: 0 var(--s-3);
    border-bottom: 1px solid var(--rule);
  }
  .vtab {
    font: var(--t-row);
    padding: 0.375rem var(--s-3);
    border: 1px solid transparent;
    border-bottom: 0;
    border-radius: 4px 4px 0 0;
    background: none;
    color: var(--muted);
    cursor: pointer;
  }
  .vtab.on {
    border-color: var(--rule);
    background: var(--bg);
    color: var(--ink);
    font-weight: 600;
    margin-bottom: -1px;
    padding-bottom: calc(0.375rem + 1px);
  }
  .vtab:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .sheetspane {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  /* The Sheets view holds one sheet across its full width, and the sheet scrolls in its own box.
     The slot is a size container, so the sheet's result column can be as tall as the box. */
  .grid.sheetsgrid {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .importpane {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    padding: var(--s-2);
  }
  .sheetslot {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    container-type: size;
  }
  .sheetslot > :global(.panel) {
    flex: 1 1 auto;
    min-height: 0;
  }
  .sheetsempty {
    width: min(36rem, calc(100% - 2rem));
    margin: 2rem auto 0;
  }
  /* A full-width view: the picker takes the whole width under the tabs. */
  .pane {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    overflow: auto;
  }
  .viewerpane {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
  }
  .pane[hidden],
  .viewerpane[hidden],
  .grid[hidden],
  .sheetspane[hidden],
  .sheetslot[hidden],
  .qalist[hidden] {
    display: none;
  }
  .pane > :global(.picker) {
    width: auto;
    flex: 1 1 auto;
    border-left: 0;
  }
  .qaother,
  .qamore {
    text-align: left;
    font: inherit;
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    text-decoration: underline;
  }
  .qa .w::before {
    content: '';
    display: inline-block;
    width: 0.6em;
    height: 0.6em;
    border-radius: 50%;
    margin-right: 0.35em;
    background: currentColor;
    vertical-align: middle;
  }
  .qa .w.error {
    color: var(--fail);
  }
  .qa .w.warning {
    color: var(--near);
  }
  .qa .w.info {
    color: var(--faint);
  }
  .btn.on {
    background: var(--tint);
  }
  /* Pinned to the header's top-right corner (out of the wrapping flex flow), so the ⚙ stays put
     however the toolbar wraps. */
  .gear {
    position: absolute;
    top: 0.5rem;
    right: 0.75rem;
  }
  /* Something is kept in this browser: listed under Settings > Stored data. */
  .storedot {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .main {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    position: relative;
  }
  .main.dragging {
    outline: 2px solid var(--accent);
    outline-offset: -4px;
  }
  .grid {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: grid;
    /* The column count follows the width: as many panels across as fit at a readable size. */
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 34rem), 1fr));
    align-content: start;
    gap: 0.5rem;
    padding: 0.5rem;
    overflow: auto;
    /* The containing block of anything absolutely placed inside a panel, such as a visually
       hidden word, so that it scrolls with the panels and cannot make the page taller. */
    position: relative;
  }
  /* A phone-width window has room for one panel across; the column count returns above it. */
  @media (max-width: 600px) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .empty {
    grid-column: 1 / -1;
    align-self: start;
    justify-self: center;
    width: min(36rem, 100%);
    margin-top: 2rem;
  }
  .welcome {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    text-align: center;
    color: var(--muted);
    padding: 2rem;
  }
  .viewerpane > .empty-state {
    margin: 0.75rem;
  }
  .welcome .empty-state {
    max-width: 36rem;
  }
  .welcome .hint {
    margin-top: 0.625rem;
    font: var(--t-note);
  }
  .welcome code {
    font-family: var(--mono);
  }
  .tabs {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    flex-wrap: wrap;
    padding: 0.3rem 0.75rem;
    border-bottom: 1px solid var(--rule);
  }
  .tab {
    cursor: pointer;
    font: inherit;
    color: inherit;
    background: none;
    border: 1px solid var(--rule);
    border-radius: 4px 4px 0 0;
    padding: 0.1rem 0.6rem;
  }
  .tab.on {
    background: var(--tint);
    font-weight: 600;
  }
  /* The inline rename box replaces the tab button in place; match its metrics so the strip
     does not reflow while editing. */
  .tabedit {
    font: inherit;
    color: inherit;
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: 4px 4px 0 0;
    padding: 0.1rem 0.6rem;
    width: 7rem;
  }
  .drophint {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font:
      600 1rem system-ui,
      sans-serif;
    background: color-mix(in srgb, var(--bg) 70%, transparent);
    pointer-events: none;
  }
</style>
