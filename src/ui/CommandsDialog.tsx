import { Check, Copy } from 'lucide-react';
import { useRef, useState } from 'react';
import { type Command, COMMAND_GROUPS } from './commands';
import { Dialog } from './Dialog';

export function CommandsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Diagnostic commands" wide onCancel={onClose}>
      <p>
        Run these in Windows PowerShell as an administrator, on the PC you're checking. They don't change any settings.
        Saved files go to the Downloads folder of the account that runs PowerShell.
      </p>
      {COMMAND_GROUPS.map((group) => (
        <section key={group.title} className="command-group">
          <h3>{group.title}</h3>
          <ul>
            {group.commands.map((command) => (
              <CommandItem key={command.title} command={command} />
            ))}
          </ul>
        </section>
      ))}
    </Dialog>
  );
}

function CommandItem({ command }: { command: Command }) {
  const codeRef = useRef<HTMLElement>(null);
  const [result, setResult] = useState<'copied' | 'selected' | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command.text);
      setResult('copied');
    } catch {
      // The browser refused, so leave the text ready for the person to copy.
      getSelection()?.selectAllChildren(codeRef.current!);
      setResult('selected');
    }
  };

  return (
    <li>
      <div className="command-title">
        <div>
          <h4>{command.title}</h4>
          <p className="quiet">{command.help}</p>
        </div>
        <button type="button" aria-label={`Copy: ${command.title}`} onClick={() => void copy()}>
          {result === 'copied' ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          Copy
        </button>
      </div>
      <code ref={codeRef} className="command">
        {command.text}
      </code>
      <p role="status" className="quiet">
        {result === 'copied' && 'Copied'}
        {result === 'selected' && "The browser couldn't copy it. It's selected, so press Ctrl+C."}
      </p>
    </li>
  );
}
