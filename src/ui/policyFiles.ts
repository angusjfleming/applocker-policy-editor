import { decodePolicy } from '../policy/files';
import { PolicyDocument } from '../policy/policy';

/** The parts of the File System Access API used here. Edge and Chrome have it; other browsers may not. */
interface FileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}

interface PickerWindow {
  showOpenFilePicker?(options: object): Promise<FileHandle[]>;
  showSaveFilePicker?(options: object): Promise<FileHandle>;
}

export interface OpenedPolicy {
  policy: PolicyDocument;
  name: string;
}

const pickers = window as PickerWindow;
const types = [{ description: 'AppLocker policy', accept: { 'text/xml': ['.xml'] } }];

/** Returns null if the person cancels. */
export async function pickPolicy(): Promise<OpenedPolicy | null> {
  if (pickers.showOpenFilePicker) {
    const handles = await unlessCancelled(pickers.showOpenFilePicker({ types }));
    const handle = handles?.[0];
    return handle ? readPolicy(await handle.getFile()) : null;
  }

  const file = await new Promise<File | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xml';
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
  return file ? readPolicy(file) : null;
}

export async function readPolicy(file: File): Promise<OpenedPolicy> {
  const xml = decodePolicy(new Uint8Array(await file.arrayBuffer()));
  return { policy: PolicyDocument.parse(xml), name: file.name };
}

/** A name for the edited copy of an opened policy, so that the original is left alone. */
export function nameForCopy(original: string): string {
  const base = original.replace(/\.[^.]*$/, '');
  const earlier = /^(.*-edited)(?:-(\d+))?$/.exec(base);
  return earlier ? `${earlier[1]}-${Number(earlier[2] ?? 1) + 1}.xml` : `${base}-edited.xml`;
}

export interface SavedPolicy {
  name: string;
  /** Present when the browser can save to the same file again. */
  handle: FileHandle | null;
}

/** Saves to the file saved earlier, asks where to save, or downloads a copy. Returns null if the person cancels. */
export async function savePolicy(xml: string, name: string, handle: FileHandle | null): Promise<SavedPolicy | null> {
  let target = handle;
  if (!target && pickers.showSaveFilePicker) {
    target = await unlessCancelled(pickers.showSaveFilePicker({ types, suggestedName: name }));
    if (!target) {
      return null;
    }
  }

  if (target) {
    // The browser writes to a copy and swaps it in on close, so a failure never damages the file.
    const stream = await target.createWritable();
    await stream.write(xml);
    await stream.close();
    return { name: target.name, handle: target };
  }

  const url = URL.createObjectURL(new Blob([xml], { type: 'text/xml' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { name, handle: null };
}

async function unlessCancelled<T>(picked: Promise<T>): Promise<T | null> {
  try {
    return await picked;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return null;
    }
    throw error;
  }
}
