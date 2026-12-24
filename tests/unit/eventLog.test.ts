import { describe, expect, it } from 'vitest';
import { EventLogError, readEventLog } from '../../src/policy/events';
import { createStartingPolicy } from '../../src/policy/newPolicy';
import { PolicyDocument } from '../../src/policy/policy';
import { accountsToAsk, membershipKey, replay } from '../../src/policy/replay';
import { evtx } from '../evtx';
import { event, type EventFields, eventLog, OTHER_EVENT, USER } from '../events';

const ADMINISTRATORS = 'S-1-5-32-544';
const GROUP = 'S-1-5-21-1-2-3-2000';
const HASH = 'AB'.repeat(32);

const read = (text: string) => readEventLog(new TextEncoder().encode(text), text);

function policy(rules: string, type = 'Exe', mode = 'Enabled'): PolicyDocument {
  return PolicyDocument.parse(
    `<AppLockerPolicy Version="1"><RuleCollection Type="${type}" EnforcementMode="${mode}">${rules}</RuleCollection></AppLockerPolicy>`,
  );
}

function rule(condition: string, { action = 'Allow', sid = 'S-1-1-0', exceptions = '' } = {}): string {
  const kind = /<File(\w+)Condition/.exec(condition)![1];
  return `<File${kind}Rule Id="${action}-${sid}" Name="${action} rule" Description="" UserOrGroupSid="${sid}" Action="${action}"><Conditions>${condition}</Conditions><Exceptions>${exceptions}</Exceptions></File${kind}Rule>`;
}

const path = (value: string) => `<FilePathCondition Path="${value}" />`;
const hash = (data: string, type = 'SHA256') =>
  `<FileHashCondition><FileHash Type="${type}" Data="${data}" SourceFileName="a.exe" SourceFileLength="1" /></FileHashCondition>`;
const publisher = (name: string, product = '*', binary = '*', low = '*', high = '*') =>
  `<FilePublisherCondition PublisherName="${name}" ProductName="${product}" BinaryName="${binary}"><BinaryVersionRange LowSection="${low}" HighSection="${high}" /></FilePublisherCondition>`;

function judge(document: PolicyDocument, fields: EventFields, groups: Record<string, boolean> = {}) {
  const { apps } = read(eventLog(event(fields)));
  const memberships = new Map(
    Object.entries(groups).map(([group, isMember]) => [membershipKey(fields.user ?? USER, group), isMember]),
  );
  return replay(document, apps, memberships).get(apps[0]!)!;
}

const outcome = (...args: Parameters<typeof judge>) => judge(...args).outcome;

