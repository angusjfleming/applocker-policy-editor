// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { beforeAll, describe, expect, it } from 'vitest';
import { validateXML } from 'xmllint-wasm';
import { type AppFile, readAppFile, typeForName } from '../../src/apps/appFile';
import { listFiles, readFiles, type ReadResult } from '../../src/apps/collect';
import { parseStoreApps } from '../../src/apps/storeApps';
import { PolicyEditor } from '../../src/policy/editor';
import { fileTypes, organisationName } from '../../src/policy/names';
import { availableScopes, conditionFor, type NewRule, SCOPES, suggestName } from '../../src/policy/newRule';
import { EVERYONE, KNOWN_TYPES, PolicyDocument } from '../../src/policy/policy';

// jsdom's own files can't be read as streams, so these tests use Node's, with jsdom only for XML.
beforeAll(() => {
  const { DOMParser, Node } = new JSDOM().window;
  Object.assign(globalThis, { DOMParser, Node });
});

/** The name `unsigned.exe` is given when read, to check that any language works. */
const UNICODE = 'Ünïcode-應用.exe';
const bytes = (name: string) => readFileSync(new URL(`../fixtures/apps/${name}`, import.meta.url));
const fixture = (name: string, as = name) => new File([bytes(name)], as);
const read = (name: string) => readAppFile(name === UNICODE ? fixture('unsigned.exe', UNICODE) : fixture(name));
const sha256 = (data: Uint8Array) => `0x${createHash('sha256').update(data).digest('hex').toUpperCase()}`;

const CONTOSO = 'O=CONTOSO, LTD, L=LONDON, S=GREATER LONDON, C=GB';

