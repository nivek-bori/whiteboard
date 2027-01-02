import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import type { BoardVersion } from '../../shared/board-history';
import { searchBoardCatalog, type BoardCatalog, type BoardCatalogEntry } from '../../shared/board-library';
import {
  aimAir, airArc, boundIndex, selectedAirIndex, spinAir, spinStopIndex, stepAir, stillAir, wheelAir, type AirMotion,
} from './air-motion';
import { airPresentation, airRowGeometry, keepsAirMotion, sameAirPresentation } from './air-frame';
import './air-navigator.css';

export type AirItem = { kind: 'file'; entry: BoardCatalogEntry } | { kind: 'version'; entry: BoardVersion; token: string; ownerPath: string[] };
type AirView = 'switcher' | 'history';

interface AirNavigatorProps {
  view: AirView;
  token: string;
  ownerPath: string[];
  sequence: number;
  inactive: boolean;
  onSelect(view: AirView): void;
  onDismiss(): void;
  onActivate(item: AirItem): Promise<boolean>;
  onDrag(item: AirItem, x: number, y: number): void;
  onDrop(item: AirItem, x: number, y: number): Promise<boolean>;
  onCancelDrag(): void;
}

interface AirRow { key: string; title: string; subtitle: string; item: AirItem }
interface AirGesture { cancel(): void }
type AirArc = ReturnType<typeof airArc>;
interface AirViewport { rows: AirRow[]; arc: AirArc; view: AirView; scope: string }
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const normalizeSearch = (value: string) => value.trim().normalize('NFC').toLowerCase();

function message(error: unknown, fallback: string) {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return text.replace(/^Error invoking remote method .*?: Error: /, '') || fallback;
}

function queueListing<T>(load: () => Promise<T>, accept: (listing: T) => void, fail: (error: unknown) => void) {
  let active = true;
  let running = false;
  let queued = false;
  async function drain() {
    running = true;
    do {
      queued = false;
      try {
        const listing = await load();
        if (active) accept(listing);
      } catch (error) {
        if (active) fail(error);
      }
    } while (active && queued);
    running = false;
  }
  return {
    refresh() {
      if (!active) return;
      if (running) queued = true;
      else void drain();
    },
    dispose() { active = false; },
  };
}

function sameCatalog(a: BoardCatalog | undefined, b: BoardCatalog) {
  return a === b || !!a && a.entries.length === b.entries.length &&
    a.unavailableFolders.length === b.unavailableFolders.length &&
    b.unavailableFolders.every((folder, index) => folder === a.unavailableFolders[index]) &&
    b.entries.every((entry, index) => {
      const previous = a.entries[index];
      return entry === previous || entry.path === previous.path && entry.filename === previous.filename &&
        entry.displayPath === previous.displayPath && entry.current === previous.current && entry.folder === previous.folder;
    });
}

function sameVersions(a: BoardVersion[], b: BoardVersion[]) {
  return a === b || a.length === b.length && b.every((entry, index) => {
    const previous = a[index];
    return entry === previous || entry.id === previous.id && entry.frame === previous.frame &&
      entry.name === previous.name && entry.kind === previous.kind && entry.time === previous.time;
  });
}

const icons = {
  switcher: <path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  history: <path d="M3 11a9 9 0 1 1 2.6 7.4M3 5v6h6m3-4v5l3 2" />,
  search: <><circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" /></>,
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true">{icons[name]}</svg>;
}

