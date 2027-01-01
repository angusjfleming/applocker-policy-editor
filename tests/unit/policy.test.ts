import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Condition, conditionKey, publisherCondition } from '../../src/policy/conditions';
import { isValidVersion, overlaps } from '../../src/policy/coverage';
import { PolicyEditor } from '../../src/policy/editor';
import { decodePolicy } from '../../src/policy/files';
import { filterRules } from '../../src/policy/filter';
import { describeCondition } from '../../src/policy/names';
import { allRules, createStartingPolicy } from '../../src/policy/newPolicy';
import { OverlapIndex } from '../../src/policy/overlapIndex';
import { findPathProblem, isUserWritable } from '../../src/policy/paths';
import { type Action, EVERYONE, KNOWN_TYPES, type Mode, PolicyDocument, PolicyFormatError, type Rule } from '../../src/policy/policy';
import { findLockoutRisks, findRuleNotes, MAXIMUM_NOTES } from '../../src/policy/review';

const fixture = (name: string) => readFileSync(`tests/fixtures/${name}`, 'utf8');
const sample = () => new PolicyEditor(PolicyDocument.parse(fixture('sample-policy.xml')));
const empty = () => new PolicyEditor(PolicyDocument.createEmpty());

function safePolicy(): PolicyEditor {
  const editor = empty();
  for (const type of KNOWN_TYPES) {
    editor.addMissingDefaults(type);
    editor.setMode(type, 'Enabled');
  }
  return editor;
}

function ruleNamed(editor: PolicyEditor, text: string): Rule {
  const found = editor.policy.collections.flatMap((c) => c.rules).filter((r) => r.name.includes(text));
  expect(found).toHaveLength(1);
  return found[0]!;
}

/** Everything that matters in an XML file: names, attributes in any order, and structure. */
function canonical(xml: string): unknown {
  const read = (element: Element): unknown => ({
    name: element.nodeName,
    attributes: Object.fromEntries(Array.from(element.attributes, (a) => [a.name, a.value] as const).sort()),
    children: Array.from(element.children, read),
  });
  return read(new DOMParser().parseFromString(xml, 'application/xml').documentElement);
}

describe('opening and saving', () => {
  it('B3: a round trip with no edits changes nothing', () => {
    const xml = fixture('sample-policy.xml');
    const once = PolicyDocument.parse(xml).toXml();
    // The file has only Exe, Msi and Appx, so the types it leaves out are added as empty.
    const added = ['Script', 'Dll'].map((t) => `<RuleCollection Type="${t}" EnforcementMode="NotConfigured" />`);
    expect(canonical(once)).toEqual(canonical(xml.replace('</AppLockerPolicy>', `${added.join('')}</AppLockerPolicy>`)));
    expect(PolicyDocument.parse(once).toXml()).toBe(once);
  });

  it('B6: an empty policy is saved with every rule type, so Windows drops its old rules', () => {
    const saved = PolicyDocument.parse(PolicyDocument.parse('<AppLockerPolicy Version="1" />').toXml());
    expect(saved.collections.map((c) => [c.type, c.mode, c.rules.length])).toEqual(
      KNOWN_TYPES.map((type) => [type, 'NotConfigured', 0]),
    );
  });

  it('B4: bad files are refused with specific messages', () => {
    const message = (xml: string) => {
      try {
        PolicyDocument.parse(xml);
      } catch (error) {
        expect(error).toBeInstanceOf(PolicyFormatError);
        return (error as Error).message;
      }
      throw new Error('The file was accepted.');
    };
    expect(message('<AppLockerPolicy Version="1">')).toContain('not valid XML');
    expect(message('')).toContain('This file is empty');
    expect(message('<Something Version="1" />')).toContain('<Something>');
    expect(message('<AppLockerPolicy Version="9" />')).toContain('“9”');
    expect(message('<!DOCTYPE x [<!ENTITY a "b">]><AppLockerPolicy Version="1" />')).toContain('DOCTYPE');
  });

  it('B5: items the app does not recognise survive edits and saving', () => {
    const editor = sample();
    expect(editor.policy.findCollection('Exe')!.unrecognisedCount).toBe(1);
    editor.deleteRule(ruleNamed(editor, 'Vendor X'));
    expect(editor.policy.toXml()).toContain('<FutureRuleType Id="0b5e7c10-2222-4d3e-9a1b-3c4d5e6f7a8b"');

    const odd = '<AppLockerPolicy Version="1"><RuleCollection Type="ManagedInstaller" EnforcementMode="AuditOnly"><x:New xmlns:x="urn:x">a &lt; b</x:New><!-- note --></RuleCollection></AppLockerPolicy>';
    const saved = PolicyDocument.parse(odd).toXml();
    expect(saved).toContain('<x:New xmlns:x="urn:x">a &lt; b</x:New>');
    expect(saved).toContain('<!-- note -->');
  });

  it('B6: a policy with no rule types loads, and can be edited', () => {
    const editor = new PolicyEditor(PolicyDocument.parse('<AppLockerPolicy Version="1" />'));
    const before = editor.policy.toXml();
    editor.setMode('Exe', 'AuditOnly');
    expect(editor.policy.findCollection('Exe')!.mode).toBe('AuditOnly');
    editor.undo();
    expect(editor.policy.toXml()).toBe(before);
  });

  it('special characters in names survive', () => {
    const editor = sample();
    const name = 'Prüfung 日本 <"&\'> \t tab';
    editor.updateRule(ruleNamed(editor, 'Vendor X'), { name });
    expect(PolicyDocument.parse(editor.policy.toXml()).findCollection('Exe')!.rules.at(-1)!.name).toBe(name);
  });

  it('reads UTF-8 and UTF-16 files', () => {
    const xml = '<?xml version="1.0" encoding="utf-16"?><AppLockerPolicy Version="1" />';
    const utf16 = (bigEndian: boolean, mark: boolean) => {
      const text = (mark ? '\uFEFF' : '') + xml;
      const view = new DataView(new ArrayBuffer(text.length * 2));
      Array.from(text).forEach((c, i) => view.setUint16(i * 2, c.charCodeAt(0), !bigEndian));
      return new Uint8Array(view.buffer);
    };
    for (const bytes of [new TextEncoder().encode(`\uFEFF${xml}`), utf16(false, true), utf16(true, true), utf16(false, false)]) {
      expect(PolicyDocument.parse(decodePolicy(bytes)).collections).toEqual([]);
    }
  });
});

