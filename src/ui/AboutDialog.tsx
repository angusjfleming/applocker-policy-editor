import { Dialog } from 'util-styleguide';

const ISSUES = 'https://github.com/angusjfleming/applocker-policy-editor/issues';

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
          <a href={ISSUES} target="_blank" rel="noreferrer">
            Report a problem or suggest a change on GitHub
          </a>
          . That page is public, so do not post private details from your policy.
        </p>
      </div>
    </Dialog>
  );
}
