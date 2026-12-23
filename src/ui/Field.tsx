import { useEffect, useId, useState } from 'react';

export interface FieldProblem {
  message: string;
  suggestion?: string | null;
}

interface FieldProps {
  label: string;
  value: string;
  hint?: string;
  multiline?: boolean;
  /** Shown as empty, and used when the box is left empty. */
  anyValue?: string;
  check?: (value: string) => FieldProblem | null;
  onCommit: (value: string) => void | Promise<void>;
}

/** A text box that saves its value when you press Enter or leave it, unless the value has a problem. */
export function Field({ label, value, hint, multiline, anyValue, check, onCommit }: FieldProps) {
  const id = useId();
  const shown = value === anyValue ? '' : value;
  const [draft, setDraft] = useState(shown);
  const [problem, setProblem] = useState<FieldProblem | null>(null);

  useEffect(() => {
    setDraft(shown);
    setProblem(null);
  }, [shown]);

  const commit = async (text: string) => {
    const next = text.trim() || (anyValue ?? '');
    if (next === value) {
      setDraft(shown);
      setProblem(null);
      return;
    }
    const found = check?.(next) ?? null;
    setProblem(found);
    if (!found) {
      await onCommit(next);
    }
  };

  const describedBy = [hint && `${id}-hint`, problem && `${id}-problem`].filter(Boolean).join(' ') || undefined;
  const shared = {
    id,
    value: draft,
    spellCheck: false,
    placeholder: anyValue && 'Any',
    'aria-invalid': problem !== null,
    'aria-describedby': describedBy,
    onBlur: () => void commit(draft),
  };

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea {...shared} rows={2} onChange={(event) => setDraft(event.target.value)} />
      ) : (
        <input
          {...shared}
          type="text"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              // Saving can open a question. Without this, the same key press would also answer it.
              event.preventDefault();
              void commit(draft);
            } else if (event.key === 'Escape') {
              setDraft(shown);
              setProblem(null);
            }
          }}
        />
      )}
      {hint && (
        <p className="quiet" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {problem && (
        <p className="problem" id={`${id}-problem`} role="alert">
          {problem.message}{' '}
          {problem.suggestion && (
            <button
              type="button"
              className="link"
              onClick={() => {
                setDraft(problem.suggestion!);
                void commit(problem.suggestion!);
              }}
            >
              Use {problem.suggestion}
            </button>
          )}
        </p>
      )}
    </div>
  );
}
