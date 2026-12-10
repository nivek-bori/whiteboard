import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  chatShortcutFromKey, defaultChatShortcut, formatWorkspaceShortcut, switcherShortcut, validateChatShortcut,
} from '../../shared/workspace-shell';
import './WorkspaceShell.css';

const isMac = navigator.platform.startsWith('Mac');

function useChatShortcut() {
  const [shortcut, setShortcut] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let mounted = true;
    let changed = false;
    const unsubscribe = window.workspaceShell.onChatShortcut((value) => {
      changed = true;
      setShortcut(value);
      setUnavailable(false);
    });
    void window.workspaceShell.getChatShortcut().then((value) => {
      if (mounted && !changed) setShortcut(value);
    }).catch(() => {
      if (mounted && !changed) setUnavailable(true);
    });
    return () => { mounted = false; unsubscribe(); };
  }, []);
  return { shortcut, unavailable };
}

interface WorkspaceHeaderProps {
  filename: string;
  chatOpen: boolean;
  onChat(): void;
  onSwitcher(): void;
}

export function WorkspaceHeader({ filename, chatOpen, onChat, onSwitcher }: WorkspaceHeaderProps) {
  const { shortcut } = useChatShortcut();
  const chatLabel = chatOpen ? 'Hide Codex Sidebar' : 'Show Codex Sidebar';
  return (
    <header className="wb-workspace-header">
      <div className="wb-workspace-drag" aria-hidden="true" />
      <div className="wb-workspace-filename">{filename}</div>
      <div className="wb-workspace-actions" role="group" aria-label="Whiteboard actions">
        <button type="button" aria-label="Switch Whiteboard"
          aria-keyshortcuts={formatWorkspaceShortcut(switcherShortcut, isMac, true)}
          title={`Switch Whiteboard (${formatWorkspaceShortcut(switcherShortcut, isMac)})`} onClick={onSwitcher}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3.5" y="6.5" width="13.5" height="13.5" rx="2" />
            <path d="M7 3.5h11.5a2 2 0 0 1 2 2V17" />
          </svg>
        </button>
        <button type="button" aria-label={chatLabel} aria-expanded={chatOpen}
          aria-keyshortcuts={shortcut ? formatWorkspaceShortcut(shortcut, isMac, true) : undefined}
          title={shortcut ? `${chatLabel} (${formatWorkspaceShortcut(shortcut, isMac)})` : chatLabel} onClick={onChat}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3.5" y="5" width="17" height="14" rx="2" />
            <path d="M14.5 5v14m3-9.5h.75m-.75 3h.75" />
          </svg>
        </button>
      </div>
    </header>
  );
}

export function ShortcutControl() {
  const { shortcut, unavailable } = useChatShortcut();
  const [recording, setRecording] = useState<'starting' | 'ready' | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const capture = useRef<symbol | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const statusId = useId();

  useEffect(() => () => {
    if (!capture.current) return;
    capture.current = null;
    void window.workspaceShell.setShortcutRecording(false).catch(() => {});
  }, []);

  function stopRecording() {
    if (!capture.current) return;
    capture.current = null;
    setRecording(null);
    void window.workspaceShell.setShortcutRecording(false).catch(() => {});
  }

  async function changeShortcut() {
    if (saving || !shortcut) return;
    setError(null);
    if (capture.current) {
      stopRecording();
      return;
    }
    button.current?.focus();
    const attempt = Symbol();
    capture.current = attempt;
    setRecording('starting');
    try {
      await window.workspaceShell.setShortcutRecording(true);
      if (capture.current === attempt) setRecording('ready');
    } catch {
      if (capture.current !== attempt) return;
      stopRecording();
      setError('Couldn’t start recording. Try again.');
    }
  }

  async function save(next: string) {
    setSaving(true);
    setError(null);
    try {
      const result = await window.workspaceShell.setChatShortcut(next);
      if (!result.ok) setError(result.error);
    } catch {
      setError('Couldn’t save the shortcut. Try again.');
    } finally {
      stopRecording();
      setSaving(false);
    }
  }

  function record(event: KeyboardEvent<HTMLButtonElement>) {
    if (!capture.current) return;
    event.stopPropagation();
    if (event.key === 'Tab') return;
    event.preventDefault();
    if (saving) return;
    if (event.key === 'Escape') {
      stopRecording();
      setError(null);
      return;
    }
    if (recording !== 'ready' || event.repeat || event.nativeEvent.isComposing ||
      ['Meta', 'Control', 'Alt', 'Shift', 'AltGraph', 'CapsLock'].includes(event.key)) return;
    const next = chatShortcutFromKey(event, isMac);
    const result = validateChatShortcut(next, isMac);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    void save(next);
  }

  const recordingStatus = { starting: 'Starting recorder…', ready: 'Press a shortcut. Escape cancels.' };
  const status = error ?? (unavailable ? 'Couldn’t load the shortcut.' : recording && !saving ? recordingStatus[recording] : null);
  return (
    <div className="wb-shortcut-control">
      <div className="wb-shortcut-row">
        <span className="wb-shortcut-label">Sidebar shortcut</span>
        <button ref={button} type="button" className="wb-shortcut-key"
          aria-label={recording ? 'Cancel shortcut recording' : 'Change sidebar shortcut'}
          aria-description={shortcut && !recording ? `Current shortcut ${formatWorkspaceShortcut(shortcut, isMac)}` : undefined}
          aria-describedby={status ? statusId : undefined} aria-disabled={!shortcut || saving}
          data-workspace-shortcut-recording={recording ? '' : undefined}
          onClick={() => void changeShortcut()} onKeyDown={record}
          onKeyUp={(event) => { if (capture.current) event.stopPropagation(); }} onBlur={stopRecording}>
          {saving ? 'Saving…' : recording ? 'Cancel' : shortcut ? <kbd>{formatWorkspaceShortcut(shortcut, isMac)}</kbd> : '—'}
        </button>
        <button type="button" className="wb-shortcut-reset" aria-label="Reset sidebar shortcut"
          disabled={!shortcut || shortcut === defaultChatShortcut || recording !== null || saving}
          onClick={() => void save(defaultChatShortcut)}>Reset</button>
      </div>
      <div aria-live="polite" id={statusId} className="wb-shortcut-status" data-error={Boolean(error || unavailable)}>{status}</div>
    </div>
  );
}
