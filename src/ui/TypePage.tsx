import { useMemo } from 'react';
import { CopyCommand } from 'util-styleguide';
import { ADMINISTRATORS, missingDefaults } from '../policy/defaults';
import type { PolicyEditor } from '../policy/editor';
import { explainMode, modeName, typePlural, typeTitle } from '../policy/names';
import type { Mode, Rule } from '../policy/policy';
import { findRuleNotes, type LockoutRisk } from '../policy/review';
import { ENLARGE_LOG_COMMAND } from './commands';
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
  // On Windows 11, rules for administrators didn't cover the scripts and installers of one who wasn't
  // elevated, though they did cover programs.
  const needsElevation =
    (type === 'Script' || type === 'Msi') &&
    effectOf(collection) !== 'off' &&
    rules.some((rule) => rule.action === 'Allow' && rule.sid === ADMINISTRATORS);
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
              <h2>This policy can lock people out</h2>
              <ul>
                {risks.map((risk) => (
                  <li key={risk.message}>{risk.message}</li>
                ))}
              </ul>
            </>
          ) : (
            <p>The default rules keep Windows and installed apps working.</p>
          )}
          {missing.length > 0 && (
            <button type="button" className="primary" onClick={() => editor.addMissingDefaults(type)}>
              Add default rules
            </button>
          )}
        </div>
      )}

      {needsElevation && (
        <details className="panel notes">
          <summary>Administrators must start {typePlural(type)} with Run as administrator</summary>
          <p>
            Rules for Administrators do not cover {typePlural(type)} that start normally, such as{' '}
            {type === 'Msi' ? 'unsigned installers' : 'scripts'} in Downloads. Start them from a PowerShell window opened
            with Run as administrator.
          </p>
        </details>
      )}

      {type === 'Dll' && effectOf(collection) !== 'off' && (
        <details className="panel notes">
          <summary>DLL events can remove program events from the event log</summary>
          <p>
            Programs and DLLs share one log. DLL events can fill it in seconds. The log then loses program events.
          </p>
          <CopyCommand title="Make the log bigger" text={ENLARGE_LOG_COMMAND}>
            <p>
              First, run this on each PC in PowerShell as an administrator. It sets the log limit to 100 MB.
            </p>
          </CopyCommand>
        </details>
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
          This app does not recognise {unrecognised === 1 ? '1 item' : `${unrecognised} items`} here, so you cannot edit{' '}
          {unrecognised === 1 ? 'it' : 'them'}. The saved file keeps {unrecognised === 1 ? 'it' : 'them'}.
        </p>
      )}

      <RuleList rules={rules} selected={selected} onSelect={onSelect} onAdd={onAdd} />
      </div>
    </>
  );
}
