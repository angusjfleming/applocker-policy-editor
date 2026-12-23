import { useEffect, useMemo, useRef, useState } from 'react';
import { type AppFile, fromStoreApp, typeForName } from '../apps/appFile';
import { type FoundFile, listFiles, readFiles, type ReadResult } from '../apps/collect';
import { AppFileError } from '../apps/source';
import { parseStoreApps } from '../apps/storeApps';
import { type Condition, conditionKey } from '../policy/conditions';
import type { PolicyEditor } from '../policy/editor';
import { typeTitle } from '../policy/names';
import { availableScopes, canUsePublisher, conditionFor, type NewRule, type Scope, suggestName } from '../policy/newRule';
import { findPathProblem } from '../policy/paths';
import { type Action, EVERYONE, type Rule } from '../policy/policy';
import { AccountFields, useAccountChoice } from './AccountFields';
import { ChooseStep, type Source } from './ChooseStep';
import { isRiskyAllow, riskyAllowMessage } from './checks';
import { Dialog } from './Dialog';
import type { FieldProblem } from './Field';
import { type MatchBy, MatchStep } from './MatchStep';
import type { Confirm } from './RuleDetails';

export interface Choice {
  id: number;
  label: string;
  /** Null while the file is still being read. */
  result: ReadResult | null;
  isChosen: boolean;
}

interface AddRuleWizardProps {
  editor: PolicyEditor;
  /** The rule type on screen, used when a path doesn't show what kind of file it is for. */
  type: string;
  /** Files dropped on the main window. */
  startWith: File[];
  confirm: Confirm;
  onAdded: (rules: Rule[], nowAudited: string[]) => void;
  onCancel: () => void;
}

const NO_CHOICE = 'Choose something to make a rule for first.';

