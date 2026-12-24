import type { FieldProblem } from 'util-styleguide';
import type { PublisherCondition } from '../policy/conditions';
import { ADMINISTRATORS } from '../policy/defaults';
import { compareVersions, isValidVersion, parseVersion } from '../policy/coverage';
import { isUserWritable } from '../policy/paths';

export function checkVersions(condition: PublisherCondition): FieldProblem | null {
  if (!isValidVersion(condition.lowVersion) || !isValidVersion(condition.highVersion)) {
    return { message: 'Use four numbers from 0 to 65535, such as 1.0.0.0. For any version, leave this empty.' };
  }
  const low = parseVersion(condition.lowVersion, 0);
  const high = parseVersion(condition.highVersion, Number.MAX_SAFE_INTEGER);
  return compareVersions(low, high) > 0
    ? { message: 'The lowest version is higher than the highest version, so nothing matches.' }
    : null;
}

/** Allowing a folder people can write to lets them run anything they put there. Administrators could anyway. */
export function isRiskyAllow(action: string, sid: string, path: string): boolean {
  return action === 'Allow' && sid !== ADMINISTRATORS && isUserWritable(path);
}

export function riskyAllowMessage(path: string): string {
  // A path to one file only lets through what takes that file's place.
  if (!/[*?]/.test(path)) {
    return `People can change or replace ${path}, so this rule lets them run a different file in its place. A publisher or file hash rule is safer.`;
  }
  return `People can save files in places covered by ${path}, so this rule lets them run anything that they download or copy there. A publisher or file hash rule is safer.`;
}
