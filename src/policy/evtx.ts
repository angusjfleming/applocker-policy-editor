/**
 * Reads Windows' own .evtx event log format, following
 * https://github.com/libyal/libevtx/blob/main/documentation/Windows%20XML%20Event%20Log%20(EVTX).asciidoc
 *
 * Damaged events are counted and left out, never guessed at.
 */

export interface DecodedLog {
  /** Every readable event, as the XML that Windows would export. */
  xml: string;
  /** Events, or 64 KB blocks of them, that are damaged. */
  unreadableCount: number;
}

const CHUNK_SIZE = 0x10000;
const CHUNK_HEADER_SIZE = 0x200;
const RECORD_HEADER_SIZE = 24;
const RECORD_MARK = 0x2a2a;
const DIRTY = 1;
/** Deeper nesting than Windows writes, so a damaged file can't loop forever. */
const MAX_DEPTH = 16;

/** True for Windows' own .evtx format, which is not XML. */
export function isEvtx(bytes: Uint8Array): boolean {
  return startsWith(bytes, 0, 'ElfFile\0');
}

export function decodeEvtx(bytes: Uint8Array): DecodedLog {
  const events: string[] = [];
  let unreadableCount = 0;
  if (bytes.length < 128) {
    return { xml: '<Events></Events>', unreadableCount: 1 };
  }

  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const firstChunk = header.getUint16(40, true);
  // Windows only brings the count and checksums up to date when it closes the log.
  const isDirty = (header.getUint32(120, true) & DIRTY) !== 0;
  const chunkCount = isDirty ? Infinity : header.getUint16(42, true);

  for (let i = 0; i < chunkCount; i++) {
    const start = firstChunk + i * CHUNK_SIZE;
    if (start + CHUNK_SIZE > bytes.length) {
      if (!isDirty || start < bytes.length) {
        unreadableCount++;
      }
      break;
    }
    const chunk = bytes.subarray(start, start + CHUNK_SIZE);
    if (!startsWith(chunk, 0, 'ElfChnk\0')) {
      if (chunk.some((byte) => byte !== 0)) {
        unreadableCount++;
      }
      continue;
    }
    unreadableCount += readChunk(chunk, isDirty, events);
  }
  return { xml: `<Events>${events.join('')}</Events>`, unreadableCount };
}

/** Adds the chunk's events and returns how many could not be read. */
function readChunk(chunk: Uint8Array, isDirty: boolean, events: string[]): number {
  const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.length);
  const end = view.getUint32(48, true);
  if (end < CHUNK_HEADER_SIZE || end > CHUNK_SIZE) {
    return 1;
  }
  if (!isDirty && crc32(chunk.subarray(CHUNK_HEADER_SIZE, end)) !== view.getUint32(52, true)) {
    return 1;
  }

  let unreadable = 0;
  let position = CHUNK_HEADER_SIZE;
  while (position < end) {
    const size = position + RECORD_HEADER_SIZE + 4 <= end ? view.getUint32(position + 4, true) : 0;
    const isWhole =
      size >= RECORD_HEADER_SIZE + 4 &&
      position + size <= end &&
      view.getUint32(position, true) === RECORD_MARK &&
      view.getUint32(position + size - 4, true) === size;
    if (!isWhole) {
      // Without a trustworthy size there is no way to find the next event.
      return unreadable + 1;
    }
    try {
      events.push(new BinaryXml(chunk, position + RECORD_HEADER_SIZE, position + size - 4).read());
    } catch (error) {
      if (!(error instanceof DamagedError)) {
        throw error;
      }
      unreadable++;
    }
    position += size;
  }
  return unreadable;
}

class DamagedError extends Error {}

interface Value {
  type: number;
  start: number;
  end: number;
}

const MORE = 0x40;
const TOKEN = {
  end: 0x00,
  openStart: 0x01,
  closeStart: 0x02,
  closeEmpty: 0x03,
  closeElement: 0x04,
  text: 0x05,
  attribute: 0x06,
  cdata: 0x07,
  character: 0x08,
  entity: 0x09,
  instructionName: 0x0a,
  instructionData: 0x0b,
  template: 0x0c,
  substitution: 0x0d,
  optionalSubstitution: 0x0e,
  fragment: 0x0f,
};

/** One run of binary XML. Every offset inside it is relative to the start of the chunk. */
class BinaryXml {
  private readonly view: DataView;
  private position: number;
  private readonly end: number;

  constructor(
    private readonly chunk: Uint8Array,
    start: number,
    end: number,
    /** What the placeholders stand for, when this is a template. */
    private readonly values: Value[] | null = null,
    private readonly depth = 0,
  ) {
    if (depth > MAX_DEPTH || end > chunk.length || start > end) {
      throw new DamagedError();
    }
    this.view = new DataView(chunk.buffer, chunk.byteOffset, chunk.length);
    this.position = start;
    this.end = end;
  }

