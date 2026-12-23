import { accountName } from './accounts';
import { type Condition, conditionKey } from './conditions';
import { describeCondition } from './names';
import { KNOWN_TYPES, type PolicyDocument, type Rule } from './policy';

/** A policy's modes and rules at one moment. Rules never change in place, so holding on to them is enough. */
export type Snapshot = Map<string, { mode: string; rules: Rule[] }>;

export interface FieldChange {
  label: string;
  before: string;
  after: string;
}

export interface ChangedRule {
  before: Rule;
  after: Rule;
  fields: FieldChange[];
}

/** What changed in one rule type. */
export interface TypeChanges {
  type: string;
  /** Null if the mode is the same as before. */
  mode: { before: string; after: string } | null;
  added: Rule[];
  removed: Rule[];
  changed: ChangedRule[];
}

export function takeSnapshot(policy: PolicyDocument): Snapshot {
  const snapshot: Snapshot = new Map();
  for (const collection of policy.collections) {
    const earlier = snapshot.get(collection.type);
    if (earlier) {
      earlier.rules.push(...collection.rules);
    } else {
      snapshot.set(collection.type, { mode: collection.mode, rules: collection.rules });
    }
  }
  return snapshot;
}

/** Compares two moments, listing only the rule types that differ (test E3). */
export function findChanges(before: Snapshot, after: Snapshot): TypeChanges[] {
  const known: readonly string[] = KNOWN_TYPES;
  const types = [...known, ...[...before.keys(), ...after.keys()].filter((type) => !known.includes(type))];
  return [...new Set(types)]
    .map((type) => {
      const old = before.get(type) ?? { mode: 'NotConfigured', rules: [] };
      const now = after.get(type) ?? { mode: 'NotConfigured', rules: [] };
      return {
        type,
        mode: old.mode === now.mode ? null : { before: old.mode, after: now.mode },
        ...compareRules(old.rules, now.rules),
      };
    })
    .filter((change) => change.mode || change.added.length + change.removed.length + change.changed.length > 0);
}

function compareRules(before: Rule[], after: Rule[]): Pick<TypeChanges, 'added' | 'removed' | 'changed'> {
  const kept = new Set(after);
  const removed = new Set(before.filter((rule) => !kept.has(rule)));
  const untouched = new Set(before);
  // An edited rule is a new copy with the same ID.
  const removedById = new Map([...removed].filter((rule) => rule.id).map((rule) => [rule.id, rule]));

  const added: Rule[] = [];
  const changed: ChangedRule[] = [];
  for (const rule of after.filter((r) => !untouched.has(r))) {
    const original = removedById.get(rule.id);
    if (!original) {
      added.push(rule);
      continue;
    }
    removedById.delete(rule.id);
    removed.delete(original);
    if (!original.element.isEqualNode(rule.element)) {
      changed.push({ before: original, after: rule, fields: compareFields(original, rule) });
    }
  }

  // A rule that was only given a new ID is still the same rule.
  const removedByContent = new Map([...removed].map((rule) => [contentKey(rule), rule]));
  const reallyAdded = added.filter((rule) => {
    const original = removedByContent.get(contentKey(rule));
    if (!original || !removed.delete(original)) return true;
    changed.push({ before: original, after: rule, fields: compareFields(original, rule) });
    return false;
  });
  return { added: reallyAdded, removed: [...removed], changed };
}

function contentKey(rule: Rule): string {
  const copy = rule.element.cloneNode(true) as Element;
  copy.removeAttribute('Id');
  return copy.outerHTML;
}

function compareFields(before: Rule, after: Rule): FieldChange[] {
  const old = describeFields(before);
  const now = describeFields(after);
  const fields = [...new Set([...old.keys(), ...now.keys()])]
    .map((label) => ({ label, before: old.get(label) ?? 'None', after: now.get(label) ?? 'None' }))
    .filter((field) => field.before !== field.after);

  const oldKeys = new Set(before.exceptions.map(conditionKey));
  const newKeys = new Set(after.exceptions.map(conditionKey));
  return [
    ...fields,
    ...before.exceptions
      .filter((exception) => !newKeys.has(conditionKey(exception)))
      .map((exception) => ({ label: 'Exception', before: describeCondition(exception), after: 'Removed' })),
    ...after.exceptions
      .filter((exception) => !oldKeys.has(conditionKey(exception)))
      .map((exception) => ({ label: 'Exception', before: 'None', after: describeCondition(exception) })),
  ];
}

function describeFields(rule: Rule): Map<string, string> {
  return new Map([
    ['Name', rule.name || 'None'],
    ['Action', rule.action],
    ['Applies to', accountName(rule.sid)],
    ...conditionFields(rule.condition),
    ['Description', rule.description || 'None'],
    ['Rule ID', rule.id || 'None'],
  ]);
}

/** Every part is listed, because a short description could make two different conditions look the same. */
function conditionFields(condition: Condition | null): [string, string][] {
  const orAny = (value: string) => (value === '*' ? 'Any' : value);
  switch (condition?.kind) {
    case 'path':
      return [['Path', condition.path]];
    case 'publisher':
      return [
        ['Publisher', orAny(condition.publisher)],
        ['Product', orAny(condition.product)],
        ['File name', orAny(condition.binary)],
        ['Lowest version', orAny(condition.lowVersion)],
        ['Highest version', orAny(condition.highVersion)],
      ];
    default:
      return [['Files', describeCondition(condition)]];
  }
}
