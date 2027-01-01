import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatWorkspaceShortcut, settingsShortcut, type WorkspaceShortcuts } from '../../shared/workspace-shell';
import './WorkspaceShell.css';

const titleGraphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function titleMinimumText(title: string) {
  let length = 0;
  for (const { index } of titleGraphemes.segment(title)) {
    if (length === 25) return `${title.slice(0, index)}…`;
    length++;
  }
  return title;
}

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
  titleKey?: string;
  renameDisabled?: boolean;
  onRename?: RenameTitle;
  navigationOpen: boolean;
  onSwitcher(): void;
  onSettings(): void;
}

export type RenameTitle = (name: string) => Promise<boolean>;

export function BoardTitle({ title, disabled, onRename }: {
  title: string; disabled?: boolean; onRename?: RenameTitle;
}) {
  const [name, setName] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const titleText = useRef<HTMLElement | null>(null);
  const editing = name !== null && !!onRename;
  const setTitleText = useCallback((element: HTMLElement | null) => {
    titleText.current = element;
    if (!element) return;

    const measure = document.createElement('span');
    measure.className = 'wb-board-title-measure';
    measure.textContent = titleMinimumText(title);
    element.append(measure);
    const width = Math.ceil(measure.getBoundingClientRect().width);
    measure.remove();
    element.style.setProperty('--wb-title-minimum', `${width}px`);
  }, [title]);

  useLayoutEffect(() => {
    if (!editing) return;
    window.boards.setTitleEditing(true);
    input.current?.focus({ preventScroll: true });
    input.current?.select();
    return () => window.boards.setTitleEditing(false);
  }, [editing]);

  function finish() {
    const restoreFocus = document.activeElement === input.current;
    setName(null);
    if (restoreFocus) requestAnimationFrame(() => titleText.current?.focus({ preventScroll: true }));
  }

  function start() {
    if (!disabled && !submitting) setName(title);
  }

  if (!onRename) return <span ref={setTitleText} className="wb-board-title-text" title={title}>{title}</span>;
  if (editing) return <input ref={input} className="wb-board-title-input" data-board-title-input
    aria-label="Whiteboard filename" value={name ?? ''} readOnly={submitting} spellCheck={false}
    onChange={event => setName(event.target.value)} onBlur={() => setName(null)}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      if (submitting) return;
      if (event.key === 'Escape') { finish(); return; }
      if (name === null) return;
      setSubmitting(true);
      void onRename(name).then(success => { if (success) finish(); }).finally(() => setSubmitting(false));
    }} />;
  return <button ref={setTitleText} type="button" className="wb-board-title-text wb-board-title-button" data-board-title-button
    title={title} aria-label={`Rename ${title}`} aria-disabled={disabled}
    onDoubleClick={start} onClick={event => { if (event.detail === 0) start(); }}>{title}</button>;
}

export function WorkspaceHeader({ filename, titleKey, renameDisabled, onRename, navigationOpen, onSwitcher, onSettings }: WorkspaceHeaderProps) {
  const { shortcuts } = useWorkspaceShortcuts();
  const isMac = navigator.platform.startsWith('Mac');
  const switcherLabel = 'Switch Whiteboard';

  return (
    <header className="wb-workspace-header">
      <div className="wb-workspace-drag" aria-hidden="true" />
      {isMac && <div className="wb-workspace-native-controls" aria-hidden="true" />}
      {filename && <div className="wb-workspace-filename">
        <BoardTitle key={titleKey} title={filename} disabled={renameDisabled} onRename={onRename} />
      </div>}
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
        <button type="button" aria-label="Settings" aria-haspopup="dialog" data-workspace-settings-button
          aria-keyshortcuts={formatWorkspaceShortcut(settingsShortcut, isMac, true)}
          title={`Settings (${formatWorkspaceShortcut(settingsShortcut, isMac)})`}
          onMouseDown={event => { if (document.activeElement?.matches('.wb-editor')) event.preventDefault(); }} onClick={onSettings}>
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
