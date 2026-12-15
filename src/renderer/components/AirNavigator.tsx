import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { BoardVersion } from '../../shared/board-history';
import { searchBoardCatalog, type BoardCatalog, type BoardCatalogEntry } from '../../shared/board-library';
import { formatWorkspaceShortcut, settingsShortcut } from '../../shared/workspace-shell';
import {
  aimAir, airArc, airEmphasis, boundIndex, selectedAirIndex, stepAir, stillAir,
  visibleAirRows, wheelAir, wheelQuietMs, type AirMotion,
} from './air-motion';
import './air-navigator.css';

export type AirItem = { kind: 'file'; entry: BoardCatalogEntry } | { kind: 'version'; entry: BoardVersion; token: string };
type AirView = 'switcher' | 'history';

interface AirNavigatorProps {
  view: AirView;
  token: string;
  sequence: number;
  inactive: boolean;
  onSelect(view: AirView): void;
  onDismiss(): void;
  onSettings?(): void;
  onActivate(item: AirItem): Promise<boolean>;
  onDrag(item: AirItem, x: number, y: number): void;
  onDrop(item: AirItem, x: number, y: number): Promise<boolean>;
  onCancelDrag(): void;
}

interface AirRow { key: string; title: string; subtitle: string; item: AirItem }
interface AirGesture { cancel(): void }
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const normalizeSearch = (value: string) => value.trim().normalize('NFC').toLowerCase();
const isMac = navigator.platform.startsWith('Mac');

function message(error: unknown, fallback: string) {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return text.replace(/^Error invoking remote method .*?: Error: /, '') || fallback;
}

const icons = {
  switcher: <path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  history: <path d="M3 11a9 9 0 1 1 2.6 7.4M3 5v6h6m3-4v5l3 2" />,
  search: <><circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" /></>,
  close: <path d="m5 5 14 14M5 19 19 5" />,
  settings: <><path d="M10 3h4l.5 2.6 1.7 1 2.5-.9 2 3.5-2 1.7v2.2l2 1.7-2 3.5-2.5-.9-1.7 1-.5 2.6h-4l-.5-2.6-1.7-1-2.5.9-2-3.5 2-1.7V11l-2-1.7 2-3.5 2.5.9 1.7-1Z" /><circle cx="12" cy="12" r="3" /></>,
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true">{icons[name]}</svg>;
}

