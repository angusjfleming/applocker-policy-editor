import { AppFileError, readView, type Source } from './source';

export interface Entry {
  name: string;
  kind: 'storage' | 'stream';
  classId: Uint8Array;
  size: number;
  children: Entry[];
  start: number;
}

const END = 0xfffffffa;

/** Reads the file-within-a-file format that Windows Installer packages use (MS-CFB). */
export class CompoundFile {
  private constructor(
    private readonly source: Source,
    private readonly sectorSize: number,
    private readonly fat: Uint32Array,
    private readonly miniFat: Uint32Array,
    private readonly miniSectors: number[],
    readonly root: Entry,
  ) {}

  static async open(source: Source): Promise<CompoundFile> {
    const damaged = new AppFileError('This is not a Windows Installer package, but its name says that it is.');
    if (source.size < 512) {
      throw damaged;
    }
    const header = await readView(source, 0, 512);
    if (header.getUint32(0) !== 0xd0cf11e0) {
      throw damaged;
    }
    const u32 = (offset: number) => header.getUint32(offset, true);
    const sectorSize = 1 << header.getUint16(30, true);
    const sector = (index: number) => readView(source, (index + 1) * sectorSize, sectorSize);

    const fatSectors = Array.from({ length: 109 }, (_, i) => u32(76 + i * 4));
    for (let next = u32(68), left = u32(72); next < END && left > 0; left--) {
      const table = await sector(next);
      for (let i = 0; i < sectorSize - 4; i += 4) {
        fatSectors.push(table.getUint32(i, true));
      }
      next = table.getUint32(sectorSize - 4, true);
    }
    const readTable = async (sectors: number[]) => {
      const table = new Uint32Array((sectors.length * sectorSize) / 4);
      for (const [i, index] of sectors.entries()) {
        const view = await sector(index);
        for (let j = 0; j < sectorSize / 4; j++) {
          table[(i * sectorSize) / 4 + j] = view.getUint32(j * 4, true);
        }
      }
      return table;
    };
    const fat = await readTable(fatSectors.filter((index) => index < END));
    const miniFat = await readTable(chain(fat, u32(60)));

    const directory = await Promise.all(chain(fat, u32(48)).map(sector));
    const entries = directory.flatMap((view) =>
      Array.from({ length: sectorSize / 128 }, (_, i) => new DataView(view.buffer, view.byteOffset + i * 128, 128)),
    );
    const seen = new Set<number>();
    const readEntry = (view: DataView): Entry => ({
      name: Array.from({ length: Math.max(view.getUint16(64, true) / 2 - 1, 0) }, (_, i) =>
        String.fromCharCode(view.getUint16(i * 2, true)),
      ).join(''),
      kind: view.getUint8(66) === 2 ? 'stream' : 'storage',
      classId: new Uint8Array(view.buffer, view.byteOffset + 80, 16),
      size: view.getUint32(120, true),
      start: view.getUint32(116, true),
      children: view.getUint8(66) === 2 ? [] : readTree(view.getUint32(76, true)),
    });
    // Siblings are kept as a binary tree.
    const readTree = (first: number): Entry[] => {
      const found: Entry[] = [];
      const waiting = [first];
      while (waiting.length > 0) {
        const index = waiting.pop()!;
        const view = entries[index];
        if (view && !seen.has(index)) {
          seen.add(index);
          found.push(readEntry(view));
          waiting.push(view.getUint32(68, true), view.getUint32(72, true));
        }
      }
      return found;
    };
    if (!entries[0]) {
      throw damaged;
    }
    const root = readEntry(entries[0]);
    return new CompoundFile(source, sectorSize, fat, miniFat, chain(fat, root.start), root);
  }

  find(name: string): Entry | undefined {
    return this.root.children.find((entry) => entry.name === name);
  }

  async readStream(entry: Entry, use: (bytes: Uint8Array) => void): Promise<void> {
    const isMini = entry.size < 4096;
    const size = isMini ? 64 : this.sectorSize;
    const sectors = chain(isMini ? this.miniFat : this.fat, entry.start);
    if (sectors.length * size < entry.size) {
      throw new AppFileError('This file is damaged or incomplete.');
    }
    const position = (sector: number) => {
      if (!isMini) return (sector + 1) * size;
      const perSector = this.sectorSize / 64;
      return (this.miniSectors[Math.floor(sector / perSector)]! + 1) * this.sectorSize + (sector % perSector) * 64;
    };

    // Neighbouring sectors are read together, because one at a time is very slow.
    let left = entry.size;
    for (let i = 0; i < sectors.length && left > 0; ) {
      const start = position(sectors[i]!);
      let count = 1;
      while (i + count < sectors.length && count * size < 4_000_000 && position(sectors[i + count]!) === start + count * size) {
        count++;
      }
      const length = Math.min(count * size, left);
      const view = await readView(this.source, start, length);
      use(new Uint8Array(view.buffer, view.byteOffset, length));
      left -= length;
      i += count;
    }
  }

  async readAll(entry: Entry): Promise<Uint8Array> {
    const bytes = new Uint8Array(entry.size);
    let offset = 0;
    await this.readStream(entry, (piece) => {
      bytes.set(piece, offset);
      offset += piece.length;
    });
    return bytes;
  }
}

function chain(table: Uint32Array, first: number): number[] {
  const sectors: number[] = [];
  for (let next = first; next < END; next = table[next]!) {
    // A damaged file could send this round in circles.
    if (next >= table.length || sectors.length > table.length) {
      throw new AppFileError('This file is damaged or incomplete.');
    }
    sectors.push(next);
  }
  return sectors;
}
