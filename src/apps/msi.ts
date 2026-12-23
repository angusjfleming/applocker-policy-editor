import { CompoundFile, type Entry } from './compoundFile';
import { FileDigest } from './digest';
import { readSignature, type Signature } from './signature';
import { readRange, type Source, viewOf } from './source';

export interface InstallerFile {
  sha256: string;
  signature: Signature | null;
  matchesSignature: boolean;
  product: string | null;
  productCode: string | null;
  version: string | null;
}

const SIGNATURE = '\u0005DigitalSignature';
const SIGNATURE_EXTRA = '\u0005MsiDigitalSignatureEx';

export async function readInstaller(source: Source): Promise<InstallerFile> {
  const file = await CompoundFile.open(source);
  const signatureStream = file.find(SIGNATURE);
  const signature = signatureStream ? readSignature(await file.readAll(signatureStream)) : null;

  const digest = new FileDigest(signature?.digest ?? null);
  // Newer signatures also cover the names and dates inside the package, through this extra hash.
  const extra = file.find(SIGNATURE_EXTRA);
  if (extra) {
    await file.readStream(extra, digest.update);
  }
  await digestStorage(file, file.root, digest);

  // AppLocker identifies an installer by a plain hash of the whole file, unlike its signature does.
  const whole = new FileDigest(null);
  await readRange(source, 0, source.size, whole.update);

  const properties = await readProperties(file);
  return {
    sha256: whole.finish().sha256,
    matchesSignature: digest.finish().matchesSignature,
    signature,
    productCode: properties.get('ProductCode') ?? null,
    product: properties.get('ProductName') ?? null,
    version: fourPartVersion(properties.get('ProductVersion')),
  };
}

async function digestStorage(file: CompoundFile, storage: Entry, digest: FileDigest): Promise<void> {
  const contents = storage.children
    .filter((entry) => storage !== file.root || (entry.name !== SIGNATURE && entry.name !== SIGNATURE_EXTRA))
    .map((entry) => ({ entry, key: utf16(entry.name) }))
    .sort((a, b) => compareBytes(a.key, b.key));
  for (const { entry } of contents) {
    if (entry.kind === 'storage') {
      await digestStorage(file, entry, digest);
    } else {
      await file.readStream(entry, digest.update);
    }
  }
  digest.update(storage.classId);
}

function utf16(text: string): number[] {
  return Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).flatMap((c) => [c & 0xff, c >> 8]);
}

function compareBytes(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  }
  return a.length - b.length;
}

/** Reads the package's Property table, which holds its product name and version. */
async function readProperties(file: CompoundFile): Promise<Map<string, string>> {
  const table = async (name: string) => {
    const entry = file.root.children.find((e) => decodeTableName(e.name) === name);
    return entry ? viewOf(await file.readAll(entry)) : null;
  };
  const [pool, data, rows] = await Promise.all([table('_StringPool'), table('_StringData'), table('Property')]);
  const properties = new Map<string, string>();
  if (!pool || !data || !rows) {
    return properties;
  }

  const strings = readStrings(pool, data);
  const wide = (pool.getUint16(2, true) & 0x8000) !== 0;
  const size = wide ? 3 : 2;
  const count = Math.floor(rows.byteLength / (size * 2));
  const text = (offset: number) =>
    strings[rows.getUint16(offset, true) + (wide ? rows.getUint8(offset + 2) * 65536 : 0)] ?? '';
  // Tables are stored a column at a time.
  for (let i = 0; i < count; i++) {
    properties.set(text(i * size), text((count + i) * size));
  }
  return properties;
}

function readStrings(pool: DataView, data: DataView): string[] {
  const decoder = decoderFor(pool.getUint16(0, true));
  const strings = [''];
  let position = 0;
  for (let offset = 4; offset + 4 <= pool.byteLength; offset += 4) {
    let length = pool.getUint16(offset, true);
    if (length === 0 && pool.getUint16(offset + 2, true) !== 0 && offset + 8 <= pool.byteLength) {
      // Strings of 64 KB or more keep their length in the next entry.
      offset += 4;
      length = pool.getUint32(offset, true);
    }
    length = Math.min(length, data.byteLength - position);
    strings.push(decoder.decode(new Uint8Array(data.buffer, data.byteOffset + position, length)));
    position += length;
  }
  return strings;
}

function decoderFor(codePage: number): TextDecoder {
  const names: Record<number, string> = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 65001: 'utf-8' };
  const isWindows = codePage === 874 || (codePage >= 1250 && codePage <= 1258);
  return new TextDecoder(names[codePage] ?? `windows-${isWindows ? codePage : 1252}`);
}

const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz._';

/** Table names are squeezed two letters to a character, after a marker. Returns null for other streams. */
function decodeTableName(name: string): string | null {
  if (name.charCodeAt(0) !== 0x4840) {
    return null;
  }
  return Array.from(name.slice(1), (c) => {
    const code = c.charCodeAt(0);
    if (code >= 0x3800 && code < 0x4800) {
      return LETTERS[(code - 0x3800) & 0x3f]! + LETTERS[(code - 0x3800) >> 6]!;
    }
    return code >= 0x4800 && code < 0x4840 ? LETTERS[code - 0x4800]! : c;
  }).join('');
}

/** AppLocker versions always have four parts, but installers usually give three. */
function fourPartVersion(text: string | undefined): string | null {
  if (!text || !/^\d+(\.\d+)*$/.test(text) || text.split('.').some((part) => Number(part) > 65535)) {
    return null;
  }
  return [...text.split('.'), '0', '0', '0'].slice(0, 4).map(Number).join('.');
}
