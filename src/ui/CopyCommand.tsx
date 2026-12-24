import { Check, Copy } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';

interface CopyCommandProps {
  /** Names the command for screen readers, so that several Copy buttons can be told apart. */
  title: string;
  text: string;
  children: ReactNode;
}

/** A command to run in PowerShell, with a button that copies it. */
export function CopyCommand({ title, text, children }: CopyCommandProps) {
  const codeRef = useRef<HTMLElement>(null);
  const [result, setResult] = useState<'copied' | 'selected' | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      // The browser refused, so leave the text ready for the person to copy.
      getSelection()?.selectAllChildren(codeRef.current!);
      setResult('selected');
    }
  };

  return (
    <>
      <div className="command-title">
        <div>{children}</div>
        <button type="button" aria-label={`Copy: ${title}`} onClick={() => void copy()}>
          {result === 'copied' ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          Copy
        </button>
      </div>
      <code ref={codeRef} className="command">
        {text}
      </code>
      <p role="status" className="quiet">
        {result === 'copied' && 'Copied'}
        {result === 'selected' && 'The browser did not copy it. The command is selected, so press Ctrl+C.'}
      </p>
    </>
  );
}
