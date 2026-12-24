import { Dialog } from 'util-styleguide';

const NEW_ISSUE = 'https://github.com/angusjfleming/applocker-policy-editor/issues/new';

export function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="About this site" onCancel={onClose}>
      <div className="about">
        <p>
          Use this site to view, edit and check Windows AppLocker policies without XML. Your files stay on your PC.
        </p>
        <p>
          This is an independent project. It is not affiliated with Microsoft, and Microsoft does not endorse or support
          it.
        </p>
        <p>
          {/* A new tab, so that nobody loses unsaved changes. */}
          <a href={NEW_ISSUE} target="_blank" rel="noreferrer">
            Create an issue on GitHub
          </a>
          <br />
          Use an issue to report a problem or suggest a change. Issues are public, so do not include private details from
          your policy.
        </p>
      </div>
    </Dialog>
  );
}
