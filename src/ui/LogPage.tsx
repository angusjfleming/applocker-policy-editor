import { Ban, Check, CircleQuestionMark, FolderOpen, type LucideIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { accountName } from '../policy/accounts';
import type { PolicyEditor } from '../policy/editor';
import { LOG_NAMES, type LoggedApp, type Recorded } from '../policy/events';
import { typePlural } from '../policy/names';
import type { Rule } from '../policy/policy';
import { accountsToAsk, type Memberships, membershipKey, type Outcome, replay } from '../policy/replay';
import type { OpenedLog } from './policyFiles';

interface LogPageProps {
  opened: OpenedLog;
  editor: PolicyEditor;
  memberships: Memberships;
  selected: Rule | null;
  onMembershipsChange: (memberships: Memberships) => void;
  onSelect: (type: string, rule: Rule) => void;
  onChooseLog: () => void;
}

const PAGE = 200;

const OUTCOMES: { outcome: Outcome; label: string; icon: LucideIcon }[] = [
  { outcome: 'blocked', label: 'Blocked', icon: Ban },
  { outcome: 'unsure', label: "Can't tell", icon: CircleQuestionMark },
  { outcome: 'allowed', label: 'Allowed', icon: Check },
];

const RECORDED: Record<Recorded, string> = {
  allowed: 'Allowed',
  audited: 'Allowed, but flagged by Audit only',
  blocked: 'Blocked',
};

/**
 * PowerShell still runs a script that AppLocker blocks, in Constrained Language Mode, although Windows records it as blocked:
 * https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/script-rules-in-applocker
 */
const isPowerShellScript = (app: LoggedApp) =>
  app.type === 'Script' && /\.ps1$/i.test(app.fullPath ?? app.path ?? '');
const PARTLY_BLOCKED = 'Partly blocked';

/** What the open policy would do with each app in an event log. */
export function LogPage(props: LogPageProps) {
  const { opened, editor, memberships, selected, onMembershipsChange, onSelect, onChooseLog } = props;
  const { log } = opened;
  const [filter, setFilter] = useState<Outcome | null>(null);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const version = editor.version;

  const results = useMemo(() => {
    const order = OUTCOMES.map((o) => o.outcome);
    return [...replay(editor.policy, log.apps, memberships)]
      .map(([app, verdict]) => ({ app, verdict }))
      .sort(
        (a, b) =>
          order.indexOf(a.verdict.outcome) - order.indexOf(b.verdict.outcome) || b.app.count - a.app.count,
      );
  }, [editor, version, log, memberships]);

  const notEnforced = useMemo(() => {
    const types = [...new Set(log.apps.map((app) => app.type))];
    return types.filter((type) => editor.policy.findCollection(type)?.mode === 'AuditOnly').map(typePlural);
  }, [editor, version, log]);

  const wanted = search.trim().toLowerCase();
  const matches = results.filter(
    ({ app, verdict }) =>
      (!filter || verdict.outcome === filter) &&
      (!wanted || `${app.path} ${app.fullPath} ${app.packageName} ${app.user}`.toLowerCase().includes(wanted)),
  );
  const countOf = (outcome: Outcome) => results.filter(({ verdict }) => verdict.outcome === outcome).length;
  const hasDlls = log.apps.some((app) => app.type === 'Dll');
  const missingLogs = LOG_NAMES.filter((name) => !log.logs.has(name));

  return (
    <div className="page">
      <div className="log-heading">
        <h1>Event log check</h1>
        <button type="button" onClick={onChooseLog}>
          <FolderOpen size={16} aria-hidden />
          Choose another log
        </button>
      </div>
      <p className="log-about">
        {opened.name}: {plural(log.apps.length, 'app')} from {formatTime(log.first)} to {formatTime(log.last)}. The
        results show what this policy does after you enforce it. They do not include apps that did not run in that time.
      </p>
      <p className="log-about">
        A full log loses its oldest events
        {hasDlls && ', and DLL events can fill it in seconds'}. Check that each log goes back far enough:{' '}
        {[...log.logs].map(([name, start]) => `${name} starts ${formatTime(start)}`).join('; ')}.
      </p>
      {log.unreadableCount > 0 && (
        <p className="panel">
          This page cannot read {plural(log.unreadableCount, 'part')} of this log because the file is damaged. Some apps
          can be missing.
        </p>
      )}
      {log.hasLostCharacters && (
        <p className="panel">
          The export of this log lost some characters, such as ®. Apps that need them show “Can't tell”. To prevent this,
          open the .evtx file.
        </p>
      )}
      {notEnforced.length > 0 && (
        <p className="panel">
          The mode for {listOf(notEnforced)} is Audit only. Windows does not block them until you choose Enabled.
        </p>
      )}

      <Groups editor={editor} apps={log.apps} memberships={memberships} onChange={onMembershipsChange} />

      <div className="filters">
        <input
          type="search"
          id="search"
          aria-label="Search apps"
          placeholder="Search by path, package or account"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setLimit(PAGE);
          }}
        />
        <div className="segmented" role="group" aria-label="Show apps that are">
          {[{ outcome: null, label: 'All' }, ...OUTCOMES].map(({ outcome, label }) => (
            <button
              key={label}
              type="button"
              aria-pressed={filter === outcome}
              onClick={() => {
                setFilter(outcome);
                setLimit(PAGE);
              }}
            >
              {label} {(outcome ? countOf(outcome) : results.length).toLocaleString()}
            </button>
          ))}
        </div>
      </div>
      <p className="quiet count" role="status">
        {matches.length === results.length
          ? plural(results.length, 'app')
          : `${matches.length.toLocaleString()} of ${plural(results.length, 'app')}`}
      </p>

      {matches.length > 0 ? (
        <table className="log-results">
          <thead>
            <tr>
              <th scope="col">App</th>
              <th scope="col">When recorded</th>
              <th scope="col">With this policy</th>
            </tr>
          </thead>
          <tbody>
            {matches.slice(0, limit).map(({ app, verdict }) => {
              const { label, icon: Icon } = OUTCOMES.find((o) => o.outcome === verdict.outcome)!;
              const { rule } = verdict;
              const isPowerShell = isPowerShellScript(app);
              const isLimited = isPowerShell && verdict.outcome === 'blocked';
              return (
                <tr key={app.key} className={rule && rule === selected ? 'selected' : undefined}>
                  <td>
                    <strong>{nameOf(app)}</strong>
                    {app.packageName === null && <span className="quiet">{app.fullPath ?? app.path}</span>}
                    <span className="quiet">
                      {accountName(app.user)}, {plural(app.count, 'time')}
                    </span>
                  </td>
                  <td>{[...app.recorded]
                      .map((r) => (r === 'blocked' && isPowerShell ? PARTLY_BLOCKED : RECORDED[r]))
                      .join('; ')}</td>
                  <td>
                    <span className={`action ${verdict.outcome === 'blocked' ? 'deny' : ''}`}>
                      <Icon size={16} aria-hidden />
                      {isLimited ? PARTLY_BLOCKED : label}
                    </span>
                    <span className="quiet">
                      {verdict.reason}
                      {isLimited && ' PowerShell still runs it, but only in Constrained Language Mode.'}
                    </span>
                    {rule && (
                      <button
                        type="button"
                        className="link"
                        aria-label={`Show rule for ${nameOf(app)}`}
                        onClick={() => onSelect(app.type, rule)}
                      >
                        Show rule
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="empty">No apps match.</p>
      )}
      {matches.length > limit && (
        <button type="button" className="more" onClick={() => setLimit(limit + PAGE)}>
          Show more
        </button>
      )}

      <p className="quiet log-coverage">
        Based on {plural(log.checkedCount, 'event')}.
        {log.skippedCount > 0 &&
          ` ${plural(log.skippedCount, 'other AppLocker event')} skipped (no rule decision).`}
        {missingLogs.length > 0 && ` Nothing to check from these logs: ${listOf(missingLogs)}.`}
      </p>
    </div>
  );
}

interface GroupsProps {
  editor: PolicyEditor;
  apps: LoggedApp[];
  memberships: Memberships;
  onChange: (memberships: Memberships) => void;
}

/** Event logs name the user but not their groups, so the person can fill those in. */
function Groups({ editor, apps, memberships, onChange }: GroupsProps) {
  const version = editor.version;
  const accounts = useMemo(() => accountsToAsk(editor.policy, apps), [editor, version, apps]);
  const users = useMemo(() => [...new Set(apps.map((app) => app.user.toUpperCase()))].sort(), [apps]);
  if (accounts.every((account) => users.every((user) => user === account))) {
    return null;
  }

  const set = (user: string, account: string, value: string) => {
    const updated = new Map(memberships);
    if (value === '') updated.delete(membershipKey(user, account));
    else updated.set(membershipKey(user, account), value === 'yes');
    onChange(updated);
  };

  return (
    <section className="panel groups" aria-label="Groups">
      <h2>Which groups are these users in?</h2>
      <p>The log does not show this. Your answers can replace “Can't tell” results.</p>
      <ul>
        {users.flatMap((user) =>
          accounts
            .filter((account) => account !== user)
            .map((account) => {
              const answer = memberships.get(membershipKey(user, account));
              return (
                <li key={membershipKey(user, account)}>
                  <label>
                    <span>
                      {accountName(user)} is in {accountName(account)}
                    </span>
                    <select
                      value={answer === undefined ? '' : answer ? 'yes' : 'no'}
                      onChange={(event) => set(user, account, event.target.value)}
                    >
                      <option value="">Not sure</option>
                      <option value="yes">Yes</option>
                      <option value="no">No</option>
                    </select>
                  </label>
                </li>
              );
            }),
        )}
      </ul>
    </section>
  );
}

function nameOf(app: LoggedApp): string {
  const path = app.fullPath ?? app.path;
  return path?.split('\\').at(-1) || app.packageName || '(No name recorded)';
}

function formatTime(time: Date | null): string {
  return time?.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) ?? 'an unknown time';
}

function plural(count: number, noun: string): string {
  return `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;
}

function listOf(items: string[]): string {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
