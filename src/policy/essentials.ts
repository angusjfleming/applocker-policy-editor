import type { LoggedApp } from './events';
import type { Rule } from './policy';
import { membershipKey, type Memberships, ruleMatches } from './replay';

const PEOPLE = 'S-1-5-21-0-0-0-1001';
/** Groups that a deny rule must not lock out: Authenticated Users, Interactive, Users and Administrators. */
const GROUPS = ['S-1-5-11', 'S-1-5-4', 'S-1-5-32-545', 'S-1-5-32-544'];
const MEMBERSHIPS: Memberships = new Map(GROUPS.map((group) => [membershipKey(PEOPLE, group), true]));

const WINDOWS = {
  publisher: 'O=MICROSOFT CORPORATION, L=REDMOND, S=WASHINGTON, C=US',
  product: 'MICROSOFT® WINDOWS® OPERATING SYSTEM',
  version: '10.0.26100.1',
};
/** Matched only by a publisher rule that covers every publisher. */
const ANY_SIGNED = { publisher: 'O=ANY', product: 'ANY', binary: 'ANY', version: '1.0.0.0' };

interface Essential {
  name: string;
  file: LoggedApp;
}

/** A file that Windows needs to start or to let people sign in. */
function windowsFile(type: string, folder: '%WINDIR%' | '%SYSTEM32%', binary: string): Essential {
  const signature = { ...WINDOWS, binary: binary.toUpperCase() };
  return { name: binary, file: file(type, `${folder}\\${binary}`, signature) };
}

/** Stands for a whole folder. The name has no real extension, so only a rule for the complete folder matches it. */
function wholeFolder(type: string, folder: string, name: string): Essential {
  return { name: `all files in the ${name} folder`, file: file(type, `${folder}\\any-file`, 'unsigned') };
}

function file(type: string, path: string | null, signature: LoggedApp['signature']): LoggedApp {
  const fullPath =
    path
      ?.replace('%SYSTEM32%', 'C:\\Windows\\System32')
      .replace('%WINDIR%', 'C:\\Windows')
      .replace('%PROGRAMFILES%', 'C:\\Program Files') ?? null;
  return {
    key: '', type, path, fullPath, signature, packageName: null, hash: null, user: PEOPLE, count: 1, recorded: new Set(),
  };
}

/** Examples of what Microsoft's default rules keep working, for each rule type. */
const ESSENTIALS: Record<string, Essential[]> = {
  Exe: [
    windowsFile('Exe', '%WINDIR%', 'explorer.exe'),
    windowsFile('Exe', '%SYSTEM32%', 'svchost.exe'),
    windowsFile('Exe', '%SYSTEM32%', 'userinit.exe'),
    wholeFolder('Exe', '%PROGRAMFILES%', 'Program Files'),
  ],
  Dll: [
    windowsFile('Dll', '%SYSTEM32%', 'kernel32.dll'),
    windowsFile('Dll', '%SYSTEM32%', 'user32.dll'),
    wholeFolder('Dll', '%PROGRAMFILES%', 'Program Files'),
  ],
  Script: [
    wholeFolder('Script', '%WINDIR%', 'Windows'),
    wholeFolder('Script', '%PROGRAMFILES%', 'Program Files'),
  ],
  Msi: [
    { name: 'all signed installers', file: file('Msi', '%OSDRIVE%\\any-file', ANY_SIGNED) },
    wholeFolder('Msi', '%WINDIR%\\Installer', 'Windows\\Installer'),
  ],
  Appx: [{ name: 'all signed Store apps', file: file('Appx', null, ANY_SIGNED) }],
};

/** The first thing Windows or people's apps need that this rule certainly matches, or null. */
export function essentialMatchedBy(type: string, rule: Rule): string | null {
  return ESSENTIALS[type]?.find(({ file }) => ruleMatches(rule, file, MEMBERSHIPS).matches === true)?.name ?? null;
}