describe('lockout checks', () => {
  it('E1: complete defaults raise nothing', () => {
    expect(findLockoutRisks(safePolicy().policy)).toEqual([]);
  });

  it('E1: each missing required default is found, in Enabled and in Not configured', () => {
    for (const mode of ['Enabled', 'NotConfigured'] as const) {
      for (const text of [
        'programs in the Windows', 'programs in the Program Files', 'scripts in the Windows', 'scripts in the Program Files',
        'DLLs in the Windows', 'DLLs in the Program Files', 'signed installers', 'Windows\\Installer',
      ]) {
        const editor = safePolicy();
        KNOWN_TYPES.forEach((type) => editor.setMode(type, mode));
        editor.deleteRule(ruleNamed(editor, text));
        const risks = findLockoutRisks(editor.policy);
        expect(risks, `${text} in ${mode}`).toHaveLength(1);
        expect(risks[0]!.message).toContain(text);
      }
    }
  });

  it('E1: Audit only is not reported', () => {
    const editor = sample();
    editor.setMode('Exe', 'AuditOnly');
    expect(findLockoutRisks(editor.policy)).toEqual([]);
  });

  it('E1: a default limited to one account does not count', () => {
    const editor = safePolicy();
    editor.updateRule(ruleNamed(editor, 'programs in the Windows'), { sid: 'S-1-5-21-1-2-3-1001' });
    expect(findLockoutRisks(editor.policy)[0]!.message).toContain('Windows folder');
  });

  it('E11: enforced programs with no Store app rule is found', () => {
    for (const mode of ['Enabled', 'NotConfigured'] as const) {
      const editor = empty();
      editor.addMissingDefaults('Exe');
      editor.setMode('Exe', mode);
      expect(findLockoutRisks(editor.policy)).toEqual([
        { type: 'Appx', enforcedBy: 'Exe', message: expect.stringContaining('This policy blocks every Store app') },
      ]);
      editor.addMissingDefaults('Appx');
      expect(findLockoutRisks(editor.policy)).toEqual([]);
    }
  });

  describe('E12: a deny rule that cancels the default rules is found', () => {
    const path = (value: string): Condition => ({ kind: 'path', path: value });
    const windows = 'MICROSOFT® WINDOWS® OPERATING SYSTEM';
    const microsoft = 'O=MICROSOFT CORPORATION, L=REDMOND, S=WASHINGTON, C=US';
    const risksWith = (type: string, condition: Condition, { sid = EVERYONE, exception, mode = 'Enabled' }: { sid?: string; exception?: Condition; mode?: Mode } = {}) => {
      const editor = safePolicy();
      editor.setMode(type, mode);
      const [rule] = editor.addRules([{ type, name: 'My block', action: 'Deny', sid, condition }]).rules;
      if (exception) editor.updateRule(rule!, { addException: exception });
      return findLockoutRisks(editor.policy);
    };

    it.each<[string, Condition, string]>([
      ['Exe', path('*'), 'explorer.exe'],
      ['Exe', path('*.exe'), 'explorer.exe'],
      ['Exe', path('%WINDIR%\\*'), 'explorer.exe'],
      ['Exe', path('C:\\Windows\\*'), 'explorer.exe'],
      ['Exe', path('%OSDRIVE%\\*'), 'explorer.exe'],
      ['Exe', path('%SYSTEM32%\\*'), 'svchost.exe'],
      ['Exe', path('C:\\Windows\\System32\\*'), 'svchost.exe'],
      ['Exe', path('%WINDIR%\\explorer.exe'), 'explorer.exe'],
      ['Exe', path('%SYSTEM32%\\userinit.exe'), 'userinit.exe'],
      ['Exe', path('%PROGRAMFILES%\\*'), 'all files in the Program Files folder'],
      ['Exe', path('C:\\Program Files\\*'), 'all files in the Program Files folder'],
      ['Exe', publisherCondition(), 'explorer.exe'],
      ['Exe', publisherCondition({ publisher: microsoft }), 'explorer.exe'],
      ['Exe', publisherCondition({ publisher: microsoft, product: windows, binary: 'SVCHOST.EXE' }), 'svchost.exe'],
      ['Exe', publisherCondition({ publisher: microsoft, product: windows, lowVersion: '10.0.0.0' }), 'explorer.exe'],
      ['Dll', path('%SYSTEM32%\\*'), 'kernel32.dll'],
      ['Dll', path('%SYSTEM32%\\user32.dll'), 'user32.dll'],
      ['Dll', path('%PROGRAMFILES%\\*'), 'all files in the Program Files folder'],
      ['Script', path('%WINDIR%\\*'), 'all files in the Windows folder'],
      ['Script', path('%PROGRAMFILES%\\*'), 'all files in the Program Files folder'],
      ['Msi', path('%WINDIR%\\Installer\\*'), 'all files in the Windows\\Installer folder'],
      ['Msi', publisherCondition(), 'all signed installers'],
      ['Appx', publisherCondition(), 'all signed Store apps'],
    ])('%s %j', (type, condition, blocked) => {
      for (const mode of ['Enabled', 'NotConfigured'] as const) {
        expect(risksWith(type, condition, { mode })).toEqual([
          {
            type,
            enforcedBy: type,
            message: expect.stringContaining(`“My block” denies files that Windows and apps need, such as ${blocked}.`),
            rule: expect.objectContaining({ name: 'My block' }),
          },
        ]);
      }
      expect(risksWith(type, condition, { mode: 'AuditOnly' })).toEqual([]);
    });

    it('for each group that includes ordinary users or administrators', () => {
      for (const sid of ['S-1-5-11', 'S-1-5-32-545', 'S-1-5-4', 'S-1-5-32-544']) {
        expect(risksWith('Exe', path('%WINDIR%\\*'), { sid }), sid).toHaveLength(1);
      }
    });

    it('unless its exceptions keep Windows and apps working', () => {
      expect(risksWith('Exe', path('%WINDIR%\\*'), { exception: path('%WINDIR%\\*') })).toEqual([]);
      expect(risksWith('Exe', path('%WINDIR%\\*'), { exception: path('%SYSTEM32%\\*') })).toHaveLength(1);
    });

    it('but ordinary deny rules are not', () => {
      for (const [type, condition] of [
        ['Exe', path('%OSDRIVE%\\Users\\*')],
        ['Exe', path('%SYSTEM32%\\cmd.exe')],
        ['Exe', path('%WINDIR%\\Temp\\*')],
        ['Exe', path('%PROGRAMFILES%\\Vendor\\*')],
        ['Exe', publisherCondition({ publisher: 'O=VENDOR, C=GB' })],
        ['Exe', publisherCondition({ publisher: microsoft, product: 'MICROSOFT EDGE' })],
        ['Script', path('*.vbs')],
        ['Appx', publisherCondition({ publisher: 'CN=Vendor' })],
      ] as [string, Condition][]) {
        expect(risksWith(type, condition), JSON.stringify(condition)).toEqual([]);
      }
      expect(risksWith('Exe', path('*'), { sid: 'S-1-5-21-1-2-3-1001' })).toEqual([]);
    });
  });

  it('C3: paths people can write to are recognised', () => {
    for (const path of [
      '%OSDRIVE%\\Users\\*', 'C:\\Users\\sam\\Downloads\\*', '%OSDRIVE%\\*', '*', '%WINDIR%\\Temp\\*', '%HOT%\\*',
      '%OSDRIVE%\\ProgramData\\Vendor\\*',
    ]) {
      expect(isUserWritable(path), path).toBe(true);
    }
    for (const path of ['%WINDIR%\\*', '%PROGRAMFILES%\\*', '%SYSTEM32%\\cmd.exe', 'C:\\Windows\\*']) {
      expect(isUserWritable(path), path).toBe(false);
    }
  });

  it('C3: variables AppLocker does not understand are refused, with a suggestion', () => {
    expect(findPathProblem('%USERPROFILE%\\*')?.suggestion).toBe('%OSDRIVE%\\Users\\*');
    expect(findPathProblem('%TEMP%\\*')?.suggestion).toBe('%OSDRIVE%\\Users\\*');
    expect(findPathProblem('%ProgramFiles(x86)%\\App\\*')?.suggestion).toBe('%PROGRAMFILES%\\App\\*');
    expect(findPathProblem(' ')).not.toBeNull();
    for (const path of ['%OSDRIVE%\\Users\\*', '%ProgramFiles%\\App\\*', 'C:\\Tools\\100% done\\a.exe', '*']) {
      expect(findPathProblem(path), path).toBeNull();
    }
  });
});

