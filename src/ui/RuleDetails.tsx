import { useState } from 'react';
import { accountName, isKnownAccount } from '../policy/accounts';
import { type Condition, conditionKey, type PublisherCondition } from '../policy/conditions';
import type { PolicyEditor, RuleChange } from '../policy/editor';
import { describeCondition, ruleName } from '../policy/names';
import { findPathProblem } from '../policy/paths';
import { type Action, type Rule, ruleToXml } from '../policy/policy';
import { AccountDialog } from './AccountDialog';
import { checkVersions, isRiskyAllow, riskyAllowMessage } from './checks';
import { ExceptionDialog } from './ExceptionDialog';
import { Field } from './Field';

export type Confirm = (question: {
  title: string;
  message: string;
  confirmText: string;
  danger?: boolean;
}) => Promise<boolean>;

interface RuleDetailsProps {
  rule: Rule;
  type: string;
  editor: PolicyEditor;
  confirm: Confirm;
  onSelect: (rule: Rule) => void;
  onDelete: () => void;
  onClose: () => void;
}

export function RuleDetails({ rule, type, editor, confirm, onSelect, onDelete, onClose }: RuleDetailsProps) {
  const [dialog, setDialog] = useState<'account' | 'exception' | null>(null);
  const [refusals, setRefusals] = useState(0);
  const { condition } = rule;

  /** Applies a change, first checking whether it would allow a folder people can write to. */
  const update = async (change: RuleChange) => {
    const next = { action: rule.action, sid: rule.sid, condition, ...change };
    const path = next.condition?.kind === 'path' ? next.condition.path : null;
    const affectsRisk = change.action !== undefined || change.sid !== undefined || change.condition !== undefined;
    if (path !== null && affectsRisk && isRiskyAllow(next.action, next.sid, path)) {
      const agreed = await confirm({
        title: 'This rule would be easy to get around',
        message: riskyAllowMessage(path),
        confirmText: 'Allow it anyway',
        danger: true,
      });
      if (!agreed) {
        // Redraws the boxes, so refused text goes back to the saved value.
        setRefusals((count) => count + 1);
        return;
      }
    }
    onSelect(editor.updateRule(rule, change));
  };

  return (
    <section className="details" aria-label="Rule details">
      <button type="button" className="link back" onClick={onClose}>
        Back to rules
      </button>
      <h2>{ruleName(rule)}</h2>

      <div key={refusals}>
        <Field label="Name" value={rule.name} onCommit={(name) => update({ name })} check={requireText} />

        <div className="field">
          <label htmlFor="rule-action">Action</label>
          <select
            id="rule-action"
            value={rule.action}
            onChange={(event) => void update({ action: event.target.value as Action })}
          >
            <option value="Allow">Allow</option>
            <option value="Deny">Deny</option>
          </select>
        </div>

        <div className="field">
          <span className="label">Who it applies to</span>
          <div className="account">
            <span>{accountName(rule.sid)}</span>
            <button type="button" onClick={() => setDialog('account')} aria-label="Change who it applies to">
              Change
            </button>
          </div>
          {!isKnownAccount(rule.sid) && (
            <p className="quiet">This account is shown by its ID, because a browser can't look up its name.</p>
          )}
        </div>

        <ConditionFields condition={condition} type={type} onChange={(next) => update({ condition: next })} />

        <Field
          label="Description"
          multiline
          value={rule.description}
          onCommit={(description) => update({ description })}
        />

        <div className="field">
          <span className="label">Exceptions</span>
          {rule.supportsExceptions ? (
            <>
              {rule.exceptions.length > 0 ? (
                <ul className="exceptions">
                  {rule.exceptions.map((exception, index) => (
                    <li key={`${conditionKey(exception)}-${index}`}>
                      <span>{describeCondition(exception)}</span>
                      <button
                        type="button"
                        className="link"
                        aria-label={`Remove exception ${describeCondition(exception)}`}
                        onClick={() => void update({ removeException: exception })}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="quiet">None</p>
              )}
              <button type="button" onClick={() => setDialog('exception')}>
                Add exception
              </button>
            </>
          ) : (
            <p className="quiet">AppLocker doesn't allow exceptions on file hash rules.</p>
          )}
        </div>
      </div>

      <details className="xml">
        <summary>Show XML</summary>
        <pre tabIndex={0}>{ruleToXml(rule)}</pre>
      </details>

      <button type="button" className="danger" onClick={onDelete}>
        Delete rule
      </button>

      {dialog === 'account' && (
        <AccountDialog
          current={rule.sid}
          onCancel={() => setDialog(null)}
          onPick={(sid) => {
            setDialog(null);
            void update({ sid });
          }}
        />
      )}
      {dialog === 'exception' && (
        <ExceptionDialog
          publisherOnly={type === 'Appx'}
          startFrom={condition}
          onCancel={() => setDialog(null)}
          onAdd={(exception) => {
            setDialog(null);
            void update({ addException: exception });
          }}
        />
      )}
    </section>
  );
}

interface ConditionFieldsProps {
  condition: Condition | null;
  type: string;
  onChange: (condition: Condition) => Promise<void>;
}

function ConditionFields({ condition, type, onChange }: ConditionFieldsProps) {
  switch (condition?.kind) {
    case 'path':
      return (
        <Field
          label="Folder or file path"
          value={condition.path}
          hint="End a folder with \* to include everything in it."
          check={findPathProblem}
          onCommit={(path) => onChange({ kind: 'path', path })}
        />
      );

    case 'publisher': {
      const field = (label: string, key: keyof Omit<PublisherCondition, 'kind'>, isVersion = false) => (
        <Field
          label={label}
          value={condition[key]}
          anyValue="*"
          check={isVersion ? (value) => checkVersions({ ...condition, [key]: value }) : undefined}
          onCommit={(value) => onChange({ ...condition, [key]: value })}
        />
      );
      return (
        <>
          {field('Publisher', 'publisher')}
          {field(type === 'Appx' ? 'Package name' : 'Product', 'product')}
          {type !== 'Appx' && field('File name', 'binary')}
          <div className="pair">
            {field('Lowest version', 'lowVersion', true)}
            {field('Highest version', 'highVersion', true)}
          </div>
        </>
      );
    }

    case 'hash':
      return (
        <div className="field">
          <span className="label">{condition.hashes.length === 1 ? 'File' : 'Files'}</span>
          <ul className="hashes">
            {condition.hashes.map((hash, index) => (
              <li key={`${hash.data}-${index}`}>
                {hash.fileName || 'Unnamed file'}
                <code>{hash.data}</code>
              </li>
            ))}
          </ul>
          <p className="quiet">Matches these exact files. If a file is updated, it needs a new rule.</p>
        </div>
      );

    default:
      return <p className="quiet">This app doesn't recognise what the rule matches. It's kept when you save.</p>;
  }
}

function requireText(value: string) {
  return value ? null : { message: 'Give the rule a name.' };
}
