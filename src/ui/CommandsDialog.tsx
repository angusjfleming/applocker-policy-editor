import { COMMAND_GROUPS } from './commands';
import { CopyCommand } from './CopyCommand';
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
              <li key={command.title}>
                <CopyCommand title={command.title} text={command.text}>
                  <h4>{command.title}</h4>
                  <p className="quiet">{command.help}</p>
                </CopyCommand>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Dialog>
  );
}
