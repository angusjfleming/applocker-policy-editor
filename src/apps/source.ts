/** Bytes that can be read a piece at a time, so a large installer never has to fit in memory. */
export interface Source {
  name: string;
  size: number;
  /** Returns fewer bytes than asked for only at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** A problem with a file that can be explained to the person who chose it. */
export class AppFileError extends Error {}

export function fileSource(file: File): Source {
  return {
    name: file.name,
    size: file.size,
    read: async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
  };
}

const CHUNK = 4 * 1024 * 1024;

/** Passes part of a file to `use` in pieces. */
export async function readRange(source: Source, start: number, end: number, use: (bytes: Uint8Array) => void) {
  for (let offset = start; offset < end; offset += CHUNK) {
    use(await source.read(offset, Math.min(CHUNK, end - offset)));
  }
}

/** Reads exactly `length` bytes, for structures that make no sense when cut short. */
export async function readView(source: Source, offset: number, length: number): Promise<DataView> {
  const bytes = await source.read(offset, length);
  if (bytes.length < length) {
    throw new AppFileError('This file is damaged or incomplete.');
  }
  return viewOf(bytes);
}

export function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Upper case without changing the length, as Windows does it. JavaScript would turn "ß" into "SS". */
export function upperCase(text: string): string {
  return Array.from(text, (c) => {
    const upper = c.toUpperCase();
    return upper.length === c.length ? upper : c;
  }).join('');
}
