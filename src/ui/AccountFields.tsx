import { useState } from 'react';
import { accountName, COMMON_SIDS, isValidSid } from '../policy/accounts';

/** The state behind AccountFields. `pick` returns the chosen account's ID, or null after showing a problem. */
export function useAccountChoice(current: string) {
  const isCommon = COMMON_SIDS.includes(current);
  const [choice, setChoice] = useState(isCommon ? current : 'other');
  const [sid, setSid] = useState(isCommon ? '' : current);
  const [problem, setProblem] = useState(false);

  const pick = (): string | null => {
    if (choice !== 'other') {
      return choice;
    }
    if (isValidSid(sid)) {
      return sid.trim().toUpperCase();
    }
    setProblem(true);
    return null;
  };
  return { choice, setChoice, sid, setSid, problem, setProblem, pick };
}

interface AccountFieldsProps {
  legend: string;
  hideLegend?: boolean;
  account: ReturnType<typeof useAccountChoice>;
}

export function AccountFields({ legend, hideLegend, account }: AccountFieldsProps) {
  const { choice, setChoice, sid, setSid, problem, setProblem } = account;
  return (
    <>
      <fieldset className="choices">
        <legend className={hideLegend ? 'visually-hidden' : undefined}>{legend}</legend>
        {COMMON_SIDS.map((common) => (
          <label key={common}>
            <input type="radio" name="account" checked={choice === common} onChange={() => setChoice(common)} />
            {accountName(common)}
          </label>
        ))}
        <label>
          <input type="radio" name="account" checked={choice === 'other'} onChange={() => setChoice('other')} />
          Another user or group
        </label>
      </fieldset>
      {choice === 'other' && (
        <div className="field">
          <label htmlFor="account-sid">Security ID (SID)</label>
          <input
            id="account-sid"
            type="text"
            value={sid}
            spellCheck={false}
            aria-invalid={problem}
            aria-describedby="account-help"
            onChange={(event) => {
              setSid(event.target.value);
              setProblem(false);
            }}
          />
          <p className="quiet" id="account-help">
            A browser can't look up accounts. To find an ID, run this in PowerShell, with the account's name in place of
            NAME:
          </p>
          <code className="command">
            ([Security.Principal.NTAccount]'NAME').Translate([Security.Principal.SecurityIdentifier]).Value
          </code>
          {problem && (
            <p className="problem" role="alert">
              That isn't a security ID. It should look like S-1-5-32-545.
            </p>
          )}
        </div>
      )}
    </>
  );
}
