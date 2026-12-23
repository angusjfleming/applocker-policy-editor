import { type AppFile, readAppFile, typeForName } from './appFile';
import { AppFileError } from './source';

export interface FoundFile {
  id: number;
  /** The file's name, with its folder when a whole folder was chosen. */
  path: string;
  file: File;
}

/** The outcome of reading one file: what it is, or why it can't have a rule. */
export type ReadResult = { app: AppFile } | { problem: string };

let nextId = 1;

/** Puts app2 before app10, as File Explorer does. */
const byName = new Intl.Collator(undefined, { numeric: true });

/** Sorted by name, with the files AppLocker checks first, so they aren't lost among documents and pictures. */
export function listFiles(files: Iterable<File>): FoundFile[] {
  return Array.from(files, (file) => ({ id: nextId++, path: file.webkitRelativePath || file.name, file })).sort(
    (a, b) =>
      Number(typeForName(a.path) === null) - Number(typeForName(b.path) === null) || byName.compare(a.path, b.path),
  );
}

/** Finds every dropped file, including those inside dropped folders. */
export async function droppedFiles(data: DataTransfer): Promise<File[]> {
  // The browser empties the list once this function waits for anything, so take the entries first.
  const entries = Array.from(data.items, (item) => item.webkitGetAsEntry()).filter((entry) => entry !== null);
  if (entries.length === 0) {
    return Array.from(data.files);
  }
  return (await Promise.all(entries.map(filesIn))).flat();
}

async function filesIn(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    return [await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))];
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const found: File[] = [];
  // Each call returns only some of a folder's contents.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) {
      return found;
    }
    for (const child of batch) {
      found.push(...(await filesIn(child)));
    }
  }
}

const AT_ONCE = 4;

/** Reads files a few at a time. One that can't be read is reported, and the rest carry on. */
export async function readFiles(
  files: FoundFile[],
  signal: AbortSignal,
  onResult: (id: number, result: ReadResult) => void,
): Promise<void> {
  const waiting = files.values();
  const work = async () => {
    for (const { id, file } of waiting) {
      if (signal.aborted) return;
      const result = await readAppFile(file).then(
        (app): ReadResult => ({ app }),
        (error: unknown): ReadResult => ({ problem: explain(error) }),
      );
      if (signal.aborted) return;
      onResult(id, result);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
}

function explain(error: unknown): string {
  if (error instanceof AppFileError) {
    return error.message;
  }
  // Reading outside the file means that a size or position inside it is wrong.
  return error instanceof RangeError
    ? 'This file is damaged or incomplete.'
    : "The browser couldn't read this file. It may be open in another app, moved or protected.";
}
