import { FileDigest } from './digest';
import { readSignature, type Signature } from './signature';
import { AppFileError, readRange, readView, type Source, viewOf } from './source';

export interface ProgramFile {
  sha256: string;
  signature: Signature | null;
  /** False if the file was changed after it was signed. */
  matchesSignature: boolean;
  version: VersionInfo;
}

export interface VersionInfo {
  product: string | null;
  originalName: string | null;
  fileVersion: string | null;
}

interface Section {
  address: number;
  size: number;
  offset: number;
}

/**
 * Reads a program or DLL. The hash leaves out the parts that signing changes:
 * https://learn.microsoft.com/en-us/windows/win32/debug/pe-format#process-for-generating-the-authenticode-pe-image-hash
 */
export async function readProgram(source: Source): Promise<ProgramFile> {
  const notProgram = new AppFileError('This is not a Windows program, but its name says that it is.');
  if (source.size < 64) {
    throw notProgram;
  }
  const dos = await readView(source, 0, 64);
  const start = dos.getUint32(60, true);
  if (dos.getUint16(0) !== 0x4d5a || start + 24 > source.size) {
    throw notProgram;
  }
  const coff = await readView(source, start, 24);
  if (coff.getUint32(0) !== 0x50450000) {
    throw notProgram;
  }

  const optionalStart = start + 24;
  const optionalSize = coff.getUint16(20, true);
  const optional = await readView(source, optionalStart, optionalSize);
  const directories = optional.getUint16(0, true) === 0x20b ? 112 : 96;
  const hasDirectory = (index: number) =>
    optional.getUint32(directories - 4, true) > index && directories + (index + 1) * 8 <= optionalSize;
  const directory = (index: number) =>
    hasDirectory(index)
      ? {
          address: optional.getUint32(directories + index * 8, true),
          size: optional.getUint32(directories + index * 8 + 4, true),
        }
      : { address: 0, size: 0 };

  // Unlike the others, the signature's address is a position in the file.
  const table = directory(4);
  const isSigned = table.address > 0 && table.size > 8 && table.address + table.size <= source.size;
  const signature = isSigned ? await readTableSignature(source, table.address, table.size) : null;

  const digest = new FileDigest(signature?.digest ?? null);
  const checksum = optionalStart + 64;
  const tableEntry = optionalStart + directories + 4 * 8;
  await readRange(source, 0, checksum, digest.update);
  if (hasDirectory(4)) {
    await readRange(source, checksum + 4, tableEntry, digest.update);
    await readRange(source, tableEntry + 8, isSigned ? table.address : source.size, digest.update);
  } else {
    await readRange(source, checksum + 4, source.size, digest.update);
  }
  if (isSigned) {
    await readRange(source, table.address + table.size, source.size, digest.update);
  } else {
    // Signing starts by padding the file to a multiple of 8 bytes.
    digest.update(new Uint8Array((8 - (source.size % 8)) % 8));
  }

  const sectionCount = coff.getUint16(6, true);
  const sectionTable = await readView(source, optionalStart + optionalSize, sectionCount * 40);
  const sections = Array.from({ length: sectionCount }, (_, i): Section => ({
    address: sectionTable.getUint32(i * 40 + 12, true),
    size: Math.max(sectionTable.getUint32(i * 40 + 8, true), sectionTable.getUint32(i * 40 + 16, true)),
    offset: sectionTable.getUint32(i * 40 + 20, true),
  }));
  const { sha256, matchesSignature } = digest.finish();
  return { sha256, signature, matchesSignature, version: await readVersion(source, sections, directory(2).address) };
}

async function readTableSignature(source: Source, offset: number, size: number): Promise<Signature> {
  const entry = await readView(source, offset, size);
  const length = Math.min(entry.getUint32(0, true), size);
  return readSignature(new Uint8Array(entry.buffer, entry.byteOffset + 8, Math.max(length - 8, 0)));
}

const VERSION_RESOURCE = 16;
const NO_VERSION: VersionInfo = { product: null, originalName: null, fileVersion: null };