/** Makes rules from files, a path or Store apps, in three steps or fewer. */
export function AddRuleWizard({ editor, type, startWith, confirm, onAdded, onCancel }: AddRuleWizardProps) {
  const [step, setStep] = useState<'choose' | 'match' | 'finish'>('choose');
  const [source, setSource] = useState<Source>('files');
  const [files, setFiles] = useState<Choice[]>([]);
  const [storeApps, setStoreApps] = useState<Choice[]>([]);
  const [path, setPath] = useState('');
  const [pathType, setPathType] = useState(type === 'Appx' ? 'Exe' : type);
  const [matchBy, setMatchBy] = useState<MatchBy>('publisher');
  const [scope, setScope] = useState<Scope>('version');
  const [action, setAction] = useState<Action>('Allow');
  const [name, setName] = useState<string | null>(null);
  const [problem, setProblem] = useState<FieldProblem | null>(null);
  const account = useAccountChoice(EVERYONE);
  const stepRef = useRef<HTMLHeadingElement>(null);
  const reading = useRef(new AbortController());

  const addFiles = (chosen: FoundFile[]) => {
    setProblem(null);
    setFiles((current) => [
      ...current,
      ...chosen.map(({ id, path: label }) => ({ id, label, result: null, isChosen: false })),
    ]);
    // Redrawing a long list for every file would take longer than reading them.
    let results = new Map<number, ReadResult>();
    const show = () => {
      const latest = results;
      results = new Map();
      setFiles((current) =>
        current.map((item) => {
          const result = latest.get(item.id);
          return result ? { ...item, result, isChosen: canHaveRule(result) } : item;
        }),
      );
    };
    void readFiles(chosen, reading.current.signal, (id, result) => {
      if (results.size === 0) setTimeout(show, 100);
      results.set(id, result);
    });
  };

  useEffect(() => {
    reading.current = new AbortController();
    if (startWith.length > 0) addFiles(listFiles(startWith));
    return () => reading.current.abort();
  }, []);

  // Tells screen readers that the step changed, and puts the keyboard at its start.
  // The first step needs it too, because browsers differ on where a new dialog's focus starts.
  useEffect(() => stepRef.current?.focus(), [step]);

  const choices = source === 'files' ? files : storeApps;
  const apps = useMemo(
    () => (source === 'path' ? [] : choices.flatMap(({ result, isChosen }) => (isChosen && result && 'app' in result ? [result.app] : []))),
    [source, choices],
  );
  const usesPath = source === 'path' || matchBy === 'path';

  /** The rules as chosen so far. Files that would get identical rules share one. */
  const drafts = useMemo(() => {
    const found = new Map<string, { type: string; condition: Condition }>();
    if (usesPath) {
      const condition: Condition = { kind: 'path', path: cleanPath(path) };
      return [{ type: source === 'path' ? pathType : (apps[0]?.type ?? type), condition }];
    }
    for (const app of apps) {
      const condition = conditionFor(app, matchBy, scope);
      if (condition) found.set(`${app.type} ${conditionKey(condition)}`, { type: app.type, condition });
    }
    return [...found.values()];
  }, [usesPath, path, source, pathType, apps, type, matchBy, scope]);

  const checkPath = (): boolean => {
    const clean = cleanPath(path);
    const found =
      findPathProblem(clean) ??
      (/[*?]/.test(clean) || /\.[^.\\/]+$/.test(clean)
        ? null
        : {
            message: 'This looks like a folder. End it with \\* to include everything in it.',
            suggestion: `${clean.replace(/\\+$/, '')}\\*`,
          });
    setProblem(found);
    return found === null;
  };

  const next = () => {
    if (step === 'choose' && source === 'path') {
      if (checkPath()) setStep('finish');
    } else if (step === 'choose') {
      const isReading = choices.some((choice) => choice.result === null);
      if (isReading || apps.length === 0) {
        setProblem({ message: isReading ? 'Wait for the files to finish being read.' : NO_CHOICE });
        return;
      }
      // Start with the narrowest rule that still works after an update. An installer's file name is a
      // code that changes with every release, and several files are easier to manage by product.
      // Allowing everything from a publisher is never the starting choice.
      const [only] = apps.length === 1 ? apps : [];
      setMatchBy(apps.some((app) => canUsePublisher(app, 'product')) ? 'publisher' : 'hash');
      const scopes = only?.publisher ? availableScopes(only.publisher, only.type === 'Appx') : [];
      setScope(only?.type === 'Msi' && scopes.includes('product') ? 'product' : (scopes.at(-1) ?? 'product'));
      setName(null);
      setProblem(null);
      setStep('match');
    } else if (step === 'match') {
      if (matchBy !== 'path' || checkPath()) {
        setProblem(null);
        setStep('finish');
      }
    } else {
      void finish();
    }
  };

  const back = () => {
    setProblem(null);
    setStep(step === 'finish' && source !== 'path' ? 'match' : 'choose');
  };

  const finish = async () => {
    const sid = account.pick();
    if (!sid) return;
    if (name !== null && !name.trim()) {
      setProblem({ message: 'Give the rule a name.' });
      return;
    }
    const rules = drafts.map(
      (draft): NewRule => ({ ...draft, name: name?.trim() ?? suggestName(draft.condition), action, sid }),
    );
    const risky = rules.find((rule) => rule.condition.kind === 'path' && isRiskyAllow(action, sid, rule.condition.path));
    if (risky?.condition.kind === 'path') {
      const agreed = await confirm({
        title: 'This rule would be easy to get around',
        message: riskyAllowMessage(risky.condition.path),
        confirmText: 'Allow it anyway',
        danger: true,
      });
      if (!agreed) return;
    }
    const added = editor.addRules(rules);
    onAdded(added.rules, added.nowAudited);
  };

  const steps = source === 'path' ? ['choose', 'finish'] : ['choose', 'match', 'finish'];
  const titles = {
    choose: 'Choose what the rule is for',
    match: 'Choose how to recognise it',
    finish: 'Allow or deny',
  };
  const newlyAudited = [...new Set(drafts.map((draft) => draft.type))].filter((t) => {
    const collection = editor.policy.findCollection(t);
    return !collection || (collection.mode === 'NotConfigured' && collection.rules.length === 0);
  });
  const addText = drafts.length === 1 ? 'Add rule' : `Add ${drafts.length} rules`;

  return (
    <Dialog
      title="Add a rule"
      wide
      confirmText={step === 'finish' ? addText : 'Continue'}
      onConfirm={next}
      onBack={step === 'choose' ? undefined : back}
      onCancel={onCancel}
    >
      <h3 ref={stepRef} tabIndex={-1} className="step">
        {titles[step]}{' '}
        <span className="quiet">
          Step {steps.indexOf(step) + 1} of {steps.length}
        </span>
      </h3>

      {step === 'choose' && (
        <ChooseStep
          source={source}
          onSource={(chosen) => {
            setSource(chosen);
            setProblem(null);
          }}
          files={files}
          onFiles={addFiles}
          onFilesChange={setFiles}
          storeApps={storeApps}
          onStoreAppsChange={setStoreApps}
          onPaste={(text) => {
            try {
              const found = parseStoreApps(text);
              setStoreApps(
                found.map((app, id) => ({ id, label: app.name, result: { app: fromStoreApp(app) }, isChosen: false })),
              );
              setProblem(null);
            } catch (error) {
              if (!(error instanceof AppFileError)) throw error;
              setProblem({ message: error.message });
            }
          }}
          path={path}
          onPath={(text) => {
            setPath(text);
            setProblem(null);
            const found = typeForName(cleanPath(text));
            if (found && found !== 'Appx') setPathType(found);
          }}
          pathType={pathType}
          onPathType={setPathType}
        />
      )}
      {step === 'match' && (
        <MatchStep
          apps={apps}
          matchBy={matchBy}
          onMatchBy={(chosen) => {
            setMatchBy(chosen);
            setProblem(null);
          }}
          scope={scope}
          onScope={setScope}
          path={path}
          onPath={(text) => {
            setPath(text);
            setProblem(null);
          }}
        />
      )}
      {step === 'finish' && (
        <>
          <fieldset className="choices">
            <legend>What should happen</legend>
            <label>
              <input type="radio" name="action" checked={action === 'Allow'} onChange={() => setAction('Allow')} />
              Allow it to run
            </label>
            <label>
              <input type="radio" name="action" checked={action === 'Deny'} onChange={() => setAction('Deny')} />
              Deny it, even if another rule allows it
            </label>
          </fieldset>
          {action === 'Deny' && matchBy === 'publisher' && !usesPath && scope === 'version' && (
            <p className="quiet">Older versions aren't covered. To deny those too, go back and choose any version.</p>
          )}
          <AccountFields legend="Who it applies to" account={account} />
          {drafts.length === 1 ? (
            <div className="field">
              <label htmlFor="new-rule-name">Name</label>
              <input
                id="new-rule-name"
                type="text"
                maxLength={1024}
                value={name ?? suggestName(drafts[0]!.condition)}
                onChange={(event) => {
                  setName(event.target.value);
                  setProblem(null);
                }}
              />
            </div>
          ) : (
            <details className="field">
              <summary>Show the {drafts.length} rules</summary>
              <ul className="drafts">
                {drafts.map((draft) => (
                  <li key={`${draft.type} ${conditionKey(draft.condition)}`}>
                    {suggestName(draft.condition)} <span className="quiet">{typeTitle(draft.type)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {newlyAudited.length > 0 && (
            <p className="field">
              {newlyAudited.map(typeTitle).join(' and ')} {newlyAudited.length === 1 ? 'has' : 'have'} no rules yet, so
              the mode will be set to Audit only. Otherwise Windows would start blocking everything else of that type.
            </p>
          )}
        </>
      )}

      {problem && (
        <p className="problem" role="alert">
          {problem.message}{' '}
          {problem.suggestion && (
            <button
              type="button"
              className="link"
              onClick={() => {
                setPath(problem.suggestion!);
                setProblem(null);
              }}
            >
              Use {problem.suggestion}
            </button>
          )}
        </p>
      )}
    </Dialog>
  );
}

export function canHaveRule(result: ReadResult | null): result is { app: AppFile } {
  return result !== null && 'app' in result && (result.app.publisher !== null || result.app.hash !== null);
}

/** Windows' "Copy as path" puts quotes round the path. */
function cleanPath(text: string): string {
  return text.trim().replace(/^"(.*)"$/, '$1').trim();
}
