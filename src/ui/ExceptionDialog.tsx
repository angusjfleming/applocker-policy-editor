import { useState } from 'react';
import { type Condition, publisherCondition } from '../policy/conditions';
import { findPathProblem } from '../policy/paths';
import { checkVersions } from './checks';
import { Dialog } from './Dialog';
import type { FieldProblem } from './Field';

interface ExceptionDialogProps {
  /** Store apps can only be matched by publisher. */
  publisherOnly: boolean;
  /** Where the publisher boxes start, so an exception can narrow the rule it belongs to. */
  startFrom: Condition | null;
  onAdd: (condition: Condition) => void;
  onCancel: () => void;
}

export function ExceptionDialog({ publisherOnly, startFrom, onAdd, onCancel }: ExceptionDialogProps) {
  const [kind, setKind] = useState<'path' | 'publisher'>(
    publisherOnly || startFrom?.kind === 'publisher' ? 'publisher' : 'path',
  );
  const [path, setPath] = useState('');
  const [publisher, setPublisher] = useState(
    startFrom?.kind === 'publisher' && startFrom.publisher !== '*' ? startFrom.publisher : '',
  );
  const [product, setProduct] = useState('');
  const [binary, setBinary] = useState('');
  const [low, setLow] = useState('');
  const [high, setHigh] = useState('');
  const [problem, setProblem] = useState<FieldProblem | null>(null);

  const confirm = () => {
    if (kind === 'path') {
      const found = findPathProblem(path);
      setProblem(found);
      if (!found) {
        onAdd({ kind: 'path', path: path.trim() });
      }
      return;
    }

    const any = (text: string) => text.trim() || '*';
    const condition = publisherCondition({
      publisher: any(publisher),
      product: any(product),
      binary: any(binary),
      lowVersion: any(low),
      highVersion: any(high),
    });
    const found = [publisher, product, binary].every((text) => !text.trim())
      ? { message: 'Fill in at least a publisher, product or file name. Otherwise the exception cancels the whole rule.' }
      : checkVersions(condition);
    setProblem(found);
    if (!found) {
      onAdd(condition);
    }
  };

  const box = (label: string, value: string, change: (text: string) => void, hint?: string) => (
    <div className="field">
      <label>
        {label}
        <input
          type="text"
          value={value}
          spellCheck={false}
          placeholder={kind === 'publisher' ? 'Any' : undefined}
          onChange={(event) => {
            change(event.target.value);
            setProblem(null);
          }}
        />
      </label>
      {hint && <p className="quiet">{hint}</p>}
    </div>
  );

  return (
    <Dialog title="Add an exception" confirmText="Add exception" onConfirm={confirm} onCancel={onCancel}>
      <p>The rule will not apply to anything that matches the exception.</p>
      {!publisherOnly && (
        <fieldset className="choices inline">
          <legend>Match by</legend>
          <label>
            <input type="radio" name="kind" checked={kind === 'path'} onChange={() => setKind('path')} />
            Path
          </label>
          <label>
            <input type="radio" name="kind" checked={kind === 'publisher'} onChange={() => setKind('publisher')} />
            Publisher
          </label>
        </fieldset>
      )}
      {kind === 'path' ? (
        box('Folder or file path', path, setPath, 'End a folder with \\* to include everything in it.')
      ) : (
        <>
          {box('Publisher', publisher, setPublisher, 'As shown in the signature, such as O=CONTOSO, L=LONDON, C=GB.')}
          {box('Product', product, setProduct)}
          {!publisherOnly && box('File name', binary, setBinary)}
          <div className="pair">
            {box('Lowest version', low, setLow)}
            {box('Highest version', high, setHigh)}
          </div>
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
