// The folders and files of the designer that the app reads tables from. Where the browser lets a page keep a
// handle to them, the app finds them again at the next start (canRemember). Every other browser gives a file
// only while the page is open, after the designer chose or dropped it.
//
// No Svelte and no state: tableplaces.svelte.ts holds what the bench knows of them.

/** A folder that the designer chose, or a file that was chosen alone. */
export interface Place {
  readonly id: string;
  readonly name: string;
  readonly isFolder: boolean;
  /** Finds it again at the next start. A browser that can't keep one has none. */
  readonly handle?: Handle;
  /** The CSV files that differ from their table files, where the designer closed the line about them. */
  readonly closedCsvs?: string;
}
export type Handle = FileSystemDirectoryHandle | FileSystemFileHandle;

/** A file that the designer gave the app. */
export interface FoundFile {
  readonly file: File;
  /** Where it is in its folder, or its name. */
  readonly path: string;
  readonly place: Place;
}

/** What Chrome and Edge add to a page. The library of types has none of it. */
interface PickerWindow {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: Access;
  }) => Promise<FileSystemDirectoryHandle>;
  showOpenFilePicker?: (options?: {
    id?: string;
    multiple?: boolean;
  }) => Promise<FileSystemFileHandle[]>;
}
interface WithPermission {
  queryPermission?: (of: { mode: Access }) => Promise<PermissionState>;
  requestPermission?: (of: { mode: Access }) => Promise<PermissionState>;
}
type Access = 'read' | 'readwrite';
interface WithHandle {
  getAsFileSystemHandle?: () => Promise<Handle | null>;
}

const pickers = (): PickerWindow => window as unknown as PickerWindow;

/** Whether the app can ask for a folder and find it again at the next start. A company can forbid it, and then
 *  the browser has no such function. */
export const canRemember = (): boolean => !!pickers().showDirectoryPicker;

let made = 0;
const newPlace = (name: string, isFolder: boolean, handle?: Handle): Place => ({
  id: `${Date.now().toString(36)}.${made++}`,
  name,
  isFolder,
  ...(handle ? { handle } : {}),
});

const placeWith = (handle: Handle): Place =>
  newPlace(handle.name, handle.kind === 'directory', handle);

/** Whether a file in a folder is one that the app reads. */
const isTable = (name: string): boolean => /\.(gmid|csv)$/i.test(name) && !name.startsWith('.');

/** The table files and the CSV files in a place whose handle the app has. Throws where the place is gone or the
 *  browser does not let the app read it. */
export async function filesAt(place: Place): Promise<FoundFile[]> {
  const { handle } = place;
  if (!handle) return [];
  const found: Promise<FoundFile>[] = [];
  const take = (h: FileSystemFileHandle, path: string): number =>
    found.push(h.getFile().then((file) => ({ file, path, place })));
  const walk = async (folder: FileSystemDirectoryHandle, at: string): Promise<void> => {
    for await (const h of folder.values() as AsyncIterable<Handle>)
      if (h.kind === 'directory') await walk(h, `${at}${h.name}/`);
      else if (isTable(h.name)) take(h, at + h.name);
  };
  if (handle.kind === 'directory') await walk(handle, '');
  else take(handle, handle.name);
  return inOrder(await Promise.all(found));
}

/** In the order of their paths, as a file manager lists them. */
const inOrder = (files: FoundFile[]): FoundFile[] =>
  files.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));

/** The files in a folder that was dropped, in a browser that gives no handle to it. */
async function filesUnder(root: FileSystemEntry): Promise<FoundFile[]> {
  const place = newPlace(root.name, true);
  const found: FoundFile[] = [];
  const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (entry.isFile) {
      if (!isTable(entry.name)) return;
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject),
      );
      found.push({ file, path, place });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // The browser gives at most 100 entries at a time, and none at the end.
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      if (!some.length) return;
      for (const e of some) await walk(e, path ? `${path}/${e.name}` : e.name);
    }
  };
  await walk(root, '');
  return inOrder(found);
}

/** The files that were chosen in a browser that gives no handle to them. */
export const chosenFiles = (files: Iterable<File>): FoundFile[] =>
  [...files].map((file) => ({ file, path: file.name, place: newPlace(file.name, false) }));

/** What was dropped on the page: folders and files. Call it in the event, because the browser forgets the items
 *  after it. */
