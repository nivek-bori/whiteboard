import type { FileAction, WindowState } from '../../shared/ipc';
import './file-status.css';

interface Props {
  state: WindowState | null;
  blocked: boolean;
  requestError: string | null;
  onAction: (action: FileAction) => void;
}

export function FileStatus({ state, blocked, requestError, onAction }: Props) {
  const diskIssue = state?.diskIssue;
  const conflict = diskIssue?.kind === 'conflict';
  const saveError = requestError ?? state?.saveError;
  if (!diskIssue && !saveError) return null;

  return (
    <aside aria-label="File status" className="file-status"
      data-file-status={diskIssue?.kind ?? 'save-error'}>
      <div role="alert">
        <p className="file-status-title">{state?.filename ?? 'Untitled'}</p>
        {diskIssue && <p>{diskIssue.message}</p>}
        {saveError && <p>Save failed. {saveError}</p>}
      </div>
      <div className="file-status-actions">
        <button disabled={blocked} onClick={() => onAction('copy')}>
          {conflict ? 'Save My Copy…' : 'Save a Copy…'}
        </button>
        {conflict && (
          <button disabled={blocked} onClick={() => onAction('use-disk')}>Use Disk Version</button>
        )}
        {(!conflict || saveError) && (
          <button disabled={blocked} onClick={() => onAction('retry')}>Retry</button>
        )}
      </div>
    </aside>
  );
}
