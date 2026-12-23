/** What a rule, or an exception to a rule, matches. */
export type Condition = PathCondition | PublisherCondition | HashCondition;

export interface PathCondition {
  kind: 'path';
  path: string;
}

export interface PublisherCondition {
  kind: 'publisher';
  publisher: string;
  product: string;
  binary: string;
  lowVersion: string;
  highVersion: string;
}

export interface FileHash {
  type: string;
  data: string;
  fileName: string;
  fileLength: string;
}

export interface HashCondition {
  kind: 'hash';
  hashes: FileHash[];
}

export function publisherCondition(fields: Partial<Omit<PublisherCondition, 'kind'>> = {}): PublisherCondition {
  return { kind: 'publisher', publisher: '*', product: '*', binary: '*', lowVersion: '*', highVersion: '*', ...fields };
}

/** Returns null for a condition the app does not understand. */
export function readCondition(element: Element): Condition | null {
  switch (element.localName) {
    case 'FilePathCondition':
      return { kind: 'path', path: element.getAttribute('Path') ?? '' };

    case 'FilePublisherCondition': {
      const range = children(element, 'BinaryVersionRange')[0];
      return publisherCondition({
        publisher: element.getAttribute('PublisherName') ?? '*',
        product: element.getAttribute('ProductName') ?? '*',
        binary: element.getAttribute('BinaryName') ?? '*',
        lowVersion: range?.getAttribute('LowSection') ?? '*',
        highVersion: range?.getAttribute('HighSection') ?? '*',
      });
    }

    case 'FileHashCondition':
      return {
        kind: 'hash',
        hashes: children(element, 'FileHash').map((hash) => ({
          type: hash.getAttribute('Type') ?? '',
          data: hash.getAttribute('Data') ?? '',
          fileName: hash.getAttribute('SourceFileName') ?? '',
          fileLength: hash.getAttribute('SourceFileLength') ?? '',
        })),
      };

    default:
      return null;
  }
}

export function writeCondition(document: Document, condition: Condition): Element {
  switch (condition.kind) {
    case 'path':
      return createElement(document, 'FilePathCondition', { Path: condition.path });

    case 'publisher':
      return createElement(
        document,
        'FilePublisherCondition',
        { PublisherName: condition.publisher, ProductName: condition.product, BinaryName: condition.binary },
        createElement(document, 'BinaryVersionRange', {
          LowSection: condition.lowVersion,
          HighSection: condition.highVersion,
        }),
      );

    case 'hash':
      return createElement(
        document,
        'FileHashCondition',
        {},
        ...condition.hashes.map((hash) =>
          createElement(document, 'FileHash', {
            Type: hash.type,
            Data: hash.data,
            SourceFileName: hash.fileName,
            SourceFileLength: hash.fileLength,
          }),
        ),
      );
  }
}

/** A stable text form, so two conditions are equal when their keys are equal. */
export function conditionKey(condition: Condition): string {
  switch (condition.kind) {
    case 'path':
      return JSON.stringify(['path', condition.path]);
    case 'publisher':
      return JSON.stringify([
        'publisher',
        condition.publisher,
        condition.product,
        condition.binary,
        condition.lowVersion,
        condition.highVersion,
      ]);
    case 'hash':
      return JSON.stringify(['hash', condition.hashes.map((h) => [h.type, h.data, h.fileName, h.fileLength])]);
  }
}

export function children(element: Element, name: string): Element[] {
  return Array.from(element.children).filter((child) => child.localName === name);
}

export function createElement(
  document: Document,
  name: string,
  attributes: Record<string, string>,
  ...content: Element[]
): Element {
  const element = document.createElementNS(null, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, value);
  }
  element.append(...content);
  return element;
}