export async function droppedFiles(data: DataTransfer): Promise<FoundFile[]> {
  const items = [...data.items].filter((i) => i.kind === 'file');
  const found = items.map(async (item): Promise<FoundFile[]> => {
    const [file, entry] = [item.getAsFile(), item.webkitGetAsEntry?.()];
    const handle = canRemember()
      ? await (item as WithHandle).getAsFileSystemHandle?.().catch(() => null)
      : null;
    if (handle) return filesAt(placeWith(handle));
    if (entry?.isDirectory) return filesUnder(entry);
    return file ? chosenFiles([file]) : [];
  });
  return (await Promise.all(found)).flat();
}

/** Nothing where the designer closes the window of the browser. */
const unlessClosed = <T>(chosen: Promise<T>): Promise<T | undefined> =>
  chosen.catch((e: unknown) => {
    if (e instanceof DOMException && e.name === 'AbortError') return undefined;
    throw e;
  });

/** Asks for a folder and gives its files, in a browser that `canRemember` one. */
export async function chooseFolder(): Promise<FoundFile[]> {
  const handle = await unlessClosed(pickers().showDirectoryPicker!({ id: 'tables' }));
  return handle ? filesAt(placeWith(handle)) : [];
}

/** Asks for files, in a browser that `canRemember` them. */
export async function chooseFiles(): Promise<FoundFile[]> {
  const handles = await unlessClosed(
    pickers().showOpenFilePicker!({ id: 'tables', multiple: true }),
  );
  const found = (handles ?? []).map(async (handle) => ({
    file: await handle.getFile(),
    path: handle.name,
    place: placeWith(handle),
  }));
  return Promise.all(found);
}

/** Asks for a folder to write into, in a browser that `canRemember` one. */
export async function chooseTarget(): Promise<Place | undefined> {
  const handle = await unlessClosed(
    pickers().showDirectoryPicker!({ id: 'tables', mode: 'readwrite' }),
  );
  return handle && placeWith(handle);
}

/** Has the browser ask the designer if the app may write into a folder. Call it in the event of a click. */
export const askToWrite = async ({ handle }: Place): Promise<boolean> =>
  (await (handle as WithPermission).requestPermission!({ mode: 'readwrite' })) === 'granted';

/** The folder and the name of a file at a path. */
async function spotAt(folder: Place, path: string): Promise<[FileSystemDirectoryHandle, string]> {
  const names = path.split('/');
  const name = names.pop()!;
  let at = folder.handle as FileSystemDirectoryHandle;
  for (const n of names) at = await at.getDirectoryHandle(n);
  return [at, name];
}

/** The file at a path of a folder. Undefined where there is none. */
export async function fileIn(folder: Place, path: string): Promise<FoundFile | undefined> {
  const [at, name] = await spotAt(folder, path);
  try {
    return { file: await (await at.getFileHandle(name)).getFile(), path, place: folder };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') return undefined;
    throw e;
  }
}

/** Writes a file at a path of a folder. A file that is there keeps its content until the new one is complete. */
export async function writeFile(folder: Place, path: string, content: Blob): Promise<FoundFile> {
  const [at, name] = await spotAt(folder, path);
  const handle = await at.getFileHandle(name, { create: true });
  const out = await handle.createWritable();
  await content.stream().pipeTo(out);
  return { file: await handle.getFile(), path, place: folder };
}

/** Whether the app may read a place now, without a question of the browser. */
export const mayRead = async ({ handle }: Place): Promise<boolean> =>
  !!handle && (await (handle as WithPermission).queryPermission!({ mode: 'read' })) === 'granted';

/** Has the browser ask the designer if the app may read these places. Call it in the event of a click. Gives
 *  whether the app may read all of them. */
export async function askToRead(places: readonly Place[]): Promise<boolean> {
  const answers = await Promise.all(
    places.map(({ handle }) =>
      (handle as WithPermission).requestPermission!({ mode: 'read' }).catch(() => 'denied'),
    ),
  );
  return answers.every((a) => a === 'granted');
}

/** Whether two places are the same folder or file. A browser without handles doesn't say. */
export const isSamePlace = async (a: Place, b: Place): Promise<boolean> =>
  !!a.handle && !!b.handle && a.handle.isSameEntry(b.handle);
