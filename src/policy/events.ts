import { decodeEvtx, isEvtx } from './evtx';

/** What Windows did when the app ran, as the event recorded it. */
export type Recorded = 'allowed' | 'audited' | 'blocked';

/** One app, run by one user, however many times the log records it. */
export interface LoggedApp {
  /** Unique within the log. */
  key: string;
  /** The rule type, such as Exe or Script. */
  type: string;
  /** The path using AppLocker's own variables, or null for a Store app or if it is missing. */
  path: string | null;
  /** The ordinary Windows path. Current versions of Windows record this too. */
  fullPath: string | null;
  /** The Store app's package name. */
  packageName: string | null;
  /** Null if the event doesn't say. */
  signature: Signature | 'unsigned' | null;
  /** SHA256 in capitals without the leading 0x, or null if the event has none. */
  hash: string | null;
  user: string;
  count: number;
  recorded: Set<Recorded>;
}

export interface Signature {
  publisher: string;
  product: string;
  binary: string;
  version: string;
}

export interface EventLog {
  apps: LoggedApp[];
  /** Events that record an app being allowed or blocked. */
  checkedCount: number;
  /** Other AppLocker events, such as App Control or managed installer ones. */
  skippedCount: number;
  /** Damaged parts of an .evtx file, each of which may hold several events. */
  unreadableCount: number;
  /** Whether an export replaced characters such as ® in a path or publisher, so they can't be recovered. */
  hasLostCharacters: boolean;
  first: Date | null;
  last: Date | null;
  /** The AppLocker logs that have at least one event in the file, and when the first of those was. */
  logs: Map<string, Date | null>;
}

/** What text conversion leaves behind when it doesn't recognise a character. */
export const LOST_CHARACTER = '\ufffd';

export class EventLogError extends Error {}

export const LOG_NAMES = ['EXE and DLL', 'MSI and Script', 'Packaged app-Execution', 'Packaged app-Deployment'];

/**
 * The events that record a decision about an app:
 * https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/using-event-viewer-with-applocker
 */
const DECISIONS: Record<string, Recorded> = {
  8002: 'allowed',
  8003: 'audited',
  8004: 'blocked',
  8005: 'allowed',
  8006: 'audited',
  8007: 'blocked',
  8020: 'allowed',
  8021: 'audited',
  8022: 'blocked',
  8023: 'allowed',
  8024: 'audited',
  8025: 'blocked',
};

const TYPES: Record<string, string> = { EXE: 'Exe', DLL: 'Dll', MSI: 'Msi', SCRIPT: 'Script', APPX: 'Appx' };

const LOG_PREFIX = 'Microsoft-Windows-AppLocker/';
const HOW_TO_EXPORT = 'Use “Export the AppLocker events as XML” under Commands.';

export function readEventLog(bytes: Uint8Array, text: string): EventLog {
  const decoded = isEvtx(bytes) ? decodeEvtx(bytes) : null;
  const events = findEvents(decoded?.xml ?? text);
  const unreadableCount = decoded?.unreadableCount ?? 0;
  if (events.length === 0 && unreadableCount > 0) {
    throw new EventLogError(`This .evtx file is damaged, and none of its events can be read. ${HOW_TO_EXPORT}`);
  }
  const applocker = events.filter((event) => valueOf(event, 'Channel').startsWith(LOG_PREFIX));
  if (applocker.length === 0) {
    throw new EventLogError(
      events.length === 0
        ? `This event log is empty. ${HOW_TO_EXPORT}`
        : `This event log has no AppLocker events. It may be from a different Windows log. ${HOW_TO_EXPORT}`,
    );
  }

  const apps = new Map<string, LoggedApp>();
  const logs = new Map<string, Date | null>();
  let checkedCount = 0;
  let first: Date | null = null;
  let last: Date | null = null;

  for (const event of applocker) {
    const recorded = DECISIONS[valueOf(event, 'EventID')];
    const app = recorded && readApp(event);
    if (!app) {
      continue;
    }

    checkedCount++;
    const logName = valueOf(event, 'Channel').slice(LOG_PREFIX.length);
    const logStart = logs.get(logName) ?? null;
    logs.set(logName, logStart);
    const time = new Date(elementIn(event, 'TimeCreated')?.getAttribute('SystemTime') ?? '');
    if (!Number.isNaN(time.getTime())) {
      if (!first || time < first) first = time;
      if (!last || time > last) last = time;
      if (!logStart || time < logStart) logs.set(logName, time);
    }

    const known = apps.get(app.key) ?? app;
    known.count++;
    known.recorded.add(recorded);
    apps.set(app.key, known);
  }

  if (checkedCount === 0) {
    throw new EventLogError(
      'This log has AppLocker events, but none of them records an app being allowed or blocked. ' +
        'Windows only records those while a policy with rules is active, such as one in Audit only.',
    );
  }
  return {
    apps: [...apps.values()],
    checkedCount,
    skippedCount: applocker.length - checkedCount,
    unreadableCount,
    hasLostCharacters: [...apps.values()].some((app) => app.key.includes(LOST_CHARACTER)),
    first,
    last,
    logs,
  };
}