describe('editing', () => {
  it('D2: an exception is added, saved and removed', () => {
    const editor = sample();
    const before = editor.policy.toXml();
    const exception = { kind: 'path', path: '%WINDIR%\\regedit.exe' } as const;
    const rule = editor.updateRule(ruleNamed(editor, 'Windows folder'), { addException: exception });
    const saved = PolicyDocument.parse(editor.policy.toXml()).findCollection('Exe')!.rules[0]!;
    expect(saved.exceptions).toEqual([exception]);
    editor.updateRule(rule, { removeException: exception });
    expect(editor.policy.toXml()).toBe(before);
  });

  it('D2: file hash rules refuse exceptions', () => {
    const editor = new PolicyEditor(PolicyDocument.parse(fixture('review-policy.xml')));
    const rule = ruleNamed(editor, 'tool.exe');
    expect(rule.supportsExceptions).toBe(false);
    expect(() => editor.updateRule(rule, { addException: { kind: 'path', path: '*' } })).toThrow();
  });

  it('D3: changing the account changes nothing else', () => {
    const editor = sample();
    const expected = editor.policy.toXml().replace('S-1-5-21-1-2-3-1001', 'S-1-5-32-545');
    editor.updateRule(ruleNamed(editor, 'Vendor X'), { sid: 'S-1-5-32-545' });
    expect(editor.policy.toXml()).toBe(expected);
  });

  it('D4: undo puts a deleted rule back in the same place with the same ID', () => {
    const editor = sample();
    const before = editor.policy.toXml();
    editor.deleteRule(ruleNamed(editor, 'Program Files'));
    expect(editor.policy.toXml()).not.toBe(before);
    editor.undo();
    expect(editor.policy.toXml()).toBe(before);
  });

  it('D5: undo and redo restore the exact state across 60 edits', () => {
    const editor = sample();
    const states = [editor.policy.toXml()];
    for (let i = 0; i < 60; i++) {
      const scripts = editor.policy.findCollection('Script')?.rules ?? [];
      if (i % 4 === 0) editor.updateRule(editor.policy.findCollection('Exe')!.rules[0]!, { name: `Name ${i}` });
      else if (i % 4 === 1) editor.setMode('Msi', i % 8 === 1 ? 'Enabled' : 'AuditOnly');
      else if (i % 4 === 2) editor.addMissingDefaults('Script');
      else editor.deleteRule(scripts[scripts.length - 1]!);
      states.push(editor.policy.toXml());
    }
    for (let i = 59; i >= 0; i--) {
      editor.undo();
      expect(editor.policy.toXml()).toBe(states[i]);
    }
    expect(editor.undoDescription).toBeNull();
    for (let i = 1; i <= 60; i++) {
      editor.redo();
      expect(editor.policy.toXml()).toBe(states[i]);
    }
  });

  it('D5: a new edit clears redo', () => {
    const editor = empty();
    editor.setMode('Exe', 'AuditOnly');
    editor.undo();
    expect(editor.redoDescription).not.toBeNull();
    editor.setMode('Msi', 'AuditOnly');
    expect(editor.redoDescription).toBeNull();
  });

  it('D6: each mode is written to the XML', () => {
    const editor = empty();
    for (const type of KNOWN_TYPES) {
      for (const mode of ['AuditOnly', 'Enabled', 'NotConfigured'] as const) {
        editor.setMode(type, mode);
        expect(PolicyDocument.parse(editor.policy.toXml()).findCollection(type)!.mode).toBe(mode);
      }
    }
  });

  it('unsaved changes are tracked through save, undo and redo', () => {
    const editor = empty();
    expect(editor.hasUnsavedChanges).toBe(false);
    editor.setMode('Exe', 'AuditOnly');
    expect(editor.hasUnsavedChanges).toBe(true);
    editor.markSaved();
    expect(editor.hasUnsavedChanges).toBe(false);
    editor.undo();
    expect(editor.hasUnsavedChanges).toBe(true);
    editor.redo();
    expect(editor.hasUnsavedChanges).toBe(false);
  });

  it('new rules get unique IDs in the form AppLocker uses', () => {
    const ids = safePolicy().policy.collections.flatMap((c) => c.rules.map((r) => r.id));
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach((id) => expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/));
  });
});

