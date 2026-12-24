import { type Condition, publisherCondition } from './conditions';
import { covers } from './coverage';
import { typePlural } from './names';
import { createRule } from './newRule';
import { EVERYONE, type Rule, type RuleCollection } from './policy';

export const ADMINISTRATORS = 'S-1-5-32-544';

export interface DefaultRule {
  name: string;
  sid: string;
  condition: Condition;
  /**
   * True if Windows and ordinary users rely on the rule, so a policy must not be enforced
   * without it. The Administrators defaults are helpful but not required.
   */
  required: boolean;
}

/**
 * The default rules Microsoft documents for each rule type:
 * https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/working-with-applocker-rules
 */
export function defaultRules(type: string): DefaultRule[] {
  const files = typePlural(type);
  switch (type) {
    case 'Exe':
    case 'Script':
    case 'Dll':
      return [
        { name: `All ${files} in the Windows folder`, sid: EVERYONE, condition: path('%WINDIR%\\*'), required: true },
        {
          name: `All ${files} in the Program Files folder`,
          sid: EVERYONE,
          condition: path('%PROGRAMFILES%\\*'),
          required: true,
        },
        { name: `All ${files}, for administrators`, sid: ADMINISTRATORS, condition: path('*'), required: false },
      ];
    case 'Msi':
      return [
        { name: 'All signed installers', sid: EVERYONE, condition: publisherCondition(), required: true },
        {
          name: 'All installers in the Windows\\Installer folder',
          sid: EVERYONE,
          condition: path('%WINDIR%\\Installer\\*'),
          required: true,
        },
        { name: 'All installers, for administrators', sid: ADMINISTRATORS, condition: path('*.*'), required: false },
      ];
    case 'Appx':
      return [{ name: 'All signed Store apps', sid: EVERYONE, condition: publisherCondition(), required: true }];
    default:
      return [];
  }
}

/** True if a rule does exactly what one of Microsoft's default rules does. Its name isn't trusted. */
export function isDefaultRule(type: string, { action, sid, condition, exceptions }: Rule): boolean {
  return (
    action === 'Allow' &&
    condition !== null &&
    exceptions.length === 0 &&
    defaultRules(type).some(
      (rule) => rule.sid === sid && covers(rule.condition, condition) && covers(condition, rule.condition),
    )
  );
}

/** Defaults that no existing allow rule already provides. */
export function missingDefaults(type: string, collection: RuleCollection | null): DefaultRule[] {
  const allowRules = (collection?.rules ?? []).filter((rule) => rule.action === 'Allow');
  return defaultRules(type).filter(
    (needed) =>
      !allowRules.some(
        (rule) =>
          rule.condition !== null &&
          (includesOrdinaryUsers(rule.sid) || rule.sid === needed.sid) &&
          covers(rule.condition, needed.condition),
      ),
  );
}

export function createDefaultRule(document: Document, rule: DefaultRule): Element {
  return createRule(document, { ...rule, name: `(Default Rule) ${rule.name}`, action: 'Allow' });
}

function path(value: string): Condition {
  return { kind: 'path', path: value };
}

// Everyone, Authenticated Users and Users all include ordinary signed-in users.
function includesOrdinaryUsers(sid: string): boolean {
  return sid === EVERYONE || sid === 'S-1-5-11' || sid === 'S-1-5-32-545';
}
