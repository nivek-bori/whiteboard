import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ModelCatalog, ModelOption } from '../../shared/model-choice';
import './ModelPicker.css';

const effortNames: Record<string, string> = { xhigh: 'Extra high', max: 'Maximum' };
function effortName(level: string) {
  return effortNames[level] ?? level.charAt(0).toUpperCase() + level.slice(1);
}

export function ModelPicker({ onDismiss }: { onDismiss: () => void }) {
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [model, setModel] = useState<ModelOption | null>(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const visible = useRef(true);
  const list = useRef<HTMLDivElement>(null);
  const previousFocus = useRef(document.activeElement);
  const title = model ? 'Choose thinking level' : 'Choose model';
  const effortValues = model?.efforts.length ? model.efforts : [null];
  const rows = model ? effortValues.map(level => level ? effortName(level) : 'Automatic')
    : catalog?.options.map(option => option.name) ?? [];

  useEffect(() => window.chatProvider.onChange(onDismiss), [onDismiss]);

  useEffect(() => {
    visible.current = true;
    void window.modelPicker.list().then(result => {
      if (!visible.current) return;
      setCatalog(result);
      setIndex(Math.max(0, result.options.findIndex(option => option.id === result.selection.model)));
    }).catch(() => { if (visible.current) setError('The model list could not be loaded.'); });
    const old = previousFocus.current;
    return () => {
      visible.current = false;
      if (old instanceof HTMLElement && old.isConnected && !old.closest('[inert]')) old.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    list.current?.focus({ preventScroll: true });
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [model, index, catalog]);

  async function choose(row: number) {
    if (!catalog || saving.current) return;
    setError('');
    if (!model) {
      const chosen = catalog.options[row];
      if (!chosen) return;
      const effort = catalog.selection.model === chosen.id && catalog.selection.effort
        ? catalog.selection.effort : chosen.defaultEffort;
      setModel(chosen);
      setIndex(Math.max(0, chosen.efforts.indexOf(effort ?? '')));
      return;
    }
    saving.current = true;
    try {
      await window.modelPicker.select({ model: model.id, effort: effortValues[row] ?? null });
      if (visible.current) onDismiss();
    } catch {
      if (visible.current) setError('Couldn’t save this choice. Reopen the picker to refresh the list.');
    } finally { saving.current = false; }
  }

  return <div className="wb-model-scrim" data-workspace-controls onPointerDown={event => {
    if (event.target === event.currentTarget && !saving.current) onDismiss();
  }}>
    <section role="dialog" aria-modal="true" aria-labelledby="wb-model-title" className="wb-model-panel">
      <h2 id="wb-model-title">{title}</h2>
      <div role="listbox" aria-label={title} className="wb-model-list" ref={list} tabIndex={0}
        aria-activedescendant={rows.length ? 'wb-model-option-' + index : undefined}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
          const key = event.key;
          if (!['Tab', 'Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(key)) return;
          event.preventDefault();
          event.stopPropagation();
          if (saving.current) return;
          if (key === 'Escape') { onDismiss(); return; }
          if (!rows.length) return;
          if (key === 'Enter' || key === ' ') { if (!event.repeat) void choose(index); }
          else if (key === 'Home') setIndex(0);
          else if (key === 'End') setIndex(rows.length - 1);
          else if (key === 'ArrowDown') setIndex((index + 1) % rows.length);
          else if (key === 'ArrowUp') setIndex((index + rows.length - 1) % rows.length);
        }}>
        {rows.map((name, i) => <div key={i} id={'wb-model-option-' + i} role="option" aria-selected={i === index}
          onClick={() => void choose(i)}>{name}</div>)}
      </div>
      {!catalog && !error && <p role="status">Loading…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  </div>;
}
