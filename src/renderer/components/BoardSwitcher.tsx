import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { searchBoardCatalog, type BoardCatalog, type BoardPreview } from '../../shared/board-library';
import { BoardLibraryPreview } from './BoardLibraryPreview';
import './board-switcher.css';

export interface BoardSwitcherProps {
  onDismiss(): void;
}

const pageSize = 48;

export function BoardSwitcher({ onDismiss }: BoardSwitcherProps) {
  const search = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const nextPage = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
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
  const hasMore = matches.length > visibleCount;

  useLayoutEffect(() => search.current?.focus(), []);

  useLayoutEffect(() => {
    if (activePath && document.activeElement === document.body && !matches.some(({ path }) => path === activePath)) {
      search.current?.focus();
    }
  }, [activePath, matches]);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    let request = 0;
    function refreshCatalog() {
      const revision = ++request;
      void window.boardLibrary.list().then((result) => {
        if (active && revision === request) setCatalog(result);
      }).catch(() => {
        if (active && revision === request) setError('Couldn’t load whiteboards.');
      });
    }
    const unsubscribe = window.boardLibrary.onRefresh(refreshCatalog);
    window.addEventListener('focus', refreshCatalog);
    refreshCatalog();
    return () => {
      active = false;
      mounted.current = false;
      unsubscribe();
      window.removeEventListener('focus', refreshCatalog);
    };
  }, []);

  useEffect(() => {
    if (!hasMore || !nextPage.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      setVisibleCount(visibleCount + pageSize);
    }, { root: scroll.current, rootMargin: '0px 0px 160px' });
    observer.observe(nextPage.current);
    return () => observer.disconnect();
  }, [hasMore, query, visibleCount]);

  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      const { key } = event;
      if (key === 'Escape' && event.keyCode !== 229) {
        event.preventDefault();
        event.stopPropagation();
        onDismiss();
        return;
      }
      if (event.target === search.current || event.metaKey ||
          (event.ctrlKey && !event.getModifierState('AltGraph'))) return;
      // Space activates a focused card. Other text input follows the native
      // keydown default to the search field after focus moves.
      if (key === ' ' && event.target instanceof HTMLButtonElement && !event.altKey) return;
      if ([...key].length === 1 || key === 'Dead' || key === 'Process' || event.keyCode === 229) {
        search.current?.focus({ preventScroll: true });
      }
    }
    document.addEventListener('keydown', focusSearch);
    return () => document.removeEventListener('keydown', focusSearch);
  }, [onDismiss]);

  const loadPreview = useCallback((path: string) => {
    if (previewRequests.current.has(path)) return;
    previewRequests.current.add(path);
    void window.boardLibrary.preview(path).catch((): BoardPreview => ({ kind: 'unavailable' })).then((preview) => {
      previewRequests.current.delete(path);
      if (mounted.current) setPreviews((current) => new Map(current).set(path, preview));
    });
  }, []);

  async function openBoard(path: string) {
    if (pending.current) return;
    pending.current = true;
    setActivePath(path);
    setBusy(path);
    setError(null);
    try {
      const opened = await window.boardLibrary.open(path);
      if (!mounted.current) return;
      if (opened) onDismiss();
      else loadPreview(path);
    } catch {
      if (mounted.current) setError('Couldn’t open this whiteboard.');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  function focusCard(index: number) {
    const entry = visible[index];
    if (entry) {
      setActivePath(entry.path);
      grid.current?.querySelectorAll('button')[index]?.focus();
    }
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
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
        void openBoard(visible[activeIndex].path);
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
                if (scroll.current) scroll.current.scrollTop = 0;
              }} />
          </div>
          <h1 className="wb-library-sr-only" id={titleId}>Switch Whiteboard</h1>
        </header>
        <div className="wb-library-scroll" ref={scroll}>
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
                      onClick={() => { void openBoard(entry.path); }}>
                      <BoardLibraryPreview path={entry.path} preview={preview} onVisible={loadPreview} />
                      <span className="wb-library-filename" dir="auto">{entry.filename}</span>
                      <span className="wb-library-folder"><bdi>{entry.folder}</bdi></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {hasMore && <div className="wb-library-page-end" ref={nextPage} aria-hidden="true" />}
        </div>
      </div>
    </section>
  );
}
