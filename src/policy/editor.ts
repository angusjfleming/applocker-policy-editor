import { findChanges, type Snapshot, takeSnapshot, type TypeChanges } from './changes';
import { type Condition, children, conditionKey, createElement, readCondition, writeCondition } from './conditions';
import { createDefaultRule, missingDefaults } from './defaults';
import { ruleName, typeTitle } from './names';
import { createRule, newId, type NewRule } from './newRule';
import { type Action, createCollection, type Mode, type PolicyDocument, type Rule, ruleFor } from './policy';

/** Changes to make to a rule. Anything left out stays as it is. */
export interface RuleChange {
  name?: string;
  description?: string;
  action?: Action;
  sid?: string;
  /** Must be the same kind of condition the rule already uses. */
  condition?: Condition;
  addException?: Condition;
  removeException?: Condition;
}

interface Step {
  apply(): void;
  reverse(): void;
}

interface Edit {
  description: string;
  steps: Step[];
}

/**
 * Makes changes to a policy and keeps the undo history. Each change swaps whole XML nodes, so
 * undo puts back the exact original nodes, including anything the app does not understand.
 */
export class PolicyEditor {
  private readonly undoStack: Edit[] = [];
  private redoStack: Edit[] = [];
  private savedAt: Edit | undefined;
  private saved: Snapshot;
  private readonly listeners = new Set<() => void>();

  /** Goes up on every change, so the screen knows when to redraw. */
  version = 0;

