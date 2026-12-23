import type { Condition } from './conditions';
import { normalised } from './coverage';
import type { Rule } from './policy';

/**
 * Narrows down which rules could match the same files as a condition, so a policy with
 * thousands of rules does not need every pair compared. Callers still check each candidate.
 */
export class OverlapIndex {
  private readonly order = new Map<Rule, number>();
  private readonly byKey = new Map<string, Rule[]>();
  private readonly paths: { path: string; rule: Rule }[] = [];

  constructor(rules: Rule[]) {
    rules.forEach((rule, index) => {
      this.order.set(rule, index);
      if (!rule.condition) {
        return;
      }
      for (const key of keysOf(rule.condition)) {
        const sameKey = this.byKey.get(key);
        if (sameKey) {
          sameKey.push(rule);
        } else {
          this.byKey.set(key, [rule]);
        }
      }
      if (rule.condition.kind === 'path') {
        this.paths.push({ path: normalised(rule.condition), rule });
      }
    });
    this.paths.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  /** Candidates in the order the rules were given. */
  candidatesFor(condition: Condition): Rule[] {
    const found = new Set<Rule>();
    const add = (key: string) => this.byKey.get(key)?.forEach((rule) => found.add(rule));

    if (condition.kind === 'path') {
      const path = normalised(condition);
      if (path === '*' || path === '*.*') {
        this.paths.forEach(({ rule }) => found.add(rule));
      } else {
        ['*', '*.*', path].forEach((wide) => add(pathKey(wide)));
        for (let length = 1; length <= path.length; length++) {
          add(pathKey(`${path.slice(0, length)}*`));
        }
        if (path.endsWith('*')) {
          this.pathsStartingWith(path.slice(0, -1)).forEach((rule) => found.add(rule));
        }
      }
    } else if (condition.kind === 'publisher' && condition.publisher === '*') {
      add(ANY_KIND_OF_PUBLISHER);
    } else {
      keysOf(condition).filter((key) => key !== ANY_KIND_OF_PUBLISHER).forEach(add);
      if (condition.kind === 'publisher') {
        add(publisherKey('*'));
      }
    }

    return [...found].sort((a, b) => this.order.get(a)! - this.order.get(b)!);
  }

  private pathsStartingWith(prefix: string): Rule[] {
    let low = 0;
    let high = this.paths.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.paths[middle]!.path < prefix) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    const matches: Rule[] = [];
    for (let i = low; i < this.paths.length && this.paths[i]!.path.startsWith(prefix); i++) {
      matches.push(this.paths[i]!.rule);
    }
    return matches;
  }
}

const ANY_KIND_OF_PUBLISHER = 'publisher';
const pathKey = (path: string) => `path:${path}`;
const publisherKey = (publisher: string) => `publisher:${publisher.toUpperCase()}`;

function keysOf(condition: Condition): string[] {
  switch (condition.kind) {
    case 'path':
      return [pathKey(normalised(condition))];
    case 'publisher':
      return [ANY_KIND_OF_PUBLISHER, publisherKey(condition.publisher)];
    case 'hash':
      return condition.hashes.map((hash) => `hash:${hash.data.toUpperCase()}`);
  }
}
