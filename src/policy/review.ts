import { conditionKey } from './conditions';
import { accountsOverlap, overlaps } from './coverage';
import { OverlapIndex } from './overlapIndex';
import { missingDefaults } from './defaults';
import { ruleName } from './names';
import type { PolicyDocument, Rule } from './policy';

/** Something that would stop Windows or people's apps from starting. */
export interface LockoutRisk {
  type: string;
  message: string;
  /** The rule type whose enforcement causes this. It differs from `type` when program rules block Store apps. */
  enforcedBy: string;
}

/** A pair of rules worth checking. */
export interface RuleNote {
  message: string;
  rule: Rule;
  other: Rule;
}

/** One broad deny rule can clash with thousands of others, so the list is capped. */
export const MAXIMUM_NOTES = 200;

/**
 * Finds lockouts in every rule type AppLocker would enforce, including those left as Not
 * configured that contain rules (tests E1 and E11). Test E2 needs the signed-in user, which a
 * browser cannot see, so it belongs to the Windows app.
 */
export function findLockoutRisks(policy: PolicyDocument): LockoutRisk[] {
  const risks = policy.collections
    .filter((collection) => collection.isEnforced)
    .flatMap((collection) =>
      missingDefaults(collection.type, collection)
        .filter((rule) => rule.required)
        .map((rule) => ({
          type: collection.type,
          enforcedBy: collection.type,
          message: `Missing default rule: “${rule.name}”. Without it, things that Windows and people's apps need could be blocked.`,
        })),
    );

  const programs = policy.findCollection('Exe');
  const storeAppsAllowed = policy.findCollection('Appx')?.rules.some((rule) => rule.action === 'Allow') ?? false;
  if (programs?.isEnforced && programs.rules.length > 0 && !storeAppsAllowed && !risks.some((r) => r.type === 'Appx')) {
    risks.push({
      type: 'Appx',
      enforcedBy: 'Exe',
      message:
        'Every Store app would be blocked, because program rules are enforced and no rule allows Store apps.',
    });
  }

  return risks;
}

const VALID_ID = /^[\da-f]{8}-([\da-f]{4}-){3}[\da-f]{12}$/i;

/**
 * Finds rules whose ID is missing, malformed or already used by an earlier rule. AppLocker's schema
 * wants a different GUID for every rule in the policy, and Windows rejects the whole policy otherwise.
 */
export function findIdProblems(policy: PolicyDocument): Rule[] {
  const rules = policy.collections.flatMap((collection) => collection.rules);
  const editable = new Set(rules.map((rule) => rule.element));
  // Items the app doesn't understand can't be changed, so they keep any ID they share with a rule.
  const used = new Set(
    policy.collections
      .flatMap((collection) => Array.from(collection.element.children))
      .filter((element) => !editable.has(element))
      .map((element) => element.getAttribute('Id')?.toLowerCase()),
  );
  return rules.filter((rule) => {
    const id = rule.id.toLowerCase();
    const isWrong = !VALID_ID.test(id) || used.has(id);
    used.add(id);
    return isWrong;
  });
}

/** Finds duplicate and conflicting rules within one rule type (tests D7 and D8). */
export function findRuleNotes(rules: Rule[]): RuleNote[] {
  return [...findDuplicates(rules), ...findConflicts(rules)].slice(0, MAXIMUM_NOTES);
}

function findDuplicates(rules: Rule[]): RuleNote[] {
  const seen = new Map<string, Rule>();
  const notes: RuleNote[] = [];
  for (const rule of rules) {
    if (!rule.condition) {
      continue;
    }
    const key = JSON.stringify([
      rule.action,
      rule.sid.toUpperCase(),
      conditionKey(rule.condition),
      rule.exceptions.map(conditionKey).sort(),
    ]);
    const original = seen.get(key);
    if (original) {
      notes.push({
        message: `“${ruleName(rule)}” does the same thing as “${ruleName(original)}”. You can delete one of them.`,
        rule,
        other: original,
      });
    } else {
      seen.set(key, rule);
    }
  }
  return notes;
}

function findConflicts(rules: Rule[]): RuleNote[] {
  const allows = new OverlapIndex(rules.filter((rule) => rule.action === 'Allow'));
  const notes: RuleNote[] = [];
  for (const deny of rules.filter((rule) => rule.action === 'Deny' && rule.condition)) {
    for (const allow of allows.candidatesFor(deny.condition!)) {
      if (accountsOverlap(deny.sid, allow.sid) && overlaps(deny.condition!, allow.condition!)) {
        notes.push({
          message:
            `“${ruleName(deny)}” (deny) and “${ruleName(allow)}” (allow) cover some of the same files. ` +
            'AppLocker checks deny rules first, then allow rules, and blocks everything else, so the deny rule wins. ' +
            'Deny rules are weaker than allow rules, because people can often get around them.',
          rule: deny,
          other: allow,
        });
        if (notes.length >= MAXIMUM_NOTES) {
          return notes;
        }
      }
    }
  }
  return notes;
}
