<script lang="ts">
  // A requirement or an equation of a sheet file as the text that the designer types. The file keeps a
  // line with a mistake, and only what reads that line waits for it. A line that the file can't have,
  // such as a second equation for one name, stays in the field with the reason.
  import { sheetFile } from '@gmid/mostab-core';
  import ExpressionField, { type TypedName } from './ExpressionField.svelte';
  import { mistakeWords, refusedWords, type MistakeWords } from './typingwords';

  let {
    file,
    reader,
    kind,
    text = '',
    row,
    id,
    names,
    label,
    example,
    grabFocus = false,
    onChange,
    onAccepted,
    onLeave,
  }: {
    file: sheetFile.FileSheet;
    reader: sheetFile.LineReader;
    kind: sheetFile.LineKind;
    text?: string;
    /** The entry of the file that the line states. Absent for a line that is new. */
    row?: sheetFile.EntryPath;
    /** The id of the line, for a link to it. */
    id?: string;
    names: readonly TypedName[];
    label: string;
    /** What stands in the empty line in grey. */
    example?: string;
    grabFocus?: boolean;
    /** Makes a change, or gives the reason why it is refused. */
    onChange: (change: sheetFile.Change) => string | undefined;
    /** The Enter key took a line, or removed one (`undefined`). */
    onAccepted?: (line: string | undefined) => void;
    onLeave?: () => void;
  } = $props();

  let typed: string | undefined;

  const changeTo = (line: string): sheetFile.Change =>
    kind === 'equation'
      ? sheetFile.typeEquation(file, line, row)
      : sheetFile.typeRequirement(file, line, row);

  /** Why the file can't have a line, with what it can have in its place. */
  function refusal(change: sheetFile.Change): MistakeWords | undefined {
    if (!('refused' in change)) return undefined;
    const fixes = change.fixes ?? [];
    return refusedWords(
      change.refused,
      fixes.map((fix) => ({
        say: `use ${fix.use}`,
        line: fix.line,
        take: () => {
          typed = fix.line;
          onChange(fix);
        },
      })),
    );
  }

  function check(line: string): MistakeWords | undefined {
    const mistake = reader.mistakeIn(line, kind);
    return refusal(changeTo(line)) ?? (mistake && mistakeWords(mistake, true));
  }

  function accept(line: string): MistakeWords | undefined {
    const change = changeTo(line);
    typed = line;
    onChange(change);
    return refusal(change);
  }

  function remove(): void {
    if (row) onChange(sheetFile.remove(file, row));
    onLeave?.();
    onAccepted?.(undefined);
  }

  function leave(byEnter: boolean): void {
    onLeave?.();
    if (byEnter) onAccepted?.(typed ?? text);
    typed = undefined;
  }

  /** The end of the name that an equation defines. */
  const nameEnd = (line: string): number => line.split('=')[0].trimEnd().length;
</script>

<ExpressionField
  value={text}
  {names}
  {check}
  {label}
  {grabFocus}
  line={{ id, example, nameEnd: kind === 'equation' ? nameEnd : undefined }}
  onAccept={accept}
  onEmpty={remove}
  onLeave={leave}
/>
