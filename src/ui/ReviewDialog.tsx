import { useEffect, useMemo, useRef, useState } from 'react';
import { accountName } from '../policy/accounts';
import type { TypeChanges } from '../policy/changes';
import type { PolicyEditor } from '../policy/editor';
import { describeCondition, explainMode, modeName, ruleName, typeTitle } from '../policy/names';
import { KNOWN_TYPES, type Rule } from '../policy/policy';
import type { LockoutRisk } from '../policy/review';
import { Dialog } from './Dialog';
import { effectOf, TypeIcon } from './icons';

const SHOWN_AT_FIRST = 100;

interface ReviewDialogProps {
  editor: PolicyEditor;
  risks: LockoutRisk[];
  /** Rules whose IDs would make Windows reject the policy. */
  idProblems: Rule[];
  onSave: () => void;
  onCancel: () => void;
}

/** Shows what will be saved, and refuses to save a policy that could lock people out (tests E1, E3 and E11). */
export function ReviewDialog({ editor, risks, idProblems, onSave, onCancel }: ReviewDialogProps) {
  const version = editor.version;
  const changes = useMemo(() => editor.changesSinceSaved(), [editor, version]);
  const canSave = risks.length === 0 && idProblems.length === 0;
  const riskyTypes = [...new Set(risks.map((risk) => risk.type))];
  const missing = KNOWN_TYPES.filter((type) => !editor.policy.findCollection(type));
  const summary = useRef<HTMLParagraphElement>(null);

  // Browsers differ on where a new dialog's focus starts. The summary is what to read first.
  useEffect(() => summary.current?.focus(), []);

  const fix = (change: () => void) => {
    change();
    // The button that was pressed goes away, so keep the keyboard and screen reader in the dialog.
    summary.current?.focus();
  };

  return (
    <Dialog
      title="Review changes"
      wide
      confirmText={canSave ? 'Save policy' : undefined}
      onConfirm={canSave ? onSave : undefined}
      onCancel={onCancel}
    >
      <p ref={summary} tabIndex={-1} className="review-summary">
        {risks.length > 0
          ? "This policy can't be saved yet, because it could lock people out."
          : idProblems.length > 0
            ? "This policy can't be saved yet, because Windows would reject it."
            : summarise(changes)}
      </p>

      {idProblems.length > 0 && (
        <section className="panel risk" aria-label="Problem with rule IDs">
          <h3>Rule IDs</h3>
          <p>
            Every rule needs its own ID.{' '}
            {idProblems.length === 1
              ? `${nameWithType(idProblems[0]!)} has an ID that is missing, invalid or used by another rule.`
              : `${idProblems.length.toLocaleString('en-GB')} rules have IDs that are missing, invalid or used by another rule. The first is ${nameWithType(idProblems[0]!)}.`}{' '}
            A new ID doesn't change what a rule does.
          </p>
          <div className="review-fixes">
            <button type="button" className="primary" onClick={() => fix(() => editor.replaceIds(idProblems))}>
              {idProblems.length === 1 ? 'Give it a new ID' : 'Give them new IDs'}
            </button>
          </div>
        </section>
      )}

      {riskyTypes.map((type) => {
        const found = risks.filter((risk) => risk.type === type);
        const auditType = found[0]!.enforcedBy;
        return (
          <section key={type} className="panel risk" aria-label={`Problem with ${typeTitle(type)}`}>
            <h3>{typeTitle(type)}</h3>
            <ul>
              {found.map((risk) => (
                <li key={risk.message}>{risk.message}</li>
              ))}
            </ul>
            <div className="review-fixes">
              <button type="button" className="primary" onClick={() => fix(() => editor.addMissingDefaults(type))}>
                Add default rules
              </button>
              <button type="button" onClick={() => fix(() => editor.setMode(auditType, 'AuditOnly'))}>
                Set {typeTitle(auditType)} to Audit only
              </button>
            </div>
          </section>
        );
      })}

      {changes.map((change) => {
        const collection = editor.policy.findCollection(change.type);
        return (
          <section key={change.type} className="review-type" aria-label={typeTitle(change.type)}>
            <h3>
              <span className={`type-icon ${effectOf(collection)}`}>
                <TypeIcon type={change.type} size={20} />
              </span>
              {typeTitle(change.type)}
            </h3>
            {change.mode && (
              <p>
                Mode changed from {modeName(change.mode.before)} to <strong>{modeName(change.mode.after)}</strong>.{' '}
                {explainMode(change.mode.after, change.type, collection?.rules.length ?? 0)}
              </p>
            )}
            <RuleGroup title="Added" items={change.added} render={(rule) => <RuleSummary rule={rule} />} />
            <RuleGroup
              title="Changed"
              items={change.changed}
              render={({ after, fields }) => (
                <>
                  <strong>{ruleName(after)}</strong>
                  <table className="review-fields">
                    <thead>
                      <tr>
                        <th scope="col">Detail</th>
                        <th scope="col">Before</th>
                        <th scope="col">After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fields.map((field, index) => (
                        <tr key={index}>
                          <th scope="row">{field.label}</th>
                          <td>{field.before}</td>
                          <td>{field.after}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            />
            <RuleGroup title="Removed" items={change.removed} render={(rule) => <RuleSummary rule={rule} />} />
          </section>
        );
      })}

      {missing.length > 0 && (
        <p className="quiet review-note">
          The file you opened doesn't mention {listTypes(missing)}. The saved file lists{' '}
          {missing.length === 1 ? 'it' : 'them'} as empty, so replacing a PC's policy with it clears any old rules of{' '}
          {missing.length === 1 ? 'that type' : 'those types'}.
        </p>
      )}
    </Dialog>
  );
}

function RuleGroup<T>({ title, items, render }: { title: string; items: T[]; render: (item: T) => React.ReactNode }) {
  const [isShowingAll, setShowingAll] = useState(false);
  if (items.length === 0) return null;
  const shown = isShowingAll ? items : items.slice(0, SHOWN_AT_FIRST);
  return (
    <>
      <h4>
        {title} ({items.length.toLocaleString('en-GB')})
      </h4>
      <ul>
        {shown.map((item, index) => (
          <li key={index}>{render(item)}</li>
        ))}
      </ul>
      {shown.length < items.length && (
        <button type="button" onClick={() => setShowingAll(true)}>
          Show all {items.length.toLocaleString('en-GB')}
        </button>
      )}
    </>
  );
}

function RuleSummary({ rule }: { rule: Rule }) {
  return (
    <>
      <strong>{ruleName(rule)}</strong>
      <br />
      {rule.action} for {accountName(rule.sid)}: {describeCondition(rule.condition)}
    </>
  );
}

/** Rules of different types can share a name. */
function nameWithType(rule: Rule): string {
  return `“${ruleName(rule)}” in ${typeTitle(rule.element.parentElement?.getAttribute('Type') ?? '')}`;
}

function summarise(changes: TypeChanges[]): string {
  if (changes.length === 0) {
    return 'No rules or modes have changed since this policy was opened or last saved.';
  }
  const count = (key: 'added' | 'changed' | 'removed') =>
    changes.reduce((total, change) => total + change[key].length, 0);
  const parts = (['added', 'changed', 'removed'] as const)
    .filter((key) => count(key) > 0)
    .map((key) => `${count(key).toLocaleString('en-GB')} ${count(key) === 1 ? 'rule' : 'rules'} ${key}`);
  const modes = changes.filter((change) => change.mode).length;
  if (modes > 0) parts.push(`${modes} ${modes === 1 ? 'mode' : 'modes'} changed`);
  return `${parts.join(', ')}. Nothing is saved until you press Save policy.`;
}

function listTypes(types: readonly string[]): string {
  return new Intl.ListFormat('en-GB').format(types.map(typeTitle));
}
