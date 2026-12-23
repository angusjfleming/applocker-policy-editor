import { type Condition, children, createElement, readCondition } from './conditions';

export type Action = 'Allow' | 'Deny';
export type Mode = 'NotConfigured' | 'AuditOnly' | 'Enabled';

export const EVERYONE = 'S-1-1-0';

/** The five rule types shown in the editor, in display order. */
export const KNOWN_TYPES = ['Exe', 'Msi', 'Script', 'Appx', 'Dll'] as const;

const RULE_ELEMENTS = new Set(['FilePublisherRule', 'FileHashRule', 'FilePathRule']);

export class PolicyFormatError extends Error {}

/** One AppLocker rule. Reads its fields from the underlying XML element. */
export class Rule {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly action: string;
  readonly sid: string;
  /** What the rule matches, or null if the app does not understand it. */
  readonly condition: Condition | null;
  /** Exceptions the app understands. Others stay in the XML untouched. */
  readonly exceptions: Condition[];

  constructor(readonly element: Element) {
    this.id = element.getAttribute('Id') ?? '';
    this.name = element.getAttribute('Name') ?? '';
    this.description = element.getAttribute('Description') ?? '';
    this.action = element.getAttribute('Action') ?? '';
    this.sid = element.getAttribute('UserOrGroupSid') ?? '';
    this.condition = conditionsIn(element, 'Conditions')[0] ?? null;
    this.exceptions = conditionsIn(element, 'Exceptions');
  }

  /** AppLocker allows exceptions on publisher and path rules, but not on file hash rules. */
  get supportsExceptions(): boolean {
    return this.element.localName !== 'FileHashRule';
  }
}

/** One AppLocker rule collection, such as Exe, Script, Msi, Dll or Appx. */
export class RuleCollection {
  constructor(readonly element: Element) {}

  get type(): string {
    return this.element.getAttribute('Type') ?? '';
  }

  get mode(): string {
    return this.element.getAttribute('EnforcementMode') ?? 'NotConfigured';
  }

  get rules(): Rule[] {
    return Array.from(this.element.children)
      .filter((child) => RULE_ELEMENTS.has(child.localName))
      .map(ruleFor);
  }

  /** Items the app does not understand. They are kept on save but not shown for editing. */
  get unrecognisedCount(): number {
    return Array.from(this.element.children).filter((child) => !RULE_ELEMENTS.has(child.localName)).length;
  }

  /**
   * True if AppLocker will block files using this collection. Microsoft documents that a
   * collection left as "not configured" is still enforced when it contains rules.
   */
  get isEnforced(): boolean {
    return this.mode === 'Enabled' || (this.mode !== 'AuditOnly' && this.rules.length > 0);
  }
}

/**
 * An AppLocker policy held as XML. The XML is the source of truth, so anything the app
 * does not understand survives a load and save.
 */
export class PolicyDocument {
  private constructor(readonly document: Document) {}

  static createEmpty(): PolicyDocument {
    const collections = KNOWN_TYPES.map(
      (type) => `<RuleCollection Type="${type}" EnforcementMode="NotConfigured" />`,
    ).join('');
    return PolicyDocument.parse(`<AppLockerPolicy Version="1">${collections}</AppLockerPolicy>`);
  }

  static parse(xml: string): PolicyDocument {
    // PowerShell leaves an empty file behind when it isn't allowed to read the policy.
    if (xml.trim() === '') {
      throw new PolicyFormatError(
        'This file is empty. If it came from PowerShell, run PowerShell as an administrator and export the policy again.',
      );
    }
    if (/<!DOCTYPE/i.test(xml)) {
      throw new PolicyFormatError('This file contains a DOCTYPE section, which AppLocker policies never have.');
    }

    // A byte order mark or blank lines before the XML would otherwise be reported as damage.
    const document = new DOMParser().parseFromString(xml.replace(/^\uFEFF?\s*/, ''), 'application/xml');
    if (document.getElementsByTagName('parsererror').length > 0) {
      throw new PolicyFormatError(
        'This file is not valid XML, so it may be damaged or incomplete. Export the policy again and retry.',
      );
    }

    const root = document.documentElement;
    if (root.localName !== 'AppLockerPolicy') {
      throw new PolicyFormatError(
        `This is not an AppLocker policy. It should start with <AppLockerPolicy>, but starts with <${root.localName}>.`,
      );
    }

    const version = root.getAttribute('Version');
    if (version !== '1') {
      throw new PolicyFormatError(
        `This policy uses version ${version ? `“${version}”` : '(missing)'}. This app only understands version 1.`,
      );
    }

    removeLayoutWhitespace(root);
    return new PolicyDocument(document);
  }