export function AirNavigator(props: AirNavigatorProps) {
  const { view, token, sequence, inactive, onSelect, onDismiss, onSettings } = props;
  const latest = useRef(props);
  latest.current = props;
  const dialog = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  const gesture = useRef<AirGesture | null>(null);
  const listId = useId();
  const [catalog, setCatalog] = useState<BoardCatalog>();
  const [catalogError, setCatalogError] = useState('');
  const [history, setHistory] = useState<{ token: string; entries: BoardVersion[] }>();
  const [historyError, setHistoryError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [frozen, setFrozen] = useState<AirRow[]>();
  const [queries, setQueries] = useState<Record<AirView, string>>({ switcher: '', history: '' });
  const [composition, setComposition] = useState<string>();
  const selected = useRef<Partial<Record<AirView, string>>>({});
  const motion = useRef<AirMotion>(stillAir(0));
  const [painted, setPainted] = useState(motion.current);
  const frame = useRef(0);
  const reduced = useRef(false);
  const wheel = useRef({ target: 0, at: -Infinity });
  const [arc, setArc] = useState(() => airArc(800, 600));

  const stopAnimation = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  }, []);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      gesture.current?.cancel();
      stopAnimation();
    };
  }, [stopAnimation]);

  useLayoutEffect(() => {
    const root = dialog.current;
    if (!root) return;
    const measure = () => setArc(airArc(root.clientWidth, root.clientHeight));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    let request = 0;
    async function refresh() {
      const revision = ++request;
      try {
        const catalog = await window.boardLibrary.list();
        if (active && revision === request) {
          // Refocusing the window or finishing an autosave can repeat the
          // same listing during a gesture. Preserve row identity and momentum.
          setCatalog(previous => previous && JSON.stringify(previous) === JSON.stringify(catalog)
            ? previous : catalog);
          setCatalogError('');
        }
      } catch (e) {
        if (active && revision === request) setCatalogError(message(e, 'Couldn’t load whiteboards.'));
      }
    }
    const unsubscribe = window.boardLibrary.onRefresh(refresh);
    window.addEventListener('focus', refresh);
    void refresh();
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('focus', refresh);
    };
  }, []);

  useEffect(() => {
    if (view !== 'history' || !token) return;
    let active = true;
    setHistoryError('');
    void window.boardHistory.list(token).then(entries => {
      if (active) setHistory(previous => previous?.token === token &&
        JSON.stringify(previous.entries) === JSON.stringify(entries) ? previous : {token,entries});
    }).catch(e => {
      if (active) setHistoryError(message(e, 'Couldn’t load version history.'));
    });
    return () => { active = false; };
  }, [view, token, sequence]);

  const query = queries[view];
  const files = useMemo(() => searchBoardCatalog(catalog?.entries ?? [], queries.switcher).map((entry): AirRow => ({
    key: entry.path, title: entry.filename, subtitle: entry.displayPath ?? entry.path, item: { kind: 'file', entry },
  })), [catalog, queries.switcher]);
  const versions = useMemo(() => {
    const term = normalizeSearch(queries.history);
    return (history?.token === token ? history.entries : []).flatMap((entry): AirRow[] => {
      const subtitle = dates.format(entry.time);
      if (!normalizeSearch(`${entry.name} ${subtitle}`).includes(term)) return [];
      return [{ key: `${token}:${entry.id}`, title: entry.name, subtitle, item: { kind: 'version', entry, token } }];
    });
  }, [queries.history, history, token]);
  const rows = frozen ?? (view === 'switcher' ? files : versions);

  const paint = useCallback((next: AirMotion) => {
    motion.current = next;
    setPainted(next);
  }, []);

  const selectImmediately = useCallback((index: number) => {
    stopAnimation();
    selected.current[view] = rows[index]?.key;
    paint(stillAir(index));
  }, [paint, rows, stopAnimation, view]);

  useLayoutEffect(() => {
    const index = rows.findIndex(row => row.key === selected.current[view]);
    selectImmediately(Math.max(0, index));
    wheel.current.at = -Infinity;
  }, [rows, view, selectImmediately]);

  useLayoutEffect(() => {
    gesture.current?.cancel();
    if (inactive) {
      stopAnimation();
      paint(stillAir(selectedAirIndex(motion.current)));
    } else input.current?.focus({ preventScroll: true });
    setComposition(undefined);
  }, [view, token, inactive, paint, stopAnimation]);

  useLayoutEffect(() => { setError(''); }, [view, token]);

  const animate = useCallback(() => {
    if (frame.current || gesture.current) return;
    let last = performance.now();
    function tick(now: number) {
      const next = stepAir(motion.current, (now - last) / 1000, now, rows.length);
      last = now;
      selected.current[view] = rows[selectedAirIndex(next)]?.key;
      paint(next);
      frame.current = next.phase === 'idle' ? 0 : requestAnimationFrame(tick);
    }
    frame.current = requestAnimationFrame(tick);
  }, [paint, rows, view]);

  useLayoutEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    function update() {
      reduced.current = preference.matches;
      if (preference.matches && motion.current.phase !== 'idle' && !gesture.current) {
        selectImmediately(boundIndex(Math.round(motion.current.target), rows.length));
      }
    }
    update();
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, [rows.length, selectImmediately]);

  useLayoutEffect(() => {
    const root = dialog.current;
    if (!root || inactive) return;
    function scroll(event: WheelEvent) {
      event.stopPropagation();
      event.preventDefault();
      if (pending.current || gesture.current || rows.length < 2 || event.ctrlKey ||
          !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const now = performance.now();
      const delta = event.deltaMode === 1 ? event.deltaY / 3 : event.deltaMode === 2 ? event.deltaY * 3 : event.deltaY / 100;
      if (reduced.current) {
        const previous = now - wheel.current.at >= wheelQuietMs ? motion.current.position : wheel.current.target;
        const target = boundIndex(previous + delta, rows.length);
        wheel.current = { target, at: now };
        const index = Math.round(target);
        if (index !== motion.current.position) selectImmediately(index);
      } else {
        const next = wheelAir(motion.current, delta, rows.length, now);
        if (next === motion.current) return;
        motion.current = next;
        animate();
      }
    }
    root.addEventListener('wheel', scroll, { passive: false });
    return () => root.removeEventListener('wheel', scroll);
  }, [animate, inactive, rows.length, selectImmediately]);

  function select(index: number) {
    index = boundIndex(index, rows.length);
    selected.current[view] = rows[index]?.key;
    if (reduced.current || Math.abs(index - motion.current.position) < .002) selectImmediately(index);
    else {
      motion.current = aimAir(motion.current, index);
      animate();
    }
  }

  async function perform(action: () => Promise<boolean>, fallback: string, notifyRejected: boolean) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const accepted = await action();
      if (!accepted && mounted.current && notifyRejected) setError(fallback);
    } catch (e) {
      if (mounted.current) setError(message(e, fallback));
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
        setDragging(false);
        setFrozen(undefined);
      }
    }
  }

  function activate(index: number) {
    const row = rows[index];
    if (!row || gesture.current || pending.current) return;
    selectImmediately(index);
    void perform(() => latest.current.onActivate(row.item), row.item.kind === 'file'
      ? 'Couldn’t open this whiteboard.' : 'Couldn’t preview this version.', true);
  }

  function pick(index: number) {
    const active = selectedAirIndex(motion.current);
    input.current?.focus({ preventScroll: true });
    if (active === index) activate(index);
    else select(index);
  }

  function hold(event: ReactPointerEvent, row: AirRow, index: number) {
    const root = dialog.current;
    if (!root || event.button !== 0 || !event.isPrimary || pending.current || gesture.current) return;
    event.preventDefault();
    const { pointerId, clientX, clientY } = event;
    // Capture before leaving a row, even for very fast gestures. The
    // results themselves are virtualized, so capture on the stable dialog.
    root.setPointerCapture(pointerId);
    const listeners = new AbortController();
    let dragging = false;
    stopAnimation();
    setFrozen(rows);

    function release() {
      gesture.current = null;
      listeners.abort();
      if (root?.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
    }

    function cancel() {
      release();
      if (dragging) latest.current.onCancelDrag();
      if (mounted.current) {
        setDragging(false);
        setFrozen(undefined);
        if (!latest.current.inactive) animate();
      }
    }

    function move(event: PointerEvent) {
      if (event.pointerId !== pointerId || !root) return;
      if (!dragging) {
        if (Math.hypot(event.clientX - clientX, event.clientY - clientY) < 6) return;
        dragging = true;
        setError('');
        setDragging(true);
      }
      try { latest.current.onDrag(row.item, event.clientX, event.clientY); }
      catch (e) { cancel(); setError(message(e, 'Couldn’t drag this result.')); }
    }

    function up(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      const moved = Math.hypot(event.clientX - clientX, event.clientY - clientY) >= 6;
      release();
      if (dragging || moved) {
        void perform(() => latest.current.onDrop(row.item, event.clientX, event.clientY), 'Couldn’t open this pane.', false).finally(() => {
          if (mounted.current && !latest.current.inactive) animate();
        });
      } else {
        setFrozen(undefined);
        pick(index);
      }
    }

    function cancelPointer(event: PointerEvent) {
      if (event.pointerId === pointerId) cancel();
    }

    const options = { signal: listeners.signal };
    gesture.current = { cancel };
    input.current?.focus({ preventScroll: true });
    window.addEventListener('pointermove', move, options);
    window.addEventListener('pointerup', up, options);
    window.addEventListener('pointercancel', cancelPointer, options);
    window.addEventListener('blur', cancel, options);
    root.addEventListener('lostpointercapture', cancelPointer, options);
  }

  function updateQuery(value: string) {
    if (value === query) return;
    selected.current[view] = undefined;
    setError('');
    setQueries(previous => ({ ...previous, [view]: value }));
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || composition !== undefined) return;
    const key = event.key;
    const consume = () => { event.preventDefault(); event.stopPropagation(); };
    if (key === 'Escape') {
      consume();
      if (gesture.current) gesture.current.cancel();
      else if (!pending.current) onDismiss();
      return;
    }
    if (key === 'Tab') {
      const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('[data-air-tab]:not([disabled])') ?? []);
      const first = controls[0];
      const last = controls.at(-1);
      if (!controls.includes(document.activeElement as HTMLElement) || document.activeElement === (event.shiftKey ? first : last)) {
        consume();
        (event.shiftKey ? last : first)?.focus();
      }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || gesture.current || pending.current) return;
    const source = event.target as HTMLElement;
    const editor = input.current;
    const index = selectedAirIndex(motion.current);
    const move = motion.current.phase === 'selection' ? motion.current.target : index;
    const destinations: Record<string, number> = {
      ArrowUp: move - 1, ArrowDown: move + 1, Home: 0, End: rows.length - 1,
      PageUp: move - arc.slots, PageDown: move + arc.slots,
    };
    if (!event.shiftKey && Object.hasOwn(destinations, key) && !(source === editor && (key === 'Home' || key === 'End'))) {
      consume();
      editor?.focus({ preventScroll: true });
      if (rows.length) select(destinations[key]);
    } else if (key === 'Enter' && (event.repeat || !source.closest('button'))) {
      consume();
      if (!event.repeat) activate(index);
    } else if (editor && source !== editor && Array.from(key).length === 1 && !(key === ' ' && source.closest('button'))) {
      consume();
      editor.focus({ preventScroll: true });
      editor.setRangeText(key, editor.selectionStart ?? query.length, editor.selectionEnd ?? query.length, 'end');
      updateQuery(editor.value);
    }
  }

  const isFiles = view === 'switcher';
  const loading = isFiles ? !catalog : !!token && history?.token !== token;
  const loadError = isFiles ? catalogError : historyError;
  const searchLabel = isFiles ? 'Search whiteboards' : 'Search versions';
  const activeIndex = rows.length ? boundIndex(selectedAirIndex(painted), rows.length) : -1;
  const visible = visibleAirRows(painted.position, rows.length, arc.slots);
  const activeId = visible.some(row => row.index === activeIndex) ? `${listId}-${activeIndex}` : undefined;
  const variables = {
    '--air-left': `${arc.left}px`, '--air-top': `${arc.top}px`, '--air-tools-top': `${arc.toolsTop}px`,
    '--air-height': `${arc.trackHeight}px`, '--air-footer-bottom': `${arc.footerBottom}px`,
    '--air-row-width': `${arc.rowWidth}px`, '--air-row-height': `${arc.rowHeight}px`,
  } as CSSProperties;

  return <section ref={dialog} role="dialog" aria-modal={!inactive} aria-label={isFiles ? 'Whiteboards' : 'Version History'}
    className={`air-navigator${dragging ? ' air-navigator--dragging' : ''}`} style={variables} inert={inactive}
    data-workspace-controls data-air-moving={painted.phase !== 'idle'} onKeyDown={handleKey}>
    <div className="air-navigator-backdrop" aria-hidden="true" onClick={() => {
      if (!gesture.current && !pending.current) onDismiss();
    }} />
    <header className="air-navigator-tools">
      <div className="air-navigator-modes" role="group" aria-label="Navigation">
        <button type="button" className="air-navigator-mode" aria-pressed={isFiles} data-air-tab
          onClick={() => { onSelect('switcher'); input.current?.focus(); }}><Icon name="switcher" />Whiteboards</button>
        <button type="button" className="air-navigator-mode" aria-pressed={!isFiles} data-air-tab
          onClick={() => { onSelect('history'); input.current?.focus(); }}><Icon name="history" />Version History</button>
      </div>
      <label className="air-navigator-search"><Icon name="search" />
        <input ref={input} type="search" role="combobox" aria-label={searchLabel} aria-expanded="true"
          aria-controls={listId} aria-activedescendant={activeId} autoComplete="off" autoCapitalize="off" spellCheck={false}
          data-air-tab placeholder={searchLabel} value={composition ?? query}
          onCompositionStart={() => setComposition(query)}
          onCompositionEnd={event => { setComposition(undefined); updateQuery(event.currentTarget.value); }}
          onChange={event => composition !== undefined || (event.nativeEvent as InputEvent).isComposing
            ? setComposition(event.target.value) : updateQuery(event.target.value)} />
      </label>
    </header>
    <div className="air-navigator-actions">
      {onSettings && <button type="button" aria-label="Settings" aria-haspopup="dialog" data-air-tab
        aria-keyshortcuts={formatWorkspaceShortcut(settingsShortcut, isMac, true)} onClick={onSettings}><Icon name="settings" /></button>}
      <button type="button" aria-label="Close navigator" data-air-tab disabled={busy}
        onClick={onDismiss}><Icon name="close" /></button>
    </div>
    {rows.length > 1 && <svg className="air-navigator-track" aria-hidden="true"><path d={arc.path} /></svg>}
    <div id={listId} className="air-navigator-results" role="listbox" aria-label="Results" aria-busy={loading && !loadError}>
      {visible.map(({ index, offset, opacity }) => {
        const row = rows[index];
        const { x, y } = arc.point(offset);
        const emphasis = airEmphasis(painted.position, painted.velocity, index);
        return <button key={row.key} id={`${listId}-${index}`} type="button" role="option" data-air-result={index}
          className="air-navigator-result" tabIndex={-1} aria-selected={index === activeIndex} aria-posinset={index + 1}
          aria-setsize={rows.length} aria-label={`${row.title}, ${row.subtitle}`} title={row.subtitle}
          onPointerDown={event => hold(event, row, index)} onClick={event => { if (event.detail === 0) pick(index); }}
          style={{ '--air-x': `${x}px`, '--air-y': `${y}px`, '--air-emphasis': emphasis,
            opacity, pointerEvents: opacity > .3 ? undefined : 'none' } as CSSProperties}>
          <span className="air-navigator-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
          <span className="air-navigator-dot" aria-hidden="true" />
          <span className="air-navigator-copy">
            <span className="air-navigator-name" dir="auto">{row.title}</span>
            {row.subtitle !== row.title && <span className="air-navigator-detail" dir="auto">{row.subtitle}</span>}
          </span>
        </button>;
      })}
    </div>
    {!rows.length && !loadError && <p className="air-navigator-empty" role="status">
      {loading ? (isFiles ? 'Loading whiteboards…' : 'Loading versions…')
        : query.trim() ? (isFiles ? 'No matching whiteboards' : 'No matching versions')
        : isFiles ? 'No whiteboards yet' : 'No versions yet'}
    </p>}
    <footer className="air-navigator-footer">
      <span className="air-navigator-count">{rows.length ? `${activeIndex + 1} of ${rows.length}` : '0 results'}</span>
      <button type="button" className="air-navigator-confirm" data-air-tab disabled={activeIndex < 0 || busy}
        onClick={() => activate(selectedAirIndex(motion.current))}>{isFiles ? 'Open' : 'Preview'}<span aria-hidden="true">↵</span></button>
      {(error || loadError) ? <p className="air-navigator-notice" role="alert">{error || loadError}</p>
        : (isFiles && !!catalog?.unavailableFolders.length) && <p className="air-navigator-notice" role="status"
          title={catalog.unavailableFolders.join('\n')}>Some added folders are unavailable.</p>}
    </footer>
  </section>;
}