it('says when a file is empty, as PowerShell leaves it after access is denied', () => {
  for (const bytes of [[], [0xff, 0xfe], [0xef, 0xbb, 0xbf, 0x0d, 0x0a]]) {
    expect(() => PolicyDocument.parse(decodePolicy(new Uint8Array(bytes)))).toThrow('This file is empty');
  }
});

describe('a new policy', () => {
  it('starts with the defaults in Audit only, with DLLs left alone', () => {
    const policy = createStartingPolicy();
    expect(policy.collections.map((c) => [c.type, c.mode, c.rules.length])).toEqual([
      ['Exe', 'AuditOnly', 3], ['Msi', 'AuditOnly', 3], ['Script', 'AuditOnly', 3], ['Appx', 'AuditOnly', 1],
      ['Dll', 'NotConfigured', 0],
    ]);
    expect(findLockoutRisks(policy)).toEqual([]);
  });

  it('is safe to turn on as it is', () => {
    const editor = new PolicyEditor(createStartingPolicy());
    ['Exe', 'Msi', 'Script', 'Appx'].forEach((type) => editor.setMode(type, 'Enabled'));
    expect(findLockoutRisks(editor.policy)).toEqual([]);
  });

  it('removing the defaults is one change, and undo puts every rule back in order', () => {
    const editor = new PolicyEditor(createStartingPolicy());
    const before = editor.policy.toXml();
    editor.deleteRules(allRules(editor.policy), 'Remove default rules');
    expect(allRules(editor.policy)).toEqual([]);
    const removed = editor.policy.toXml();
    editor.undo();
    expect(editor.policy.toXml()).toBe(before);
    expect(editor.undoDescription).toBeNull();
    editor.redo();
    expect(editor.policy.toXml()).toBe(removed);
  });
});