describe('reading an event log', () => {
  it('groups repeats, and counts what it skips', () => {
    const app = { path: '%OSDRIVE%\\TOOLS\\A.EXE', fullPath: 'C:\\Tools\\a.exe', hash: HASH };
    const log = read(
      eventLog(
        event({ ...app, time: '2026-12-02T10:00:00Z' }),
        event({ ...app, id: 8003, time: '2026-12-01T10:00:00Z' }),
        event({ type: 'APPX', id: 8020, package: 'CALC', signature: 'CN=M, C=US\\CALC\\APPX\\11.2607.0.00' }),
        OTHER_EVENT,
      ),
    );
    expect(log).toMatchObject({ checkedCount: 3, skippedCount: 1 });
    expect(log.apps).toHaveLength(2);
    expect(log.apps[0]).toMatchObject({ type: 'Exe', count: 2, hash: HASH, signature: 'unsigned' });
    expect([...log.apps[0]!.recorded]).toEqual(['allowed', 'audited']);
    expect(log.apps[1]!.signature).toEqual({ publisher: 'CN=M, C=US', product: 'CALC', binary: 'APPX', version: '11.2607.0.00' });
    expect(log.first?.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect([...log.logs.keys()]).toEqual(['EXE and DLL', 'Packaged app-Execution']);
    expect(log.logs.get('EXE and DLL')?.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect(log.logs.get('Packaged app-Execution')?.toISOString()).toBe('2026-12-23T16:21:15.207Z');
  });

  it('reads events with nothing around them, and ignores characters XML does not allow', () => {
    expect(read(`<?xml version="1.0"?>${event({ path: 'C:\\A&#x1;.EXE' })}${event()}`).apps).toHaveLength(2);
  });

  it.each([
    ['damaged', eventLog(event()).slice(0, -40), 'not valid XML'],
    ['another format', 'Level,Date\r\nInformation,1', 'not an event log'],
    ['a different XML file', '<Something />', 'not an event log'],
    ['a policy', '<AppLockerPolicy Version="1" />', 'an AppLocker policy, not an event log'],
    ['empty', '<Events></Events>', 'event log is empty'],
    ['unrelated', eventLog(event()).replaceAll('AppLocker/', 'Other/'), 'no AppLocker events'],
    ['without any decisions', eventLog(OTHER_EVENT), 'none of them records an allowed or blocked app'],
    ['a damaged .evtx file', 'ElfFile\0', '.evtx file is damaged'],
    ['carrying a DOCTYPE', '<!DOCTYPE x><Events />', 'DOCTYPE'],
  ])('J4: explains a file that is %s', (_, text, message) => {
    expect(() => read(text)).toThrow(EventLogError);
    expect(() => read(text)).toThrow(message);
  });
});

describe('reading an .evtx file', () => {
  const app = { path: '%OSDRIVE%\\TOOLS & CO\\Ünï.EXE', fullPath: 'C:\\Tools & Co\\Ünï.exe', hash: HASH };
  const script = { id: 8007, type: 'SCRIPT', path: '%OSDRIVE%\\A.PS1', signature: 'O=CONTOSO, C=GB\\\\\\0.0.0.0' };
  const readFile = (bytes: Uint8Array) => readEventLog(bytes, '');

  it('finds the same as in the XML export of the same events', () => {
    const { unreadableCount, ...log } = readFile(evtx([app, { ...app, id: 8003 }], [script]));
    expect(unreadableCount).toBe(0);
    expect(log).toMatchObject({ checkedCount: 3, skippedCount: 0 });
    const xml = eventLog(event({ ...app, path: app.path.replace('&', '&amp;'), fullPath: app.fullPath.replace('&', '&amp;') }), event(script));
    expect(log.apps.map(({ key, count, recorded, ...rest }) => rest)).toEqual(
      read(xml).apps.map(({ key, count, recorded, ...rest }) => rest),
    );
    expect(log.first?.toISOString()).toBe('2026-12-23T16:21:15.000Z');
    expect([...log.logs.keys()]).toEqual(['EXE and DLL', 'MSI and Script']);
  });

  it('J4: counts damaged parts, and never uses what is in them', () => {
    const changed = evtx([app], [script]);
    changed[0x11000 + 0x400]! ^= 1;
    expect(readFile(changed)).toMatchObject({ checkedCount: 1, unreadableCount: 1 });
    expect(readFile(evtx([app], [script]).subarray(0, 0x11800))).toMatchObject({ checkedCount: 1, unreadableCount: 1 });
    expect(() => readFile(changed.subarray(0, 0x5000))).toThrow('.evtx file is damaged');
  });

  it('J4: survives any single damaged byte, even when Windows had not finished writing the file', () => {
    const file = evtx([app, script]);
    file[120] = 1;
    const end = 0x1200 + new DataView(file.buffer).getUint32(0x1000 + 48, true) - 0x200;
    for (let i = 0x1200; i < end; i++) {
      const damaged = file.slice();
      damaged[i]! ^= 0xff;
      try {
        readFile(damaged);
      } catch (error) {
        expect(error).toBeInstanceOf(EventLogError);
      }
    }
  });
});

describe('checking apps against a policy', () => {
  it('matches paths however they are written', () => {
    const file = { path: '%PROGRAMFILES%\\TOOL\\A.EXE', fullPath: 'C:\\Program Files (x86)\\Tool\\a.exe' };
    expect(outcome(policy(rule(path('%PROGRAMFILES%\\*'))), file)).toBe('allowed');
    expect(outcome(policy(rule(path('C:\\Program Files (x86)\\Tool\\a.exe'))), file)).toBe('allowed');
    expect(outcome(policy(rule(path('%OSDRIVE%\\*\\tool\\*.exe'))), file)).toBe('allowed');
    expect(outcome(policy(rule(path('C:\\Program Files\\*'))), file)).toBe('blocked');
    expect(outcome(policy(rule(path('%PROGRAMFILES%\\Too'))), file)).toBe('blocked');
    expect(outcome(policy(rule(path('%WINDIR%\\*'))), { path: '%SYSTEM32%\\A.EXE' })).toBe('allowed');
  });

  it('allows for Windows being on another drive', () => {
    const file = { path: '%OSDRIVE%\\TOOLS\\A.EXE', fullPath: 'E:\\Tools\\a.exe' };
    expect(outcome(policy(rule(path('E:\\Tools\\*'))), file)).toBe('allowed');
    expect(outcome(policy(rule(path('C:\\Tools\\*'))), file)).toBe('blocked');
  });

  it('matches publishers, products, file names and versions', () => {
    const file = { path: 'D:\\A.EXE', signature: 'O=CONTOSO, C=GB\\SUITE\\A.EXE\\2.5.0.0' };
    const check = (...args: Parameters<typeof publisher>) => outcome(policy(rule(publisher(...args))), file);
    expect(check('*')).toBe('allowed');
    expect(check('O=Contoso, C=GB', 'Suite', 'a.exe', '2.0.0.0', '3.0.0.0')).toBe('allowed');
    expect(check('O=CONTOSO, C=GB', '*', '*', '2.5.0.1')).toBe('blocked');
    expect(check('O=CONTOSO, C=GB', '*', '*', '*', '2.4.0.0')).toBe('blocked');
    expect(check('O=CONT*')).toBe('blocked');
    expect(check('*', 'OTHER')).toBe('blocked');
    expect(outcome(policy(rule(publisher('*'))), { path: 'D:\\A.EXE' })).toBe('blocked');
  });

  it('matches file hashes', () => {
    expect(outcome(policy(rule(hash(`0x${HASH.toLowerCase()}`))), { hash: HASH })).toBe('allowed');
    expect(outcome(policy(rule(hash(`0x${'CD'.repeat(32)}`))), { hash: HASH })).toBe('blocked');
  });

  it('lets deny rules win, and respects exceptions', () => {
    const file = { path: '%OSDRIVE%\\TOOLS\\A.EXE' };
    const everything = rule(path('*'));
    expect(outcome(policy(everything + rule(path('*\\a.exe'), { action: 'Deny' })), file)).toBe('blocked');
    expect(outcome(policy(rule(path('*'), { exceptions: path('%OSDRIVE%\\Tools\\*') })), file)).toBe('blocked');
    expect(
      outcome(policy(everything + rule(path('*'), { action: 'Deny', exceptions: path('*\\a.exe') })), file),
    ).toBe('allowed');
  });

  it('knows which rule types restrict anything', () => {
    const calculator = { type: 'APPX', id: 8020, package: 'CALC', signature: 'CN=M\\CALC\\APPX\\1.0.0.0' };
    expect(outcome(policy(''), { type: 'SCRIPT', id: 8005, path: 'C:\\A.PS1' })).toBe('allowed');
    expect(outcome(policy('', 'Exe', 'NotConfigured'), calculator)).toBe('allowed');
    expect(outcome(policy(rule(path('*'))), calculator)).toBe('blocked');
    expect(outcome(policy(rule(publisher('*')), 'Appx'), calculator)).toBe('allowed');
  });

  it('J3: never says allowed when a group is unknown', () => {
    const file = { path: '%OSDRIVE%\\TOOLS\\A.EXE' };
    const document = policy(rule(path('*'), { sid: GROUP }));
    expect(judge(document, file)).toMatchObject({ outcome: 'unsure', reason: expect.stringContaining(GROUP) });
    expect(outcome(document, file, { [GROUP]: true })).toBe('allowed');
    expect(outcome(document, file, { [GROUP]: false })).toBe('blocked');

    const denied = policy(rule(path('*')) + rule(path('*'), { sid: GROUP, action: 'Deny' }));
    expect(judge(denied, file)).toMatchObject({ outcome: 'unsure', reason: expect.stringContaining('possibly denies it') });
    expect(outcome(denied, file, { [GROUP]: false })).toBe('allowed');
    expect(accountsToAsk(denied, read(eventLog(event(file))).apps)).toEqual([GROUP]);
  });

  it('J3: only trusts an administrator rule for programs, because scripts depend on elevation', () => {
    const admins = { [ADMINISTRATORS]: true };
    const all = rule(path('*'), { sid: ADMINISTRATORS });
    expect(outcome(policy(all), { path: 'C:\\A.EXE' }, admins)).toBe('allowed');
    const script = { type: 'SCRIPT', id: 8006, path: 'C:\\A.PS1' };
    expect(judge(policy(all, 'Script'), script, admins)).toMatchObject({
      outcome: 'unsure',
      reason: expect.stringContaining('run as administrator'),
    });
  });

  it('J3: does not trust a shortened path beyond the folders it can read', () => {
    const file = { path: '%OSDRIVE%\\TOOLS\\HELLO-~1.EXE', fullPath: 'C:\\Tools\\HELLO-~1.EXE' };
    const check = (value: string, action = 'Allow') => outcome(policy(rule(path('*')) + rule(path(value), { action })), file);
    const alone = (value: string) => outcome(policy(rule(path(value))), file);
    expect(alone('C:\\Tools\\*')).toBe('allowed');
    expect(alone('C:\\Other\\*')).toBe('blocked');
    expect(alone('C:\\Tools\\hello-unsigned.exe')).toBe('unsure');
    expect(alone('C:\\Tools\\HELLO-~1.EXE')).toBe('unsure');
    expect(check('*\\hello-unsigned.exe', 'Deny')).toBe('unsure');
    expect(outcome(policy(rule(path('%PROGRAMFILES%\\*'))), { path: '%OSDRIVE%\\PROGRA~1\\A.EXE' })).toBe('unsure');
    expect(outcome(policy(rule(path('*')) + rule(path('C:\\LONGFO~1\\*'), { action: 'Deny' })), { path: '%OSDRIVE%\\LONG FOLDER\\A.EXE' })).toBe('unsure');
  });

  it('J3: does not guess at characters an export lost', () => {
    const file = { path: '%OSDRIVE%\\CAF\ufffd\\A.EXE', signature: 'O=M\\WINDOWS\ufffd SYSTEM\\A.EXE\\1.0.0.0' };
    expect(read(eventLog(event(file))).hasLostCharacters).toBe(true);
    expect(read(eventLog(event({ signature: 'O=M\\WINDOWS® SYSTEM\\A.EXE\\1.0.0.0' }))).hasLostCharacters).toBe(false);
    const product = publisher('O=M', 'WINDOWS® SYSTEM');
    expect(outcome(policy(rule(path('*')) + rule(product, { action: 'Deny' })), file)).toBe('unsure');
    expect(judge(policy(rule(product)), file)).toMatchObject({
      outcome: 'unsure',
      reason: expect.stringContaining('lost some characters'),
    });
    expect(outcome(policy(rule(publisher('O=M', 'OFFICE® SYSTEM'))), file)).toBe('blocked');
    expect(outcome(policy(rule(publisher('O=M'))), file)).toBe('allowed');
    expect(outcome(policy(rule(path('C:\\Café\\*'))), file)).toBe('unsure');
    expect(outcome(policy(rule(path('D:\\Tools\\*'))), file)).toBe('blocked');
  });

  it('J3: cannot judge a script by its hash when Windows left the hash empty', () => {
    const script = { id: 8007, type: 'SCRIPT', path: 'C:\\A.PS1', hash: '' };
    expect(judge(policy(rule(hash(`0x${HASH}`)), 'Script'), script)).toMatchObject({
      outcome: 'unsure',
      reason: expect.stringContaining('does not include the hash of this file'),
    });
  });

  it('J3: gives the reason when the log or the policy leaves something out', () => {
    const cases: [PolicyDocument, EventFields, string][] = [
      [policy(rule(hash(`0x${HASH}`))), { path: 'C:\\A.EXE' }, 'does not include the hash of this file'],
      [policy(rule(path('C:\\Tools\\*'))), { hash: HASH }, 'does not include the path of this file'],
      [policy(rule(path('C:\\Windows\\System32\\*'))), { path: '%SYSTEM32%\\A.EXE' }, 'which of two Windows folders'],
      [policy(rule(publisher('*'))), { path: 'C:\\A.EXE', signature: '' }, 'does not show the publisher'],
      [policy(rule(publisher('*', '*', 'A'))), { signature: 'O=C\\P\\A.EXE\\1.0.0.0' }, 'part of the file name'],
      [policy(`${rule(path('*'))}<FutureRule Id="1" Action="Deny" />`), { path: 'C:\\A.EXE' }, 'does not recognise'],
      [policy(rule(path('*'), { exceptions: '<FutureCondition />' })), { path: 'C:\\A.EXE' }, 'does not recognise'],
      [policy(rule(path('D:\\*'))), { path: 'C:\\A.EXE', user: 'S-1-5-18' }, 'Windows service'],
    ];
    for (const [document, fields, reason] of cases) {
      expect(judge(document, fields)).toMatchObject({ outcome: 'unsure', reason: expect.stringContaining(reason) });
    }
  });

  it('agrees with what a real PC recorded for the default rules in Audit only', () => {
    const document = createStartingPolicy();
    const admins = { [ADMINISTRATORS]: true };
    expect(outcome(document, { path: '%SYSTEM32%\\WHOAMI.EXE', fullPath: 'C:\\Windows\\System32\\whoami.exe' })).toBe('allowed');
    expect(outcome(document, { path: '%OSDRIVE%\\USERS\\A\\COPY.EXE' }, admins)).toBe('allowed');
    expect(outcome(document, { id: 8006, type: 'SCRIPT', path: '%OSDRIVE%\\USERS\\A\\HELLO.PS1' }, { [ADMINISTRATORS]: false })).toBe('blocked');
  });
});
