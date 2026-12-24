import { Dialog } from 'util-styleguide';
import { AccountFields, useAccountChoice } from './AccountFields';

interface AccountDialogProps {
  current: string;
  onPick: (sid: string) => void;
  onCancel: () => void;
}

export function AccountDialog({ current, onPick, onCancel }: AccountDialogProps) {
  const account = useAccountChoice(current);
  const confirm = () => {
    const sid = account.pick();
    if (sid) onPick(sid);
  };
  return (
    <Dialog title="Who does this rule apply to?" confirmText="Choose" onConfirm={confirm} onCancel={onCancel}>
      <AccountFields legend="Account" hideLegend account={account} />
    </Dialog>
  );
}