describe('reviewing and finding rules', () => {
  const rules = () => PolicyDocument.parse(fixture('review-policy.xml')).findCollection('Exe')!.rules;

  it('D7: only the true duplicate is flagged', () => {
    const notes = findRuleNotes(rules()).filter((n) => n.message.includes('same thing'));
    expect(notes.map((n) => [n.rule.id, n.other.id])).toEqual([['2', '1']]);
  });

  it('D8: overlapping allow and deny rules are flagged, with the order explained', () => {
    // Rules 4 and 5 share a publisher, but their version ranges do not meet.
    const notes = findRuleNotes(rules()).filter((n) => n.message.includes('deny rule wins'));
    expect(notes.map((n) => [n.rule.id, n.other.id])).toEqual([['3', '1'], ['3', '2']]);
    expect(notes[0]!.message).toContain('deny rules first, then allow rules, and blocks everything else');
    expect(notes[0]!.message).toContain('weaker');
  });

  it('D9: search and filters return exactly the expected rules', () => {
    const ids = (search: string, action: Action | null = null) =>
      filterRules(rules(), search, action).map((r) => r.id).join();
    expect(ids('')).toBe('1,2,3,4,5,6');
    expect(ids('', 'Deny')).toBe('3,5,6');
    expect(ids('tools')).toBe('1,2,3');
    expect(ids('contoso', 'Allow')).toBe('4');
    expect(ids('administrators')).toBe('4');
    expect(ids('tools copy')).toBe('2');
    expect(ids('tool.exe')).toBe('6');
  });

  it('describes conditions in plain words', () => {
    expect(rules().map((r) => describeCondition(r.condition))).toEqual([
      '%PROGRAMFILES%\\Tools\\*', '%PROGRAMFILES%\\Tools\\*', 'C:\\Program Files\\Tools\\bad.exe',
      'CONTOSO, version 2.0.0.0 or later', 'CONTOSO, up to version 1.9.0.0', 'tool.exe',
    ]);
    expect(describeCondition(publisherCondition({ publisher: 'O="A, B LTD", C=GB' }))).toBe('A, B LTD');
  });

  it('checks version numbers', () => {
    expect(['*', '1.0.0.0', '65535.0.0.1'].every(isValidVersion)).toBe(true);
    expect(['', '1', '1.0', '1.0.0.70000', 'a.b.c.d'].some(isValidVersion)).toBe(false);
  });

  it('treats conditions with the same content as equal', () => {
    expect(conditionKey(publisherCondition())).toBe(conditionKey(publisherCondition({ product: '*' })));
  });

  it('the shortcut for finding conflicts misses nothing', () => {
    const attributes = 'Name="r" UserOrGroupSid="S-1-1-0" Action="Allow"';
    const paths = ['*', '*.*', '%WINDIR%\\*', '%WINDIR%\\a.exe', '%SYSTEM32%\\*', 'C:\\Windows\\System32\\b.exe', '%OSDRIVE%\\*',
      '%OSDRIVE%\\Users\\*\\x.exe', '%PROGRAMFILES%\\App*', '%PROGRAMFILES%\\App1\\*', 'C:\\Program Files (x86)\\App1\\c.exe', 'D:\\*', ''];
    const publishers = ['*', 'O=A', 'o=a', 'O=B'];
    const xml = [
      ...paths.map((p) => `<FilePathRule ${attributes}><Conditions><FilePathCondition Path="${p}" /></Conditions></FilePathRule>`),
      ...publishers.map((p) => `<FilePublisherRule ${attributes}><Conditions><FilePublisherCondition PublisherName="${p}" ProductName="*" BinaryName="*" /></Conditions></FilePublisherRule>`),
      ...['0x1', '0x2'].map((h) => `<FileHashRule ${attributes}><Conditions><FileHashCondition><FileHash Type="SHA256" Data="${h}" /></FileHashCondition></Conditions></FileHashRule>`),
    ].join('');
    const all = PolicyDocument.parse(
      `<AppLockerPolicy Version="1"><RuleCollection Type="Exe">${xml}</RuleCollection></AppLockerPolicy>`).findCollection('Exe')!.rules;
    const index = new OverlapIndex(all);
    for (const { condition } of all) {
      const everyPair = all.filter((r) => overlaps(condition!, r.condition!));
      expect(index.candidatesFor(condition!).filter((r) => overlaps(condition!, r.condition!))).toEqual(everyPair);
    }
  });

  it('one broad deny rule does not flood the list', () => {
    const allow = Array.from({ length: 3000 }, (_, i) =>
      `<FilePathRule Id="${i}" Name="${i}" UserOrGroupSid="S-1-1-0" Action="Allow"><Conditions><FilePathCondition Path="D:\\${i}\\*" /></Conditions></FilePathRule>`);
    const deny = '<FilePathRule Id="d" Name="d" UserOrGroupSid="S-1-1-0" Action="Deny"><Conditions><FilePathCondition Path="*" /></Conditions></FilePathRule>';
    const policy = PolicyDocument.parse(
      `<AppLockerPolicy Version="1"><RuleCollection Type="Exe">${allow.join('')}${deny}</RuleCollection></AppLockerPolicy>`);
    expect(findRuleNotes(policy.findCollection('Exe')!.rules)).toHaveLength(MAXIMUM_NOTES);
  });
});
