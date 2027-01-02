import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { maxChatInstructionsLength } from '../../shared/chat-instructions';
import { chatProviderNames, type ChatProvider } from '../../shared/chat-provider';
import { indentSizes, readIndentSize, type IndentSize } from '../../shared/list-editing';
import {
  closeWindowShortcut, defaultShortcuts, formatWorkspaceShortcut, matchesSettingsQuery, settingsShortcut, shortcutFromKey, shortcutGroups,
  shortcutNames, validateShortcut, type ShortcutAction,
} from '../../shared/workspace-shell';
import type { CodexConnectionControls } from './useCodexConnection';
import { useWorkspaceShortcuts } from './WorkspaceShell';
import './WorkspaceSettings.css';

const isMac = navigator.platform.startsWith('Mac');
const fixedShortcuts = [
  ['Settings', settingsShortcut],
  ['Open', 'CommandOrControl+O'],
  ['Save', 'CommandOrControl+S'],
  ['Save As', 'CommandOrControl+Shift+S'],
  ['Close Pane', 'CommandOrControl+W'],
  ['Close Window', closeWindowShortcut],
  ['Fit selected objects', 'Control+Z'],
  ['Undo', 'CommandOrControl+Z'],
  ['Redo', 'CommandOrControl+Shift+Z'],
  ['Pan', 'Space + drag'],
  ['Delete selection', isMac ? '⌫' : 'Backspace / Delete'],
];
const modifierKeys = ['Meta', 'Control', 'Alt', 'Shift', 'AltGraph', 'CapsLock'];

type Category = 'shortcuts' | 'codex' | 'editing';
interface SettingEntry {
  label: string;
  keywords?: readonly string[];
}

const categories: { id: Category; label: string }[] = [
  { id: 'shortcuts', label: 'Keyboard shortcuts' },
  { id: 'codex', label: 'Chat connection' },
  { id: 'editing', label: 'Editing' },
];

interface WorkspaceSettingsProps {
  onDismiss(): void;
  connection: CodexConnectionControls;
  indentSize: IndentSize;
  onIndentSize(size: IndentSize): void;
}

interface Capture {
  action: ShortcutAction;
  phase: 'starting' | 'ready';
}

const connectionEntry: SettingEntry = {
  label: 'Chat connection',
  keywords: ['Provider', 'Codex connection', 'Blob connection', 'Check connection', 'Retry connection', 'Choose Codex'],
};
const instructionsLabel = 'Additional instructions for the AI';
const instructionsEntry: SettingEntry = { label: instructionsLabel, keywords: ['System prompt', 'Chat'] };
const indentSizeEntry: SettingEntry = { label: 'Indent size', keywords: ['Spaces', 'List', 'Tab'] };
const categoryEntries: Record<Category, SettingEntry[]> = {
  shortcuts: [
    ...shortcutGroups.flatMap(({ actions }) => actions.map((action) => ({ label: shortcutNames[action] }))),
    ...fixedShortcuts.map(([label]) => ({ label })),
  ],
  codex: [connectionEntry, instructionsEntry],
  editing: [indentSizeEntry],
};

const instructionsSaveDelay = 700;

function useChatInstructions() {
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef('');
  const saved = useRef('');
  const timer = useRef<number | undefined>(undefined);
  const request = useRef(0);
  const mounted = useRef(true);

  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    const next = latest.current;
    if (next === saved.current) return;
    const current = ++request.current;
    setFailed(false);
    setSaving(true);
    try {
      await window.chatInstructions.set(next);
      saved.current = next;
    } catch {
      if (mounted.current && current === request.current) setFailed(true);
    } finally {
      if (mounted.current && current === request.current) setSaving(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    window.chatInstructions.get().then((value) => {
      if (!active) return;
      latest.current = value;
      saved.current = value;
      setText(value);
      setLoaded(true);
    }).catch(() => {
      if (active) setLoadFailed(true);
    });
    return () => {
      active = false;
      mounted.current = false;
      window.clearTimeout(timer.current);
      if (latest.current !== saved.current) void window.chatInstructions.set(latest.current).catch(() => {});
    };
  }, []);

  function change(value: string) {
    latest.current = value;
    setText(value);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), instructionsSaveDelay);
  }

  return { text, loaded, loadFailed, saving, failed, change, save };
}