describe('reading apps', () => {
  it('every file type shown for a rule type is read as that type', () => {
    for (const type of KNOWN_TYPES) {
      const shown = fileTypes(type)!.split(', ');
      expect(shown.map((extension) => typeForName(`a${extension}`))).toEqual(shown.map(() => type));
    }
  });

  it('C1: a signed program gives its publisher, product, file name and version', async () => {
    // Windows uses the name and numeric version inside the file, not its name on disk or its version text.
    expect(await read('signed.exe')).toMatchObject({
      type: 'Exe',
      publisher: { publisher: CONTOSO, product: 'CONTOSO TOOLS®', binary: 'CONTOSOTOOL.EXE', version: '2.5.1.300' },
    });
  });

  it('tells apart the same program signed by different publishers, whose contents have the same hash', async () => {
    const [a, b] = await Promise.all([read('signed.exe'), read('signed-by-fabrikam.exe')]);
    expect(b.publisher!.publisher).toBe('O=FABRIKAM INC, L=REDMOND, S=WASHINGTON, C=US');
    expect(b.hash!.data).toBe(a.hash!.data);
  });

  it('C2: an unsigned program is hashed the Authenticode way, and records its name and size', async () => {
    const data = bytes('unsigned.exe');
    const { hash, publisher, noPublisherReason } = await read(UNICODE);
    // The hash skips the checksum and the pointer to a signature, and pads the end to 8 bytes.
    const start = data.readUInt32LE(60) + 24;
    const expected = Buffer.concat([
      data.subarray(0, start + 64),
      data.subarray(start + 68, start + 144),
      data.subarray(start + 152),
      Buffer.alloc(8 - (data.length % 8)),
    ]);
    expect(hash).toEqual({ type: 'SHA256', data: sha256(expected), fileName: UNICODE, fileLength: String(data.length) });
    expect(hash!.data).not.toBe(sha256(data));
    // C6: the reason publisher rules aren't possible.
    expect(publisher).toBeNull();
    expect(noPublisherReason).toContain('contains no signature');
  });

  it('a signed program with no version details can still be matched by publisher', async () => {
    const { publisher } = await read('signed-no-version.exe');
    expect(publisher).toEqual({ publisher: CONTOSO, product: null, binary: null, version: null });
    expect(availableScopes(publisher!, false)).toEqual(['publisher']);
  });

  it('C4: installers, DLLs and scripts give the details Windows uses for each', async () => {
    // Checked against Get-AppLockerFileInformation on Windows 11: installers use their product code as the file name.
    expect(await read('signed.msi')).toMatchObject({
      type: 'Msi',
      publisher: {
        publisher: CONTOSO,
        product: 'CONTOSO SETUP',
        binary: '{6F9619FF-8B86-D011-B42D-00C04FC964FF}',
        version: '3.1.4.0',
      },
      hash: { data: sha256(bytes('signed.msi')) },
    });
    expect(await read('signed.dll')).toMatchObject({ type: 'Dll', publisher: { publisher: CONTOSO } });
    expect(await read('signed.ps1')).toMatchObject({
      type: 'Script',
      publisher: { publisher: CONTOSO, product: null, binary: null, version: null },
    });
    // This hash came from Windows, for a script with the same contents.
    expect(await read('unsigned.ps1')).toMatchObject({
      publisher: null,
      hash: { data: '0x336BAEC6849C48769D201B09492928C4F8BD4D99E10B3166D147B964B1CEFDF6' },
    });
  });

  it('C5: app packages keep their publisher exactly as written and have no hash', async () => {
    expect(await read('signed.msix')).toMatchObject({
      type: 'Appx',
      publisher: {
        publisher: 'CN=Contoso Apps, O="Contoso, Ltd", L=London, C=GB',
        product: 'Contoso.Notes',
        version: '1.2.3.0',
      },
      hash: null,
    });
    const unsigned = await read('unsigned.msix');
    expect(unsigned.publisher).toBeNull();
    expect(conditionFor(unsigned, 'hash', 'version')).toBeNull();
  });

  it('refuses the publisher of a file changed after it was signed', async () => {
    for (const name of ['signed.exe', 'signed.msi']) {
      const data = Buffer.from(bytes(name));
      const at = name.endsWith('.msi') ? data.indexOf('Contoso Setup') : 1100;
      data[at]! ^= 1;
      expect((await readAppFile(new File([data], name))).noPublisherReason).toContain('changed after it was signed');
    }
  });

  it('explains files that are not what their names say, cut short or scrambled', async () => {
    const text = (name: string) => readAppFile(new File(['Not really an app, just a line of text that is long enough to read.'], name));
    await expect(text('a.exe')).rejects.toThrow('is not a Windows program');
    await expect(text('a.msi')).rejects.toThrow('is not a Windows Installer package');
    await expect(text('a.msix')).rejects.toThrow('is not an app package');
    await expect(text('a.txt')).rejects.toThrow('does not check this type of file');

    // However a file is damaged, it is either read or explained. It never hangs or breaks the page.
    for (const name of ['signed.exe', 'signed.msi', 'signed.msix', 'signed.ps1']) {
      const whole = bytes(name);
      const damaged = [0.1, 0.4, 0.7, 0.95].map((part) => whole.subarray(0, Math.floor(whole.length * part)));
      for (let i = 0; i < 60; i++) {
        const copy = Buffer.from(whole);
        for (let j = 0; j < 12; j++) copy[(i * 7919 + j * 104729) % copy.length] = (i * 31 + j * 17) & 0xff;
        damaged.push(copy);
      }
      const results = new Map<number, ReadResult>();
      const files = listFiles(damaged.map((data) => new File([data], name)));
      await readFiles(files, new AbortController().signal, (id, result) => results.set(id, result));
      expect(results.size).toBe(damaged.length);
    }
  });

  it('C8: a file that cannot be read is reported and the rest carry on', async () => {
    const locked = fixture('signed.exe', 'locked.exe');
    locked.slice = () => {
      throw new DOMException('In use', 'NotReadableError');
    };
    const files = listFiles([fixture('signed.exe'), locked, fixture('signed.dll'), new File(['x'], 'notes.txt')]);
    const results: string[] = [];
    await readFiles(files, new AbortController().signal, (id, result) => {
      const { path } = files.find((file) => file.id === id)!;
      results.push(`${path}: ${'app' in result ? 'read' : result.problem}`);
    });
    expect(results.sort()).toEqual([
      'locked.exe: The browser cannot read this file. Make sure that it is not open, moved or protected.',
      'notes.txt: AppLocker does not check this type of file.',
      'signed.dll: read',
      'signed.exe: read',
    ]);
  });

  it('C5: reads the pasted list of installed apps', () => {
    const app = { Name: 'Contoso.Notes', Publisher: 'CN=Contoso', Version: '1.2.3.0' };
    const expected = { name: 'Contoso.Notes', publisher: 'CN=Contoso', version: '1.2.3.0' };
    expect(parseStoreApps(JSON.stringify(app))).toEqual([expected]);
    expect(parseStoreApps(`\uFEFF${JSON.stringify([app, app, null, { ...app, Name: 'A' }])}\r\n`)).toEqual([
      { ...expected, name: 'A' },
      expected,
    ]);
    expect(() => parseStoreApps('Name : Contoso')).toThrow('is not what the command copies');
    expect(() => parseStoreApps('[]')).toThrow('no apps');
  });
});

