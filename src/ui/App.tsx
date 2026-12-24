import { FilePlus2, FolderOpen, ListChecks, Redo2, Save, SaveAll, Terminal, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { PolicyEditor } from '../policy/editor';
import { droppedFiles } from '../apps/collect';
import { EventLogError } from '../policy/events';
import { fileTypes, modeName, ruleName, typeTitle } from '../policy/names';
import { allRules, createStartingPolicy } from '../policy/newPolicy';
import { KNOWN_TYPES, PolicyDocument, PolicyFormatError, type Rule } from '../policy/policy';
import type { Memberships } from '../policy/replay';
import { findIdProblems, findLockoutRisks } from '../policy/review';
import { AboutDialog } from './AboutDialog';
import { AddRuleWizard } from './AddRuleWizard';
import { CheckLogDialog } from './CheckLogDialog';
import { CommandsDialog } from './CommandsDialog';
import { Dialog } from './Dialog';
import { effectOf, TypeIcon } from './icons';
import { LogPage } from './LogPage';
import { nameForCopy, type OpenedLog, type OpenedPolicy, pickEventLog, pickPolicy, readPolicy, type SavedPolicy, savePolicy } from './policyFiles';
import { ReviewDialog } from './ReviewDialog';
import { type Confirm, RuleDetails } from './RuleDetails';
import { type Theme, useTheme } from './theme';
import { TypePage } from './TypePage';

interface OpenFile {
  editor: PolicyEditor;
  name: string;
  /** The name to offer when saving. It differs from the name of a file that was opened. */
  saveAs: string;
  /** The file this policy was last saved to. An opened file is never saved over without asking. */
  handle: SavedPolicy['handle'];
  /** The default rules a new policy began with, until the person keeps or removes them. */
  startingRules: Rule[];
}

type Question = Parameters<Confirm>[0] & { answer: (agreed: boolean) => void };

const NO_FILE = { subscribe: () => () => {}, getVersion: () => 0 };

export function App() {
  const [file, setFile] = useState<OpenFile | null>(null);
  const [type, setType] = useState<string>('Exe');
  const [selected, setSelected] = useState<Rule | null>(null);
  const [message, setMessage] = useState<{ text: string; isProblem: boolean } | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  /** The files the Add rule wizard starts with, or null while it is closed. */
  const [wizardFiles, setWizardFiles] = useState<File[] | null>(null);
  const [isDragging, setDragging] = useState(false);
  const [isShowingCommands, setShowingCommands] = useState(false);
  const [isShowingAbout, setShowingAbout] = useState(false);
  const [isExplainingLog, setExplainingLog] = useState(false);
  const [log, setLog] = useState<OpenedLog | null>(null);
  const [memberships, setMemberships] = useState<Memberships>(new Map());
  const [isShowingLog, setShowingLog] = useState(false);
  /** Set while the review is open. `asNew` is true when the person chose Save as. */
  const [review, setReview] = useState<{ asNew: boolean } | null>(null);
  const isAsking = useRef(false);
  const [theme, setTheme] = useTheme();

  const editor = file?.editor ?? null;
  const version = useSyncExternalStore((editor ?? NO_FILE).subscribe, (editor ?? NO_FILE).getVersion);
  const unsaved = editor?.hasUnsavedChanges ?? false;

  const confirm = useCallback<Confirm>((details) => {
    isAsking.current = true;
    return new Promise((resolve) => {
      setQuestion({
        ...details,
        answer: (agreed) => {
          isAsking.current = false;
          setQuestion(null);
          resolve(agreed);
        },
      });
    });
  }, []);

  /** Runs file work, showing any failure in plain words. The open policy is never touched on failure. */
  const attempt = useCallback(async (failure: string, work: () => Promise<void>) => {
    try {
      setMessage(null);
      await work();
    } catch (error) {
      const reason =
        error instanceof PolicyFormatError || error instanceof EventLogError
          ? error.message
          : 'The browser cannot use the file. Make sure that it is not open, moved or read-only. Then try again.';
      setMessage({ text: `${failure} ${reason}`, isProblem: true });
    }
  }, []);

  const show = useCallback((opened: OpenedPolicy, saveAs = nameForCopy(opened.name), startingRules?: Rule[]) => {
    const editor = new PolicyEditor(opened.policy, startingRules !== undefined);
    setFile({ editor, name: opened.name, saveAs, handle: null, startingRules: startingRules ?? [] });
    setSelected(null);
    setShowingLog(false);
    const first = opened.policy.collections.find((c) => c.rules.length > 0);
    setType(first?.type ?? 'Exe');
  }, []);

  const mayDiscard = useCallback(
    async () =>
      !unsaved ||
      (await confirm({
        title: 'Discard unsaved changes?',
        message: `Your changes to ${file?.name} are not saved.`,
        confirmText: 'Discard changes',
        danger: true,
      })),
    [unsaved, confirm, file?.name],
  );

  const open = useCallback(
    () =>
      attempt('The file did not open.', async () => {
        if (await mayDiscard()) {
          const opened = await pickPolicy();
          if (opened) show(opened);
        }
      }),
    [attempt, mayDiscard, show],
  );

  const openDropped = useCallback(
    (dropped: File) =>
      attempt('The file did not open.', async () => {
        const opened = await readPolicy(dropped);
        if (await mayDiscard()) show(opened);
      }),
    [attempt, mayDiscard, show],
  );

  const checkLog = () =>
    attempt('The event log check failed.', async () => {
      const opened = await pickEventLog();
      if (opened) {
        setLog(opened);
        setMemberships(new Map());
        setSelected(null);
        setShowingLog(true);
      }
    });

  const startNew = () => {
    const policy = createStartingPolicy();
    const name = 'applocker-policy.xml';
    show({ policy, name }, name, allRules(policy));
  };

  const startReview = useCallback((asNew: boolean) => {
    // A box still being typed in only counts once it is left, so leave it first.
    const focused = document.activeElement as HTMLElement | null;
    flushSync(() => focused?.blur());
    if (isAsking.current) return;
    if (document.querySelector('.details [aria-invalid="true"]')) {
      setMessage({ text: 'The policy is not saved. Correct the highlighted box first.', isProblem: true });
      return;
    }
    // Closing the review puts the keyboard back where it was.
    focused?.focus();
    setMessage(null);
    setReview({ asNew });
  }, []);

  const save = useCallback(
    (asNew: boolean) =>
      attempt('The policy did not save.', async () => {
        setReview(null);
        if (!file) return;
        const saved = await savePolicy(file.editor.policy.toXml(), file.saveAs, asNew ? null : file.handle);
        if (saved) {
          file.editor.markSaved();
          setFile({ ...file, ...saved, saveAs: saved.name });
          setMessage({
            text: saved.handle ? `Saved ${saved.name}.` : `Downloaded ${saved.name} to your downloads folder.`,
            isProblem: false,
          });
        }
      }),
    [attempt, file],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      const isTyping = (event.target as HTMLElement).matches('input[type="text"], input[type="search"], textarea');
      const actions: Record<string, (() => void) | undefined> = {
        o: () => void open(),
        s: file ? () => startReview(event.shiftKey) : undefined,
        // Text boxes have their own undo.
        z: isTyping ? undefined : () => (event.shiftKey ? editor?.redo() : editor?.undo()),
        y: isTyping ? undefined : () => editor?.redo(),
      };
      const action = actions[key];
      if (action) {
        event.preventDefault();
        action();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, startReview, file, editor]);

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  useEffect(() => {
    document.title = file ? `${unsaved ? '• ' : ''}${file.name} – AppLocker Policy Editor` : 'AppLocker Policy Editor';
  }, [file, unsaved]);

  // Undo and redo swap rules for other copies, so find the selected one again by its ID.
  const current = useMemo(() => {
    const rules = editor?.policy.findCollection(type)?.rules ?? [];
    return rules.find((r) => r === selected) ?? rules.find((r) => selected?.id && r.id === selected.id) ?? null;
  }, [editor, type, selected, version]);

  const risks = useMemo(() => (editor ? findLockoutRisks(editor.policy) : []), [editor, version]);

  // Defaults the person has since edited are theirs now, so removing the defaults leaves those alone.
  const removableDefaults = useMemo(() => {
    const present = new Set(editor ? allRules(editor.policy) : []);
    return file?.startingRules.filter((rule) => present.has(rule)) ?? [];
  }, [editor, file?.startingRules, version]);

  const deleteRule = async (rule: Rule) => {
    const agreed = await confirm({
      title: 'Delete this rule?',
      message: `This deletes “${ruleName(rule)}”. You can undo it.`,
      confirmText: 'Delete rule',
      danger: true,
    });
    if (agreed) {
      editor?.deleteRule(rule);
      setMessage({ text: `Deleted “${ruleName(rule)}”. To restore it, press Undo.`, isProblem: false });
      document.getElementById('search')?.focus();
    }
  };

  return (
    <div
      className="app"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const dropped = event.dataTransfer.files[0];
        if (!dropped) return;
        // With a policy open, anything that isn't another policy is something to make a rule for.
        if (editor && !/\.xml$/i.test(dropped.name)) {
          void droppedFiles(event.dataTransfer).then(setWizardFiles);
        } else {
          void openDropped(dropped);
        }
      }}
    >
      <header>
        <span className="brand">AppLocker Policy Editor</span>
        {file && (
          <span className="file-name">
            {file.name}
            {/* Always takes up its space, so the toolbar never moves while someone is clicking it. */}
            <span className={unsaved ? 'unsaved' : 'unsaved hidden'}>(unsaved changes)</span>
          </span>
        )}
        <div className="toolbar" role="toolbar" aria-label="Policy">
          {file && (
            <>
              <button type="button" onClick={() => void open()}>
                <FolderOpen size={16} aria-hidden />
                Open
              </button>
              <button type="button" onClick={() => startReview(true)}>
                <SaveAll size={16} aria-hidden />
                Save as
              </button>
              <button
                type="button"
                disabled={!editor?.undoDescription}
                title={editor?.undoDescription ? `Undo: ${editor.undoDescription}` : undefined}
                onClick={() => editor?.undo()}
              >
                <Undo2 size={16} aria-hidden />
                Undo
              </button>
              <button
                type="button"
                disabled={!editor?.redoDescription}
                title={editor?.redoDescription ? `Redo: ${editor.redoDescription}` : undefined}
                onClick={() => editor?.redo()}
              >
                <Redo2 size={16} aria-hidden />
                Redo
              </button>
            </>
          )}
          {file && (
            <button
              type="button"
              title="See what this policy does with apps that ran on a PC"
              onClick={() => setExplainingLog(true)}
            >
              <ListChecks size={16} aria-hidden />
              Check event log
            </button>
          )}
          <button type="button" onClick={() => setShowingCommands(true)}>
            <Terminal size={16} aria-hidden />
            Commands
          </button>
          <select aria-label="Theme" value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
            <option value="system">Match system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
          {file && (
            <button type="button" className="primary" onClick={() => startReview(false)}>
              <Save size={16} aria-hidden />
              Save
            </button>
          )}
        </div>
      </header>

      <div role="status" className={message ? `message ${message.isProblem ? 'risk' : ''}` : undefined}>
        {message && (
          <>
            <span>{message.text}</span>
            <button type="button" className="link" onClick={() => setMessage(null)}>
              Dismiss
            </button>
          </>
        )}
      </div>

      {editor && removableDefaults.length > 0 && (
        <section className="message starting" aria-label="Default rules">
          <span>
            Microsoft's default rules are included. They keep Windows and installed apps working. New policies start in
            Audit only, which blocks nothing.
          </span>
          <span className="message-actions">
            <button
              type="button"
              onClick={() => editor.deleteRules(removableDefaults, 'Remove default rules')}
            >
              Remove default rules
            </button>
            <button type="button" className="link" onClick={() => setFile({ ...file!, startingRules: [] })}>
              Keep them
            </button>
          </span>
        </section>
      )}

      {editor ? (
        <div className={current ? 'workspace has-details' : 'workspace'}>
          <nav aria-label="Rule types">
            <h2>Rule types</h2>
            <ul>
              {typesIn(editor.policy).map((option) => {
                const collection = editor.policy.findCollection(option);
                return (
                  <li key={option}>
                    <button
                      type="button"
                      aria-current={option === type && !isShowingLog ? 'page' : undefined}
                      onClick={() => {
                        setType(option);
                        setSelected(null);
                        setShowingLog(false);
                      }}
                    >
                      <span className={`type-icon ${effectOf(collection)}`}>
                        <TypeIcon type={option} size={20} />
                      </span>
                      <span className="type-name">{typeTitle(option)}</span>
                      <span className="type-count">{collection?.rules.length ?? 0}</span>
                      <span className="quiet">{modeName(collection?.mode ?? 'NotConfigured')}</span>
                      {fileTypes(option) && <span className="quiet type-files">{fileTypes(option)}</span>}
                      {risks.some((risk) => risk.type === option) && <span className="attention">Needs attention</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            {log && (
              <button
                type="button"
                className="nav-log"
                aria-current={isShowingLog ? 'page' : undefined}
                onClick={() => {
                  setSelected(null);
                  setShowingLog(true);
                }}
              >
                <span className="type-icon off">
                  <ListChecks size={20} aria-hidden />
                </span>
                <span className="type-name">Event log check</span>
                <span className="quiet">{log.name}</span>
              </button>
            )}
          </nav>
          {log && isShowingLog ? (
            <main key={`log-${log.name}`}>
              <LogPage
                opened={log}
                editor={editor}
                memberships={memberships}
                selected={current}
                onMembershipsChange={setMemberships}
                onSelect={(ruleType, rule) => {
                  setType(ruleType);
                  setSelected(rule);
                }}
                onChooseLog={() => void checkLog()}
              />
            </main>
          ) : (
            <main key={type}>
              <TypePage
                type={type}
                editor={editor}
                risks={risks.filter((risk) => risk.type === type)}
                selected={current}
                onSelect={setSelected}
                onAdd={() => setWizardFiles([])}
              />
            </main>
          )}
          {current ? (
            <RuleDetails
              key={`${type}-${current.id}`}
              rule={current}
              type={type}
              editor={editor}
              confirm={confirm}
              onSelect={setSelected}
              onDelete={() => void deleteRule(current)}
              onClose={() => setSelected(null)}
            />
          ) : (
            <section className="details placeholder" aria-label="Rule details">
              <p className="quiet">Choose a rule to edit it.</p>
            </section>
          )}
        </div>
      ) : (
        <main className="start">
          <div className={isDragging ? 'drop-zone dragging' : 'drop-zone'}>
            <h1>Open an AppLocker policy</h1>
            <p>{isDragging ? 'Let go to open this file' : 'Drop a policy file here, or choose one.'}</p>
            <button type="button" onClick={() => void open()}>
              <FolderOpen size={20} aria-hidden />
              Open a policy file
            </button>
          </div>
          <div className="start-options">
            <section>
              <h2>No policy yet?</h2>
              <p>Start with Microsoft's default rules. They keep Windows and installed apps working.</p>
              <button type="button" onClick={startNew}>
                <FilePlus2 size={16} aria-hidden />
                Start a new policy
              </button>
            </section>
            <section>
              <h2>Get this PC's policy as a file</h2>
              <p>Open PowerShell with Run as administrator, then run:</p>
              <code className="command">Get-AppLockerPolicy -Local -Xml | Out-File "$HOME\Downloads\applocker.xml"</code>
            </section>
            <p className="quiet">Your files stay on this PC. This page sends nothing.</p>
          </div>
        </main>
      )}

      <footer>
        <button type="button" className="link" onClick={() => setShowingAbout(true)}>
          About
        </button>
      </footer>

      {editor && wizardFiles && (
        <AddRuleWizard
          editor={editor}
          type={type}
          startWith={wizardFiles}
          confirm={confirm}
          onCancel={() => setWizardFiles(null)}
          onAdded={(rules, nowAudited) => {
            const [first] = rules;
            const audited = nowAudited.map(typeTitle).join(' and ');
            setWizardFiles(null);
            setType(first?.element.parentElement?.getAttribute('Type') ?? type);
            setSelected(rules.length === 1 ? first! : null);
            setMessage({
              text:
                (rules.length === 1 ? `Added “${ruleName(first!)}”.` : `Added ${rules.length} rules.`) +
                (audited && ` ${audited} ${nowAudited.length === 1 ? 'is' : 'are'} now in Audit only.`),
              isProblem: false,
            });
          }}
        />
      )}

      {editor && review && (
        <ReviewDialog
          editor={editor}
          risks={risks}
          idProblems={findIdProblems(editor.policy)}
          onSave={() => void save(review.asNew)}
          onCancel={() => setReview(null)}
        />
      )}

      {isExplainingLog && (
        <CheckLogDialog
          onChoose={() => {
            setExplainingLog(false);
            void checkLog();
          }}
          onCancel={() => setExplainingLog(false)}
        />
      )}

      {isShowingAbout && <AboutDialog onClose={() => setShowingAbout(false)} />}

      {isShowingCommands && <CommandsDialog onClose={() => setShowingCommands(false)} />}

      {question && (
        <Dialog
          title={question.title}
          confirmText={question.confirmText}
          danger={question.danger}
          onConfirm={() => question.answer(true)}
          onCancel={() => question.answer(false)}
        >
          <p>{question.message}</p>
        </Dialog>
      )}
    </div>
  );
}

/** The five usual types, then any others the file contains. */
function typesIn(policy: PolicyDocument): string[] {
  const known: readonly string[] = KNOWN_TYPES;
  return [...known, ...policy.collections.map((c) => c.type).filter((type) => !known.includes(type))];
}
