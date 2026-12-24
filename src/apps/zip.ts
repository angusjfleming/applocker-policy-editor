import { AppFileError, readView, type Source, viewOf } from './source';

interface ZipEntry {
  isCompressed: boolean;
  size: number;
  offset: number;
}

const DAMAGED = 'This file is damaged or incomplete.';

/** Lists a zip file and reads single files from it, without reading the rest. */
export class ZipFile {
  private constructor(
    private readonly source: Source,
    private readonly entries: Map<string, ZipEntry>,
  ) {}

  static async open(source: Source): Promise<ZipFile> {
    const tailStart = Math.max(source.size - 66_000, 0);
    const tail = viewOf(await source.read(tailStart, source.size - tailStart));
    let end = tail.byteLength - 22;
    while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) {
      end--;
    }
    if (end < 0) {
      throw new AppFileError('This is not an app package, but its name says that it is.');
    }

    let size = tail.getUint32(end + 12, true);
    let start = tail.getUint32(end + 16, true);
    // App packages are often written in the larger zip format, which keeps these numbers elsewhere.
    if (end >= 20 && tail.getUint32(end - 20, true) === 0x07064b50) {
      const record = await readView(source, Number(tail.getBigUint64(end - 12, true)), 56);
      size = Number(record.getBigUint64(40, true));
      start = Number(record.getBigUint64(48, true));
    }
    return new ZipFile(source, readDirectory(await readView(source, start, size)));
  }

  has(name: string): boolean {
    return this.entries.has(name.toLowerCase());
  }

  async readText(name: string): Promise<string> {
    const entry = this.entries.get(name.toLowerCase());
    if (!entry) {
      throw new AppFileError(DAMAGED);
    }
    const header = await readView(this.source, entry.offset, 30);
    const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    const data = await readView(this.source, start, entry.size);
    const stream = new Blob([data as DataView<ArrayBuffer>]).stream();
    try {
      return await new Response(
        entry.isCompressed ? stream.pipeThrough(new DecompressionStream('deflate-raw')) : stream,
      ).text();
    } catch {
      throw new AppFileError(DAMAGED);
    }
  }
}

function readDirectory(view: DataView): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  for (let at = 0; at + 46 <= view.byteLength && view.getUint32(at, true) === 0x02014b50; ) {
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const name = new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset + at + 46, nameLength));

    let size = view.getUint32(at + 20, true);
    let offset = view.getUint32(at + 42, true);
    const extraEnd = at + 46 + nameLength + extraLength;
    for (let extra = at + 46 + nameLength; extra + 4 <= extraEnd; extra += 4 + view.getUint16(extra + 2, true)) {
      if (view.getUint16(extra, true) === 1) {
        // Holds only the numbers that didn't fit, always in this order.
        let next = extra + 4;
        const readBig = () => Number(view.getBigUint64((next += 8) - 8, true));
        if (view.getUint32(at + 24, true) === 0xffffffff) readBig();
        if (size === 0xffffffff) size = readBig();
        if (offset === 0xffffffff) offset = readBig();
      }
    }
    entries.set(name.toLowerCase(), { isCompressed: view.getUint16(at + 10, true) !== 0, size, offset });
    at = extraEnd + view.getUint16(at + 32, true);
  }
  return entries;
}
