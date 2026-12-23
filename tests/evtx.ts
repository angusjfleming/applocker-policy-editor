import { crc32 } from '../src/policy/evtx';
import { type EventFields, LOGS, USER } from './events';

/** A placeholder in a template, filled in by the value at that position. */
interface Slot {
  slot: number;
}
type Node = { name: string; attributes?: Record<string, string | Slot>; children?: (Node | string | Slot)[] };
type Value = { type: number; bytes: number[] | ((writer: Writer) => void) };

const slot = (index: number): Slot => ({ slot: index });
const node = (name: string, attributes: Node['attributes'] = {}, ...children: (Node | string | Slot)[]): Node => ({
  name,
  attributes,
  children,
});

const little = (value: number | bigint, size: number) =>
  Array.from({ length: size }, (_, i) => Number((BigInt(value) >> BigInt(i * 8)) & 0xffn));
const utf16 = (text: string) => Array.from(text).flatMap((character) => little(character.charCodeAt(0), 2));

const text = (value = ''): Value => ({ type: 0x01, bytes: utf16(value) });
const uint16 = (value: number): Value => ({ type: 0x06, bytes: little(value, 2) });
const binary = (hex = ''): Value => ({ type: 0x0e, bytes: (hex.match(/../g) ?? []).map((pair) => parseInt(pair, 16)) });
const fileTime = (iso: string): Value => ({
  type: 0x11,
  bytes: little(BigInt(Date.parse(iso) + 11_644_473_600_000) * 10_000n, 8),
});
function sid(value: string): Value {
  const [revision, authority, ...parts] = value.split('-').slice(1).map(Number);
  return { type: 0x13, bytes: [revision!, parts.length, 0, 0, 0, 0, 0, authority!, ...parts.flatMap((p) => little(p, 4))] };
}

/** Writes one 64 KB block the way Windows does, storing each name and template once and pointing back to it. */
class Writer {
  readonly bytes = new Uint8Array(0x10000);
  position = 0x200;
  private readonly names = new Map<string, number>();
  private readonly templates = new Map<Node, number>();

  put(values: number[]): void {
    this.bytes.set(values, this.position);
    this.position += values.length;
  }

  patch(position: number, value: number): void {
    this.bytes.set(little(value, 4), position);
  }

  name(name: string): void {
    const known = this.names.get(name);
    this.put(little(known ?? this.position + 4, 4));
    if (known === undefined) {
      this.names.set(name, this.position);
      this.put([0, 0, 0, 0, 0, 0, ...little(name.length, 2), ...utf16(name), 0, 0]);
    }
  }

  content(value: string | Slot): void {
    this.put(typeof value === 'string' ? [0x05, 1, ...little(value.length, 2), ...utf16(value)] : [0x0e, ...little(value.slot, 2), 1]);
  }

  element({ name, attributes = {}, children = [] }: Node): void {
    const pairs = Object.entries(attributes);
    this.put([pairs.length > 0 ? 0x41 : 0x01, 0xff, 0xff, 0, 0, 0, 0]);
    this.name(name);
    if (pairs.length > 0) {
      this.put([0, 0, 0, 0]);
    }
    pairs.forEach(([key, value], i) => {
      this.put([i < pairs.length - 1 ? 0x46 : 0x06]);
      this.name(key);
      this.content(value);
    });
    if (children.length === 0) {
      this.put([0x03]);
      return;
    }
    this.put([0x02]);
    for (const child of children) {
      if (typeof child === 'object' && 'name' in child) {
        this.element(child);
      } else {
        this.content(child);
      }
    }
    this.put([0x04]);
  }

  instance(template: Node, values: Value[]): void {
    this.put([0x0f, 1, 1, 0, 0x0c, 1, 1, 0, 0, 0]);
    const known = this.templates.get(template);
    this.put(little(known ?? this.position + 4, 4));
    if (known === undefined) {
      this.templates.set(template, this.position);
      this.put(Array(24).fill(0));
      const start = this.position;
      this.put([0x0f, 1, 1, 0]);
      this.element(template);
      this.put([0]);
      this.patch(start - 4, this.position - start);
    }

    this.put(little(values.length, 4));
    const descriptors = this.position;
    this.put(Array(values.length * 4).fill(0));
    values.forEach(({ type, bytes }, i) => {
      const start = this.position;
      if (typeof bytes === 'function') {
        bytes(this);
      } else {
        this.put(bytes);
      }
      this.bytes.set([...little(this.position - start, 2), type, 0], descriptors + i * 4);
    });
  }

  record(write: () => void): void {
    const start = this.position;
    this.put([0x2a, 0x2a, 0, 0, ...Array(20).fill(0)]);
    write();
    this.put([0]);
    const size = this.position + 4 - start;
    this.put(little(size, 4));
    this.patch(start + 4, size);
  }

  finish(): Uint8Array {
    this.bytes.set(new TextEncoder().encode('ElfChnk\0'));
    this.patch(48, this.position);
    this.patch(52, crc32(this.bytes.subarray(0x200, this.position)));
    return this.bytes;
  }
}

const EVENT = node(
  'Event',
  { xmlns: 'http://schemas.microsoft.com/win/2004/08/events/event' },
  node(
    'System',
    {},
    node('Provider', { Name: 'Microsoft-Windows-AppLocker' }),
    node('EventID', {}, slot(0)),
    node('TimeCreated', { SystemTime: slot(1) }),
    node('Channel', {}, slot(2)),
    node('Security', { UserID: slot(3) }),
  ),
  node('UserData', {}, slot(4)),
);

const DETAILS = ['PolicyName', 'TargetUser', 'FilePath', 'Package', 'FileHash', 'Fqbn', 'FullFilePath'];
const RULE_AND_FILE_DATA = node(
  'RuleAndFileData',
  { xmlns: 'http://schemas.microsoft.com/schemas/event/Microsoft.Windows/1.0.0.0' },
  ...DETAILS.map((name, i) => node(name, {}, slot(i))),
);

/** An .evtx file holding the given events, one block for each list. The contents are made up. */
export function evtx(...blocks: EventFields[][]): Uint8Array {
  const file = new Uint8Array(0x1000 + blocks.length * 0x10000);
  file.set(new TextEncoder().encode('ElfFile\0'));
  file.set([0x00, 0x10, ...little(blocks.length, 2)], 40);
  blocks.forEach((events, i) => {
    const writer = new Writer();
    for (const fields of events) {
      const { id = 8002, type = 'EXE', user = USER, signature = '-', time = '2026-12-23T16:21:15Z' } = fields;
      const details = [
        text(type),
        sid(user),
        text(fields.path),
        text(fields.package),
        binary(fields.hash),
        text(signature),
        text(fields.fullPath),
      ];
      writer.record(() =>
        writer.instance(EVENT, [
          uint16(id),
          fileTime(time),
          text(`Microsoft-Windows-AppLocker/${LOGS[type]}`),
          sid(user),
          { type: 0x21, bytes: (inner) => inner.instance(RULE_AND_FILE_DATA, details) },
        ]),
      );
    }
    file.set(writer.finish(), 0x1000 + i * 0x10000);
  });
  return file;
}
