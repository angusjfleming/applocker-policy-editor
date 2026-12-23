import { type Condition, createElement, publisherCondition, writeCondition } from './conditions';
import { covers } from './coverage';
import { typePlural } from './names';
import { EVERYONE, type RuleCollection } from './policy';

const ADMINISTRATORS = 'S-1-5-32-544';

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
  return createElement(
    document,
    rule.condition.kind === 'path' ? 'FilePathRule' : 'FilePublisherRule',
    {
      Id: newId(),
      Name: `(Default Rule) ${rule.name}`,
      Description: '',
      UserOrGroupSid: rule.sid,
      Action: 'Allow',
    },
    createElement(document, 'Conditions', {}, writeCondition(document, rule.condition)),
  );
}

/** crypto.randomUUID is missing when the page is opened from a file or over plain HTTP. */
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function path(value: string): Condition {
  return { kind: 'path', path: value };
}

// Everyone, Authenticated Users and Users all include ordinary signed-in users.
function includesOrdinaryUsers(sid: string): boolean {
  return sid === EVERYONE || sid === 'S-1-5-11' || sid === 'S-1-5-32-545';
}
