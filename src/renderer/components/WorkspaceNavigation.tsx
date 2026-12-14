import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { formatWorkspaceShortcut } from '../../shared/workspace-shell';
import { useWorkspaceShortcuts } from './WorkspaceShell';

export type NavigationView = 'switcher' | 'history';

interface WorkspaceNavigationProps {
  view: NavigationView;
  inactive: boolean;
  onSelect(view: NavigationView): void;
  onDismiss(): void;
  children: ReactNode;
}

const isMac = navigator.platform.startsWith('Mac');

export function WorkspaceNavigation({ view, inactive, onSelect, onDismiss, children }: WorkspaceNavigationProps) {
  const { shortcuts } = useWorkspaceShortcuts();
  const contentId = useId();

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
      return;
    }
    if (event.target instanceof HTMLInputElement || event.metaKey ||
        (event.ctrlKey && !event.getModifierState('AltGraph'))) return;
    // Keep Space available for native button activation and let Chromium handle text entry and IME.
    if (event.key === ' ' && event.target instanceof HTMLButtonElement && !event.altKey) return;
    if ([...event.key].length === 1 || event.key === 'Dead' || event.key === 'Process') {
      event.currentTarget.querySelector<HTMLInputElement>('input[type="search"]')?.focus({ preventScroll: true });
    }
  }

  return (
    <aside id="workspace-navigation" className="workspace-navigation" aria-label="Board navigation"
      inert={inactive} data-workspace-controls onKeyDown={handleKeyDown}>
      <div className="workspace-navigation-actions" role="group" aria-label="Navigation views">
        {(['switcher', 'history'] as const).map(mode => {
          const label = mode === 'switcher' ? 'Whiteboards' : 'Version History';
          return <button key={mode} type="button" aria-label={label} aria-pressed={mode === view}
            aria-controls={contentId} aria-keyshortcuts={shortcuts ? formatWorkspaceShortcut(shortcuts[mode], isMac, true) : undefined}
            title={shortcuts ? `${label} (${formatWorkspaceShortcut(shortcuts[mode], isMac)})` : label}
            onClick={() => { if (mode !== view) onSelect(mode); }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {mode === 'switcher' ? <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                : <path d="M3 12a9 9 0 1 1 2.5 6.2M3 12V6m0 6h6m3-5v5l3 2" />}
            </svg>
          </button>;
        })}
        <button type="button" className="workspace-navigation-close" aria-label="Close navigation"
          title="Close navigation (Esc)" onClick={onDismiss}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </div>
      <div id={contentId} className="workspace-navigation-content">{children}</div>
    </aside>
  );
}
