import type { Condition, FileHash, PathCondition, PublisherCondition } from './conditions';
import { normalisePath } from './paths';
import { EVERYONE } from './policy';

/** True if everything matched by `narrow` is also matched by `wide`. Different kinds are not compared. */
export function covers(wide: Condition, narrow: Condition): boolean {
  if (wide.kind === 'path' && narrow.kind === 'path') {
    return pathCovers(normalised(wide), normalised(narrow));
  }
  if (wide.kind === 'publisher' && narrow.kind === 'publisher') {
    return (
      fieldCovers(wide.publisher, narrow.publisher) &&
      fieldCovers(wide.product, narrow.product) &&
      fieldCovers(wide.binary, narrow.binary) &&
      compareVersions(low(wide), low(narrow)) <= 0 &&
      compareVersions(high(wide), high(narrow)) >= 0
    );
  }
  if (wide.kind === 'hash' && narrow.kind === 'hash') {
    return narrow.hashes.length > 0 && narrow.hashes.every((n) => wide.hashes.some((w) => sameHash(w, n)));
  }
  return false;
}

/** True if at least one file could match both conditions. */
export function overlaps(a: Condition, b: Condition): boolean {
  if (a.kind === 'path' && b.kind === 'path') {
    return covers(a, b) || covers(b, a);
  }
  if (a.kind === 'publisher' && b.kind === 'publisher') {
    return (
      fieldOverlaps(a.publisher, b.publisher) &&
      fieldOverlaps(a.product, b.product) &&
      fieldOverlaps(a.binary, b.binary) &&
      compareVersions(low(a), high(b)) <= 0 &&
      compareVersions(low(b), high(a)) <= 0
    );
  }
  if (a.kind === 'hash' && b.kind === 'hash') {
    return a.hashes.some((x) => b.hashes.some((y) => sameHash(x, y)));
  }
  return false;
}

export function accountsOverlap(a: string, b: string): boolean {
  return a === EVERYONE || b === EVERYONE || a.toUpperCase() === b.toUpperCase();
}

/** Four numbers such as 1.0.0.0, or "*" for any version. */
export function isValidVersion(text: string): boolean {
  return text === '*' || (/^\d{1,5}(\.\d{1,5}){3}$/.test(text) && text.split('.').every((n) => Number(n) <= 65535));
}

export function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < 4; i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

export function parseVersion(text: string, whenAny: number): number[] {
  return text === '*' ? [whenAny, whenAny, whenAny, whenAny] : text.split('.').map((n) => Number(n) || 0);
}

const low = (c: PublisherCondition) => parseVersion(c.lowVersion, 0);
const high = (c: PublisherCondition) => parseVersion(c.highVersion, Number.MAX_SAFE_INTEGER);

// Large policies compare each path thousands of times.
const normalisedPaths = new WeakMap<PathCondition, string>();

export function normalised(condition: PathCondition): string {
  let path = normalisedPaths.get(condition);
  if (path === undefined) {
    path = normalisePath(condition.path);
    normalisedPaths.set(condition, path);
  }
  return path;
}

function pathCovers(wide: string, narrow: string): boolean {
  if (wide === '*' || wide === '*.*' || wide === narrow) {
    return true;
  }
  // Only a single trailing wildcard is compared. Anything more complex is left alone rather than reported wrongly.
  return wide.endsWith('*') && wide.indexOf('*') === wide.length - 1 && narrow.startsWith(wide.slice(0, -1));
}

function fieldCovers(wide: string, narrow: string): boolean {
  return wide === '*' || wide.toUpperCase() === narrow.toUpperCase();
}

function fieldOverlaps(a: string, b: string): boolean {
  return fieldCovers(a, b) || fieldCovers(b, a);
}

function sameHash(a: FileHash, b: FileHash): boolean {
  return a.type.toUpperCase() === b.type.toUpperCase() && a.data.toUpperCase() === b.data.toUpperCase();
}