  read(): string {
    let xml = '';
    const open: string[] = [];
    while (this.position < this.end) {
      const token = this.byte() & ~MORE;
      switch (token) {
        case TOKEN.end:
          this.position = this.end;
          break;
        case TOKEN.openStart: {
          const name = this.openElement();
          open.push(name);
          xml += `<${name}`;
          break;
        }
        case TOKEN.attribute: {
          const name = this.name();
          const value = this.attributeValue();
          xml += value === null ? '' : ` ${name}="${value}"`;
          break;
        }
        case TOKEN.closeStart:
          xml += '>';
          break;
        case TOKEN.closeEmpty:
          open.pop();
          xml += '/>';
          break;
        case TOKEN.closeElement: {
          const name = open.pop();
          if (!name) {
            throw new DamagedError();
          }
          xml += `</${name}>`;
          break;
        }
        case TOKEN.instructionName:
          this.name();
          break;
        case TOKEN.instructionData:
          this.text(this.uint16());
          break;
        case TOKEN.template:
          xml += this.templateInstance();
          break;
        case TOKEN.fragment:
          this.skip(3);
          break;
        default:
          xml += this.content(token) ?? '';
      }
    }
    if (open.length > 0) {
      throw new DamagedError();
    }
    return xml;
  }

  private openElement(): string {
    const hasAttributes = (this.chunk[this.position - 1]! & MORE) !== 0;
    if (this.values) {
      this.skip(2);
    }
    this.skip(4);
    const name = this.name();
    if (hasAttributes) {
      this.skip(4);
    }
    return name;
  }

  /** Null if the attribute has no value, in which case Windows leaves it out. */
  private attributeValue(): string | null {
    let value: string | null = null;
    while (this.position < this.end) {
      const token = this.chunk[this.position]! & ~MORE;
      const isValue =
        (token >= TOKEN.text && token <= TOKEN.entity && token !== TOKEN.attribute) ||
        token === TOKEN.substitution ||
        token === TOKEN.optionalSubstitution;
      if (!isValue) {
        break;
      }
      this.position++;
      const part = this.content(token);
      value = part === null ? value : (value ?? '') + part;
    }
    return value;
  }

  /** Text, or something that stands for it. Null if it stands for nothing. */
  private content(token: number): string | null {
    switch (token) {
      case TOKEN.text:
        if (this.byte() !== 1) {
          throw new DamagedError();
        }
        return escape(this.text(this.uint16()));
      case TOKEN.cdata:
        return escape(this.text(this.uint16()));
      case TOKEN.character:
        return escape(String.fromCharCode(this.uint16()));
      case TOKEN.entity:
        return `&${this.name()};`;
      case TOKEN.substitution:
      case TOKEN.optionalSubstitution: {
        const value = this.values?.[this.uint16()];
        this.skip(1);
        if (!value) {
          throw new DamagedError();
        }
        return this.valueText(value);
      }
      default:
        throw new DamagedError();
    }
  }

  /** A name is stored the first time it is used, and pointed to after that. */
  private name(): string {
    const offset = this.uint32();
    const isHere = offset === this.position;
    const reader = isHere ? this : new BinaryXml(this.chunk, offset, this.chunk.length, null, this.depth);
    reader.skip(6);
    const name = reader.text(reader.uint16());
    reader.skip(2);
    if (!/^[A-Za-z_][\w.-]*(:[A-Za-z_][\w.-]*)?$/.test(name)) {
      throw new DamagedError();
    }
    return name;
  }

  private templateInstance(): string {
    this.skip(5);
    const definition = this.uint32();
    const isHere = definition === this.position;
    if (definition + 24 > this.chunk.length) {
      throw new DamagedError();
    }
    const bodyStart = definition + 24;
    const bodyEnd = bodyStart + this.view.getUint32(definition + 20, true);
    if (isHere) {
      this.skip(bodyEnd - definition);
    }

    const count = this.uint32();
    let start = this.position + count * 4;
    const values: Value[] = [];
    for (let i = 0; i < count; i++) {
      const size = this.uint16();
      const type = this.uint16() & 0xff;
      values.push({ type, start, end: start + size });
      start += size;
    }
    this.skip(start - this.position);
    return new BinaryXml(this.chunk, bodyStart, bodyEnd, values, this.depth + 1).read();
  }

  private valueText({ type, start, end }: Value): string | null {
    if (type === 0) {
      return null;
    }
    if (type === 0x21) {
      return start === end ? null : new BinaryXml(this.chunk, start, end, null, this.depth + 1).read();
    }
    const bytes = this.chunk.subarray(start, end);
    if (type === 0x81) {
      return escape(decodeUtf16(bytes).replace(/\0$/, '').split('\0').join(', '));
    }
    if (type & 0x80) {
      const size = SIZES[type & 0x7f];
      if (!size || bytes.length % size !== 0) {
        throw new DamagedError();
      }
      return Array.from({ length: bytes.length / size }, (_, i) =>
        escape(formatValue(type & 0x7f, bytes.subarray(i * size, (i + 1) * size))),
      ).join(', ');
    }
    return escape(formatValue(type, bytes));
  }

  private byte(): number {
    this.skip(1);
    return this.chunk[this.position - 1]!;
  }

  private uint16(): number {
    this.skip(2);
    return this.view.getUint16(this.position - 2, true);
  }

