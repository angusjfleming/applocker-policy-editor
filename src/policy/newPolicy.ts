import { PolicyEditor } from './editor';
import { PolicyDocument, type Rule } from './policy';

/**
 * Rule types that start with defaults. DLL rules are left out because Microsoft keeps them off
 * unless someone turns them on, and warns that they need care.
 */
const STARTING_TYPES = ['Exe', 'Msi', 'Script', 'Appx'];

/** A new policy with Microsoft's default rules, in Audit only so that it blocks nothing yet. */
export function createStartingPolicy(): PolicyDocument {
  const policy = PolicyDocument.createEmpty();
  const editor = new PolicyEditor(policy);
  for (const type of STARTING_TYPES) {
    editor.addMissingDefaults(type);
    editor.setMode(type, 'AuditOnly');
  }
  return policy;
}

export function allRules(policy: PolicyDocument): Rule[] {
  return policy.collections.flatMap((collection) => collection.rules);
}