  get root(): Element {
    return this.document.documentElement;
  }

  get collections(): RuleCollection[] {
    return children(this.root, 'RuleCollection').map((element) => new RuleCollection(element));
  }

  findCollection(type: string): RuleCollection | null {
    return this.collections.find((c) => c.type.toLowerCase() === type.toLowerCase()) ?? null;
  }

  /**
   * Always lists every known type. In testing, Windows 11 kept using a type's old rules after
   * a policy that left the type out was applied, but dropped them for an empty collection.
   */
  toXml(): string {
    const document = this.document.cloneNode(true) as Document;
    for (const type of KNOWN_TYPES) {
      if (!this.findCollection(type)) {
        const extensions = children(document.documentElement, 'PolicyExtensions')[0] ?? null;
        document.documentElement.insertBefore(createCollection(document, type, 'NotConfigured'), extensions);
      }
    }
    const lines = Array.from(document.childNodes)
      .filter((node) => node.nodeType !== Node.PROCESSING_INSTRUCTION_NODE || node.nodeName !== 'xml')
      .map((node) => writeNode(node, ''));
    return `<?xml version="1.0" encoding="utf-8"?>\n${lines.join('\n')}\n`;
  }
}

export function ruleToXml(rule: Rule): string {
  return writeNode(rule.element, '');
}

export function createCollection(document: Document, type: string, mode: string): Element {
  return createElement(document, 'RuleCollection', { Type: type, EnforcementMode: mode });
}

// Rules are immutable views of an element that is replaced, never changed, so they can be reused.
const ruleCache = new WeakMap<Element, Rule>();

export function ruleFor(element: Element): Rule {
  let rule = ruleCache.get(element);
  if (!rule) {
    rule = new Rule(element);
    ruleCache.set(element, rule);
  }
  return rule;
}

function conditionsIn(rule: Element, container: string): Condition[] {
  return children(rule, container)
    .flatMap((element) => Array.from(element.children))
    .map(readCondition)
    .filter((condition) => condition !== null);
}

function isBlankText(node: Node): boolean {
  return node.nodeType === Node.TEXT_NODE && !node.textContent?.trim();
}

function removeLayoutWhitespace(element: Element): void {
  const nodes = Array.from(element.childNodes);
  const hasText = nodes.some((n) => n.nodeType === Node.TEXT_NODE && !isBlankText(n));
  for (const node of nodes) {
    if (!hasText && isBlankText(node)) {
      node.remove();
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      removeLayoutWhitespace(node as Element);
    }
  }
}

function writeNode(node: Node, indent: string): string {
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return indent + new XMLSerializer().serializeToString(node);
  }

  const element = node as Element;
  const attributes = Array.from(element.attributes)
    .map((a) => ` ${a.name}="${escapeAttribute(a.value)}"`)
    .join('');
  const content = Array.from(element.childNodes);
  if (content.length === 0) {
    return `${indent}<${element.nodeName}${attributes} />`;
  }

  // Text is only ever found inside items the app does not understand. Write those without adding layout.
  if (content.some((n) => n.nodeType === Node.TEXT_NODE || n.nodeType === Node.CDATA_SECTION_NODE)) {
    const inner = content
      .map((n) => (n.nodeType === Node.ELEMENT_NODE ? writeNode(n, '') : new XMLSerializer().serializeToString(n)))
      .join('');
    return `${indent}<${element.nodeName}${attributes}>${inner}</${element.nodeName}>`;
  }

  const inner = content.map((n) => writeNode(n, `${indent}  `)).join('\n');
  return `${indent}<${element.nodeName}${attributes}>\n${inner}\n${indent}</${element.nodeName}>`;
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\t', '&#x9;')
    .replaceAll('\n', '&#xA;')
    .replaceAll('\r', '&#xD;');
}