  private uint32(): number {
    this.skip(4);
    return this.view.getUint32(this.position - 4, true);
  }

  private text(length: number): string {
    this.skip(length * 2);
    return decodeUtf16(this.chunk.subarray(this.position - length * 2, this.position));
  }

  private skip(count: number): void {
    if (count < 0 || this.position + count > this.end) {
      throw new DamagedError();
    }
    this.position += count;
  }
}

/** The bytes each kind of value takes up, where that never varies. */
const SIZES: Record<number, number> = {
  0x03: 1,
  0x04: 1,
  0x05: 2,
  0x06: 2,
  0x07: 4,
  0x08: 4,
  0x09: 8,
  0x0a: 8,
  0x0b: 4,
  0x0c: 8,
  0x0d: 4,
  0x0f: 16,
  0x11: 8,
  0x12: 16,
  0x14: 4,
  0x15: 8,
};

function formatValue(type: number, bytes: Uint8Array): string {
  if (SIZES[type] !== undefined && bytes.length !== SIZES[type]) {
    throw new DamagedError();
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  switch (type) {
    case 0x01:
      return decodeUtf16(bytes).replace(/\0+$/, '');
    case 0x02:
      return new TextDecoder('windows-1252').decode(bytes).replace(/\0+$/, '');
    case 0x03:
      return String(view.getInt8(0));
    case 0x04:
      return String(view.getUint8(0));
    case 0x05:
      return String(view.getInt16(0, true));
    case 0x06:
      return String(view.getUint16(0, true));
    case 0x07:
      return String(view.getInt32(0, true));
    case 0x08:
      return String(view.getUint32(0, true));
    case 0x09:
      return String(view.getBigInt64(0, true));
    case 0x0a:
      return String(view.getBigUint64(0, true));
    case 0x0b:
      return String(view.getFloat32(0, true));
    case 0x0c:
      return String(view.getFloat64(0, true));
    case 0x0d:
      return String(view.getUint32(0, true) !== 0);
    case 0x0e:
      return hex(bytes);
    case 0x0f:
      return formatGuid(view, bytes);
    case 0x10:
      return hexNumber(bytes.length === 4 ? view.getUint32(0, true) : bytes.length === 8 ? view.getBigUint64(0, true) : null);
    case 0x11:
      return formatFileTime(view.getBigUint64(0, true));
    case 0x12:
      return formatSystemTime(view);
    case 0x13:
      return formatSid(view, bytes);
    case 0x14:
      return hexNumber(view.getUint32(0, true));
    case 0x15:
      return hexNumber(view.getBigUint64(0, true));
    default:
      throw new DamagedError();
  }
}

function hexNumber(value: number | bigint | null): string {
  if (value === null) {
    throw new DamagedError();
  }
  return `0x${value.toString(16)}`;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function formatGuid(view: DataView, bytes: Uint8Array): string {
  const part = (value: number, length: number) => value.toString(16).toUpperCase().padStart(length, '0');
  const start = [part(view.getUint32(0, true), 8), part(view.getUint16(4, true), 4), part(view.getUint16(6, true), 4)];
  return `{${start.join('-')}-${hex(bytes.subarray(8, 10))}-${hex(bytes.subarray(10))}}`;
}

/** A count of 100-nanosecond steps since 1601. */
function formatFileTime(value: bigint): string {
  const milliseconds = Number(value / 10_000n) - 11_644_473_600_000;
  const date = new Date(milliseconds);
  if (Number.isNaN(date.getTime())) {
    throw new DamagedError();
  }
  return date.toISOString().replace('Z', `${String(value % 10_000n).padStart(4, '0')}Z`);
}

function formatSystemTime(view: DataView): string {
  const [year, month, , day, hour, minute, second, millisecond] = Array.from({ length: 8 }, (_, i) =>
    view.getUint16(i * 2, true),
  );
  const date = new Date(Date.UTC(year!, month! - 1, day, hour, minute, second, millisecond));
  if (Number.isNaN(date.getTime())) {
    throw new DamagedError();
  }
  return date.toISOString();
}

function formatSid(view: DataView, bytes: Uint8Array): string {
  if (bytes.length < 8 || bytes.length !== 8 + bytes[1]! * 4) {
    throw new DamagedError();
  }
  const authority = view.getUint16(2) * 2 ** 32 + view.getUint32(4);
  const parts = Array.from({ length: bytes[1]! }, (_, i) => view.getUint32(8 + i * 4, true));
  return ['S', bytes[0], authority, ...parts].join('-');
}

const utf16 = new TextDecoder('utf-16le', { ignoreBOM: true });

function decodeUtf16(bytes: Uint8Array): string {
  if (bytes.length % 2 !== 0) {
    throw new DamagedError();
  }
  return utf16.decode(bytes);
}

/** Makes text safe inside XML, leaving out the control characters that XML does not allow. */
function escape(text: string): string {
  return text
    .replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function startsWith(bytes: Uint8Array, offset: number, text: string): boolean {
  return Array.from(text).every((character, i) => bytes[offset + i] === character.charCodeAt(0));
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return value;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
