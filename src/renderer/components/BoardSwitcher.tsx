import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { searchBoardCatalog, type BoardCatalog, type BoardPreview } from '../../shared/board-library';
import { BoardLibraryPreview } from './BoardLibraryPreview';
import './board-switcher.css';

export interface BoardSwitcherProps {
  onDismiss(): void;
  onNew(): void;
  onOpenFile(): void;
}

const pageSize = 48;

export function BoardSwitcher({ onDismiss, onNew, onOpenFile }: BoardSwitcherProps) {
  const search = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const mounted = useRef(false);
  const pending = useRef<string | null>(null);
  const previewRequests = useRef(new Set<string>());
  const searchId = useId();
  const titleId = useId();

  const [catalog, setCatalog] = useState<BoardCatalog | null>(null);
  const [previews, setPreviews] = useState(() => new Map<string, BoardPreview>());
  const [query, setQuery] = useState('');
  const [activePath, setActivePath] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const matches = useMemo(() => searchBoardCatalog(catalog?.entries ?? [], query), [catalog, query]);
  const visible = matches.slice(0, visibleCount);
  const activeIndex = Math.max(0, visible.findIndex(({ path }) => path === activePath));

  useLayoutEffect(() => search.current?.focus(), []);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    void window.boardLibrary.list().then((result) => {
      if (active) setCatalog(result);
    }).catch(() => {
      if (active) setError('Couldn’t load whiteboards.');
    });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, []);

  const loadPreview = useCallback((path: string) => {
    if (previewRequests.current.has(path)) return;
    previewRequests.current.add(path);
    void window.boardLibrary.preview(path).catch((): BoardPreview => ({ kind: 'unavailable' })).then((preview) => {
      previewRequests.current.delete(path);
      if (mounted.current) setPreviews((current) => new Map(current).set(path, preview));
    });
  }, []);

  async function runOperation(key: string, message: string, operation: () => Promise<void>) {
    if (pending.current !== null) return;
    pending.current = key;
    setBusy(key);
    setError(null);
    try {
      await operation();
    } catch {
      if (mounted.current) setError(message);
    } finally {
      pending.current = null;
      if (mounted.current) setBusy(null);
    }
  }

  function openBoard(path: string) {
    setActivePath(path);
    void runOperation(path, 'Couldn’t open this whiteboard.', async () => {
      const opened = await window.boardLibrary.open(path);
      if (!mounted.current) return;
      if (opened) onDismiss();
      else loadPreview(path);
    });
  }

  function addFolder() {
    void runOperation('folder', 'Couldn’t add this folder.', async () => {
      const result = await window.boardLibrary.addFolder();
      if (result && mounted.current) setCatalog(result);
    });
  }

  function focusCard(index: number) {
    const entry = visible[index];
    if (entry) {
      setActivePath(entry.path);
      grid.current?.querySelectorAll('button')[index]?.focus();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
      return;
    }
    if (event.key === 'Tab') {
      const controls = event.currentTarget.querySelectorAll<HTMLElement>(
        'input, button:not(:disabled):not([tabindex="-1"])',
      );
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || visible.length === 0) return;

    if (event.target === search.current) {
      if (event.key === 'Enter') {
        event.preventDefault();
        openBoard(visible[activeIndex].path);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        focusCard(Math.min(activeIndex + 1, visible.length - 1));
      }
      return;
    }

    const columns = grid.current && getComputedStyle(grid.current).gridTemplateColumns.split(' ').length;
    if (!columns || !grid.current?.contains(event.target as Node)) return;
    let nextIndex = activeIndex;
    switch (event.key) {
      case 'ArrowLeft':
        if (activeIndex % columns > 0) nextIndex -= 1;
        break;
      case 'ArrowRight':
        if (activeIndex % columns < columns - 1) nextIndex += 1;
        break;
      case 'ArrowUp':
        nextIndex -= columns;
        break;
      case 'ArrowDown':
        if (Math.floor(activeIndex / columns) < Math.floor((visible.length - 1) / columns)) nextIndex += columns;
        break;
      default:
        return;
    }
    event.preventDefault();
    if (nextIndex < 0) search.current?.focus();
    else focusCard(Math.min(nextIndex, visible.length - 1));
  }

  return (
    <section className="wb-library" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={handleKeyDown}>
      <div className="wb-library-inner">
        <header className="wb-library-header">
          <div className="wb-library-search">
            <label htmlFor={searchId} className="wb-library-sr-only">Search whiteboards</label>
            <input ref={search} id={searchId} type="search" value={query} placeholder="Search whiteboards"
              autoComplete="off" spellCheck={false} onChange={(event) => {
                setQuery(event.target.value);
                setActivePath(null);
                setVisibleCount(pageSize);
              }} />
          </div>
          <div className="wb-library-actions">
            <button type="button" disabled={busy !== null} onClick={onNew}>New</button>
            <button type="button" disabled={busy !== null} onClick={onOpenFile}>Open File…</button>
            <button type="button" disabled={busy !== null} onClick={addFolder}>Add Folder…</button>
            <button type="button" className="wb-library-close" aria-label="Close switcher" onClick={onDismiss}>×</button>
          </div>
          <h1 className="wb-library-sr-only" id={titleId}>Switch Whiteboard</h1>
        </header>
        <div className="wb-library-scroll">
          {error && <p className="wb-library-notice" role="alert">{error}</p>}
          {catalog && catalog.unavailableFolders.length > 0 && (
            <p className="wb-library-notice" role="status" title={catalog.unavailableFolders.join('\n')}>
              Some added folders are unavailable.
            </p>
          )}
          {!catalog && !error && <p className="wb-library-empty" role="status">Loading whiteboards…</p>}
          {catalog && visible.length === 0 && (
            <p className="wb-library-empty" role="status">
              {query.trim() ? 'No whiteboards match your search.' : 'No whiteboards yet.'}
            </p>
          )}
          {visible.length > 0 && (
            <ul className="wb-library-grid" ref={grid}>
              {visible.map((entry, index) => {
                const preview = previews.get(entry.path);
                const description = preview?.kind === 'unavailable' ? `${entry.path}. Preview unavailable.` : entry.path;
                return (
                  <li key={entry.path}>
                    <button type="button" className="wb-library-card" aria-label={entry.filename}
                      aria-description={description} title={entry.path}
                      aria-disabled={busy !== null} aria-busy={busy === entry.path}
                      data-active={index === activeIndex} tabIndex={index === activeIndex ? 0 : -1}
                      onFocus={() => setActivePath(entry.path)}
                      onClick={() => openBoard(entry.path)}>
                      <BoardLibraryPreview path={entry.path} preview={preview} onVisible={loadPreview} />
                      <span className="wb-library-filename" dir="auto">{entry.filename}</span>
                      <span className="wb-library-folder"><bdi>{entry.folder}</bdi></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {matches.length > visibleCount && (
            <div className="wb-library-more">
              <button type="button" onClick={() => {
                setVisibleCount(visibleCount + pageSize);
                setActivePath(matches[visibleCount].path);
                requestAnimationFrame(() => grid.current?.querySelectorAll('button')[visibleCount]?.focus());
              }}>Show more</button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