function ChatInstructionsField({ instructions }: { instructions: ReturnType<typeof useChatInstructions> }) {
  const helpId = useId();
  return (
    <fieldset className="wb-settings-instructions-options" aria-busy={instructions.saving}>
      <legend>{instructionsLabel}</legend>
      <textarea className="wb-settings-instructions" rows={6} maxLength={maxChatInstructionsLength}
        aria-label={instructionsLabel} aria-describedby={helpId} spellCheck
        value={instructions.text} disabled={!instructions.loaded}
        onChange={(event) => instructions.change(event.currentTarget.value)}
        onBlur={() => void instructions.save()} />
      <p id={helpId} className="wb-settings-help">Added to the system prompt for every chat request.</p>
      {instructions.loadFailed && <p role="alert">Couldn’t load the instructions. Reopen Settings to try again.</p>}
      {instructions.failed && <p role="alert">Couldn’t save the instructions. Try again.</p>}
    </fieldset>
  );
}

export function WorkspaceSettings({ onDismiss, connection, indentSize, onIndentSize }: WorkspaceSettingsProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const capture = useRef<Capture | null>(null);
  const saving = useRef(false);
  const tabs = useRef(new Map<Category, HTMLButtonElement>());
  const [recording, setRecording] = useState<Capture | null>(null);
  const [savingAction, setSavingAction] = useState<ShortcutAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<Category>('shortcuts');
  const [query, setQuery] = useState('');
  const { shortcuts, unavailable } = useWorkspaceShortcuts();
  const instructions = useChatInstructions();
  const { provider } = connection;
  const [providerError, setProviderError] = useState(false);
  const [indentSizeError, setIndentSizeError] = useState(false);
  async function chooseProvider(next: ChatProvider) {
    setProviderError(false);
    try { await window.chatProvider.set(next); }
    catch { setProviderError(true); }
  }
  function chooseIndentSize(value: string) {
    setIndentSizeError(false);
    try { onIndentSize(readIndentSize(value)); }
    catch { setIndentSizeError(true); }
  }
  const statusId = useId();
  const ids = useId();
  const searching = query.trim() !== '';
  const tabId = (id: Category) => `${ids}-tab-${id}`;
  const panelId = `${ids}-panel`;
  const show = (entry: SettingEntry) => !searching || matchesSettingsQuery(query, [entry.label, ...(entry.keywords ?? [])]);
  const shown = categories.filter(({ id }) => categoryEntries[id].some(show));
  const visibleCategories = searching ? shown : categories.filter(({ id }) => id === category);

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

  function chooseCategory(id: Category) {
    stopRecording();
    setQuery('');
    setCategory(id);
  }

  function moveCategory(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = categories.length - 1;
    const index = categories.findIndex(({ id }) => id === category);
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1
      : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last : step ? (index + step + last + 1) % (last + 1) : -1;
    if (next < 0) return;
    event.preventDefault();
    chooseCategory(categories[next].id);
    tabs.current.get(categories[next].id)?.focus();
  }

  const shortcutStatus = error ?? (unavailable ? 'Couldn’t load the shortcuts.'
    : savingAction ? 'Saving shortcut…' : recording?.phase === 'starting' ? 'Starting recorder…'
      : recording ? 'Press a shortcut. Escape cancels.' : '');
  const { status, available, checking, sending, check } = connection;
  const ready = status?.state === 'ready';
  const connectionStatus = checking ? 'Checking connection…' : status?.detail ??
    (available ? 'Connection not checked.' : 'Waiting for Whiteboard…');
  const checkLabel = status && !ready ? 'Retry connection' : 'Check connection';

  function shortcutRow(action: ShortcutAction) {
    const name = shortcutNames[action];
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
  }

  function fixedRows(items: typeof fixedShortcuts) {
    return (
      <dl className="wb-settings-shortcuts">
        {items.map(([name, value]) => (
          <div key={name} className="wb-settings-shortcut">
            <dt>{name}</dt>
            <dd><kbd>{value.startsWith('CommandOrControl+') ? formatWorkspaceShortcut(value, isMac) : value}</kbd></dd>
          </div>
        ))}
      </dl>
    );
  }

  function categoryContent(id: Category) {
    if (id === 'editing') return (
      <div className="wb-settings-options">
        <label className="wb-settings-option">
          {indentSizeEntry.label}
          <select value={indentSize} onChange={(event) => chooseIndentSize(event.currentTarget.value)}>
            {indentSizes.map(size => <option key={size} value={size}>{size} spaces</option>)}
          </select>
        </label>
        {indentSizeError && <p role="alert">Couldn’t save the indent size. Try again.</p>}
      </div>
    );
    if (id === 'shortcuts') {
      const fixed = fixedShortcuts.filter(([name]) => show({ label: name }));
      return (
        <>
          {shortcutGroups.map(({ title, actions }) => {
            const rows = actions.filter((action) => show({ label: shortcutNames[action] }));
            const titleId = `${ids}-group-${title}`;
            return rows.length > 0 && (
              <div key={title} className="wb-settings-group" role="group" aria-labelledby={titleId}>
                <h3 id={titleId}>{title}</h3>
                <dl className="wb-settings-shortcuts">{rows.map(shortcutRow)}</dl>
              </div>
            );
          })}
          <p id={statusId} className="wb-settings-shortcut-status" role="status" data-error={Boolean(error || unavailable)}>
            {shortcutStatus}
          </p>
          {fixed.length > 0 && (searching ? (
            <div className="wb-settings-group">
              <h3>Fixed</h3>
              {fixedRows(fixed)}
            </div>
          ) : (
            <details className="wb-settings-fixed">
              <summary>Fixed shortcuts</summary>
              {fixedRows(fixed)}
            </details>
          ))}
        </>
      );
    }
    return (
      <>
        {show(connectionEntry) && (
          <div className="wb-settings-options">
            <label className="wb-settings-option">
              Provider
              <select value={provider ?? ''} disabled={!provider || !available || checking || sending}
                onChange={(event) => void chooseProvider(event.currentTarget.value as ChatProvider)}>
                {Object.entries(chatProviderNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            {providerError && <p role="alert">Couldn’t change the chat provider. Try again.</p>}
            <p className="wb-settings-connection-status" data-ready={ready && !checking} role="status">
              {connectionStatus}
            </p>
            <div className="wb-settings-connection-actions">
              <button type="button" disabled={!available || checking || sending}
                onClick={() => void check()}>{checkLabel}</button>
              {provider !== 'blob' && <button type="button" disabled={!available || checking || sending}
                onClick={() => void check('chooseBinary')}>Choose Codex…</button>}
            </div>
            {sending && <p className="wb-settings-waiting">Wait for the current reply or stop it in Chat.</p>}
          </div>
        )}
        {show(instructionsEntry) && <ChatInstructionsField instructions={instructions} />}
      </>
    );
  }

  const sections = visibleCategories.map(({ id, label }) => {
    const headingId = `${ids}-heading-${id}`;
    return (
      <section key={id} aria-labelledby={headingId}>
        <h2 id={headingId}>{label}</h2>
        {categoryContent(id)}
      </section>
    );
  });

  return (
    <dialog ref={dialog} className="wb-settings" aria-label="Settings" data-workspace-controls
      onCancel={(event) => {
        event.preventDefault();
        if (capture.current) stopRecording();
        else if (searching) setQuery('');
        else onDismiss();
      }}>
      <div className="wb-settings-drag" aria-hidden="true" />
      <div className="wb-settings-frame">
        <header className="wb-settings-header">
          <h1>Settings</h1>
          <button type="button" ref={done} onClick={onDismiss}>Done</button>
        </header>
        <div className="wb-settings-body">
          <div className="wb-settings-nav">
            <input type="search" className="wb-settings-search" aria-label="Search settings" placeholder="Search settings"
              autoComplete="off" spellCheck={false} value={query}
              onChange={(event) => { stopRecording(); setQuery(event.currentTarget.value); }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || !event.currentTarget.value) return;
                event.preventDefault();
                setQuery('');
              }} />
            <div role="tablist" aria-orientation="vertical" aria-label="Settings categories" className="wb-settings-tabs"
              onKeyDown={moveCategory}>
              {categories.map(({ id, label }) => {
                const current = id === category && !searching;
                return (
                  <button key={id} type="button" role="tab" className="wb-settings-tab" id={tabId(id)}
                    ref={(node) => { if (node) tabs.current.set(id, node); else tabs.current.delete(id); }}
                    aria-selected={current} aria-controls={current ? panelId : undefined}
                    tabIndex={id === category ? 0 : -1} onClick={() => chooseCategory(id)}>{label}</button>
                );
              })}
            </div>
          </div>
          {searching ? (
            <div className="wb-settings-panel" role="region" aria-label="Search results">
              {sections.length > 0 ? sections : <p role="status" className="wb-settings-empty">No settings match “{query.trim()}”.</p>}
            </div>
          ) : (
            <div className="wb-settings-panel" role="tabpanel" id={panelId} aria-labelledby={tabId(category)}>
              {sections}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
