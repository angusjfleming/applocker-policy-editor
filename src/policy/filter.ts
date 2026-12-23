import { accountName } from './accounts';
import type { Action, Rule } from './policy';

/** Search over rule name, publisher, path, file name and account (test D9). Every word must match. */
export function filterRules(rules: Rule[], search: string, action: Action | null): Rule[] {
  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return rules.filter((rule) => {
    if (action && rule.action !== action) {
      return false;
    }
    if (words.length === 0) {
      return true;
    }
    const text = searchText(rule).toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function searchText(rule: Rule): string {
  const parts = [rule.name, rule.description, rule.sid, accountName(rule.sid)];
  const condition = rule.condition;
  if (condition?.kind === 'path') parts.push(condition.path);
  if (condition?.kind === 'publisher') parts.push(condition.publisher, condition.product, condition.binary);
  if (condition?.kind === 'hash') parts.push(...condition.hashes.map((h) => h.fileName));
  return parts.join('\n');
}