async function readVersion(source: Source, sections: Section[], root: number): Promise<VersionInfo> {
  const fileOffset = (address: number) => {
    const section = sections.find((s) => address >= s.address && address < s.address + s.size);
    return section ? address - section.address + section.offset : null;
  };
  const start = root > 0 ? fileOffset(root) : null;
  if (start === null) {
    return NO_VERSION;
  }

  /** Finds an entry in one level of the resource tree. Entries are chosen by number, or the first is taken. */
  const find = async (tableOffset: number, id: number | null): Promise<number | null> => {
    const header = await readView(source, start + tableOffset, 16);
    const count = header.getUint16(12, true) + header.getUint16(14, true);
    const entries = await readView(source, start + tableOffset + 16, count * 8);
    for (let i = 0; i < count; i++) {
      if (id === null || entries.getUint32(i * 8, true) === id) {
        return entries.getUint32(i * 8 + 4, true) & 0x7fffffff;
      }
    }
    return null;
  };

  try {
    const names = await find(0, VERSION_RESOURCE);
    const languages = names === null ? null : await find(names, null);
    const leaf = languages === null ? null : await find(languages, null);
    if (leaf === null) {
      return NO_VERSION;
    }
    const data = await readView(source, start + leaf, 8);
    const offset = fileOffset(data.getUint32(0, true));
    return offset === null ? NO_VERSION : parseVersionInfo(await source.read(offset, data.getUint32(4, true)));
  } catch (error) {
    // Packed programs can have resources that only make sense once they are running.
    if (error instanceof RangeError || error instanceof AppFileError) {
      return NO_VERSION;
    }
    throw error;
  }
}

interface VersionBlock {
  key: string;
  value: DataView;
  children: VersionBlock[];
}

function parseVersionInfo(bytes: Uint8Array): VersionInfo {
  const root = parseBlock(viewOf(bytes), 0).block;
  const groups = (key: string) => root.children.filter((c) => c.key === key).flatMap((c) => c.children);

  // The file says which of its languages comes first.
  const translation = groups('VarFileInfo').find((c) => c.key === 'Translation')?.value;
  const language =
    translation && translation.byteLength >= 4
      ? [0, 2].map((i) => translation.getUint16(i, true).toString(16).padStart(4, '0')).join('')
      : null;
  const tables = groups('StringFileInfo');
  const table = tables.find((t) => t.key.toLowerCase() === language) ?? tables[0];
  const text = (key: string) => {
    const value = table?.children.find((c) => c.key === key)?.value;
    return (value && new TextDecoder('utf-16le').decode(value).replace(/\0.*$/s, '')) || null;
  };

  const fixed = root.value;
  const hasFixed = fixed.byteLength >= 16 && fixed.getUint32(0, true) === 0xfeef04bd;
  return {
    product: text('ProductName'),
    originalName: text('OriginalFilename'),
    fileVersion: hasFixed ? [10, 8, 14, 12].map((i) => fixed.getUint16(i, true)).join('.') : null,
  };
}

const align = (offset: number) => (offset + 3) & ~3;

function parseBlock(view: DataView, start: number): { block: VersionBlock; end: number } {
  const end = Math.min(start + view.getUint16(start, true), view.byteLength);
  const isText = view.getUint16(start + 4, true) === 1;
  const valueLength = view.getUint16(start + 2, true) * (isText ? 2 : 1);
  let offset = start + 6;
  let key = '';
  for (let c = view.getUint16(offset, true); c !== 0; c = view.getUint16(offset, true)) {
    key += String.fromCharCode(c);
    offset += 2;
  }
  offset = align(offset + 2);
  const valueEnd = Math.min(offset + valueLength, end);
  const value = new DataView(view.buffer, view.byteOffset + Math.min(offset, end), Math.max(valueEnd - offset, 0));

  const children: VersionBlock[] = [];
  for (let next = align(valueEnd); next + 6 < end; ) {
    const child = parseBlock(view, next);
    if (child.end <= next) break;
    children.push(child.block);
    next = align(child.end);
  }
  return { block: { key, value, children }, end };
}
