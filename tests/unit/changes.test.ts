import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PolicyEditor } from '../../src/policy/editor';
import { createStartingPolicy } from '../../src/policy/newPolicy';
import { PolicyDocument } from '../../src/policy/policy';

const sample = () =>
  new PolicyEditor(PolicyDocument.parse(readFileSync('tests/fixtures/sample-policy.xml', 'utf8')));
const programs = (editor: PolicyEditor) => editor.policy.findCollection('Exe')!.rules;

describe('E3: finding what changed', () => {
  it('finds nothing in a policy that was only opened', () => {
    expect(sample().changesSinceSaved()).toEqual([]);
  });

  it('separates added, changed and removed rules, and modes', () => {
    const editor = sample();
    const [windows, programFiles, vendor] = programs(editor);
    editor.addRules([{ type: 'Exe', name: 'Tool', sid: 'S-1-1-0', action: 'Deny', condition: { kind: 'path', path: 'C:\\Tool\\*' } }]);
    editor.deleteRule(programFiles!);
    editor.updateRule(vendor!, { action: 'Deny', sid: 'S-1-1-0' });
    editor.updateRule(windows!, { addException: { kind: 'path', path: '%WINDIR%\\regedit.exe' } });
    editor.setMode('Msi', 'Enabled');

    const [exe, msi, ...others] = editor.changesSinceSaved();
    expect(others).toEqual([]);
    expect(exe!.mode).toBeNull();
    expect(exe!.added.map((rule) => rule.name)).toEqual(['Tool']);
    expect(exe!.removed).toEqual([programFiles]);
    expect(exe!.changed.map((change) => change.fields)).toEqual([
      [{ label: 'Exception', before: 'None', after: '%WINDIR%\\regedit.exe' }],
      [
        { label: 'Action', before: 'Allow', after: 'Deny' },
        { label: 'Applies to', before: 'S-1-5-21-1-2-3-1001', after: 'Everyone' },
      ],
    ]);
    expect(msi).toMatchObject({ type: 'Msi', mode: { before: 'AuditOnly', after: 'Enabled' } });
  });

  it('shows every part of a publisher, even those the short description leaves out', () => {
    const editor = sample();
    const vendor = programs(editor)[2]!;
    const condition = vendor.condition!;
    if (condition.kind !== 'publisher') throw new Error('Expected a publisher rule.');
    editor.updateRule(vendor, { condition: { ...condition, publisher: 'O=VENDOR X LTD, L=LEEDS, C=GB' } });
    expect(editor.changesSinceSaved()[0]!.changed[0]!.fields).toEqual([
      { label: 'Publisher', before: 'O=VENDOR X LTD, L=LONDON, C=GB', after: 'O=VENDOR X LTD, L=LEEDS, C=GB' },
    ]);
  });

  it('ignores changes that were undone or put back by hand', () => {
    const editor = sample();
    const vendor = programs(editor)[2]!;
    editor.updateRule(editor.updateRule(vendor, { name: 'Other' }), { name: 'Vendor X' });
    editor.deleteRule(programs(editor)[0]!);
    editor.undo();
    expect(editor.changesSinceSaved()).toEqual([]);
  });

  it('compares with the last save, and undoing past it counts as a change', () => {
    const editor = sample();
    editor.setMode('Msi', 'Enabled');
    editor.markSaved();
    expect(editor.changesSinceSaved()).toEqual([]);
    editor.undo();
    expect(editor.changesSinceSaved()[0]!.mode).toEqual({ before: 'Enabled', after: 'AuditOnly' });
  });

  it('lists everything in a new policy as added', () => {
    const changes = new PolicyEditor(createStartingPolicy(), true).changesSinceSaved();
    expect(changes.map((change) => [change.type, change.added.length])).toEqual([['Exe', 3], ['Msi', 3], ['Script', 3], ['Appx', 1]]);
  });

  it('copes with rules that share an ID', () => {
    const rule = (name: string) =>
      `<FilePathRule Id="same" Name="${name}" UserOrGroupSid="S-1-1-0" Action="Allow"><Conditions><FilePathCondition Path="C:\\${name}" /></Conditions></FilePathRule>`;
    const editor = new PolicyEditor(
      PolicyDocument.parse(`<AppLockerPolicy Version="1"><RuleCollection Type="Exe" EnforcementMode="AuditOnly">${rule('A')}${rule('B')}</RuleCollection></AppLockerPolicy>`),
    );
    editor.updateRule(programs(editor)[1]!, { name: 'C' });
    expect(editor.changesSinceSaved()[0]).toMatchObject({ added: [], removed: [], changed: [{ before: { name: 'B' }, after: { name: 'C' } }] });
  });
});
