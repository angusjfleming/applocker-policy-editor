import { EXPORT_EVENTS } from './commands';
import { CopyCommand } from './CopyCommand';
import { Dialog } from './Dialog';

/** Says what checking an event log does, and how to get one, before asking for the file. */
export function CheckLogDialog({ onChoose, onCancel }: { onChoose: () => void; onCancel: () => void }) {
  return (
    <Dialog title="Check event log" wide confirmText="Choose a log file" onConfirm={onChoose} onCancel={onCancel}>
      <p>Windows records the apps that ran on a PC. See which of them this policy allows and blocks.</p>
      <ol className="log-steps">
        <li>
          <CopyCommand title={EXPORT_EVENTS.title} text={EXPORT_EVENTS.text}>
            <p>On that PC, run this in PowerShell as an administrator. It saves applocker-events.xml in Downloads.</p>
          </CopyCommand>
        </li>
        <li>Choose that file here. An .evtx file from Event Viewer also works.</li>
      </ol>
      <p className="quiet">
        Windows records apps only while a policy with rules is active. Audit only is sufficient. The file stays on this PC.
      </p>
    </Dialog>
  );
}
