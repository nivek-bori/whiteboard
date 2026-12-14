import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Board } from '../../shared/board';
import type { BoardVersion } from '../../shared/board-history';
import './history.css';

const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
function message(error: unknown) { return error instanceof Error ? error.message.replace(/^Error invoking remote method .*?: Error: /, '') : String(error); }

interface HistoryProps {
  token: string;
  version: number;
  previewActive?: boolean;
  onDismiss(): void;
  onPreview(board: Board | null): void;
}
export function HistorySidebar({ token, version, previewActive, onDismiss, onPreview }: HistoryProps) {
  const [entries, setEntries] = useState<BoardVersion[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const ticket = useRef(0);
  const search = useRef<HTMLInputElement>(null);
  const callback = useRef(onPreview);
  callback.current = onPreview;
  useEffect(() => {
    let current = true;
    void window.boardHistory.list(token).then(items => { if (current) setEntries(items); })
      .catch(e => { if (current) setError(message(e)); });
    return () => { current = false; };
  }, [token, version]);
  useLayoutEffect(() => {
    search.current?.focus({ preventScroll: true });
    return () => { ++ticket.current; };
  }, [token]);

  async function show(entry: BoardVersion) {
    const current = ++ticket.current;
    setError('');
    setLoading(true);
    try {
      const board = await window.boardHistory.preview(token, entry.id);
      if (current !== ticket.current) return;
      setSelected(entry.id);
      callback.current(board);
    } catch (e) { if (current === ticket.current) setError(message(e)); }
    finally { if (current === ticket.current) setLoading(false); }
  }

  async function restore() {
    if (!selected || busy || loading) return;
    setBusy(true);
    setError('');
    const current = ticket.current;
    try {
      const restored = await window.boardHistory.restore(token, selected);
      if (current !== ticket.current) return;
      if (restored) onDismiss();
      else setError('Finish the active edit before restoring a version.');
    } catch (e) { if (current === ticket.current) setError(message(e)); }
    finally { if (current === ticket.current) setBusy(false); }
  }
  useEffect(() => {
    if (previewActive === false) {
      ++ticket.current;
      setSelected(null);
      setLoading(false);
    }
  }, [previewActive]);
  const term = query.trim().toLocaleLowerCase();
  const matches = entries.filter(entry => (entry.name + ' ' + dates.format(entry.time)).toLocaleLowerCase().includes(term));
  return <aside aria-label="Version History" className="wb-history-pane" onKeyDown={event => {
    if (event.key === 'Escape' && busy) event.stopPropagation();
  }}>
    <div className="wb-history-search"><input ref={search} type="search" aria-label="Search versions" placeholder="Search versions"
      value={query} onChange={event => setQuery(event.target.value)} /></div>
    <div className="wb-history-list" aria-label="Versions">
      {matches.map(entry => <button key={entry.id} type="button" disabled={busy} aria-pressed={entry.id === selected}
        onClick={() => { void show(entry); }}>
        <span>{entry.name}</span><time dateTime={new Date(entry.time).toISOString()}>{dates.format(entry.time)}</time>
      </button>)}
      {term && !matches.length && <p>No matching versions</p>}
    </div>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button className="wb-primary-button" type="button" disabled={!selected || busy || loading || previewActive === false}
        onClick={() => { void restore(); }}>Restore Version</button>
    </footer>
  </aside>;
}

export function NamedVersionDialog({ token, onDismiss }: { token: string; onDismiss(): void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const current = useRef(true);
  useEffect(() => { current.current = true; return () => { current.current = false; }; }, []);
  async function save() {
    if (!name.trim() || saving) return;
    setSaving(true); setError('');
    try { await window.boardHistory.name(token, name); if (current.current) onDismiss(); }
    catch (e) { if (current.current) setError(message(e)); }
    finally { if (current.current) setSaving(false); }
  }
  return <div className="wb-version-backdrop" data-workspace-controls onKeyDown={event => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && !saving) {
      event.preventDefault(); event.stopPropagation(); onDismiss();
    }
    if (event.key === 'Tab') {
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input:not([disabled]),button:not([disabled])'));
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1)?.focus(); }
      if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0]?.focus(); }
    }
  }}>
    <form role="dialog" aria-modal="true" aria-label="Name Version" className="wb-name-version"
      onSubmit={event => { event.preventDefault(); void save(); }}>
      <label htmlFor="wb-version-name">Name Version</label>
      <input autoFocus id="wb-version-name" placeholder="Version name" maxLength={160} value={name} disabled={saving}
        onChange={event => setName(event.target.value)} />
      {error && <p role="alert">{error}</p>}
      <div><button type="button" disabled={saving} onClick={onDismiss}>Cancel</button>
        <button className="wb-primary-button" type="submit" disabled={saving || !name.trim()}>Save Version</button></div>
    </form>
  </div>;
}
