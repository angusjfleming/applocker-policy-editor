/**
 * Names for the accounts that are the same on every Windows PC. A browser cannot look up
 * other accounts, so those are shown by their ID (SID).
 * https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/understand-security-identifiers
 */
const WELL_KNOWN: Record<string, string> = {
  'S-1-1-0': 'Everyone',
  'S-1-5-11': 'Authenticated Users',
  'S-1-5-18': 'SYSTEM',
  'S-1-5-19': 'LOCAL SERVICE',
  'S-1-5-20': 'NETWORK SERVICE',
  'S-1-5-32-544': 'Administrators',
  'S-1-5-32-545': 'Users',
  'S-1-5-32-546': 'Guests',
  'S-1-5-32-547': 'Power Users',
  'S-1-5-32-555': 'Remote Desktop Users',
};

/** Accounts offered as one-click choices. */
export const COMMON_SIDS = ['S-1-1-0', 'S-1-5-32-545', 'S-1-5-32-544'];

export function accountName(sid: string): string {
  return WELL_KNOWN[sid.toUpperCase()] ?? sid;
}

export function isKnownAccount(sid: string): boolean {
  return sid.toUpperCase() in WELL_KNOWN;
}

export function isValidSid(text: string): boolean {
  return /^S-1-\d+(-\d+){1,15}$/i.test(text.trim());
}
