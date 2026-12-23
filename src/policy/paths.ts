/**
 * AppLocker understands only its own path variables, not Windows environment variables:
 * https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-the-path-rule-condition-in-applocker
 */
const SUPPORTED = new Set(['%WINDIR%', '%SYSTEM32%', '%OSDRIVE%', '%PROGRAMFILES%', '%REMOVABLE%', '%HOT%']);

const REPLACEMENTS: Record<string, string> = {
  '%PROGRAMFILES(X86)%': '%PROGRAMFILES%',
  '%PROGRAMW6432%': '%PROGRAMFILES%',
  '%SYSTEMROOT%': '%WINDIR%',
  '%SYSTEMDRIVE%': '%OSDRIVE%',
  '%PROGRAMDATA%': '%OSDRIVE%\\ProgramData',
  '%ALLUSERSPROFILE%': '%OSDRIVE%\\ProgramData',
  '%PUBLIC%': '%OSDRIVE%\\Users\\Public',
};

const PER_USER = new Set(['%USERPROFILE%', '%TEMP%', '%TMP%', '%APPDATA%', '%LOCALAPPDATA%', '%HOMEPATH%']);

/** Folders ordinary users can create files in, already in normalised form. */
const USER_WRITABLE = [
  '%osdrive%\\users\\',
  '%osdrive%\\programdata\\',
  '%windir%\\temp\\',
  '%removable%\\',
  '%hot%\\',
];

export interface PathProblem {
  message: string;
  suggestion: string | null;
}

/** Returns null if AppLocker will understand the path. */
export function findPathProblem(path: string): PathProblem | null {
  if (!path.trim()) {
    return { message: 'Enter a folder or file path.', suggestion: null };
  }

  for (const [variable] of path.matchAll(/%[A-Za-z0-9_()]+%/g)) {
    const name = variable.toUpperCase();
    if (SUPPORTED.has(name)) {
      continue;
    }

    const replacement = REPLACEMENTS[name];
    return {
      message: `AppLocker doesn't understand ${variable}, so this rule would never match anything.`,
      suggestion: PER_USER.has(name)
        ? '%OSDRIVE%\\Users\\*'
        : replacement !== undefined
          ? path.split(variable).join(replacement)
          : null,
    };
  }

  return null;
}

/** True if ordinary users can put files where this path matches, which makes an allow rule easy to get around. */
export function isUserWritable(path: string): boolean {
  const normalised = normalisePath(path);
  if (normalised === '*' || normalised === '*.*') {
    return true;
  }

  return USER_WRITABLE.some((folder) => {
    if (normalised.startsWith(folder)) {
      return true;
    }
    // A wider path such as %OSDRIVE%\* contains the folder. %WINDIR%\* is Microsoft's own default.
    return normalised.endsWith('*') && normalised !== '%windir%\\*' && folder.startsWith(normalised.slice(0, -1));
  });
}

/** Rewrites equivalent spellings to one lower-case form, so paths can be compared. */
export function normalisePath(path: string): string {
  const prefixes: [string, string][] = [
    ['c:\\', '%osdrive%\\'],
    ['%system32%\\', '%windir%\\system32\\'],
    ['%osdrive%\\windows\\', '%windir%\\'],
    ['%osdrive%\\program files\\', '%programfiles%\\'],
    ['%osdrive%\\program files (x86)\\', '%programfiles%\\'],
  ];
  return prefixes.reduce(
    (text, [prefix, replacement]) => (text.startsWith(prefix) ? replacement + text.slice(prefix.length) : text),
    path.trim().toLowerCase(),
  );
}
