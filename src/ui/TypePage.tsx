import { useMemo } from 'react';
import { missingDefaults } from '../policy/defaults';
import type { PolicyEditor } from '../policy/editor';
import { modeName, typePlural, typeTitle } from '../policy/names';
import type { Mode, Rule } from '../policy/policy';
import { findRuleNotes, type LockoutRisk } from '../policy/review';
import { effectOf, TypeIcon } from './icons';
import { RuleList } from './RuleList';

const MODES: Mode[] = ['NotConfigured', 'AuditOnly', 'Enabled'];

interface TypePageProps {
  type: string;
  editor: PolicyEditor;
  risks: LockoutRisk[];
  selected: Rule | null;
  onSelect: (rule: Rule) => void;
  onAdd: () => void;
}

/** The rules of one type, with its mode and anything that needs attention. */
export function TypePage({ type, editor, risks, selected, onSelect, onAdd }: TypePageProps) {
  const collection = editor.policy.findCollection(type);
  const mode = collection?.mode ?? 'NotConfigured';
  const version = editor.version;
  const { rules, notes, missing } = useMemo(() => {
    const found = collection?.rules ?? [];
    return { rules: found, notes: findRuleNotes(found), missing: missingDefaults(type, collection) };
  }, [type, editor, version]);
  const unrecognised = collection?.unrecognisedCount ?? 0;

  return (
    <>
      <div className={`band ${effectOf(collection)}`}>
        <TypeIcon type={type} size={44} />
        <div className="band-text">
          <h1>{typeTitle(type)}</h1>
          <p>{explainMode(mode, type, rules.length)}</p>
        </div>
        <fieldset className="segmented">
          <legend className="visually-hidden">Mode for {typeTitle(type)}</legend>
          {MODES.map((option) => (
            <label key={option}>
              <input
                type="radio"
                name="mode"
                checked={mode === option}
                onChange={() => editor.setMode(type, option)}
              />
              <span>{modeName(option)}</span>
            </label>
          ))}
        </fieldset>
      </div>

      <div className="page">
      {(risks.length > 0 || (rules.length === 0 && missing.length > 0)) && (
        <div className={risks.length > 0 ? 'panel risk' : 'panel'}>
          {risks.length > 0 ? (
            <>
              <h2>This could lock people out</h2>
              <ul>
                {risks.map((risk) => (
                  <li key={risk.message}>{risk.message}</li>
                ))}
              </ul>
            </>
          ) : (
            <p>Start with Microsoft's default rules, which keep Windows and installed apps working.</p>
          )}
          {missing.length > 0 && (
            <button type="button" className="primary" onClick={() => editor.addMissingDefaults(type)}>
              Add default rules
            </button>
          )}
        </div>
      )}

      {notes.length > 0 && (
        <details className="panel notes">
          <summary>
            {notes.length === 1 ? '1 pair of rules to check' : `${notes.length} pairs of rules to check`}
          </summary>
          <ul>
            {notes.map((note, index) => (
              <li key={`${note.rule.id}-${note.other.id}-${index}`}>
                {note.message}{' '}
                <button type="button" className="link" onClick={() => onSelect(note.rule)}>
                  Show rule
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {unrecognised > 0 && (
        <p className="panel">
          {unrecognised === 1 ? "1 item here isn't" : `${unrecognised} items here aren't`} recognised by this app, so
          you can't edit {unrecognised === 1 ? "it. It's" : "them. They're"} kept when you save.
        </p>
      )}

      <RuleList rules={rules} selected={selected} onSelect={onSelect} onAdd={onAdd} />
      </div>
    </>
  );
}

function explainMode(mode: string, type: string, ruleCount: number): string {
  const files = typePlural(type);
  if (mode === 'AuditOnly') {
    return `Nothing is blocked. Windows records which ${files} the rules would have blocked.`;
  }
  if (mode === 'Enabled') {
    return `Windows blocks ${files} that no rule allows.`;
  }
  return ruleCount > 0
    ? `Despite the name, Windows still enforces these rules, unless another policy says otherwise. Choose Audit only or Enabled to be clear.`
    : `There are no rules, so Windows doesn't restrict ${files} here.`;
}
