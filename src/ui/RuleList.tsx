import { Ban, Check, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { accountName } from '../policy/accounts';
import { filterRules } from '../policy/filter';
import { describeCondition, kindName, ruleName } from '../policy/names';
import type { Action, Rule } from '../policy/policy';
import { KindIcon } from './icons';

interface RuleListProps {
  rules: Rule[];
  selected: Rule | null;
  onSelect: (rule: Rule) => void;
  onAdd: () => void;
}

/** Drawing thousands of rows on every change would make editing slow. */
const PAGE = 200;

const FILTERS: { label: string; action: Action | null }[] = [
  { label: 'All', action: null },
  { label: 'Allow', action: 'Allow' },
  { label: 'Deny', action: 'Deny' },
];

export function RuleList({ rules, selected, onSelect, onAdd }: RuleListProps) {
  const [search, setSearch] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const matches = useMemo(() => filterRules(rules, search, action), [rules, search, action]);
  const shown = matches.slice(0, limit);

  return (
    <>
      <div className="filters">
        <input
          type="search"
          id="search"
          aria-label="Search rules"
          placeholder="Search by name, publisher, path or account"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setLimit(PAGE);
          }}
        />
        <div className="segmented" role="group" aria-label="Show rules that">
          {FILTERS.map((filter) => (
            <button
              key={filter.label}
              type="button"
              aria-pressed={action === filter.action}
              onClick={() => {
                setAction(filter.action);
                setLimit(PAGE);
              }}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <button type="button" className="primary" onClick={onAdd}>
          <Plus size={16} aria-hidden />
          Add rule
        </button>
      </div>
      <p className="quiet count" role="status">
        {matches.length === rules.length
          ? `${rules.length.toLocaleString()} ${rules.length === 1 ? 'rule' : 'rules'}`
          : `${matches.length.toLocaleString()} of ${rules.length.toLocaleString()} rules`}
      </p>

      {shown.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Rule</th>
              <th scope="col">Action</th>
              <th scope="col">Matches by</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((rule, index) => (
              <tr
                key={`${rule.id}-${index}`}
                className={rule === selected ? 'selected' : undefined}
                onClick={() => onSelect(rule)}
              >
                <td>
                  <button type="button" className="rule-name" aria-current={rule === selected}>
                    {ruleName(rule)}
                  </button>
                  <span className="quiet">
                    {accountName(rule.sid)} · {describeCondition(rule.condition)}
                  </span>
                </td>
                <td>
                  <span className={`action ${rule.action === 'Deny' ? 'deny' : 'allow'}`}>
                    {rule.action === 'Deny' ? <Ban size={16} aria-hidden /> : <Check size={16} aria-hidden />}
                    {rule.action}
                  </span>
                </td>
                <td>
                  <span className="kind">
                    <KindIcon rule={rule} />
                    {kindName(rule)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {matches.length === 0 && (
        <p className="empty">{rules.length === 0 ? 'There are no rules here yet.' : 'No rules match your search.'}</p>
      )}
      {matches.length > shown.length && (
        <button type="button" className="more" onClick={() => setLimit(limit + PAGE)}>
          Show {Math.min(PAGE, matches.length - shown.length)} more
        </button>
      )}
    </>
  );
}