export function AirNavigator(props: AirNavigatorProps) {
  const { view, token, sequence, inactive, onSelect, onDismiss } = props;
  const scope = JSON.stringify([token, props.ownerPath]);
  const latest = useRef(props);
  latest.current = props;
  const dialog = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  const gesture = useRef<AirGesture | null>(null);
  const clickedAway = useRef(false);
  const listId = useId();
  const [catalog, setCatalog] = useState<BoardCatalog>();
  const [catalogError, setCatalogError] = useState('');
  const [history, setHistory] = useState<{ scope: string; ownerPath: string[]; entries: BoardVersion[] }>();
  const lastHistory = useRef<typeof history>(undefined);
  const refreshHistory = useRef<() => void>(undefined);
  const [historyError, setHistoryError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [frozen, setFrozen] = useState<Pick<AirViewport, 'rows' | 'view' | 'scope'>>();
  const [queries, setQueries] = useState<Record<AirView, string>>({ switcher: '', history: '' });
  const [composition, setComposition] = useState<string>();
  const selected = useRef<Partial<Record<AirView, string>>>({});
  const motion = useRef<AirMotion>(stillAir(0));
  const frame = useRef(0);
  const steppedAt = useRef(0);
  const reduced = useRef(false);
  const [arc, setArc] = useState(() => airArc(800, 600));
  const [presentation, setPresentation] = useState(() => airPresentation(stillAir(0), 0, arc.slots));
  const committed = useRef(presentation);
  const viewport = useRef<AirViewport>({ rows: [], arc, view, scope });
  const painted = useRef<{ rows: AirRow[]; arc: AirArc; position: number }>(undefined);
  const rowStyles = useRef(new WeakMap<Element, ReturnType<typeof airRowGeometry>>());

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
    let width = -1;
    let height = -1;
    const measure = () => {
      const { clientWidth, clientHeight } = root;
      if (width === clientWidth && height === clientHeight) return;
      width = clientWidth;
      height = clientHeight;
      setArc(airArc(width, height));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let snapshot: BoardCatalog | undefined;
    let error = '';
    const { refresh, dispose } = queueListing(() => window.boardLibrary.list(), listing => {
      if (!sameCatalog(snapshot, listing)) {
        snapshot = listing;
        setCatalog(listing);
      }
      if (error) {
        error = '';
        setCatalogError('');
      }
    }, cause => {
      const next = message(cause, 'Couldn’t load whiteboards.');
      if (next !== error) {
        error = next;
        setCatalogError(next);
      }
    });
    const unsubscribe = window.boardLibrary.onRefresh(refresh);
    window.addEventListener('focus', refresh);
    void refresh();
    return () => {
      dispose();
      unsubscribe();
      window.removeEventListener('focus', refresh);
    };
  }, []);

  useEffect(() => {
    if (view !== 'history' || !token) return;
    let error = '';
    setHistoryError('');
    const { ownerPath } = latest.current;
    const { refresh, dispose } = queueListing(() => window.boardHistory.list(token, ownerPath), entries => {
      const previous = lastHistory.current;
      if (previous?.scope !== scope || !sameVersions(previous.entries, entries)) {
        const snapshot = { scope, ownerPath, entries };
        lastHistory.current = snapshot;
        setHistory(snapshot);
      }
      if (error) {
        error = '';
        setHistoryError('');
      }
    }, cause => {
      const next = message(cause, 'Couldn’t load version history.');
      if (next !== error) {
        error = next;
        setHistoryError(next);
      }
    });
    refreshHistory.current = refresh;
    return () => { dispose(); refreshHistory.current = undefined; };
  }, [view, token, scope]);

  useEffect(() => {
    refreshHistory.current?.();
  }, [view, scope, sequence]);

  const query = queries[view];
  const files = useMemo(() => searchBoardCatalog(catalog?.entries ?? [], queries.switcher).map((entry): AirRow => ({
    key: entry.path, title: entry.filename.replace(/\.whiteboard$/i, ""), subtitle: entry.displayPath ?? entry.path, item: { kind: 'file', entry },
  })), [catalog, queries.switcher]);
  const versionRows = useMemo(() => {
    if (history?.scope !== scope) return [];
    return history.entries.map(entry => {
      const subtitle = dates.format(entry.time);
      const row: AirRow = { key: `${scope}:${entry.id}`, title: entry.name, subtitle,
        item: { kind: 'version', entry, token, ownerPath: history.ownerPath } };
      return { row, search: normalizeSearch(`${entry.name} ${subtitle}`) };
    });
  }, [history, token, scope]);
  const versions = useMemo(() => {
    const term = normalizeSearch(queries.history);
    return versionRows.filter(entry => entry.search.includes(term)).map(entry => entry.row);
  }, [queries.history, versionRows]);
  const rows = frozen?.view === view && frozen.scope === scope ? frozen.rows : view === 'switcher' ? files : versions;

  const paint = useCallback((next: AirMotion, sync = false) => {
    motion.current = next;
    const { rows, arc } = viewport.current;
    const layout = airPresentation(next, rows.length, arc.slots);
    if (!sameAirPresentation(layout, committed.current)) {
      // Commit a row-window or selection change before the browser can hit-test
      // these coordinates. The layout effect paints newly mounted rows.
      if (sync) flushSync(() => setPresentation(layout));
      else setPresentation(layout);
      return;
    }
    const previous = painted.current;
    if (previous?.position === next.position && previous.arc === arc && previous.rows === rows) return;
    const buttons = results.current?.children;
    if (!buttons) return;

    for (let slot = 0; slot < buttons.length; slot++) {
      const button = buttons[slot] as HTMLButtonElement;
      const geometry = airRowGeometry(next.position, layout.start + slot, arc);
      const prior = rowStyles.current.get(button);
      if (prior?.x !== geometry.x) button.style.setProperty('--air-x', `${geometry.x}px`);
      if (prior?.y !== geometry.y) button.style.setProperty('--air-y', `${geometry.y}px`);
      if (prior?.emphasis !== geometry.emphasis) button.style.setProperty('--air-emphasis', String(geometry.emphasis));
      if (prior?.opacity !== geometry.opacity) button.style.opacity = String(geometry.opacity);
      if ((prior?.interactive ?? true) !== geometry.interactive) button.style.pointerEvents = geometry.interactive ? '' : 'none';
      rowStyles.current.set(button, geometry);
    }
    painted.current = { position: next.position, arc, rows };
  }, []);

  const selectImmediately = useCallback((position: number) => {
    stopAnimation();
    const { rows, view } = viewport.current;
    const next = stillAir(position);
    selected.current[view] = rows[selectedAirIndex(next)]?.key;
    paint(next);
  }, [paint, stopAnimation]);

  const stopSpin = useCallback(() => {
    if (motion.current.spin) selectImmediately(spinStopIndex(motion.current));
  }, [selectImmediately]);

  useLayoutEffect(() => {
    function release(event: Event) {
      const spin = motion.current.spin;
      if (!spin) return;
      const held = spin.direction < 0 ? 'ArrowUp' : 'ArrowDown';
      if (event instanceof globalThis.KeyboardEvent && (event.type === 'keyup') !== (event.key === held)) return;
      stopSpin();
    }
    const listeners = new AbortController();
    window.addEventListener('keydown', release, { capture: true, signal: listeners.signal });
    window.addEventListener('keyup', release, { capture: true, signal: listeners.signal });
    window.addEventListener('blur', release, { signal: listeners.signal });
    return () => listeners.abort();
  }, [stopSpin]);

  useLayoutEffect(() => {
    const previous = viewport.current;
    viewport.current = { rows, view, scope, arc };
    if (committed.current.start !== presentation.start || committed.current.end !== presentation.end) {
      painted.current = undefined;
    }
    committed.current = presentation;
    const key = selected.current[view];
    if (previous.view !== view || (view === 'history' && previous.scope !== scope) ||
        (previous.rows !== rows && (key === undefined || !keepsAirMotion(motion.current, previous.rows, rows)))) {
      selectImmediately(Math.max(0, rows.findIndex(row => row.key === key)));
    } else {
      paint(motion.current);
    }
  }, [arc, paint, presentation, rows, selectImmediately, scope, view]);

  useLayoutEffect(() => {
    gesture.current?.cancel();
    if (inactive) {
      stopSpin();
      stopAnimation();
      const current = motion.current;
      paint(stillAir(current.phase === 'selection' ? current.target : current.position));
    } else input.current?.focus({ preventScroll: true });
    setComposition(undefined);
  }, [view, scope, inactive, paint, stopAnimation, stopSpin]);

  useLayoutEffect(() => { setError(''); }, [view, token, scope]);

  const animate = useCallback((start = performance.now()) => {
    if (frame.current || gesture.current || motion.current.phase === 'idle') return;
    if (reduced.current) {
      selectImmediately(boundIndex(motion.current.target, viewport.current.rows.length));
      return;
    }
    steppedAt.current = start;
    function tick() {
      const now = performance.now();
      const currentFrame = frame.current;
      const { rows, view } = viewport.current;
      const previous = motion.current;
      const next = stepAir(previous, (now - steppedAt.current) / 1000, rows.length);
      steppedAt.current = now;
      if (next !== previous) {
        const index = selectedAirIndex(next);
        if (index !== selectedAirIndex(previous)) selected.current[view] = rows[index]?.key;
        paint(next, true);
      }
      if (frame.current === currentFrame) {
        frame.current = motion.current.phase === 'idle' ? 0 : requestAnimationFrame(tick);
      }
    }
    frame.current = requestAnimationFrame(tick);
  }, [paint, selectImmediately]);

  useLayoutEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    function update() {
      reduced.current = preference.matches;
      if (preference.matches) stopSpin();
      if (preference.matches && motion.current.phase !== 'idle' && !gesture.current) {
        selectImmediately(boundIndex(motion.current.target, rows.length));
      }
    }
    update();
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, [rows.length, selectImmediately, stopSpin]);

  useLayoutEffect(() => {
    const root = dialog.current;
    if (!root || inactive) return;
    function scroll(event: WheelEvent) {
      event.stopPropagation();
      event.preventDefault();
      const { rows, view } = viewport.current;
      const wheelDelta = event.shiftKey && Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (pending.current || gesture.current || rows.length < 2 ||
          !wheelDelta || (!event.shiftKey && Math.abs(event.deltaX) > Math.abs(event.deltaY))) return;
      const now = performance.now();
      const delta = event.deltaMode === 1 ? wheelDelta / 3 : event.deltaMode === 2 ? wheelDelta * 3 : wheelDelta / 100;
      const previous = motion.current;
      // Apply the elapsed time to the old wheel target before changing it.
      const current = frame.current && previous.phase === 'wheel'
        ? stepAir(previous, (now - steppedAt.current) / 1000, rows.length)
        : previous;
      const next = wheelAir(current, delta, rows.length, reduced.current);
      if (next === previous) return;
      steppedAt.current = now;
      selected.current[view] = rows[selectedAirIndex(next)]?.key;
      paint(next, true);
      if (next.phase === 'idle') stopAnimation();
      else animate(now);
    }
    root.addEventListener('wheel', scroll, { passive: false });
    return () => root.removeEventListener('wheel', scroll);
  }, [animate, inactive, paint, stopAnimation]);

  function select(index: number) {
    index = boundIndex(index, rows.length);
    selected.current[view] = rows[index]?.key;
    if (reduced.current || Math.abs(index - motion.current.position) < .002) selectImmediately(index);
    else {
      const next = aimAir(motion.current, index);
      if (next === motion.current) return;
      paint(next);
      animate();
    }
  }

  function spin(direction: -1 | 1) {
    const next = spinAir(motion.current, direction);
    if (next === motion.current) return;
    paint(next);
    animate();
  }

  function escape() {
    if (gesture.current) gesture.current.cancel();
    else if (!pending.current) onDismiss();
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
    stopSpin();
    stopAnimation();
    setFrozen({ rows, view, scope });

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

    function loseCapture(event: PointerEvent) {
      if (event.target === root && event.buttons === 0) cancelPointer(event);
    }

    const options = { capture: true, signal: listeners.signal };
    gesture.current = { cancel };
    input.current?.focus({ preventScroll: true });
    window.addEventListener('pointermove', move, options);
    window.addEventListener('pointerup', up, options);
    window.addEventListener('pointercancel', cancelPointer, options);
    window.addEventListener('blur', cancel, options);
    root.addEventListener('lostpointercapture', loseCapture, options);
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
      escape();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || gesture.current || pending.current) return;
    const source = event.target as HTMLElement;
    const editor = input.current;
    const index = selectedAirIndex(motion.current);
    const destinations: Record<string, number> = {
      ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: rows.length - 1,
      PageUp: index - arc.slots, PageDown: index + arc.slots,
    };
    if (!event.shiftKey && Object.hasOwn(destinations, key) && !(source === editor && (key === 'Home' || key === 'End'))) {
      consume();
      editor?.focus({ preventScroll: true });
      if (!rows.length) return;
      if (event.repeat && !reduced.current && (key === 'ArrowUp' || key === 'ArrowDown')) spin(key === 'ArrowUp' ? -1 : 1);
      else select(destinations[key]);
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
  const loading = isFiles ? !catalog : !!token && history?.scope !== scope;
  const loadError = isFiles ? catalogError : historyError;
  const totalCount = isFiles ? catalog?.entries.length : history?.scope === scope ? history.entries.length : 0;
  const searchLabel = isFiles ? 'Search whiteboards' : 'Search versions';
  const activeIndex = rows.length ? boundIndex(presentation.activeIndex, rows.length) : -1;
  const visible = rows.slice(presentation.start, presentation.end);
  const activeId = activeIndex >= presentation.start && activeIndex < presentation.start + visible.length
    ? `${listId}-${activeIndex}` : undefined;
  const digits = Math.max(2, String(totalCount ?? 0).length);
  const variables = useMemo(() => ({
    '--air-left': `${arc.left}px`, '--air-top': `${arc.top}px`, '--air-tools-top': `${arc.toolsTop}px`,
    '--air-height': `${arc.trackHeight}px`, '--air-footer-bottom': `${arc.footerBottom}px`,
    '--air-row-width': `${arc.rowWidth}px`, '--air-row-height': `${arc.rowHeight}px`,
    '--air-center-x': `${arc.center.x}px`, '--air-center-y': `${arc.top + arc.center.y}px`,
    '--air-confirm-from': `${arc.confirmFrom}px`, '--air-tools-width': `${arc.toolsWidth}px`, '--air-fade': `${arc.fade}px`,
    '--air-digits': digits,
  } as CSSProperties), [arc, digits]);

  return <section ref={dialog} role="dialog" aria-label={isFiles ? 'Whiteboards' : 'Version History'}
    className={`air-navigator${dragging ? ' air-navigator--dragging' : ''}`} style={variables} inert={inactive}
    data-workspace-controls data-air-moving={presentation.moving} onKeyDown={handleKey}
    onPointerDown={event => {
      clickedAway.current = event.button === 0 && !(event.target as Element).closest('button, label, .air-navigator-modes');
    }}
    onClick={() => {
      if (clickedAway.current) escape();
      clickedAway.current = false;
    }}>
    <div className="air-navigator-backdrop" aria-hidden="true" />
    <header className="air-navigator-tools">
      <div className="air-navigator-modes" role="group" aria-label="Navigation">
        <button type="button" className="air-navigator-mode" aria-pressed={isFiles}
          onClick={() => { onSelect('switcher'); input.current?.focus(); }}><Icon name="switcher" />Whiteboards</button>
        <button type="button" className="air-navigator-mode" aria-pressed={!isFiles}
          onClick={() => { onSelect('history'); input.current?.focus(); }}><Icon name="history" />Version History</button>
      </div>
      <label className="air-navigator-search"><Icon name="search" />
        <input ref={input} type="search" role="combobox" aria-label={searchLabel} aria-expanded="true"
          aria-controls={listId} aria-activedescendant={activeId} autoComplete="off" autoCapitalize="off" spellCheck={false}
          placeholder={searchLabel} value={composition ?? query}
          onCompositionStart={() => setComposition(query)}
          onCompositionEnd={event => { setComposition(undefined); updateQuery(event.currentTarget.value); }}
          onChange={event => composition !== undefined || (event.nativeEvent as InputEvent).isComposing
            ? setComposition(event.target.value) : updateQuery(event.target.value)} />
      </label>
    </header>
    <svg className="air-navigator-track" aria-hidden="true"><path d={arc.path} /></svg>
    <div ref={results} id={listId} className="air-navigator-results" role="listbox" aria-label="Results" aria-busy={loading && !loadError}>
      {visible.map((row, slot) => {
        const index = presentation.start + slot;
        return <button key={row.key} id={`${listId}-${index}`} type="button" role="option" data-air-result={index}
          className="air-navigator-result" tabIndex={-1} aria-selected={index === activeIndex} aria-posinset={index + 1}
          aria-setsize={rows.length} aria-label={`${row.title}, ${row.subtitle}`} title={row.subtitle}
          onPointerDown={event => hold(event, row, index)} onClick={event => { if (event.detail === 0) pick(index); }}>
          <span className="air-navigator-dot" aria-hidden="true" />
          <span className="air-navigator-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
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
      <button type="button" className="air-navigator-confirm" disabled={activeIndex < 0 || busy}
        onClick={() => activate(selectedAirIndex(motion.current))}>{isFiles ? 'Open' : 'Preview'}<span aria-hidden="true">↵</span></button>
      {(error || loadError) ? <p className="air-navigator-notice" role="alert">{error || loadError}</p>
        : (isFiles && !!catalog?.unavailableFolders.length) && <p className="air-navigator-notice" role="status"
          title={catalog.unavailableFolders.join('\n')}>Some added folders are unavailable.</p>}
    </footer>
  </section>;
}
