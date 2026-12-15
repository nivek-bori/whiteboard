import { useEffect, useState } from 'react';
import { formatWorkspaceShortcut, settingsShortcut, type WorkspaceShortcuts } from '../../shared/workspace-shell';
import './WorkspaceShell.css';

const isMac = navigator.platform.startsWith('Mac');

export function useWorkspaceShortcuts() {
  const [shortcuts, setShortcuts] = useState<WorkspaceShortcuts | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    let changed = false;
    const unsubscribe = window.workspaceShell.onShortcuts((value) => {
      changed = true;
      setShortcuts(value);
      setUnavailable(false);
    });
    void window.workspaceShell.getShortcuts().then((value) => {
      if (active && !changed) setShortcuts(value);
    }).catch(() => {
      if (active && !changed) setUnavailable(true);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return { shortcuts, unavailable };
}

export interface WorkspaceHeaderProps {
  filename: string;
  chatOpen: boolean;
  chatDisabled?: boolean;
  navigationOpen: boolean;
  onChat(): void;
  onSwitcher(): void;
  onSettings(): void;
}

export function WorkspaceHeader({ filename, chatOpen, chatDisabled, navigationOpen, onChat, onSwitcher, onSettings }: WorkspaceHeaderProps) {
  const { shortcuts } = useWorkspaceShortcuts();
  const chatLabel = 'Open Chat';
  const switcherLabel = 'Switch Whiteboard';

  return (
    <header className="wb-workspace-header">
      <div className="wb-workspace-drag" aria-hidden="true" />
      {filename && <div className="wb-workspace-filename">{filename}</div>}
      <div className="wb-workspace-actions" role="group" aria-label="Whiteboard actions">
        <button type="button" aria-label={switcherLabel} aria-expanded={navigationOpen}
          aria-keyshortcuts={shortcuts ? formatWorkspaceShortcut(shortcuts.switcher, isMac, true) : undefined}
          title={shortcuts ? `${switcherLabel} (${formatWorkspaceShortcut(shortcuts.switcher, isMac)})` : switcherLabel}
          onClick={onSwitcher}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3.5" y="6.5" width="13.5" height="13.5" rx="2" />
            <path d="M7 3.5h11.5a2 2 0 0 1 2 2V17" />
          </svg>
        </button>
        <button type="button" aria-label={chatLabel} aria-expanded={chatOpen} disabled={chatDisabled || navigationOpen}
          aria-keyshortcuts={shortcuts ? formatWorkspaceShortcut(shortcuts.chat, isMac, true) : undefined}
          title={shortcuts ? `${chatLabel} (${formatWorkspaceShortcut(shortcuts.chat, isMac)})` : chatLabel}
          onClick={onChat}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M7.5 17H6a3.5 3.5 0 0 1-3.5-3.5v-6A3.5 3.5 0 0 1 6 4h12a3.5 3.5 0 0 1 3.5 3.5v6A3.5 3.5 0 0 1 18 17h-6l-4.5 4z" />
          </svg>
        </button>
        <button type="button" aria-label="Settings" aria-haspopup="dialog"
          aria-keyshortcuts={formatWorkspaceShortcut(settingsShortcut, isMac, true)}
          title={`Settings (${formatWorkspaceShortcut(settingsShortcut, isMac)})`} onClick={onSettings}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 3h4l.5 2.6 1.7 1 2.5-.9 2 3.5-2 1.7v2.2l2 1.7-2 3.5-2.5-.9-1.7 1-.5 2.6h-4l-.5-2.6-1.7-1-2.5.9-2-3.5 2-1.7v-2.2l-2-1.7 2-3.5 2.5.9 1.7-1Z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
      </div>
    </header>
  );
}
