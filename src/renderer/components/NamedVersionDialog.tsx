import { useEffect, useRef, useState } from 'react';
import './history.css';

function message(error: unknown) { return error instanceof Error ? error.message.replace(/^Error invoking remote method .*?: Error: /, '') : String(error); }

export function NamedVersionDialog({ token, ownerPath, onDismiss }: { token: string; ownerPath: readonly string[]; onDismiss(): void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const current = useRef(true);
  useEffect(() => { current.current = true; return () => { current.current = false; }; }, []);
  async function save() {
    if (!name.trim() || saving) return;
    setSaving(true); setError('');
    try { await window.boardHistory.name(token, name, ownerPath); if (current.current) onDismiss(); }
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
