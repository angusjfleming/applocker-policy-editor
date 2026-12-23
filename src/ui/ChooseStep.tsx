import { FileUp, FolderSearch } from 'lucide-react';
import { type ChangeEvent, useRef, useState } from 'react';
import { droppedFiles, type FoundFile, listFiles } from '../apps/collect';
import { LIST_APPS_COMMAND } from '../apps/storeApps';
import { organisationName, typeTitle } from '../policy/names';
import { canHaveRule, type Choice } from './AddRuleWizard';
import { CopyCommand } from './CopyCommand';

export type Source = 'files' | 'path' | 'store';

const SOURCES: { source: Source; label: string }[] = [
  { source: 'files', label: 'Files' },
  { source: 'path', label: 'Folder or file path' },
  { source: 'store', label: 'Installed Store apps' },
];

interface ChooseStepProps {
  source: Source;
  onSource: (source: Source) => void;
  files: Choice[];
  onFiles: (files: FoundFile[]) => void;
  onFilesChange: (files: Choice[]) => void;
  storeApps: Choice[];
  onStoreAppsChange: (apps: Choice[]) => void;
  onPaste: (text: string) => void;
  path: string;
  onPath: (path: string) => void;
  pathType: string;
  onPathType: (type: string) => void;
}

export function ChooseStep(props: ChooseStepProps) {
  const { source, onSource } = props;
  return (
    <>
      <fieldset className="segmented">
        <legend className="visually-hidden">Make a rule from</legend>
        {SOURCES.map((option) => (
          <label key={option.source}>
            <input
              type="radio"
              name="source"
              checked={source === option.source}
              onChange={() => onSource(option.source)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </fieldset>
      {source === 'files' && <FilePicker {...props} />}
      {source === 'path' && <PathFields {...props} />}
      {source === 'store' && <StoreApps {...props} />}
    </>
  );
}

function FilePicker({ files, onFiles, onFilesChange }: ChooseStepProps) {
  const [isDragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    onFiles(listFiles(event.target.files ?? []));
    // Lets the same file be chosen again.
    event.target.value = '';
  };
  const read = files.filter((file) => file.result !== null).length;

  return (
    <>
      <div
        className={isDragging ? 'file-drop dragging' : 'file-drop'}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setDragging(false);
          void droppedFiles(event.dataTransfer).then((found) => onFiles(listFiles(found)));
        }}
      >
        <p>Drop programs, installers, scripts, DLLs or app packages here. They stay on this PC.</p>
        <button type="button" onClick={() => fileInput.current!.click()}>
          <FileUp size={16} aria-hidden />
          Choose files
        </button>
        <button type="button" onClick={() => folderInput.current!.click()}>
          <FolderSearch size={16} aria-hidden />
          Scan a folder
        </button>
        <input ref={fileInput} type="file" multiple hidden aria-label="Files" onChange={choose} />
        <input ref={folderInput} type="file" webkitdirectory="" hidden aria-label="Folder" onChange={choose} />
      </div>
      {files.length > 0 && (
        <>
          <p className="quiet count" role="status">
            {read < files.length
              ? `Reading ${read.toLocaleString()} of ${files.length.toLocaleString()} files`
              : `${files.filter((file) => file.isChosen).length.toLocaleString()} of ${files.length.toLocaleString()} files chosen`}
          </p>
          <ChoiceTable label="File" choices={files} onChange={onFilesChange} />
        </>
      )}
    </>
  );
}

function PathFields({ path, onPath, pathType, onPathType }: ChooseStepProps) {
  return (
    <>
      <PathField path={path} onPath={onPath} />
      <div className="field">
        <label htmlFor="path-type">What it's for</label>
        <select id="path-type" value={pathType} onChange={(event) => onPathType(event.target.value)}>
          {['Exe', 'Msi', 'Script', 'Dll'].map((type) => (
            <option key={type} value={type}>
              {typeTitle(type)}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}

export function PathField({ path, onPath }: Pick<ChooseStepProps, 'path' | 'onPath'>) {
  return (
    <div className="field">
      <label htmlFor="new-path">Folder or file path</label>
      <input
        id="new-path"
        type="text"
        value={path}
        spellCheck={false}
        aria-describedby="new-path-help"
        onChange={(event) => onPath(event.target.value)}
      />
      <p className="quiet" id="new-path-help">
        For example %PROGRAMFILES%\Contoso\* for everything in a folder. %PROGRAMFILES% covers both Program Files folders.
      </p>
    </div>
  );
}

function StoreApps({ storeApps, onStoreAppsChange, onPaste }: ChooseStepProps) {
  const [search, setSearch] = useState('');
  const words = search.trim().toLowerCase();
  const matches = new Set(
    storeApps
      .filter(({ label, result }) => {
        const publisher = canHaveRule(result) ? (result.app.publisher?.publisher ?? '') : '';
        return `${label} ${publisher}`.toLowerCase().includes(words);
      })
      .map((app) => app.id),
  );
  return (
    <>
      <div className="field">
        <CopyCommand title="List installed Store apps" text={LIST_APPS_COMMAND}>
          <p>1. Open PowerShell on a PC that has the app, and run this. It copies a list of your Store apps.</p>
        </CopyCommand>
      </div>
      <div className="field">
        <label htmlFor="store-paste" className="instruction">
          2. Paste the list here
        </label>
        <textarea
          id="store-paste"
          rows={2}
          // Lists run to thousands of lines, so read the paste without showing it.
          value=""
          onChange={(event) => onPaste(event.target.value)}
        />
      </div>
      {storeApps.length > 0 && (
        <>
          <div className="field">
            <label htmlFor="store-search">3. Choose the apps</label>
            <input
              id="store-search"
              type="search"
              placeholder="Search by name or publisher"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <p className="quiet count" role="status">
            {storeApps.filter((app) => app.isChosen).length} of {storeApps.length} apps chosen
          </p>
          <ChoiceTable label="App" choices={storeApps} visible={matches} onChange={onStoreAppsChange} />
        </>
      )}
    </>
  );
}

/** Drawing thousands of rows would make the page slow. */
const MOST_ROWS = 1000;

interface ChoiceTableProps {
  label: string;
  choices: Choice[];
  /** The choices to show, when a search is hiding some. */
  visible?: Set<number>;
  onChange: (choices: Choice[]) => void;
}

function ChoiceTable({ label, choices, visible, onChange }: ChoiceTableProps) {
  const shown = choices.filter((choice) => !visible || visible.has(choice.id));
  const selectable = shown.filter((choice) => canHaveRule(choice.result));
  const allChosen = selectable.length > 0 && selectable.every((choice) => choice.isChosen);
  const choose = (ids: Set<number>, isChosen: boolean) =>
    onChange(choices.map((choice) => (ids.has(choice.id) ? { ...choice, isChosen } : choice)));

  return (
    <div className="choice-table" tabIndex={0} role="region" aria-label={`${label}s found`}>
      <table>
        <thead>
          <tr>
            <th scope="col">
              <input
                type="checkbox"
                aria-label="Choose all"
                checked={allChosen}
                disabled={selectable.length === 0}
                onChange={() => choose(new Set(selectable.map((choice) => choice.id)), !allChosen)}
              />
            </th>
            <th scope="col">{label}</th>
            <th scope="col">Type</th>
            <th scope="col">Signed by</th>
          </tr>
        </thead>
        <tbody>
          {shown.slice(0, MOST_ROWS).map((choice) => (
            <ChoiceRow key={choice.id} choice={choice} onChange={(on) => choose(new Set([choice.id]), on)} />
          ))}
        </tbody>
      </table>
      {shown.length > MOST_ROWS && (
        <p className="quiet">
          Only the first {MOST_ROWS.toLocaleString()} are listed. The other{' '}
          {(shown.length - MOST_ROWS).toLocaleString()} are included too.
        </p>
      )}
    </div>
  );
}

function ChoiceRow({ choice, onChange }: { choice: Choice; onChange: (isChosen: boolean) => void }) {
  const { id, label, result, isChosen } = choice;
  const app = result && 'app' in result ? result.app : null;
  return (
    <tr>
      <td>
        <input
          type="checkbox"
          id={`choice-${id}`}
          checked={isChosen}
          disabled={!canHaveRule(result)}
          onChange={(event) => onChange(event.target.checked)}
        />
      </td>
      <td>
        <label htmlFor={`choice-${id}`}>{label}</label>
        {result && 'problem' in result && <span className="problem">{result.problem}</span>}
        {app && !canHaveRule(result) && <span className="problem">{app.noPublisherReason}</span>}
      </td>
      <td>{app ? typeTitle(app.type) : ''}</td>
      <td>{result === null ? 'Reading' : app && (app.publisher ? organisationName(app.publisher.publisher) : 'Not signed')}</td>
    </tr>
  );
}
