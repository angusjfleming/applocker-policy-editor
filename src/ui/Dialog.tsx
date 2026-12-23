import { type FormEvent, type ReactNode, useEffect, useId, useRef } from 'react';

interface DialogProps {
  title: string;
  /** Leave out, with onConfirm, for a dialog that only gives information. */
  confirmText?: string;
  danger?: boolean;
  wide?: boolean;
  children: ReactNode;
  onConfirm?: () => void;
  /** Adds a Back button, for dialogs with several steps. */
  onBack?: () => void;
  onCancel: () => void;
}

/** A modal dialog. The browser keeps the keyboard inside it and closes it on Escape. */
export function Dialog({ title, confirmText, danger, wide, children, onConfirm, onBack, onCancel }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current!;
    const returnTo = document.activeElement;
    dialog.showModal();
    // Start on the safe answer, so a stray Enter never confirms something risky.
    if (danger) {
      cancelRef.current!.focus();
    }
    return () => {
      dialog.close();
      if (returnTo instanceof HTMLElement && returnTo.isConnected) {
        returnTo.focus();
      }
    };
  }, [danger]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onConfirm?.();
  };

  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : undefined}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <form onSubmit={submit}>
        <h2 id={titleId}>{title}</h2>
        <div className="dialog-body">{children}</div>
        <div className="dialog-actions">
          {confirmText && (
            <button type="submit" className={danger ? 'danger' : 'primary'}>
              {confirmText}
            </button>
          )}
          {onBack && (
            <button type="button" onClick={onBack}>
              Back
            </button>
          )}
          <button ref={cancelRef} type="button" onClick={onCancel}>
            {confirmText ? 'Cancel' : 'Close'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
