import { useEffect, useLayoutEffect, useState, useRef, type KeyboardEvent } from 'react';
import { defaultShortcuts, formatWorkspaceShortcut, type WorkspaceShortcuts } from '../../shared/workspace-shell';
import type { Point } from '../../shared/geometry';
import { componentModes, componentModeLabels, type ComponentMode } from '../editor/component-layout';
import './canvas-context-menu.css';

export type ClipboardAction = 'copy' | 'cut' | 'paste';
export type TextWidthAction = 'fix-width' | 'flexible-width';
export type CanvasMenuAction = ClipboardAction | TextWidthAction | 'duplicate' | 'prohibit-ai' | 'allow-ai' | 'add-to-dictionary' | `layout-${ComponentMode}`;

const clipboardItems = [
  { action: 'copy', label: 'Copy' },
  { action: 'cut', label: 'Cut' },
  { action: 'paste', label: 'Paste' },
] as const;

type ContextMenuProps = {
  position: Point;
  selectionCount: number;
  widthAction?: TextWidthAction;
  aiAction?: 'prohibit-ai' | 'allow-ai';
  canDuplicate?: boolean;
  addToDictionary?: boolean;
  componentLayout?: { enabled: boolean; mode?: ComponentMode };
  onAction(action: CanvasMenuAction): void;
  onDismiss(restoreFocus: boolean): void;
};

export function CanvasContextMenu({ position, selectionCount, widthAction, aiAction, canDuplicate, addToDictionary, componentLayout, onAction, onDismiss }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const items = useRef<HTMLButtonElement[]>([]);

  const [keys, setKeys] = useState<Readonly<WorkspaceShortcuts>>(defaultShortcuts);
  useEffect(() => {
    let mounted = true;
    void window.workspaceShell.getShortcuts().then(current => { if (mounted) setKeys(current); }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const shell = menu?.parentElement;
    if (!menu || !shell) return;
    const inset = 4;
    menu.style.left = `${Math.max(inset, Math.min(position.x, shell.clientWidth - menu.offsetWidth - inset))}px`;
    menu.style.top = `${Math.max(inset, Math.min(position.y, shell.clientHeight - menu.offsetHeight - inset))}px`;
    items.current = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)'));
    items.current[0]?.focus();
  }, [position, selectionCount, widthAction, addToDictionary, componentLayout?.enabled, componentLayout?.mode]);

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      onDismiss(true);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    event.stopPropagation();
    const entries = items.current;
    const current = entries.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
    entries[next]?.focus();
  }

  return (
    <div className="wb-context-menu" role="menu" aria-label="Canvas actions" ref={menuRef}
      data-canvas-context-menu onKeyDown={keyDown} onContextMenu={(event) => event.preventDefault()}
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) onDismiss(false);
      }}>
      {selectionCount > 1 && <div className="wb-context-count" role="presentation">{selectionCount} selected</div>}
      {addToDictionary && <button type="button" role="menuitem" tabIndex={-1} onClick={() => onAction('add-to-dictionary')}>
        Add to Dictionary
      </button>}
      {clipboardItems.map(({ action, label }) => (
        <button key={action} type="button" role="menuitem" tabIndex={-1} aria-label={label}
          disabled={action !== 'paste' && !selectionCount}
          onClick={() => onAction(action)}>
          {label}<span className="wb-context-key" aria-hidden="true">{formatWorkspaceShortcut(keys[action], navigator.platform.startsWith('Mac'))}</span>
        </button>
      ))}
      {canDuplicate && <button type="button" role="menuitem" tabIndex={-1} onClick={() => onAction('duplicate')}>
        Duplicate<span className="wb-context-key" aria-hidden="true">{formatWorkspaceShortcut(keys.duplicate, navigator.platform.startsWith('Mac'))}</span>
      </button>}
      {aiAction && <button type="button" role="menuitem" tabIndex={-1} onClick={() => onAction(aiAction)}>
        {aiAction === 'prohibit-ai' ? 'Prohibit AI' : 'Allow AI'}
      </button>}
      {widthAction && (
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => onAction(widthAction)}>
          {widthAction === 'fix-width' ? 'Fixed Width' : 'Flexible Width'}
        </button>
      )}
      {componentLayout && <div role="group" aria-label="Layout mode">
        {componentModes.map(mode => <button key={mode} type="button" role="menuitemradio" tabIndex={-1}
          disabled={!componentLayout.enabled} aria-checked={componentLayout.mode === mode}
          onClick={() => onAction(`layout-${mode}`)}>
          {componentModeLabels[mode]}
          {componentLayout.mode === mode && <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>}
        </button>)}
      </div>}
    </div>
  );
}
