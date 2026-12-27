<script lang="ts">
  // The Design tab of a sheet file. The requirements and the equations stand on the left, with the values
  // that only equations read. On the right
  // stand the transistors with their fields, what is outside the circuit, the nodes and the components.
  import {
    GROUND,
    nodeVoltageName,
    quantityLabel,
    sheetFile,
    type DeviceLookup,
  } from '@gmid/mostab-core';
  import { tick, type ComponentProps, type Snippet } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { placesOf } from './canvas';
  import Canvas from './Canvas.svelte';
  import Equations from './Equations.svelte';
  import ErrorMark from './ErrorMark.svelte';
  import ErrorReason from './ErrorReason.svelte';
  import FileField from './FileField.svelte';
  import FileMessage from './FileMessage.svelte';
  import FileValue from './FileValue.svelte';
  import FingerField from './FingerField.svelte';
  import { GM_ID } from './dashboard';
  import { bindingWords, listedBinding, type DeviceOption } from './families';
  import type { FileHost } from './fileHost.svelte';
  import { idOf, nodeRowId, type FieldView } from './filefields';
  import {
    ELEMENT_WORDS,
    hasList,
    inWords,
    MARKS,
    markOf,
    nodeName,
    passedHtml,
    type BlockRow,
    type FieldOffer,
    type FileRows,
    type OutsideRow,
    type TransistorRow,
  } from './filerows';
  import { NO_VALUES, type FileValues } from './filevalues';
  import { escapeHtml, htmlPlain, mathText, qLabel } from './labels';
  import { isNarrow } from './narrow';
  import PartForm, { type PartField } from './PartForm.svelte';
  import QuantityPicker from './QuantityPicker.svelte';
  import Requirements from './Requirements.svelte';
  import { notesText } from './rownotes';
  import { setByOptions } from './setbyoptions';
  import SimplifiedCircuit from './SimplifiedCircuit.svelte';
  import OtherFingers from './OtherFingers.svelte';
  import Reach from './Reach.svelte';
  import { insertName, isLineOpen } from './typedline';
  import { inList } from './viewernames';
  import UndoButton from './UndoButton.svelte';
  import Voltages, { type Effects } from './Voltages.svelte';

  let {
    host,
    rows,
    stated,
    devices,
    deviceOf,
    onGo,
    onCurves,
    before,
    after,
    tools,
    tableError,
    values = NO_VALUES,
    simplified = {},
    effects,
    reach,
    searched,
    hintHtmlOf,
    isWaiting = false,
  }: {
    host: FileHost;
    rows: FileRows;
    /** The size of each transistor in the netlist that the sheet is from. */
    stated?: sheetFile.FromNetlist['stated'];
    /** The devices that have a table. */
    devices: readonly DeviceOption[];
    /** The device that a transistor names. */
    deviceOf: DeviceLookup;
    /** Brings a field into view and puts the cursor in it. */
    onGo: (id: string) => void;
    /** Shows a transistor on the curves of its table. */
    onCurves?: (transistor: string) => void;
    /** What stands above the requirements, and below the equations. */
    before?: Snippet;
    after?: Snippet;
    /** What stands after `Undo` in the bar over the rows. */
    tools?: Snippet;
    /** What the heading of a section says about the table errors of its numbers. */
    tableError?: Snippet<[Section]>;
    /** The numbers of the design. Without them the places of the numbers are hatched. */
    values?: FileValues;
    /** What the calculation gives for the simplified circuit, or why it gives nothing. */
    simplified?: Pick<ComponentProps<typeof SimplifiedCircuit>, 'report' | 'noReport' | 'decides'>;
    effects: Effects;
    /** How far each value from outside the circuit can go. */
    reach?: ComponentProps<typeof Reach>['reach'];
    /** What stands under the field of a value that the search finds, by the name of the value and the
     *  label of the field. */
    searched?: Snippet<[name: string, labelHtml: string]>;
    /** What the designer has to know of a value that was found, by its name: a length that is worth a
     *  simulation beside it, or another value that would do too. */
    hintHtmlOf?: (param: string) => string | undefined;
    /** Whether the numbers are those before the last change, because a search still runs. They are grey
     *  then, with no mark of pass or fail. */
    isWaiting?: boolean;
  } = $props();

  type Section = 'requirements' | 'equations' | 'transistors' | 'nodes';
  const valueFor = $derived(values.valueFor);

  type Path = sheetFile.EntryPath;
  type ErrorMarkOf = ComponentProps<typeof ErrorMark>['mark'];

  /** The number of characters in the longest name of a transistor. */
  const longestName = $derived(
    Math.max(0, ...rows.groups.flatMap((g) => g.rows.map(({ name }) => name.length))),
  );

  /** Whether a field shows the unit of its value. A gm/ID reads as a plain number. */
  const hasUnit = ({ unit }: FieldView): boolean => unit !== '1/V' && unit !== 'S/A';

  /** The marks ! at finger widths whose reason is open, each by the transistor or the group that has it. */
  const openMarks = new SvelteSet<string>();
  const toggleMark = (id: string): void =>
    void (openMarks.has(id) ? openMarks.delete(id) : openMarks.add(id));
  const markOfGroup = (group: FileRows['groups'][number]): string => `group.${group.rows[0].name}`;

  /** What the row of a transistor shows of the design. */
  const SHOWN = ['W', 'id', 'vgs', 'vds'] as const;

  const uid = $props.id();
  /** The id on the page of the message at a field. */
  const messageIdOf = (field: string): string => `${uid}-${field}`;

  const { file, pair } = $derived(host.counted);
  const nodes = $derived(
    [...sheetFile.nodesOf(file)]
      .map(nodeName)
      .concat(nodeName(GROUND))
      .filter((n, i, all) => all.indexOf(n) === i),
  );

  // ── The cursor
  let design = $state<HTMLElement>();
  const element = (attribute: string, id: string): HTMLElement | undefined =>
    [...design!.querySelectorAll<HTMLElement>(`[${attribute}]`)].find(
      (e) => e.getAttribute(attribute) === id,
    );
  /** Puts the cursor in a field, also in one that is only now there. */
  async function focusField(id: string): Promise<void> {
    await tick();
    const field = element('data-field', id);
    field?.focus();
    // A field that is not there leads to its row, and the row of a field can be off the canvas.
    if (!field || document.activeElement !== field) onGo(id);
  }
  /** Goes back to the button that opened what is closed now, or to `Undo` where the button is gone. */
  async function focusOpener(id: string): Promise<void> {
    await tick();
    (element('data-opens', id) ?? element('data-file-undo', ''))?.focus();
  }
  function open(path: Path, field = path): void {
    host.open(path);
    void focusField(idOf(field));
  }
  /** Types an end of the operating range. Without both ends the range closes. */
  function typeEnd(path: Path, text: string): string | undefined {
    const refused = host.type(path, text);
    const id = idOf(path.slice(0, -1));
    const isOpen = rows.outside.some((r) => r.range && idOf(r.rangePath!) === id);
    if (refused === undefined && !isOpen) void focusOpener(id);
    return refused;
  }

  // ── The canvas and the voltages
  const VIEWS = [
    ['rows', 'Rows'],
    ['canvas', 'Canvas'],
    ['voltages', 'Voltages'],
  ] as const;
  const isOnCanvas = $derived(host.canvas.view === 'canvas' && !isNarrow.current);
  const isInVoltages = $derived(host.canvas.view === 'voltages');
  /** A narrow page has no canvas and shows the rows in its place. */
  const isShown = (view: (typeof VIEWS)[number][0]): boolean =>
    view === 'canvas'
      ? isOnCanvas
      : view === 'voltages'
        ? isInVoltages
        : !isOnCanvas && !isInVoltages;
  /** Shows a view. The transistor that was clicked on the canvas is the one that Voltages shows. */
  function showView(view: (typeof VIEWS)[number][0]): void {
    const { row, transistor } = host.canvas;
    const partAt = placesOf(rows).partAt;
    if (view === 'voltages' && row !== undefined && partAt(transistor ?? '')?.row !== row)
      host.canvas.transistor = rows.groups
        .flatMap((g) => g.rows)
        .find(({ path }) => idOf(path) === row)?.name;
    host.canvas.view = view;
  }
  function pickTransistor(name: string): void {
    host.canvas.transistor = name;
    host.canvas.row = placesOf(rows).partAt(name)?.row;
  }
  const isPicked = (id: string): boolean => isOnCanvas && host.canvas.row === id;
  /** Shows a row under the canvas. After a key, the cursor goes to its first field, one that is left to
   *  set before the others. */
  async function openRow(id: string, byKey: boolean): Promise<void> {
    host.canvas.row = id;
    await tick();
    const row = element('data-row', id);
    row?.scrollIntoView({ block: 'nearest' });
    if (!byKey || !row) return;
    const fields = [...row.querySelectorAll<HTMLElement>('[data-field]')];
    const left = new Set(rows.left.map(({ to }) => to));
    const first = fields.find((f) => left.has(f.dataset.field!)) ?? fields[0];
    (first ?? row.querySelector('button'))?.focus();
  }

  const toggleForm = (id: string): void => void (editing = editing === id ? undefined : id);
  /** Leaves the cursor in the line that takes the name. */
  function keepCursor(e: PointerEvent): void {
    if (isLineOpen()) e.preventDefault();
  }

  /** The row whose form is open, by its id, or the list that gets a new part. */
  let editing = $state<string>();
  function close(): void {
    const id = editing;
    editing = undefined;
    if (id !== undefined) void focusOpener(id);
  }
  const make = (change: sheetFile.Change): string | undefined => host.make(change);
  /** Makes the correction of a message. Its button goes with the message, so the cursor goes to the
   *  field. */
  function correct(id: string, change: sheetFile.Change): void {
    if (make(change) === undefined && element('data-field', id)) void focusField(id);
  }

  // ── The forms of the parts
  /** The node that a typed name stands for. */
  const nodeOf = (text: string): string => (text.toLowerCase() === GROUND ? GROUND : text);
  const TERMINALS = [
    ['d', 'drain'],
    ['g', 'gate'],
    ['s', 'source'],
    ['b', 'body'],
  ] as const;
  const TYPES = [
    ['n', 'n-channel'],
    ['p', 'p-channel'],
  ] as const;

  /** The devices that a transistor can have. Without one, the calculation takes the active device or the
   *  one device of its type. */
  function deviceField(type: unknown, stored: string, of?: string): PartField {
    const binding = listedBinding(stored, deviceOf);
    const loaded = devices.filter((d) => d.type === undefined || d.type === type);
    const isListed = !binding || loaded.some((d) => d.binding === binding);
    return {
      key: of ?? 'device',
      label: of === undefined ? 'table' : `table of ${of}`,
      value: binding,
      options: [
        ['', 'automatic'],
        ...loaded.map((d) => [d.binding, d.label] as const),
        ...(isListed ? [] : [[binding, bindingWords(binding, deviceOf)] as const]),
      ],
    };
  }
  const transistorFields = (t: Partial<Record<string, unknown>>): PartField[] => [
    { key: 'name', label: 'name', value: String(t.name) },
    { key: 'type', label: 'type', value: String(t.type), options: TYPES },
    ...TERMINALS.map(([key, label]) => ({
      key,
      label,
      value: typeof t[key] === 'string' ? nodeName(t[key]) : '',
      isNode: true,
    })),
    // A second placement has the device of the first one.
    ...('placed' in t ? [] : [deviceField(t.type, typeof t.device === 'string' ? t.device : '')]),
  ];
  const blockFields = ({ tables }: BlockRow): PartField[] =>
    tables.map(({ way, type, device }) => deviceField(type, device, way));
  const endsOf = (path: Path): readonly string[] =>
    (sheetFile.at(file, [...path.slice(0, 2), 'between']) ?? []) as string[];
  const endFields = ([a, b]: readonly string[]): PartField[] => [
    { key: '0', label: 'from', value: a && nodeName(a), isNode: true },
    { key: '1', label: 'to', value: b && nodeName(b), isNode: true },
  ];

  /** The first name with this letter that no part has. */
  function freeName(letter: string): string {
    const taken = new Set(
      (['transistors', 'elements', 'blocks'] as const).flatMap((list) =>
        sheetFile.listOf(file, list).map(({ name }) => name),
      ),
    );
    let i = 1;
    while (taken.has(`${letter}${i}`)) i++;
    return `${letter}${i}`;
  }

  function setTransistor(row: TransistorRow, key: string, text: string): string | undefined {
    if (key === 'name') return make(sheetFile.rename(pair, 'part', row.name, text));
    if (key === 'device') return make(sheetFile.setTable(pair, [row.name], text));
    if (key !== 'type') return make(sheetFile.setKey(pair, [...row.path, key], nodeOf(text)));
    // A device of the other type can't stay.
    const without = sheetFile.setTable(pair, [row.name], '');
    return make(
      'pair' in without ? sheetFile.setKey(without.pair, [...row.path, key], text) : without,
    );
  }

  function setElement(path: Path, name: string, key: string, text: string): string | undefined {
    if (key === 'name') return make(sheetFile.rename(pair, 'part', name, text));
    return make(sheetFile.setKey(pair, [...path, 'between', Number(key)], nodeOf(text)));
  }

  function setOutside(row: OutsideRow, key: string, text: string): string | undefined {
    if (key !== 'word') return setElement(row.path.slice(0, 2), row.part!, key, text);
    return make(sheetFile.typeWord(pair, row.path, text));
  }

  function addTransistor({
    name,
    type,
    d,
    g,
    s,
    b,
    device,
  }: Readonly<Record<string, string>>): string | undefined {
    const added = sheetFile.add(pair, 'transistors', {
      name,
      type: type === 'p' ? 'p' : 'n',
      d: nodeOf(d),
      g: nodeOf(g),
      s: nodeOf(s),
      b: nodeOf(b),
    });
    return make('pair' in added && device ? sheetFile.setTable(added.pair, [name], device) : added);
  }
  const addComponent = ({ name, kind, 0: from, 1: to, place }: Readonly<Record<string, string>>) =>
    make(
      sheetFile.add(pair, 'elements', {
        name,
        kind: kind as sheetFile.FileElement['kind'],
        between: [nodeOf(from), nodeOf(to)],
        ...(place === 'outside' ? { testbench: true } : {}),
      }),
    );

  function removePart(path: Path): void {
    close();
    host.canvas.row = undefined;
    make(sheetFile.remove(pair, path));
  }

  const renameNode =
    (from: string) =>
    (_key: string, to: string): string | undefined => {
      const refused = make(sheetFile.rename(pair, 'node', from, nodeOf(to)));
      if (refused !== undefined) return refused;
      if (isPicked(nodeRowId(from))) host.canvas.row = nodeRowId(to);
      editing = nodeRowId(to);
      return undefined;
    };

  /** The width of each transistor in the netlist [m]. */
  const widths = $derived(
    Object.fromEntries(
      Object.entries(stated ?? {}).flatMap(([name, { W }]) => (W === undefined ? [] : [[name, W]])),
    ),
  );
  /** Whether the netlist can still size a transistor: none has a size yet, and it states a width. */
  const canTakeWidths = $derived(sheetFile.unsizedTransistors(file).some((name) => name in widths));
  /** Does what an entry of the list under an empty field says. */
  function take(view: FieldView, { instead, source, typed }: FieldOffer): void {
    if (typed !== undefined) {
      host.type(view.path, typed);
      return;
    }
    if (source) {
      const path = ['elements', file.elements?.length ?? 0, 'value'];
      if (make(sheetFile.add(pair, 'elements', source)) === undefined) void focusField(idOf(path));
      return;
    }
    host.find(view.path, instead);
    if (instead) onGo(idOf(instead));
  }
  function takeFindBack({ id }: FieldView): boolean {
    const from = host.takeFindBack(id);
    if (from !== undefined) onGo(from);
    return from !== undefined;
  }

  /** The indices of a tied group that take their size from another transistor. */
  const followers = (group: FileRows['groups'][number]): number[] =>
    group.rows.filter((r) => r.width).map((r) => r.index);

  /** Gives transistors sizes of their own, and goes to the first field that they get. */
  function untie(indices: readonly number[]): void {
    make(sheetFile.untie(pair, indices));
    void focusField(idOf(['transistors', indices[0], 'L']));
  }

  /** The values from outside whose range is not calculated yet, in the order of their rows. */
  const unreached = $derived(
    reach
      ? rows.outside.flatMap(({ param }) => param ?? []).filter((p) => !reach.ranges.range(p))
      : [],
  );
  const reachButton = () => design?.querySelector<HTMLElement>('[data-find-reach]');
  // The button goes on to the next row while the search runs, and keeps the cursor. The last range takes
  // the place of the button, and so its row gets the cursor.
  $effect.pre(() => {
    void unreached;
    const button = reachButton();
    if (!button || document.activeElement !== button) return;
    const cell = button.closest<HTMLElement>('[data-works-over]');
    void tick().then(() => (reachButton() ?? cell)?.focus({ preventScroll: true }));
  });

  /** Gives each input of a pair a value of its own, and goes to the field of the second one. */
  function untieInputs([first, second]: readonly string[]): void {
    make(sheetFile.untieInputs(pair, first));
    void focusField(idOf(['imposed', second]));
  }

  /** Gives an input the value of the other one of its pair, and goes to the field that is left. */
  function tieInputs(node: string, other: string): void {
    make(sheetFile.tieInputs(pair, node));
    void focusField(idOf(['imposed', other]));
  }

  const optionsFor = (row: TransistorRow, quantity: string) => () =>
    setByOptions(pair, row, quantity).map((o) => ({
      value: o.quantity,
      label: o.quantity,
      meaning: inList(quantityLabel(o.quantity.toLowerCase())),
      unavailableHtml: o.givenHtml,
    }));
