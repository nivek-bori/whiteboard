import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  defaultShortcuts, formatWorkspaceShortcut, settingsShortcut, shortcutActions, shortcutFromKey,
  shortcutNames, validateShortcut, type ShortcutAction,
} from '../../shared/workspace-shell';
import type { CodexConnectionControls } from './useCodexConnection';
import { useWorkspaceShortcuts } from './WorkspaceShell';
import { treeLayoutBlend, treeLayoutSpacing, treeLayoutSpacingBounds, type TreeLayoutMode } from '../../shared/tree-layout-mode';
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
  maxTextWidth?: number | null;
  onDismiss(): void;
  connection: CodexConnectionControls;
}

interface Capture {
  action: ShortcutAction;
  phase: 'starting' | 'ready';
}

function useLayoutSlider(value: number, field: 'blend' | 'spacing') {
  const ref = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    let latest = 0;
    let mounted = true;
    // Native change commits a drag on release. React keeps the thumb
    // and any readout responsive while the pointer moves.
    async function save(event: Event) {
      const next = (event.currentTarget as HTMLInputElement).valueAsNumber;
      const request = ++latest;
      setFailed(false);
      setSaving(true);
      try {
        await window.boards.setTreeLayout(field === 'blend' ? next / 100 : { spacing: next });
      } catch {
        if (mounted && request === latest) setFailed(true);
      } finally {
        if (mounted && request === latest) {
          setDraft((current) => current === next ? null : current);
          setSaving(false);
        }
      }
    }
    input.addEventListener('change', save);
    return () => {
      mounted = false;
      input.removeEventListener('change', save);
    };
  }, [field]);

  return { ref, setDraft, value: draft ?? value, saving, failed };
}

function TextWidthPreference({ value }: { value?: number | null }) {
  const [input, setInput] = useState(() => value?.toString() ?? '');
  const [error, setError] = useState('');
  const description = useId();
  const lastRequest = useRef(0);

  async function change(raw: string) {
    setInput(raw);
    const request = ++lastRequest.current;
    const trimmed = raw.trim();
    const width = trimmed === '' ? null : Number(trimmed);
    if (width !== null && (!Number.isFinite(width) || width <= 0 || !/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed))) {
      setError('Enter a positive number or leave the field empty.');
      return;
    }
    setError('');
    try {
      await window.boards.setMaxTextWidth(width);
    } catch {
      if (request === lastRequest.current) setError('Couldn’t save the text width.');
    }
  }

  return <fieldset className="wb-layout-options">
    <legend>Text</legend>
    <label className="wb-text-width-setting">Maximum auto-width
      <input type="text" inputMode="decimal" placeholder="Unlimited" aria-label="Maximum auto-width"
        aria-describedby={description} aria-invalid={Boolean(error)} value={input} onChange={e => void change(e.target.value)} />
    </label>
    <small id={description}>Canvas units. Leave empty to fit the text.</small>
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}

export function WorkspaceSettings({ onDismiss, connection, layoutMode, maxTextWidth }: WorkspaceSettingsProps) {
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
  const blend = useLayoutSlider(Math.round(treeLayoutBlend(layoutMode) * 100), 'blend');
  const spacing = useLayoutSlider(treeLayoutSpacing(layoutMode), 'spacing');
  const layoutPercent = blend.value;

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element || !element.parentElement) return;
    const host = element.parentElement;
    const position = () => {
      const bounds = host.getBoundingClientRect();
      Object.assign(element.style, {top:bounds.top+'px',left:bounds.left+'px',right:'auto',bottom:'auto',width:bounds.width+'px',height:bounds.height+'px'});
    };
    position();
    element.showModal();
    done.current?.focus();
    const observer = new ResizeObserver(position);
    observer.observe(host);
    return () => { observer.disconnect(); element.close(); };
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
            <TextWidthPreference value={maxTextWidth} />
            <fieldset className="wb-layout-options" aria-busy={blend.saving}>
              <legend>Tree layout</legend>
              <div className="wb-layout-slider">
                <span aria-hidden="true">{layoutPercent}%</span>
                <input ref={blend.ref} type="range" min={0} max={100} step={1} value={layoutPercent}
                  aria-label="Tree layout blend" aria-valuetext={layoutPercent === 0 ? 'Compact branches'
                    : layoutPercent === 100 ? 'Fewer crossings' : `${layoutPercent}% toward fewer crossings`}
                  onChange={(event) => blend.setDraft(event.currentTarget.valueAsNumber)} />
                <div className="wb-layout-endpoints">
                  <span>Compact branches</span>
                  <span>Fewer crossings</span>
                </div>
              </div>
              {blend.failed && <p role="alert">Couldn’t save the tree layout. Try again.</p>}
            </fieldset>
            <fieldset className="wb-layout-options" aria-busy={spacing.saving}>
              <legend>Node spacing</legend>
              <div className="wb-layout-slider">
                <input ref={spacing.ref} type="range" min={treeLayoutSpacingBounds.min} max={treeLayoutSpacingBounds.max}
                  step={0.01} value={spacing.value} aria-label="Node spacing"
                  onChange={(event) => spacing.setDraft(event.currentTarget.valueAsNumber)} />
                <div className="wb-layout-endpoints" aria-hidden="true">
                  <span>−</span>
                  <span>+</span>
                </div>
              </div>
              {spacing.failed && <p role="alert">Couldn’t save node spacing. Try again.</p>}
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
