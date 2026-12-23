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

/** False if the file lacks a detail that a publisher rule of this scope needs. */
export function canUsePublisher(app: AppFile, scope: Scope): boolean {
  return app.publisher !== null && availableScopes(app.publisher, app.type === 'Appx').includes(scope);
}

/**
 * Matches a file by publisher if it has every detail the scope needs, or otherwise by its hash. It never
 * widens the scope instead, because that could allow everything from the publisher without anyone choosing to.
 * Null if AppLocker can't match the file at all.
 */
export function conditionFor(app: AppFile, matchBy: 'publisher' | 'hash', scope: Scope): Condition | null {
  if (app.publisher && !app.hash) {
    // A Store app's product is the package itself, so this still covers only the chosen app.
    return publisherScope(app.publisher, canUsePublisher(app, scope) ? scope : 'product');
  }
  if (app.publisher && matchBy === 'publisher' && canUsePublisher(app, scope)) {
    return publisherScope(app.publisher, scope);
  }
  return app.hash ? { kind: 'hash', hashes: [app.hash] } : null;
}

function publisherScope(details: PublisherDetails, scope: Scope): PublisherCondition {
  const includes = (part: Scope) => SCOPES.indexOf(scope) >= SCOPES.indexOf(part);
  return publisherCondition({
    publisher: details.publisher,
    product: (includes('product') && details.product) || '*',
    // A Store app has no file name, and its product already names the package.
    binary: (includes('file') && details.binary) || '*',
    lowVersion: (includes('version') && details.version) || '*',
  });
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
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