</script>

{#snippet message(id: string)}{@const wrong = rows.messages.get(id)}{#if wrong}<FileMessage
      message={wrong}
      id={messageIdOf(id)}
      onMake={(change) => correct(id, change)}
      {onGo}
    />{/if}{/snippet}

<!-- A field with its unit, and under it in grey what gives a value that is not typed. -->
{#snippet field(
  view: FieldView,
  options: {
    hint?: string;
    hasUnit?: boolean;
    size?: 'short';
    onType?: (text: string) => string | undefined;
  } = {},
)}
  {@const note = rows.notes.get(view.id)}
  {@const found = values.foundFor(view)}
  <span class="fieldcell"
    ><span class="fieldbox"
      ><FileField
        {view}
        {found}
        hint={options.hint}
        size={options.size}
        isWrong={rows.messages.has(view.id)}
        messageId={messageIdOf(view.id)}
        onType={options.onType ?? ((text) => host.type(view.path, text))}
        offersNow={() => rows.offersAt(view)}
        onPick={(offer) => take(view, offer)}
        onTakeBack={() => takeFindBack(view)}
        onNext={() => {
          const next = rows.nextLeft(view.id);
          if (next !== undefined) void focusField(next);
        }}
      />{#if view.unit && options.hasUnit !== false}<span class="unit">{view.unit}</span
        >{/if}<ErrorMark mark={found?.mark} about={htmlPlain(view.labelHtml)} /></span
    >{#if note}<span class="note" data-note
        >{#if note.by}{@const { by } = note}<button
            type="button"
            class="link"
            onclick={() => onGo(by.to)}>{@html inWords(by)}</button
          >{/if}{note.by ? ' ' : ''}{note.says}</span
      >{:else if view.param !== undefined}{@render searched?.(
        view.param,
        view.labelHtml,
      )}{/if}</span
  >
{/snippet}

<!-- A name goes into the line that has the cursor. Without one, a click opens the form of what has this
     name. `inLine` is the name as an expression writes it. -->
{#snippet nameButton(id: string, nameHtml: string, title: string, inLine: string)}<button
    type="button"
    class="name"
    {title}
    data-opens={id}
    aria-expanded={editing === id}
    onpointerdown={keepCursor}
    onclick={() => insertName(inLine) || toggleForm(id)}>{@html nameHtml}</button
  >{/snippet}

<!-- What a row shows only where it is open: the ranges of its typed values, and the notes of the author. -->
{#snippet whenOpen(
  id: string,
)}{#each rows.typedRanges.filter(({ row }) => row === id) as { param, ofHtml, min, max } (param)}<div
      class="below between"
      data-typed-range={param}
    >
      <span
        >{#if ofHtml}{@html ofHtml}{/if} from</span
      >
      {@render field(min, { hasUnit: false })} to {@render field(max, {
        hasUnit: hasUnit(max),
      })}
    </div>
    {@render below(min.id)}{@render below(max.id)}{/each}{@render authorNotes(id)}{/snippet}

<!-- What the author of the sheet wrote about a row. -->
{#snippet authorNotes(
  id: string,
)}{#each rows.authorNotes.get(id) ?? [] as { ofHtml, text }, i (i)}<p
      class="below author"
      data-author-note
    >
      {@html (ofHtml ? `${ofHtml}: ` : '') + mathText(text)}
    </p>{/each}{/snippet}

<!-- The finger width of the sheet, at the heading of the transistors or above the canvas. -->
{#snippet sheetFinger(view: FieldView)}<span class="sheetfinger" data-sheet-finger
    >{@html view.labelHtml} {@render field(view)}</span
  >{/snippet}
{#snippet underSheetFinger({ id }: FieldView)}{@render below(id)}{@render whenOpen(id)}{/snippet}

<!-- A mark at a finger width that is allowed and that the table does not describe. A click opens the reason
     under the row. -->
{#snippet fingerMark(id: string, about: string)}<button
    type="button"
    class="terr near"
    aria-expanded={openMarks.has(id)}
    aria-label="warning about {about}"
    data-finger-mark={id}
    onclick={() => toggleMark(id)}>!</button
  >{/snippet}
{#snippet fingerReason(
  id: string,
  says: readonly string[],
)}{#if says.length && openMarks.has(id)}<div class="below terrwhy" data-finger-reason>
      {#each says as text (text)}<p>{text}</p>{/each}
    </div>{/if}{/snippet}

{#snippet transistor(row: TransistorRow)}
  {@const id = idOf(row.path)}
  {@const fingers = values.fingersFor(row.name)}
  {@const first = SHOWN.find((q) => hasList(valueFor(`${row.name}.${q}`)))}
  <div class="row trow" data-row={id} data-is-picked={isPicked(id) || undefined}>
    <span class="who"
      ><button
        type="button"
        class="name"
        title="Open the curves of {row.name}"
        data-curves={row.name}
        onpointerdown={keepCursor}
        onclick={() => insertName(`${row.name}.`) || onCurves?.(row.name)}>{row.name}</button
      ><button
        type="button"
        class="formof"
        aria-label="form of {row.name}"
        title="{row.name}: {row.circuit}. Change the name, the connections or the table"
        data-opens={id}
        aria-expanded={editing === id}
        onclick={() => toggleForm(id)}>⋯</button
      ></span
    >
    <span class="length"
      ><span class="narrow">L</span>
      {#if typeof row.length === 'string'}<span class="tie"
          >{#if row.width}as {row.length}{:else}<button
              type="button"
              class="open"
              title="Give {row.name} a length of its own"
              onclick={() => untie([row.index])}>as {row.length}</button
            >{/if}</span
        >{:else}{@render field(row.length, { hasUnit: false })}{/if}</span
    >
    {#if rows.finger}
      <span class="finger" data-finger-of={row.name}>
        {#if row.finger && (row.finger.field || row.finger.follows !== undefined)}<span
            class="narrow">finger</span
          >
          <FingerField
            {host}
            {row}
            finger={row.finger}
            messageId={messageIdOf(idOf([...row.path, sheetFile.FINGER]))}
          />{/if}
      </span>
    {/if}
    <span class="setby">
      {#if row.width}
        {@const { of, factor, canScale } = row.width}
        <span class="tie">
          {#if factor}W is {@render field(factor, {
              size: 'short',
              onType: (text) => make(sheetFile.typeFactor(pair, row.index, text)),
            })} × {of}{:else if canScale}<button
              type="button"
              class="open"
              title="Type a multiple of the width of {of}"
              onclick={() => open([...row.path, 'W'])}>W as {of}</button
            >{:else}W as {of}{/if}</span
        >
      {/if}
      {#each row.setBy as { quantity, field: view } (quantity)}
        <span class="by">
          <QuantityPicker
            value={quantity}
            heading="What sets {row.name}, beside L"
            hasCustom={false}
            options={optionsFor(row, quantity)}
            onPick={(to) => {
              if (to === quantity) return;
              host.pick(row.index, quantity, to);
              void focusField(idOf([...row.path, to]));
            }}
          />
          <!-- gm/ID reads as a plain number, as an analog designer says it. -->
          {@render field(view, { hasUnit: quantity !== GM_ID })}
        </span>
      {/each}
      {#if !row.width && !row.setBy.length}<span class="tie">the circuit</span>{/if}
    </span>
    {#each SHOWN as q (q)}
      <span class="value {q}"
        ><span class="narrow">{@html qLabel(q)}</span>
        <FileValue
          what={`${qLabel(q)} of ${row.name}`}
          value={valueFor(`${row.name}.${q}`)}
          isNext={q !== first}
        />
        {#if q === 'W' && fingers}<span class="count" data-fingers
            >{fingers.text}
            {#if fingers.warning}{@render fingerMark(
                row.name,
                `the fingers of ${row.name}`,
              )}{/if}</span
          >{/if}</span
      >
    {/each}
    {#if row.finger?.field}{@render below(row.finger.field.id)}{/if}
    {#if typeof row.length !== 'string'}{@render under(row.length)}{/if}
    {#each row.setBy as { field: view } (view.id)}{@render under(view, true)}{/each}
    {#if row.width?.factor}{@render under(row.width.factor, true)}{/if}
    {@render below(
      idOf([...row.path, 'W']),
      [row.width?.factor, ...row.setBy.map((s) => s.field)].some(
        (view) => view?.id === idOf([...row.path, 'W']),
      ),
    )}
    {@render below(id)}
    {@render misses(row.name)}
    {#if fingers?.warning}{@render fingerReason(row.name, [fingers.warning])}{/if}
    {#each SHOWN as q (q)}{@render reason(markOf(valueFor(`${row.name}.${q}`)))}{/each}
    {#if editing === id}
      <div class="below">
        <PartForm
          label={row.name}
          fields={transistorFields(row.entry)}
          {nodes}
          onSet={(key, text) => setTransistor(row, key, text)}
          onRemove={() => removePart(row.path)}
          onClose={close}
        />
      </div>
      {@render whenOpen(id)}
    {/if}
  </div>
{/snippet}

<!-- The message of a row or a field, on a line of its own under the row. Units that don't fit are a
     warning, because the value stays. So is a length that the table doesn't store. -->
{#snippet below(id: string, isSaid = false)}{#if !isSaid}{#if rows.messages.get(id)?.html}<div
        class="below"
      >
        {@render message(id)}
      </div>{/if}{#if rows.unitNotes.has(id)}<p class="below near" data-unit-note>
        {rows.unitNotes.get(id)}
      </p>{/if}{#if rows.heldNotes.has(id)}<p class="below hint" data-held-note>
        {rows.heldNotes.get(id)}
      </p>{/if}{@const note = rows.lengthNotes.get(id)}{#if note}<div class="below">
        <FileMessage message={note} isNote onMake={(change) => correct(id, change)} />
      </div>{/if}{/if}{/snippet}

{#snippet reason(mark: ErrorMarkOf)}{#if mark?.open}<div class="below">
      <ErrorReason {mark} />
    </div>{/if}{/snippet}

<!-- A transistor out of its region, without a load, or narrower than its table allows. One that passes says
     nothing, except that a switch is off. -->
{#snippet misses(part: string)}{#each values.offIn(part) as says (says)}<p
      class="below hint"
      data-switch-off
    >
      {says}
    </p>{/each}{#each values.missesOf(part) as miss (miss.what)}
    {@const [look, glyph, words] = MARKS[miss.status]}
    {#if miss.says}
      <p class="below miss" data-miss={miss.what}>
        <span class="neg">{miss.says}</span>{@html miss.whereHtml ? ` At ${miss.whereHtml}.` : ''}
      </p>
    {:else}
      <p class="below miss" data-miss={miss.what}>
        <span class="g {look}" role="img" aria-label={words}>{glyph}</span>
        {miss.what}
        {#if miss.valueHtml}{@html miss.valueHtml}{/if}
        <span class:neg={look === 'fail'} class:near={look === 'near'}>{@html miss.marginHtml}</span
        >{@html miss.whereHtml ? ` at ${miss.whereHtml}` : ''}{#if miss.error}, within its table
          error of {miss.error}{/if}
      </p>{/if}{/each}{/snippet}

<!-- What the designer has to know of a value that was found, under its row. -->
{#snippet foundHint(param: string, isUnderField = false)}{@const hintHtml =
    hintHtmlOf?.(param)}{#if hintHtml}<p
      class="below hint"
      class:underfield={isUnderField}
      data-found-hint
    >
      {@html hintHtml}
    </p>{/if}{/snippet}

<!-- What stands under the row of a field: between which values the tool looks for it, and its message. -->
{#snippet under(view: FieldView, isUnderField = false)}
  {@const { id, range, unit, param } = view}
  {#if range}<div class="below between" class:underfield={isUnderField} data-range>
      between {@render field(range.min, { hasUnit: false })} and
      {@render field(range.max, { hasUnit: false })}
      <span class="unit">{unit}</span>
    </div>{/if}
  {#if param !== undefined}{@render foundHint(param, isUnderField)}{/if}
  {@render below(id)}
  {#if range}{@render below(range.min.id)}{@render below(range.max.id)}{/if}
  {@render reason(values.foundFor(view)?.mark)}
{/snippet}

{#snippet outsideRow(row: OutsideRow)}
  {@const id = `outside.${idOf(row.path)}`}
  {@const rowId = idOf(row.path.slice(0, 2))}
  <div class="row orow" data-row={rowId} data-is-picked={isPicked(rowId) || undefined}>
    <span class="what">
      {#if row.canRename || row.part}
        {@render nameButton(
          id,
          `${escapeHtml(row.word)}${row.nameHtml ? ` ${row.nameHtml}` : ''}`,
          row.part ? `${row.part} in the netlist` : 'Type another word',
          row.part ?? nodeVoltageName(String(row.path[1])),
        )}
      {:else}<span class="name plain">{row.word}</span>{/if}
      {#if row.nodes && row.nodes.length > 1}<button
          type="button"
          class="link of-pair"
          title="Give each input a voltage of its own"
          onclick={() => untieInputs(row.nodes!)}>untie</button
        >{/if}
      {#if row.nodes && row.tieTo}<button
          type="button"
          class="link of-pair"
          title="Give both inputs the voltage of {row.tieTo}"
          onclick={() => tieInputs(row.nodes![0], row.tieTo!)}>tie</button
        >{/if}
      <span class="ends">{row.between}</span>
    </span>
    {@render field(row.field)}
    <span class="range">
      {#if row.rangePath}<span class="narrow">must work over</span>{/if}
      {#if row.range}
        {@const { min, max } = row.range}
        {@const hint = row.field.text}
        {@render field(min, { hint, hasUnit: false, onType: (text) => typeEnd(min.path, text) })} to
        {@render field(max, { hint, onType: (text) => typeEnd(max.path, text) })}
      {:else if row.rangePath}<button
          type="button"
          class="link"
          data-opens={idOf(row.rangePath)}
          onclick={() => open(row.rangePath!, [...row.rangePath!, 'min'])}>+ range</button
        >{/if}
    </span>
    {#if reach && row.param !== undefined}<Reach
        param={row.param}
        word={row.word}
        {reach}
        {unreached}
        lines={host.counted!.lines}
      />{/if}
    {@render under(row.field, true)}
    {#if row.range}{@render below(row.range.min.id)}{@render below(row.range.max.id)}{/if}
    {#if editing === id}
      <div class="below">
        <PartForm
          label={row.word}
          fields={[
            ...(row.canRename ? [{ key: 'word', label: 'what it is', value: row.word }] : []),
            ...(row.part ? [{ key: 'name', label: 'name', value: row.part }] : []),
            ...(row.part ? endFields(endsOf(row.path)) : []),
          ]}
          {nodes}
          onSet={(key, text) => setOutside(row, key, text)}
          onRemove={row.part ? () => removePart(row.path.slice(0, 2)) : undefined}
          onClose={close}
        />
      </div>
      {@render whenOpen(rowId)}
    {/if}
  </div>
{/snippet}

<div
  class="design"
  class:wide={isInVoltages}
  class:waiting={isWaiting}
  style:--longest-name={longestName}
  data-file-design
  bind:this={design}
>
  <div class="left">
    {#if before}<div class="before">{@render before()}</div>{/if}
    <section class="requirements" aria-label="Requirements">
      <h3><span>Requirements {@render tableError?.('requirements')}</span></h3>
      <Requirements
        counted={host.counted!}
        {rows}
        {field}
        {under}
        {below}
        {authorNotes}
        numberFor={values.numberFor}
        resultFor={values.resultFor}
        onChange={make}
        {onGo}
      />
    </section>
    <section class="equations" aria-label="Equations">
      <h3><span>Equations {@render tableError?.('equations')}</span></h3>
      <Equations
        counted={host.counted!}
        {rows}
        {below}
        {authorNotes}
        {valueFor}
        numberFor={values.numberFor}
        listOf={values.listOf}
        onChange={make}
      />
      {#if rows.values.length}
        <h4>Other values</h4>
        {#each rows.values as view (view.id)}
          {@const path = view.path.slice(0, 2)}
          {@const id = idOf(path)}
          {@const name = String(sheetFile.at(file, [...path, 'name']))}
          <div class="row vrow" data-row={id}>
            {@render nameButton(
              id,
              view.labelHtml,
              notesText(rows.authorNotes.get(id)) ?? `${name} in the file`,
              name,
            )}
            {@render field(view)}
            {@render under(view)}
            {#if editing === id}
              <p class="below author"><code>{name}</code></p>
              {@render whenOpen(id)}
            {/if}
          </div>
        {/each}
      {/if}
    </section>
    {#if after}<div class="after">{@render after()}</div>{/if}
    <div class="simplified">
      <SimplifiedCircuit
        counted={host.counted}
        rows={rows.simplified}
        {values}
        {...simplified}
        {field}
        {below}
        onChange={make}
        onFocusField={(id) => void focusField(id)}
      />
    </div>
  </div>

  <div class="right" class:canvas={isOnCanvas} class:voltages={isInVoltages} data-parts>
    <div class="tools">
      <div class="seg" role="group" aria-label="Show">
        {#each VIEWS.filter(([view]) => view !== 'canvas' || !isNarrow.current) as [view, label] (view)}<button
            type="button"
            aria-pressed={isShown(view)}
            onclick={() => showView(view)}>{label}</button
          >{/each}
      </div>
      <UndoButton {host} />
      {@render tools?.()}
    </div>
    {#if isOnCanvas}
      {#if rows.finger}<div class="overdrawing">
          {@render sheetFinger(rows.finger)}{@render underSheetFinger(rows.finger)}
        </div>{/if}
      <OtherFingers {file} {stated} {deviceOf} />
      <div class="drawing">
        <Canvas
          bind:show={host.canvas.show}
          openRow={host.canvas.row}
          drawings={host.canvas.drawings}
          counted={host.counted}
          {rows}
          {values}
          onOpen={openRow}
        />
      </div>
    {/if}
    {#if isInVoltages}
      <section aria-label="Voltages" data-voltages>
        <Voltages
          counted={host.counted}
          {rows}
          {values}
          drawings={host.canvas.drawings}
          {effects}
          picked={host.canvas.transistor}
          onPick={pickTransistor}
          {field}
          {under}
        />
      </section>
    {/if}
    <section aria-label="Transistors" class:fingered={rows.finger}>
      <h3>
        <span>Transistors {@render tableError?.('transistors')}</span>
        {#if rows.finger && !isOnCanvas}{@render sheetFinger(rows.finger)}{/if}
        <span class="links">
          {#if canTakeWidths}<button
              type="button"
              class="link"
              title="Give each transistor that no other one sizes its width in the netlist"
              onclick={() => {
                make(sheetFile.takeWidths(pair, widths));
                void focusOpener('widths');
              }}
              data-take-widths>take W from the netlist</button
            >{/if}
          <button
            type="button"
            class="link"
            data-opens="transistors"
            onclick={() => (editing = 'transistors')}>+ transistor</button
          >
        </span>
      </h3>
      {#if rows.finger && !isOnCanvas}{@render underSheetFinger(rows.finger)}{/if}
      {#if !isOnCanvas}<OtherFingers {file} {stated} {deviceOf} />{/if}
      {#if rows.groups.length}
        <div class="row trow head" aria-hidden="true">
          <span></span><span>L m</span>{#if rows.finger}<span>finger m</span>{/if}<span>set by</span
          >
          {#each SHOWN as q (q)}<span class="value">{@html qLabel(q)}</span>{/each}
        </div>
      {/if}
      {#each rows.groups as group (group.rows[0].index)}
        {@const apart = values.fingersApart(group)}
        <div class="group">
          {#if group.kind}
            <p class="kind">
              {group.kind}
              {#if apart.length}{@render fingerMark(
                  markOfGroup(group),
                  `the finger widths of this ${group.kind}`,
                )}{/if}
              <button
                type="button"
                class="link"
                title="Give each transistor a length and a size of its own"
                onclick={() => untie(followers(group))}>untie</button
              >
            </p>
            {@render fingerReason(markOfGroup(group), apart)}
          {/if}
          {#each group.rows as row (row.index)}{@render transistor(row)}{/each}
        </div>
      {/each}
      {#if editing === 'transistors'}
        <PartForm
          label="New transistor"
          fields={transistorFields({ name: freeName('M'), type: 'n', s: GROUND, b: GROUND })}
          {nodes}
          onAdd={addTransistor}
          onClose={close}
        />
      {/if}
    </section>

    {#if rows.outside.length}
      <section aria-label="Outside the circuit">
        <h3>Outside the circuit</h3>
        <div class="row orow head" aria-hidden="true">
          <span></span><span>design point</span><span>must work over</span>{#if reach}<span
              class="reach">works over, with these sizes</span
            >{/if}
        </div>
        {#each rows.outside as row (idOf(row.path))}{@render outsideRow(row)}{/each}
      </section>
    {/if}

    <div class="pair">
      <section aria-label="Nodes">
        <h3><span>Nodes {@render tableError?.('nodes')}</span></h3>
        {#each rows.nodes as row (row.name)}
          {@const id = nodeRowId(row.name)}
          {@const voltage = nodeVoltageName(nodeName(row.name))}
          {@const value = valueFor(nodeVoltageName(row.name))}
          {@const giver = value && 'html' in value ? values.restsOn(row.name) : undefined}
          {@const from = giver && nodeVoltageName(nodeName(giver))}
          <div class="row nrow" data-row={id} data-is-picked={isPicked(id) || undefined}>
            {@render nameButton(id, escapeHtml(row.name), 'Rename', nodeVoltageName(row.name))}
            {#if row.field}{@render field(row.field)}
            {:else if row.outside}
              {@const { number } = row.outside.field}
              <span class="value"
                ><FileValue
                  what={voltage}
                  value={number === undefined ? value : { html: escapeHtml(number) }}
                /></span
              >
            {:else}
              <span class="value"
                ><FileValue
                  what={voltage}
                  {value}
                  onOpen={row.path && (() => open(row.path!))}
                /></span
              >
            {/if}
            <span
              class="gives"
              title={from && `No current flows into ${voltage}, so ${voltage} = ${from}.`}
              >{row.outside?.word ?? (from ? `${from}, no current` : '')}</span
            >
            {#if row.field}{@render under(row.field)}{/if}
            {@render foundHint(nodeVoltageName(row.name))}
            {#if editing === id}
              <div class="below">
                <PartForm
                  label={row.name}
                  fields={[{ key: 'name', label: 'name', value: row.name }]}
                  nodes={[]}
                  onSet={renameNode(row.name)}
                  onClose={close}
                />
              </div>
              {@render whenOpen(id)}
            {/if}
          </div>
        {/each}
      </section>
      <section aria-label="Components">
        <h3>
          Components
          <button
            type="button"
            class="link"
            data-opens="elements"
            onclick={() => (editing = 'elements')}>+ component</button
          >
        </h3>
        {#each rows.components as row (idOf(row.path))}
          {@const id = idOf(row.path)}
          <div class="row crow" data-row={id} data-is-picked={isPicked(id) || undefined}>
            {@render nameButton(id, escapeHtml(row.name), 'Rename, connect or remove', row.name)}
            {#if row.field}{@render field(row.field)}{:else}<span class="gives">not supported</span
              >{/if}
            <span class="gives">{row.between}</span>
            {#if row.field}{@render under(row.field)}{/if}
            {@render below(id)}
            {#if editing === id}
              <div class="below">
                <PartForm
                  label={row.name}
                  fields={[
                    { key: 'name', label: 'name', value: row.name },
                    ...(row.field ? endFields(endsOf(row.path)) : []),
                  ]}
                  {nodes}
                  onSet={(key, text) => setElement(row.path, row.name, key, text)}
                  onRemove={() => removePart(row.path)}
                  onClose={close}
                />
              </div>
              {@render whenOpen(id)}
            {/if}
          </div>
        {/each}
        {#if editing === 'elements'}
          <PartForm
            label="New component"
            fields={[
              { key: 'name', label: 'name', value: freeName('R') },
              { key: 'kind', label: 'kind', value: 'R', options: ELEMENT_WORDS },
              ...endFields(['', GROUND]),
              {
                key: 'place',
                label: 'it is',
                value: 'inside',
                options: [
                  ['inside', 'in the circuit'],
                  ['outside', 'outside the circuit'],
                ],
              },
            ]}
            {nodes}
            onAdd={addComponent}
            onClose={close}
          />
        {/if}
      </section>
    </div>

    {#if rows.blocks.length}
      <section aria-label="Blocks">
        <h3>Blocks</h3>
        {#each rows.blocks as row (idOf(row.path))}
          {@const id = idOf(row.path)}
          <div class="row brow" data-row={id} data-is-picked={isPicked(id) || undefined}>
            <span class="what"
              >{@render nameButton(
                id,
                escapeHtml(row.name),
                'Give its transistors their tables',
                `${row.name}.`,
              )}
              <span class="ends">{[row.sheet, row.ports].filter(Boolean).join(', ')}</span></span
            >
            <span class="params">
              {#each row.fields as view (view.id)}
                <span class="param"
                  >{@html passedHtml(String(view.path[3]))}
                  {@render field(view, { hasUnit: hasUnit(view) })}</span
                >
                {@render under(view)}
              {/each}
            </span>
            {@render below(id)}
            {@render misses(row.name)}
            {#if editing === id}
              <div class="below">
                <PartForm
                  label={row.name}
                  fields={blockFields(row)}
                  nodes={[]}
                  onSet={(way, text) =>
                    make(sheetFile.setTable(pair, [`${row.name}.${way}`], text))}
                  onClose={close}
                />
              </div>
              {@render whenOpen(id)}
            {/if}
          </div>
        {/each}
      </section>
    {/if}
  </div>
</div>

<style>
  .design {
    display: grid;
    gap: var(--s-4) var(--s-5);
    align-items: start;
    padding-top: var(--s-2);
  }
  .left,
  .right {
    display: contents;
  }
  .before {
    margin-bottom: var(--s-3);
  }
  section {
    container-type: inline-size;
    min-width: 0;
    margin-bottom: var(--s-4);
  }
  /* In one column the order is the corners, the requirements, the circuit, and then the equations with
     what stands below them. */
  .equations {
    order: 1;
  }
  .after {
    order: 2;
    margin-bottom: var(--s-4);
  }
  .simplified {
    order: 3;
    min-width: 0;
  }
  @container (min-width: 64rem) {
    .design {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
    }
    /* The picture of the branches needs more room than the rows. */
    .design.wide {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.85fr);
    }
    .left,
    .right {
      display: block;
      min-width: 0;
    }
  }

  .waiting {
    --ok: var(--muted);
    --near: var(--muted);
    --fail: var(--muted);
    --fail-tint: var(--tint);
  }
  .waiting :global(:is(.number, .text .value)) {
    color: var(--muted);
  }
  .waiting :global(.requirement .g) {
    visibility: hidden;
  }

  h3 {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--s-3);
    justify-content: space-between;
    align-items: baseline;
    min-height: 1.25rem;
    margin: 0;
    padding-bottom: var(--s-1);
    font: var(--t-head);
    font-size: calc(0.8125rem * var(--text-scale));
    border-bottom: 1px solid var(--muted);
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0 var(--s-3);
  }
  .tools {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--s-2);
    margin-bottom: var(--s-3);
  }
  .tools > :global([data-file-undo]) {
    margin-left: auto;
  }
  .drawing {
    min-width: 0;
    margin-bottom: var(--s-3);
  }
  /* Under the canvas stands only the row of the part that was clicked. A transistor comes with those that
     it shares its sizes with. */
  .canvas h3,
  .canvas section:not(:has([data-is-picked])),
  .canvas .group:not(:has([data-is-picked])),
  .canvas .row[data-row]:not(.trow, [data-is-picked]) {
    display: none;
  }
  .voltages > :is(section:not([data-voltages]), .pair) {
    display: none;
  }
  .canvas [data-is-picked] {
    background: var(--accent-tint);
  }
  .link {
    padding: 0;
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
  /* The lines under two headings side by side stay at one height, with or without a link in them. */
  h3 .link {
    line-height: 1rem;
  }
  /* A name reads as text until it is pointed at, also where a click on it opens something. */
  .name {
    padding: 0;
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
    font-weight: 650;
    text-align: left;
    color: inherit;
    background: none;
    border: 0;
  }
  button.name {
    cursor: pointer;
  }
  button.name:hover {
    color: var(--accent);
  }
  :is(.orow, .vrow) .name {
    font-weight: 400;
  }
  h4 {
    margin: var(--s-3) 0 0;
    font: var(--t-head);
    color: var(--muted);
  }

  /* ---------- The rows */
  .row {
    display: grid;
    align-items: center;
    column-gap: var(--s-2);
    min-height: 1.75rem;
    padding: var(--s-0) 0;
  }
  .row + .row,
  .group + .group,
  .head + * {
    border-top: 1px solid var(--rule);
  }
  .group .row + .row {
    border-top: 0;
  }
  .group {
    padding: var(--s-1) 0;
  }
  .head {
    min-height: 0;
    font: var(--t-note);
    color: var(--muted);
  }
  .kind {
    display: flex;
    gap: var(--s-2);
    margin: 0;
    font: var(--t-note);
    color: var(--muted);
  }
  .kind .link {
    font: inherit;
  }
  .who {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-width: 0;
  }
  .who .name {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .formof {
    flex: none;
    min-width: 1.5rem;
    height: 1.5rem;
    padding: 0;
    font: inherit;
    color: var(--muted);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .formof:hover,
  .formof[aria-expanded='true'] {
    color: var(--accent);
  }
  .of-pair {
    margin-left: var(--s-1);
    font: var(--t-note);
  }
  .trow {
    /* As wide as the longest name and the button beside it, so that a name stays on one line. */
    --name-width: clamp(4.25rem, var(--longest-name) * 1ch + 2rem, 6.5rem);
    grid-template-columns: var(--name-width) 5.5rem minmax(11rem, 1fr) repeat(4, 4.5rem);
  }
  .fingered .trow {
    --field-width: 4.25rem;
    /* W has the number of fingers under it, so its column is wider than the other ones. */
    grid-template-columns:
      var(--name-width) 4.5rem 3.25rem minmax(8.5rem, 1fr)
      5.5rem repeat(3, 4.25rem);
  }
  .finger {
    --field-width: 3.25rem;
  }
  /* The number of fingers explains the width over it. A long one reaches to the left of it. */
  .count {
    display: flex;
    justify-content: flex-end;
    column-gap: 0.25em;
    font: var(--t-note);
    white-space: nowrap;
    color: var(--muted);
  }
  .sheetfinger {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
    --field-width: 4.25rem;
  }
  .overdrawing {
    margin-bottom: var(--s-2);
  }
  .orow {
    --field-width: 3.75rem;
    grid-template-columns: minmax(6.5rem, 1fr) 5.5rem 11.5rem minmax(13rem, 1.75fr);
  }
  .vrow {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .nrow {
    grid-template-columns: minmax(3rem, 1fr) minmax(4.5rem, auto) minmax(4rem, 1fr);
  }
  .crow {
    grid-template-columns: minmax(3rem, 1fr) minmax(7rem, auto) minmax(5rem, 1.5fr);
  }
  .brow {
    grid-template-columns: minmax(6rem, 1fr) 2fr;
  }
  .below {
    flex-basis: 100%;
    grid-column: 1 / -1;
  }
  .trow .below {
    grid-column: 2 / -1;
  }
  .near {
    margin: 0 0 var(--s-1);
    color: var(--near);
  }
  .miss {
    margin: 0 0 var(--s-1);
  }
  .miss .neg {
    color: var(--fail);
  }
  .hint {
    margin: 0 0 var(--s-1);
    color: var(--muted);
  }
  .author {
    margin: var(--s-1) 0 0;
    font: var(--t-note);
    white-space: pre-line;
    color: var(--muted);
  }
  .orow .underfield {
    grid-column: 2 / -1;
  }
  .head .reach {
    text-align: center;
  }
  .trow .underfield {
    grid-column: 3 / -1;
  }
  .fingered .trow .underfield {
    grid-column: 4 / -1;
  }
  /* A wrap never parts a name from its field. */
  .param {
    margin-right: var(--s-3);
    white-space: nowrap;
  }
  .param .note {
    white-space: normal;
  }
  .fieldcell {
    display: inline-flex;
    flex-direction: column;
    align-items: flex-start;
  }
  .note {
    font: var(--t-note);
    color: var(--muted);
  }
  .note .link {
    font: inherit;
  }
  .between {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1);
    padding-bottom: var(--s-1);
    color: var(--muted);
  }
  .value {
    text-align: right;
  }
  .setby {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-3);
  }
  .by,
  .fieldbox {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
  }
  /* A line can break after a slash, as in nV/√Hz. */
  .unit {
    white-space: nowrap;
  }
  .by {
    gap: var(--s-2);
  }
  .tie,
  .ends,
  .unit,
  .gives {
    color: var(--muted);
  }
  .open {
    padding: 0;
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    cursor: pointer;
  }
  .open:hover {
    color: var(--accent);
  }
  .ends {
    display: block;
    font: var(--t-note);
  }
  .narrow {
    display: none;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    column-gap: var(--s-5);
    align-items: start;
  }

  /* A narrow row stacks what stands beside it in a wide one, and each number has its label. */
  @container (width < 36rem) {
    .head {
      display: none;
    }
    .narrow {
      display: inline;
      color: var(--muted);
    }
    .trow {
      --field-width: 4.25rem;
      grid-template-columns: var(--name-width) minmax(0, 1fr) minmax(0, 1.4fr);
    }
    .fingered .trow {
      --field-width: 4.25rem;
      grid-template-columns: var(--name-width) minmax(0, 1.4fr) minmax(0, 1fr);
    }
    /* The finger width stands beside L, and what sets the transistor has a line of its own. */
    .fingered .setby {
      grid-column: 2 / -1;
    }
    .count {
      display: inline;
    }
    h3 .sheetfinger {
      flex-basis: 100%;
      order: 1;
    }
    .trow .underfield,
    .fingered .trow .underfield {
      grid-column: 2 / -1;
    }
    /* The numbers come after everything that belongs to a field. */
    .trow .value,
    .trow .terrwhy,
    .trow .below:has(> :global(.terrwhy)) {
      order: 1;
    }
    .trow .value {
      grid-column: auto;
      text-align: left;
    }
    .trow .W {
      grid-column: 2;
    }
    .trow .vgs,
    .trow .vds {
      display: none;
    }
    .orow {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .orow .range,
    .orow > :global([data-works-over]),
    .orow .underfield {
      grid-column: 1 / -1;
    }
  }
</style>
