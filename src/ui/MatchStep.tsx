import type { AppFile, PublisherDetails } from '../apps/appFile';
import { organisationName } from '../policy/names';
import { availableScopes, canUsePublisher, type Scope } from '../policy/newRule';
import { PathField } from './ChooseStep';

export type MatchBy = 'publisher' | 'hash' | 'path';

interface MatchStepProps {
  apps: AppFile[];
  matchBy: MatchBy;
  onMatchBy: (matchBy: MatchBy) => void;
  scope: Scope;
  onScope: (scope: Scope) => void;
  path: string;
  onPath: (path: string) => void;
}

/** Offers the ways AppLocker can match the chosen files, and says why any of them won't work. */
export function MatchStep({ apps, matchBy, onMatchBy, scope, onScope, path, onPath }: MatchStepProps) {
  const only = apps.length === 1 ? apps[0]! : null;
  const signed = apps.filter((app) => app.publisher);
  const unsigned = apps.length - signed.length;
  const lacking = signed.filter((app) => app.hash && !canUsePublisher(app, scope)).length;
  const onlyStoreApps = apps.every((app) => !app.hash);

  const options: { value: MatchBy; title: string; help: string; reason: string | null }[] = [
    {
      value: 'publisher',
      title: 'Publisher',
      help: 'Matches the signature. Continues to work after updates.',
      reason:
        signed.length > 0 ? null : (only?.noPublisherReason ?? 'These files have no signature that a rule can use.'),
    },
    {
      value: 'hash',
      title: 'File hash',
      help: 'Matches this exact file. Each update needs a new rule.',
      reason: onlyStoreApps ? 'AppLocker matches Store apps only by publisher.' : null,
    },
    {
      value: 'path',
      title: 'Path',
      help: 'Matches the location. Use only folders where people cannot save files.',
      reason: onlyStoreApps
        ? 'AppLocker matches Store apps only by publisher.'
        : only
          ? null
          : 'Choose one file at a time to use its path.',
    },
  ];

  return (
    <>
      <fieldset className="options">
        <legend className="visually-hidden">Match it by</legend>
        {options.map((option) => (
          <label key={option.value} className={option.reason ? 'unavailable' : undefined}>
            <input
              type="radio"
              name="match-by"
              checked={matchBy === option.value}
              disabled={option.reason !== null}
              onChange={() => onMatchBy(option.value)}
            />
            <span>
              <strong>{option.title}</strong>
              <span>{option.reason ?? option.help}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {matchBy === 'publisher' && (
        <>
          {only?.publisher && <Details app={only} details={only.publisher} />}
          <fieldset className="choices">
            <legend>How much it covers</legend>
            {(only?.publisher
              ? availableScopes(only.publisher, only.type === 'Appx')
              : onlyStoreApps
                ? (['publisher', 'product'] as const)
                : (['publisher', 'product', 'file'] as const)
            ).map((option) => (
              <label key={option}>
                <input type="radio" name="scope" checked={scope === option} onChange={() => onScope(option)} />
                {only?.publisher ? describeScope(option, only, only.publisher) : describeForSeveral(option, onlyStoreApps)}
              </label>
            ))}
          </fieldset>
          {!only && unsigned > 0 && (
            <p className="field">
              {unsigned === 1 ? '1 file is not signed, so its rule uses' : `${unsigned} files are not signed, so their rules use`}{' '}
              the file hash.
            </p>
          )}
          {!only && lacking > 0 && (
            <p className="field">
              {lacking === 1 ? '1 signed file does' : `${lacking} signed files do`} not give the{' '}
              {scope === 'product' ? 'product name' : 'product and file name'}, so{' '}
              {lacking === 1 ? 'its rule uses' : 'their rules use'} the file hash.
            </p>
          )}
          {only?.publisher && !canUsePublisher(only, 'product') && (
            <p className="field">
              This file gives no product name. A publisher rule can only cover everything from{' '}
              {organisationName(only.publisher.publisher)}. To cover only this file, use its hash.
            </p>
          )}
          <p className="quiet field">
            The rule needs a signature that Windows trusts. This page cannot check that.
          </p>
        </>
      )}
      {matchBy === 'hash' && only?.hash && (
        <dl className="facts">
          <div>
            <dt>File</dt>
            <dd>
              {only.hash.fileName}, {Number(only.hash.fileLength).toLocaleString()} bytes
            </dd>
          </div>
          <div>
            <dt>Hash</dt>
            <dd>{only.hash.data}</dd>
          </div>
        </dl>
      )}
      {matchBy === 'path' && (
        <>
          <p className="field">A browser cannot see the folder of {only?.name}. Enter its path.</p>
          <PathField path={path} onPath={onPath} />
        </>
      )}
    </>
  );
}

function Details({ app, details }: { app: AppFile; details: PublisherDetails }) {
  const rows: [string, string | null][] = [
    ['Publisher', details.publisher],
    [app.type === 'Appx' ? 'Package name' : 'Product', details.product],
    [app.type === 'Msi' ? 'Product code' : 'File name', details.binary],
    ['Version', details.version],
  ];
  return (
    <dl className="facts">
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

function describeScope(scope: Scope, app: AppFile, details: PublisherDetails): string {
  const file = app.type === 'Appx' ? details.product : app.type === 'Msi' ? 'Only this release of the installer' : details.binary;
  switch (scope) {
    case 'publisher':
      return `Everything from ${organisationName(details.publisher)}`;
    case 'product':
      return app.type === 'Appx' ? `${details.product}, any version` : `Everything in ${details.product}`;
    case 'file':
      return app.type === 'Msi' ? file! : `${file}, any version`;
    case 'version':
      return `${file}, version ${details.version} or later`;
  }
}

function describeForSeveral(scope: Scope, onlyStoreApps: boolean): string {
  switch (scope) {
    case 'publisher':
      return 'Everything from the same publishers';
    case 'product':
      return onlyStoreApps ? 'Only these apps, any version' : 'Everything in the same products';
    default:
      return 'Only these files, any version';
  }
}