describe('making rules', () => {
  const rule = (app: AppFile, change: Partial<NewRule> = {}): NewRule => {
    const condition = conditionFor(app, 'publisher', 'version')!;
    return { type: app.type, name: suggestName(condition), action: 'Allow', sid: EVERYONE, condition, ...change };
  };

  it('widens one part at a time', async () => {
    const app = await read('signed.exe');
    expect(SCOPES.map((scope) => suggestName(conditionFor(app, 'publisher', scope)!))).toEqual([
      'Everything from CONTOSO, LTD',
      'CONTOSO TOOLS® from CONTOSO, LTD',
      'CONTOSO TOOLS®, CONTOSOTOOL.EXE from CONTOSO, LTD',
      'CONTOSO TOOLS®, CONTOSOTOOL.EXE 2.5.1.300 or later from CONTOSO, LTD',
    ]);
  });

  it('never covers more than was asked for when a file lacks a detail', async () => {
    const script = await read('signed.ps1');
    const noVersion = await read('signed-no-version.exe');
    for (const app of [script, noVersion]) {
      expect(conditionFor(app, 'publisher', 'publisher')).toMatchObject({ publisher: CONTOSO, product: '*' });
      for (const scope of ['product', 'file', 'version'] as const) {
        expect(conditionFor(app, 'publisher', scope), `${app.name}, ${scope}`).toEqual({ kind: 'hash', hashes: [app.hash] });
      }
    }

    const program = await read('signed.exe');
    const lacking = (change: object): AppFile => ({ ...program, publisher: { ...program.publisher!, ...change } });
    const kinds = (app: AppFile) => SCOPES.map((scope) => conditionFor(app, 'publisher', scope)!.kind);
    expect(kinds(lacking({ binary: null }))).toEqual(['publisher', 'publisher', 'hash', 'hash']);
    expect(kinds(lacking({ product: null }))).toEqual(['publisher', 'hash', 'hash', 'hash']);
    expect(kinds(lacking({ version: null }))).toEqual(['publisher', 'publisher', 'publisher', 'hash']);

    // Store apps have no hash or file name, and the package name alone already means only that app.
    const storeApp = await read('signed.msix');
    expect(conditionFor(storeApp, 'publisher', 'file')).toMatchObject({ product: storeApp.publisher!.product, lowVersion: '*' });
  });

  it('C9: every kind of new rule fits the AppLocker schema, and is one undo step', async () => {
    const names = ['signed.exe', UNICODE, 'signed.dll', 'signed.msi', 'signed.ps1', 'unsigned.ps1', 'signed.msix'];
    const apps = await Promise.all(names.map(read));
    const rules = apps.flatMap((app) =>
      SCOPES.map((scope) => rule(app, { condition: conditionFor(app, 'publisher', scope)! })).concat(
        app.hash ? rule(app, { action: 'Deny', condition: conditionFor(app, 'hash', 'version')! }) : [],
      ),
    );
    rules.push(rule(apps[0]!, { name: 'x'.repeat(2000), condition: { kind: 'path', path: '%PROGRAMFILES%\\Contoso\\*' } }));

    // Extra settings must stay after the rules.
    const editor = new PolicyEditor(
      PolicyDocument.parse(
        '<AppLockerPolicy Version="1"><RuleCollection Type="Exe" EnforcementMode="Enabled"><RuleCollectionExtensions><ThresholdExtensions/><RedstoneExtensions/></RuleCollectionExtensions></RuleCollection><PolicyExtensions/></AppLockerPolicy>',
      ),
    );
    const before = editor.policy.toXml();
    const added = editor.addRules(rules);
    expect(added.rules).toHaveLength(rules.length);
    editor.addMissingDefaults('Exe');

    const schema = readFileSync(new URL('../fixtures/applocker-policy.xsd', import.meta.url), 'utf8');
    const validate = async (xml: string) => (await validateXML({ xml, schema })).errors.map((error) => error.message);
    expect(await validate(editor.policy.toXml())).toEqual([]);
    expect(await validate(editor.policy.toXml().replace('Action="Deny"', 'Action="No"'))).not.toEqual([]);

    editor.undo();
    editor.undo();
    expect(editor.policy.toXml()).toBe(before);
  });

  it('starts a rule type in Audit only when its first rule would otherwise block everything else', async () => {
    const app = await read('signed.exe');
    const editor = new PolicyEditor(PolicyDocument.createEmpty());
    expect(editor.addRules([rule(app)]).nowAudited).toEqual(['Exe']);
    expect(editor.policy.findCollection('Exe')!.mode).toBe('AuditOnly');
    expect(editor.addRules([rule(app)]).nowAudited).toEqual([]);

    editor.setMode('Msi', 'Enabled');
    expect(editor.addRules([rule(await read('signed.msi'))]).nowAudited).toEqual([]);
    expect(editor.policy.findCollection('Msi')!.mode).toBe('Enabled');
  });

  it('finds the organisation in a publisher, even when its name has a comma', () => {
    expect(organisationName('O=ANTHROPIC, PBC, L=SAN FRANCISCO, S=CALIFORNIA, C=US')).toBe('ANTHROPIC, PBC');
    expect(organisationName('O=VENDOR X LTD')).toBe('VENDOR X LTD');
    expect(organisationName('CN=Contoso Apps, O="Contoso, Ltd", C=GB')).toBe('Contoso, Ltd');
    expect(organisationName('CN=58D26209-1D57')).toBe('58D26209-1D57');
  });
});

describe('listing files', () => {
  it('sorts by name, with the files AppLocker checks first', () => {
    const files = ['notes.txt', 'app10.exe', 'app2.exe', 'Setup.msi'].map((name) => new File([], name));
    expect(listFiles(files).map((file) => file.path)).toEqual(['app2.exe', 'app10.exe', 'Setup.msi', 'notes.txt']);
  });
});
