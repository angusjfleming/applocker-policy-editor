/** One value in DER, the binary format that signatures and certificates use. */
export class DerNode {
  private constructor(
    private readonly bytes: Uint8Array,
    readonly tag: number,
    private readonly start: number,
    private readonly contentStart: number,
    private readonly end: number,
  ) {}

  static parse(bytes: Uint8Array, start = 0): DerNode {
    const tag = bytes[start]!;
    let offset = start + 2;
    let length = bytes[start + 1]!;
    if (length === 0x80) {
      throw new RangeError('Values of unknown length are not supported.');
    }
    if (length > 0x80) {
      const count = length - 0x80;
      length = 0;
      for (let i = 0; i < count; i++) {
        length = length * 256 + bytes[offset++]!;
      }
    }
    // Written this way round so that a missing byte, which makes a NaN, is refused too.
    if (!(offset + length <= bytes.length)) {
      throw new RangeError('A value runs past the end of the data.');
    }
    return new DerNode(bytes, tag, start, offset, offset + length);
  }

  get content(): Uint8Array {
    return this.bytes.subarray(this.contentStart, this.end);
  }

  get children(): DerNode[] {
    const found: DerNode[] = [];
    for (let offset = this.contentStart; offset < this.end; ) {
      const child = DerNode.parse(this.bytes, offset);
      found.push(child);
      offset = child.end;
    }
    return found;
  }

  child(index: number): DerNode {
    const child = this.children[index];
    if (!child) {
      throw new RangeError('A value is missing.');
    }
    return child;
  }

  equals(other: DerNode): boolean {
    const a = this.bytes.subarray(this.start, this.end);
    const b = other.bytes.subarray(other.start, other.end);
    return a.length === b.length && a.every((byte, i) => byte === b[i]);
  }

  /** The value as an object identifier, such as 2.5.4.10. */
  get oid(): string {
    const parts: number[] = [];
    let value = 0;
    for (const byte of this.content) {
      value = value * 128 + (byte & 0x7f);
      if (byte < 0x80) {
        parts.push(value);
        value = 0;
      }
    }
    const first = Math.min(Math.floor((parts[0] ?? 0) / 40), 2);
    return [first, (parts[0] ?? 0) - first * 40, ...parts.slice(1)].join('.');
  }

  get text(): string {
    const encodings: Record<number, string> = { 0x0c: 'utf-8', 0x1e: 'utf-16be' };
    return new TextDecoder(encodings[this.tag] ?? 'windows-1252').decode(this.content);
  }
}
