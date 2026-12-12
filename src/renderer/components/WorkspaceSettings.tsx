import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  defaultShortcuts, formatWorkspaceShortcut, settingsShortcut, shortcutActions, shortcutFromKey,
  shortcutNames, validateShortcut, type ShortcutAction,
} from '../../shared/workspace-shell';
import type { CodexConnectionControls } from './useCodexConnection';
import { useWorkspaceShortcuts } from './WorkspaceShell';
import { treeLayoutBlend, type TreeLayoutMode } from '../../shared/tree-layout-mode';
import './WorkspaceSettings.css';

const isMac = navigator.platform.startsWith('Mac');
const fixedShortcuts = [
  ['Settings', settingsShortcut],
  ['Open', 'CommandOrControl+O'],
  ['Save', 'CommandOrControl+S'],
  ['Save As', 'CommandOrControl+Shift+S'],
  ['Undo', 'CommandOrControl+Z'],
  ['Redo', 'CommandOrControl+Shift+Z'],
  ['Pan', 'Space + drag'],
  ['Delete selection', isMac ? '⌫' : 'Backspace / Delete'],
];
const modifierKeys = ['Meta', 'Control', 'Alt', 'Shift', 'AltGraph', 'CapsLock'];

interface WorkspaceSettingsProps {
  layoutMode: TreeLayoutMode;
  onDismiss(): void;
  connection: CodexConnectionControls;
}

interface Capture {
  action: ShortcutAction;
  phase: 'starting' | 'ready';
}