  /** Everything in a new policy counts as a change, because none of it has been saved. */
  constructor(
    readonly policy: PolicyDocument,
    isNew = false,
  ) {
    this.saved = isNew ? new Map() : takeSnapshot(policy);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  get undoDescription(): string | null {
    return this.undoStack.at(-1)?.description ?? null;
  }

  get redoDescription(): string | null {
    return this.redoStack.at(-1)?.description ?? null;
  }

  get hasUnsavedChanges(): boolean {
    return this.undoStack.at(-1) !== this.savedAt;
  }

  markSaved(): void {
    this.savedAt = this.undoStack.at(-1);
    this.saved = takeSnapshot(this.policy);
    this.notify();
  }

  /** What differs from when the policy was opened or last saved. */
  changesSinceSaved(): TypeChanges[] {
    return findChanges(this.saved, takeSnapshot(this.policy));
  }

  setMode(type: string, mode: Mode): void {
    const collection = this.policy.findCollection(type);
    if ((collection?.mode ?? 'NotConfigured') === mode) {
      return;
    }

    const description = `Change ${typeTitle(type)} to a different mode`;
    if (collection) {
      this.perform({ description, steps: [setAttribute(collection.element, 'EnforcementMode', mode)] });
    } else {
      const element = createCollection(this.policy.document, type, mode);
      this.perform({ description, steps: [this.insertCollection(element)] });
    }
  }

  /** Returns the updated rule, or the same rule if nothing changed. */
  updateRule(rule: Rule, change: RuleChange): Rule {
    const updated = rule.element.cloneNode(true) as Element;
    applyChange(updated, change);
    if (updated.isEqualNode(rule.element)) {
      return rule;
    }

    this.perform({
      description: `Edit “${ruleName(rule)}”`,
      steps: [replace(rule.element, updated)],
    });
    return ruleFor(updated);
  }

  deleteRule(rule: Rule): void {
    this.deleteRules([rule], `Delete “${ruleName(rule)}”`);
  }

  /** Deletes several rules as one undoable change. */
  deleteRules(rules: Rule[], description: string): void {
    this.perform({ description, steps: rules.map((rule) => remove(rule.element)) });
  }

  /** Adds whichever default rules are missing, as one undoable change. */
  addMissingDefaults(type: string): void {
    const collection = this.policy.findCollection(type);
    const rules = missingDefaults(type, collection).map((rule) => createDefaultRule(this.policy.document, rule));
    if (rules.length === 0) {
      return;
    }

    const element = collection?.element ?? createCollection(this.policy.document, type, 'NotConfigured');
    this.perform({
      description: `Add default rules to ${typeTitle(type)}`,
      steps: [
        ...(collection ? [] : [this.insertCollection(element)]),
        ...rules.map((rule) => insertRule(element, rule)),
      ],
    });
  }

  /**
   * Adds rules as one undoable change and returns them. A rule type that had no rules and no mode
   * is set to Audit only, because Windows would otherwise start blocking everything else of that type.
   */
  addRules(rules: NewRule[]): { rules: Rule[]; nowAudited: string[] } {
    const steps: Step[] = [];
    const nowAudited: string[] = [];
    const added: Element[] = [];
    for (const type of new Set(rules.map((rule) => rule.type))) {
      const collection = this.policy.findCollection(type);
      const element = collection?.element ?? createCollection(this.policy.document, type, 'NotConfigured');
      if (!collection) {
        steps.push(this.insertCollection(element));
      }
      if (!collection || (collection.mode === 'NotConfigured' && collection.rules.length === 0)) {
        steps.push(setAttribute(element, 'EnforcementMode', 'AuditOnly'));
        nowAudited.push(type);
      }
      for (const rule of rules.filter((r) => r.type === type)) {
        const node = createRule(this.policy.document, rule);
        added.push(node);
        steps.push(insertRule(element, node));
      }
    }
    if (steps.length > 0) {
      const description = rules.length === 1 ? `Add “${rules[0]!.name}”` : `Add ${rules.length} rules`;
      this.perform({ description, steps });
    }
    return { rules: added.map(ruleFor), nowAudited };
  }

  /** Gives rules new IDs, as one undoable change. */
  replaceIds(rules: Rule[]): void {
    this.perform({
      description: rules.length === 1 ? 'Give a rule a new ID' : `Give ${rules.length} rules new IDs`,
      steps: rules.map((rule) => {
        const updated = rule.element.cloneNode(true) as Element;
        updated.setAttribute('Id', newId());
        return replace(rule.element, updated);
      }),
    });
  }

  undo(): void {
    const edit = this.undoStack.pop();
    if (edit) {
      edit.steps.toReversed().forEach((step) => step.reverse());
      this.redoStack.push(edit);
      this.notify();
    }
  }

  redo(): void {
    const edit = this.redoStack.pop();
    if (edit) {
      edit.steps.forEach((step) => step.apply());
      this.undoStack.push(edit);
      this.notify();
    }
  }

  private insertCollection(element: Element): Step {
    return insert(this.policy.root, children(this.policy.root, 'PolicyExtensions')[0] ?? null, element);
  }

  private perform(edit: Edit): void {
    edit.steps.forEach((step) => step.apply());
    this.undoStack.push(edit);
    this.redoStack = [];
    this.notify();
  }

  private notify(): void {
    this.version++;
    this.listeners.forEach((listener) => listener());
  }
}

// History is replayed strictly in order, so `before` is always back in place when a step needs it.
function insert(parent: Element, before: Node | null, node: Element): Step {
  return {
    apply: () => void parent.insertBefore(node, before),
    reverse: () => node.remove(),
  };
}

/** AppLocker's schema puts a type's extra settings after all of its rules. */
function insertRule(collection: Element, rule: Element): Step {
  return insert(collection, children(collection, 'RuleCollectionExtensions')[0] ?? null, rule);
}

function replace(current: Element, updated: Element): Step {
  return {
    apply: () => current.replaceWith(updated),
    reverse: () => updated.replaceWith(current),
  };
}

function remove(node: Element): Step {
  let undoRemoval: (() => void) | null = null;
  return {
    apply: () => {
      const parent = node.parentElement;
      if (!parent) {
        throw new Error('The rule is not in this policy.');
      }
      // Looked up now, because an earlier step may have removed the neighbour.
      undoRemoval = insert(parent, node.nextSibling, node).apply;
      node.remove();
    },
    reverse: () => undoRemoval?.(),
  };
}

function setAttribute(element: Element, name: string, value: string): Step {
  const previous = element.getAttribute(name);
  return {
    apply: () => element.setAttribute(name, value),
    reverse: () => (previous === null ? element.removeAttribute(name) : element.setAttribute(name, previous)),
  };
}

function applyChange(rule: Element, change: RuleChange): void {
  const attributes = {
    Name: change.name,
    Description: change.description,
    UserOrGroupSid: change.sid,
    Action: change.action,
  };
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined) {
      rule.setAttribute(name, value);
    }
  }

  if (change.condition) {
    const updated = writeCondition(rule.ownerDocument, change.condition);
    const current = children(rule, 'Conditions').flatMap((c) => children(c, updated.localName))[0];
    if (!current) {
      throw new Error("A rule's condition can only be changed to the same kind.");
    }
    if (conditionKey(readCondition(current)!) !== conditionKey(change.condition)) {
      current.replaceWith(updated);
    }
  }

  if (change.addException) {
    if (rule.localName === 'FileHashRule') {
      throw new Error('AppLocker does not allow exceptions on file hash rules.');
    }
    let exceptions = children(rule, 'Exceptions')[0];
    if (!exceptions) {
      exceptions = createElement(rule.ownerDocument, 'Exceptions', {});
      rule.append(exceptions);
    }
    exceptions.append(writeCondition(rule.ownerDocument, change.addException));
  }

  if (change.removeException) {
    const key = conditionKey(change.removeException);
    children(rule, 'Exceptions')
      .flatMap((e) => Array.from(e.children))
      .find((e) => {
        const condition = readCondition(e);
        return condition !== null && conditionKey(condition) === key;
      })
      ?.remove();
  }
}