function findEvents(text: string): Element[] {
  if (/<!DOCTYPE/i.test(text)) {
    throw new EventLogError('This file contains a DOCTYPE section, which Windows event logs never have.');
  }

  const content = text
    .replace(/^\uFEFF?\s*(<\?xml[^>]*\?>)?/, '')
    // Windows can write control characters that XML does not allow, and one would make the whole file unreadable.
    .replace(/&#(?:x0*(?:[0-8bcef]|1[0-9a-f])|0*(?:[0-8]|1[124-9]|2\d|3[01]));/gi, '');
  // Some tools write events one after another with nothing around them, which is not valid XML until wrapped.
  const document = new DOMParser().parseFromString(`<File>${content}</File>`, 'application/xml');
  if (document.getElementsByTagName('parsererror').length > 0) {
    throw new EventLogError(
      `This file is not valid XML, so it may be damaged, incomplete or in another format. ${HOW_TO_EXPORT}`,
    );
  }

  const roots = Array.from(document.documentElement.children);
  if (roots[0]?.localName === 'AppLockerPolicy') {
    throw new EventLogError('This is an AppLocker policy, not an event log. To open it, use Open.');
  }
  if (!roots.some((root) => root.localName === 'Events' || root.localName === 'Event')) {
    throw new EventLogError(`This is not an event log. ${HOW_TO_EXPORT}`);
  }
  return Array.from(document.getElementsByTagNameNS('*', 'Event'));
}

function readApp(event: Element): LoggedApp | null {
  const data = elementIn(event, 'RuleAndFileData');
  const type = data && TYPES[valueOf(data, 'PolicyName').toUpperCase()];
  if (!data || !type) {
    return null;
  }

  const path = valueOf(data, 'FilePath') || null;
  const packageName = valueOf(data, 'Package') || null;
  const publisherText = valueOf(data, 'Fqbn');
  const hash = valueOf(data, 'FileHash').replace(/^0x/i, '').toUpperCase();
  const user = valueOf(data, 'TargetUser') || (elementIn(event, 'Security')?.getAttribute('UserID') ?? '');
  const fullPath = valueOf(data, 'FullFilePath') || null;
  return {
    key: JSON.stringify([type, path?.toUpperCase(), fullPath?.toUpperCase(), packageName, publisherText, hash, user]),
    type,
    path,
    fullPath,
    packageName,
    signature: readSignature(publisherText),
    hash: /^[0-9A-F]{64}$/.test(hash) ? hash : null,
    user,
    count: 0,
    recorded: new Set(),
  };
}

/** Reads "publisher\product\file name\version". Windows writes "-" for an unsigned file. */
function readSignature(text: string): LoggedApp['signature'] {
  if (text === '-') {
    return 'unsigned';
  }
  const parts = text.split('\\');
  if (parts.length < 4) {
    return null;
  }
  return {
    publisher: parts[0]!,
    product: parts.slice(1, -2).join('\\'),
    binary: parts.at(-2)!,
    version: parts.at(-1)!,
  };
}

function elementIn(parent: Element, name: string): Element | null {
  return parent.getElementsByTagNameNS('*', name)[0] ?? null;
}

function valueOf(parent: Element, name: string): string {
  return elementIn(parent, name)?.textContent?.trim() ?? '';
}
