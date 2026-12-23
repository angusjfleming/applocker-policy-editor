import type { AppFile, PublisherDetails } from '../apps/appFile';
import { type Condition, createElement, type PublisherCondition, publisherCondition, writeCondition } from './conditions';
import { describeCondition, organisationName } from './names';
import type { Action } from './policy';

export interface NewRule {
  type: string;
  name: string;
  action: Action;
  sid: string;
  condition: Condition;
}

/** How much a publisher rule covers, from widest to narrowest. */
export const SCOPES = ['publisher', 'product', 'file', 'version'] as const;
export type Scope = (typeof SCOPES)[number];

/** The scopes a file has enough details for. */
export function availableScopes(details: PublisherDetails, isStoreApp: boolean): Scope[] {
  const hasFile = details.product !== null && details.binary !== null;
  return SCOPES.filter((scope) => {
    switch (scope) {
      case 'publisher':
        return true;
      case 'product':
        return details.product !== null;
      case 'file':
        return hasFile;
      case 'version':
        // A Store app is a whole package, so it has no separate file name.
        return details.version !== null && (isStoreApp || hasFile);
    }
  });
}

/** Matches a file by its publisher, going no narrower than the file's details allow. */
export function publisherScope(details: PublisherDetails, isStoreApp: boolean, wanted: Scope): PublisherCondition {
  const limit = SCOPES.indexOf(wanted);
  const scope = availableScopes(details, isStoreApp).filter((s) => SCOPES.indexOf(s) <= limit).at(-1)!;
  const includes = (part: Scope) => SCOPES.indexOf(scope) >= SCOPES.indexOf(part);
  return publisherCondition({
    publisher: details.publisher,
    product: (includes('product') && details.product) || '*',
    binary: (includes('file') && details.binary) || '*',
    lowVersion: (includes('version') && details.version) || '*',
  });
}

/** Matches a file by publisher where possible, or otherwise by its hash. Null if AppLocker can't match it at all. */
export function conditionFor(app: AppFile, matchBy: 'publisher' | 'hash', scope: Scope): Condition | null {
  if (app.publisher && (matchBy === 'publisher' || !app.hash)) {
    return publisherScope(app.publisher, app.type === 'Appx', scope);
  }
  return app.hash ? { kind: 'hash', hashes: [app.hash] } : null;
}

export function suggestName(condition: Condition): string {
  if (condition.kind !== 'publisher') {
    return describeCondition(condition);
  }
  const organisation = organisationName(condition.publisher);
  if (condition.product === '*') {
    return `Everything from ${organisation}`;
  }
  const version = condition.lowVersion === '*' ? '' : ` ${condition.lowVersion} or later`;
  const file = condition.binary === '*' || condition.binary.startsWith('{') ? '' : `, ${condition.binary}`;
  return `${condition.product}${file}${version} from ${organisation}`;
}

const ELEMENTS = { path: 'FilePathRule', publisher: 'FilePublisherRule', hash: 'FileHashRule' };

/** The longest name AppLocker's schema allows. */
const LONGEST_NAME = 1024;

export function createRule(document: Document, rule: Omit<NewRule, 'type'>): Element {
  return createElement(
    document,
    ELEMENTS[rule.condition.kind],
    {
      Id: newId(),
      Name: rule.name.slice(0, LONGEST_NAME),
      Description: '',
      UserOrGroupSid: rule.sid,
      Action: rule.action,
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