export function WorkspaceSettings({ onDismiss, connection, layoutMode }: WorkspaceSettingsProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const capture = useRef<Capture | null>(null);
  const saving = useRef(false);
  const [recording, setRecording] = useState<Capture | null>(null);
  const [savingAction, setSavingAction] = useState<ShortcutAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { shortcuts, unavailable } = useWorkspaceShortcuts();
  const statusId = useId();
  const shortcutsTitle = useId();
  const connectionTitle = useId();
  const layoutSlider = useRef<HTMLInputElement>(null);
  const [draftPercent, setDraftPercent] = useState<number | null>(null);
  const [savingLayout, setSavingLayout] = useState(false);
  const [layoutError, setLayoutError] = useState(false);
  const layoutPercent = draftPercent ?? Math.round(treeLayoutBlend(layoutMode) * 100);

  useEffect(() => {
    const input = layoutSlider.current;
    if (!input) return;
    let latest = 0;
    let mounted = true;
    // Native change commits a drag on release. React's range onChange keeps
    // the thumb and readout responsive during the drag.
    async function saveLayout(event: Event) {
      const percent = (event.currentTarget as HTMLInputElement).valueAsNumber;
      const request = ++latest;
      const mode = percent === 0 ? 'compact' : percent === 100 ? 'crossings' : percent / 100;
      setLayoutError(false);
      setSavingLayout(true);
      try {
        await window.boards.setTreeLayout(mode);
      } catch {
        if (mounted && request === latest) setLayoutError(true);
      } finally {
        if (mounted && request === latest) {
          setDraftPercent((current) => current === percent ? null : current);
          setSavingLayout(false);
        }
      }
    }
    input.addEventListener('change', saveLayout);
    return () => {
      mounted = false;
      input.removeEventListener('change', saveLayout);
    };
  }, []);

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    done.current?.focus();
    return () => element?.close();
  }, []);

  const stopRecording = useCallback(() => {
    if (!capture.current) return;
    capture.current = null;
    setRecording(null);
    setError(null);
    void window.workspaceShell.setShortcutRecording(false).catch(() => {});
  }, []);

  useEffect(() => {
    window.addEventListener('blur', stopRecording);
    return () => {
      window.removeEventListener('blur', stopRecording);
      if (capture.current) {
        capture.current = null;
        void window.workspaceShell.setShortcutRecording(false).catch(() => {});
      }
    };
  }, [stopRecording]);

  async function startRecording(action: ShortcutAction, button: HTMLButtonElement) {
    if (!shortcuts || saving.current) return;
    if (capture.current?.action === action) {
      stopRecording();
      return;
    }
    button.focus();
    const attempt: Capture = { action, phase: 'starting' };
    capture.current = attempt;
    setRecording({ ...attempt });
    setError(null);
    try {
      await window.workspaceShell.setShortcutRecording(true);
      if (capture.current !== attempt) return;
      attempt.phase = 'ready';
      setRecording({ ...attempt });
    } catch {
      if (capture.current !== attempt) return;
      stopRecording();
      setError('Couldn’t start recording. Try again.');
    }
  }

  async function saveShortcut(attempt: Capture, accelerator: string) {
    saving.current = true;
    setSavingAction(attempt.action);
    setError(null);
    try {
      const result = await window.workspaceShell.setShortcut(attempt.action, accelerator);
      if (capture.current === attempt) {
        if (result.ok) stopRecording();
        else setError(result.error);
      }
    } catch {
      if (capture.current === attempt) setError('Couldn’t save the shortcut. Try again.');
    } finally {
      saving.current = false;
      setSavingAction(null);
    }
  }

  function record(event: KeyboardEvent<HTMLButtonElement>, action: ShortcutAction) {
    const attempt = capture.current;
    if (attempt?.action !== action || !shortcuts) return;
    event.stopPropagation();
    if (event.key === 'Tab') return;
    event.preventDefault();
    if (event.key === 'Escape') {
      stopRecording();
      return;
    }
    if (attempt.phase !== 'ready' || saving.current || event.repeat || event.nativeEvent.isComposing ||
      modifierKeys.includes(event.key)) return;
    const next = shortcutFromKey(event, isMac);
    const result = validateShortcut(action, next, shortcuts, isMac);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    void saveShortcut(attempt, next);
  }

  const shortcutStatus = error ?? (unavailable ? 'Couldn’t load the shortcuts.'
    : savingAction ? 'Saving shortcut…' : recording?.phase === 'starting' ? 'Starting recorder…'
      : recording ? 'Press a shortcut. Escape cancels.' : '');
  const { status, available, checking, sending, check } = connection;
  const ready = status?.state === 'ready';
  const connectionStatus = checking ? 'Checking connection…' : status?.detail ??
    (available ? 'Connection not checked.' : 'Waiting for Whiteboard…');
  const checkLabel = status && !ready ? 'Retry connection' : 'Check connection';

  return (
    <dialog ref={dialog} className="wb-settings" aria-label="Settings" data-workspace-controls
      onCancel={(event) => {
        event.preventDefault();
        if (capture.current) stopRecording();
        else onDismiss();
      }}>
      <div className="wb-settings-drag" aria-hidden="true" />
      <div className="wb-settings-frame">
        <header className="wb-settings-header">
          <h1>Settings</h1>
          <button type="button" ref={done} onClick={onDismiss}>Done</button>
        </header>
        <div className="wb-settings-content">
          <section aria-labelledby={shortcutsTitle}>
            <h2 id={shortcutsTitle}>Shortcuts</h2>
            <dl className="wb-settings-shortcuts">
              {shortcutActions.map((action) => {
                const name = action === 'chat' ? 'Chat Sidebar' : shortcutNames[action];
                const value = shortcuts?.[action];
                const active = recording?.action === action;
                const key = value ? formatWorkspaceShortcut(value, isMac) : '';
                const plus = action === 'zoom-in' && value === defaultShortcuts['zoom-in']
                  ? formatWorkspaceShortcut('CommandOrControl+Plus', isMac) : '';
                const description = plus ? `Current shortcuts ${plus} or ${key}` : `Current shortcut ${key}`;
                return (
                  <div key={action} className="wb-settings-shortcut">
                    <dt>{name}</dt>
                    <dd>
                      <button type="button" className="wb-settings-key"
                        aria-label={active ? 'Cancel shortcut recording' : `Change ${name} shortcut`}
                        aria-description={!active && value ? description : undefined}
                        aria-describedby={active ? statusId : undefined} aria-disabled={!value || Boolean(savingAction)}
                        data-workspace-shortcut-recording={active ? '' : undefined}
                        onClick={(event) => void startRecording(action, event.currentTarget)}
                        onKeyDown={(event) => record(event, action)} onBlur={() => {
                          if (capture.current?.action === action) stopRecording();
                        }}>
                        {savingAction === action ? 'Saving…' : active ? 'Cancel'
                          : value ? <kbd>{plus ? `${plus} / ${key}` : key}</kbd> : '—'}
                      </button>
                    </dd>
                  </div>
                );
              })}
            </dl>
            <p id={statusId} className="wb-settings-shortcut-status" role="status" data-error={Boolean(error || unavailable)}>
              {shortcutStatus}
            </p>
            <details className="wb-settings-fixed">
              <summary>Fixed shortcuts</summary>
              <dl className="wb-settings-shortcuts">
                {fixedShortcuts.map(([name, value]) => (
                  <div key={name} className="wb-settings-shortcut">
                    <dt>{name}</dt>
                    <dd><kbd>{value.startsWith('CommandOrControl+') ? formatWorkspaceShortcut(value, isMac) : value}</kbd></dd>
                  </div>
                ))}
              </dl>
            </details>
          </section>
          <div className="wb-settings-preferences">
            <fieldset className="wb-layout-options" aria-busy={savingLayout}>
              <legend>Tree layout</legend>
              <div className="wb-layout-slider">
                <span aria-hidden="true">{layoutPercent}%</span>
                <input ref={layoutSlider} type="range" min={0} max={100} step={1} value={layoutPercent}
                  aria-label="Tree layout blend" aria-valuetext={layoutPercent === 0 ? 'Compact branches'
                    : layoutPercent === 100 ? 'Fewer crossings' : `${layoutPercent}% toward fewer crossings`}
                  onChange={(event) => setDraftPercent(event.currentTarget.valueAsNumber)} />
                <div className="wb-layout-endpoints">
                  <span>Compact branches</span>
                  <span>Fewer crossings</span>
                </div>
              </div>
              {layoutError && <p role="alert">Couldn’t save the tree layout. Try again.</p>}
            </fieldset>
            <section aria-labelledby={connectionTitle}>
              <h2 id={connectionTitle}>Codex connection</h2>
              <div className="wb-settings-connection">
                <p className="wb-settings-connection-status" data-ready={ready && !checking} role="status">
                  {connectionStatus}
                </p>
                <div className="wb-settings-connection-actions">
                  <button type="button" disabled={!available || checking || sending}
                    onClick={() => void check()}>{checkLabel}</button>
                  <button type="button" disabled={!available || checking || sending}
                    onClick={() => void check('chooseBinary')}>Choose Codex…</button>
                </div>
                {sending && <p className="wb-settings-waiting">Wait for the current reply or stop it in the sidebar.</p>}
              </div>
            </section>
          </div>
        </div>
      </div>
    </dialog>
  );
}
