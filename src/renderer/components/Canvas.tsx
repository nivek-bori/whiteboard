import {
  forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
} from 'react';
import { validateBoard, type Board } from '../../shared/board';
import { addBox, canConnect, connect, removeEntity, updateBox } from '../../shared/commands';
import {
  clipArrow, fitCamera, screenToWorld as toWorld, worldToScreen as toScreen, zoomAt,
  type Camera, type Point, type Rect,
} from '../../shared/geometry';
import { CanvasControls } from '../editor/CanvasControls';
import {
  clampCoordinate, DRAG_THRESHOLD, transformBox, withBoxOverride,
  type Draft, type Gesture, type HandleSide, type Tool,
} from '../editor/gestures';
import {
  clamp, displayText, isValidDraftLength, MAX_BOX_WIDTH, MAX_TEXT_LENGTH, measureBoxes,
  MIN_BOX_WIDTH, type BoxLayoutCache, type PositionedBox,
} from '../editor/layout';
import {
  arrowPath, freeArrowPath, getVisibleArrows, hitArrow, hitBox, initialCamera,
} from '../editor/viewport';
import './canvas.css';

export type CanvasProps = { onCommit(board: Board): void; onActivity(active: boolean): void };
export type CanvasHandle = {
  load(board: Board, fit: boolean): void;
  finish(): boolean;
  isPointerActive(): boolean;
  focus(): void;
  applyCodexEdit(board: Board): boolean;
  zoomStep(direction: 'in' | 'out'): void;
};

const emptyBoard: Board = { schemaVersion: 1, boxes: {}, arrows: {} };
const handles = ['left', 'right'] as const;
const toolKeys = { v: 'select', h: 'hand', a: 'arrow', t: 'text' } as const;

function hasEntity(board: Board, id: string): boolean {
  return Object.hasOwn(board.boxes, id) || Object.hasOwn(board.arrows, id);
}

function boundsStyle({ x, y, w, h }: Rect) {
  return { left: x, top: y, width: w, height: h };
}

function handleCenter(rect: Rect, side: HandleSide, camera: Camera): Point {
  return toScreen({ x: side === 'left' ? rect.x : rect.x + rect.w, y: rect.y + rect.h / 2 }, camera);
}

function ScreenOutline({ rect, camera, className = 'wb-outline' }: { rect: Rect; camera: Camera; className?: string }) {
  const { x, y } = toScreen(rect, camera);
  return <rect className={className} x={x} y={y} width={rect.w * camera.scale} height={rect.h * camera.scale} />;
}

export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas({ onCommit, onActivity }, ref) {
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const boardRef = useRef(emptyBoard);
  const selectionRef = useRef<string | null>(null);
  const toolRef = useRef<Tool>('select');
  const draftRef = useRef<Draft | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const cameraRef = useRef(initialCamera);
  const activityRef = useRef(false);
  const composingRef = useRef(false);
  const spaceRef = useRef(false);
  const suppressDoubleClickRef = useRef(false);
  const fitPending = useRef(false);
  const undo = useRef<Board[]>([]);
  const redo = useRef<Board[]>([]);
  const cache = useRef<BoxLayoutCache>(new Map());
  const layoutRef = useRef<PositionedBox[]>([]);
  const zoomOpenRef = useRef(false);

  const [board, setBoard] = useState(emptyBoard);
  const [selection, setSelection] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [camera, setCamera] = useState(initialCamera);
  const [space, setSpace] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [fontReady, setFontReady] = useState(false);
  const [layout, setLayout] = useState<PositionedBox[]>([]);

  const movedBox = gesture?.kind === 'move' || gesture?.kind === 'resize' ? gesture.current : undefined;
  const overrideId = draft?.id ?? (movedBox && (gesture?.kind === 'move' || gesture?.kind === 'resize') ? gesture.id : undefined);
  const overrideBox = draft?.box ?? movedBox;
  const scene = useMemo(
    () => overrideId && overrideBox ? withBoxOverride(board, overrideId, overrideBox) : board,
    [board, overrideId, overrideBox],
  );
  const arrows = useMemo(() => getVisibleArrows(board, layout), [board, layout]);
  const selectedBox = tool === 'select' ? layout.find(({ id }) => id === selection) : undefined;
  const arrowDrag = gesture?.kind === 'arrow' ? gesture : undefined;
  const source = arrowDrag && layout.find(({ id }) => id === arrowDrag.source);
  const target = arrowDrag?.target && layout.find(({ id }) => id === arrowDrag.target);
  const boundPreview = source && target && clipArrow(source.rect, target.rect);
  const previewPath = boundPreview ? arrowPath(boundPreview)
    : source && arrowDrag?.cursor && !target ? freeArrowPath(source.rect, arrowDrag.cursor) : undefined;
  const draftLayout = draft && layout.find(({ id }) => id === draft.id);
  const draftId = draftLayout?.id;
  const draftTooLong = draft !== null && !isValidDraftLength(draft.box.text);

  function reportActivity() {
    const active = draftRef.current !== null || gestureRef.current !== null;
    if (activityRef.current !== active) {
      activityRef.current = active;
      onActivity(active);
    }
  }

  function select(id: string | null) {
    selectionRef.current = id;
    setSelection(id);
  }

  function choose(next: Tool) {
    toolRef.current = next;
    setTool(next);
  }

  function showZoom(open: boolean) {
    zoomOpenRef.current = open;
    setZoomOpen(open);
  }

  function changeCamera(next: Camera) {
    cameraRef.current = next;
    setCamera(next);
  }

  function changeDraft(next: Draft | null) {
    draftRef.current = next;
    setDraft(next);
    reportActivity();
  }

  function changeGesture(next: Gesture | null) {
    gestureRef.current = next;
    setGesture(next);
    reportActivity();
  }

  function replaceBoard(next: Board) {
    boardRef.current = next;
    setBoard(next);
    const currentSelection = selectionRef.current;
    if (currentSelection !== null && !hasEntity(next, currentSelection)) select(null);
  }

  function commit(next: Board) {
    const previous = boardRef.current;
    if (next === previous) return;
    undo.current.push(previous);
    redo.current.length = 0;
    replaceBoard(next);
    onCommit(next);
  }

  function stepHistory(steps: Board[], reverse: Board[]) {
    const next = steps.pop();
    if (!next) return;
    reverse.push(boardRef.current);
    replaceBoard(next);
    onCommit(next);
  }

  function focusViewport() {
    viewportRef.current?.focus({ preventScroll: true });
  }

  function updateDraftText(text: string) {
    const current = draftRef.current;
    if (current && current.box.text !== text) changeDraft({ ...current, box: { ...current.box, text } });
  }

  function newDraft(start: Point, end?: Point) {
    const width = end && clamp(Math.abs(end.x - start.x), MIN_BOX_WIDTH, MAX_BOX_WIDTH);
    const x = end ? Math.min(start.x, end.x) : start.x;
    select(null);
    changeDraft({
      id: 'b_' + crypto.randomUUID(),
      box: {
        x: clampCoordinate(x), y: clampCoordinate(start.y), text: '',
        ...(width === undefined ? {} : { width }),
      },
      isNew: true,
    });
  }

  function editDraft(id: string) {
    const current = boardRef.current;
    if (!Object.hasOwn(current.boxes, id)) return;
    select(id);
    changeDraft({ id, box: current.boxes[id], isNew: false });
  }

  function finishDraft(focus: boolean): boolean {
    const current = draftRef.current;
    if (!current) return true;
    if (composingRef.current || !isValidDraftLength(current.box.text)) return false;
    if (current.box.text.trim() !== '') {
      const previous = boardRef.current;
      commit(current.isNew ? addBox(previous, current.id, current.box)
        : updateBox(previous, current.id, { text: current.box.text }));
      select(current.id);
    }
    choose('select');
    changeDraft(null);
    if (focus) focusViewport();
    return true;
  }

  function cancelDraft() {
    composingRef.current = false;
    choose('select');
    changeDraft(null);
    focusViewport();
  }

  function measure(measuredBoard: Board): PositionedBox[] {
    if (!mirrorRef.current) return [];
    const next = measureBoxes(measuredBoard, mirrorRef.current, cache.current);
    layoutRef.current = next;
    setLayout(next);
    return next;
  }

  function fit(view = layoutRef.current) {
    const viewport = viewportRef.current;
    if (viewport) {
      changeCamera(fitCamera(view.map(({ rect }) => rect), { w: viewport.clientWidth, h: viewport.clientHeight }));
    }
  }

  useLayoutEffect(() => {
    let subscribed = true;
    const markReady = () => { if (subscribed) setFontReady(true); };
    void document.fonts.load('400 24px "Shantell Sans"').then(markReady, markReady);
    return () => { subscribed = false; };
  }, []);

  useLayoutEffect(() => {
    if (!fontReady) return;
    const next = measure(scene);
    if (fitPending.current) {
      fitPending.current = false;
      fit(next);
    }
  }, [fontReady, scene]);

  useLayoutEffect(() => {
    const textarea = editorRef.current;
    if (draftId && textarea) {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }, [draftId]);

  function clientToLocal(clientX: number, clientY: number): Point {
    const bounds = viewportRef.current?.getBoundingClientRect();
    return { x: clientX - (bounds?.left ?? 0), y: clientY - (bounds?.top ?? 0) };
  }

  function releasePointer(pointerId: number) {
    const viewport = viewportRef.current;
    if (viewport?.hasPointerCapture(pointerId)) viewport.releasePointerCapture(pointerId);
  }

  function clearGesture() {
    const current = gestureRef.current;
    if (!current) return;
    changeGesture(null);
    releasePointer(current.pointerId);
  }

  function load(next: Board, fitCamera: boolean) {
    const previousGesture = gestureRef.current;
    gestureRef.current = null;
    setGesture(null);
    if (previousGesture) releasePointer(previousGesture.pointerId);
    draftRef.current = null;
    composingRef.current = false;
    setDraft(null);
    undo.current.length = 0;
    redo.current.length = 0;
    replaceBoard(next);
    fitPending.current = fitCamera && !fontReady;
    if (fontReady) {
      const nextLayout = measure(next);
      if (fitCamera) fit(nextLayout);
    }
    reportActivity();
  }

  useImperativeHandle(ref, () => ({
    load,
    focus: focusViewport,
    zoomStep,
    applyCodexEdit(next) {
      if (gestureRef.current || draftRef.current || composingRef.current) return false;
      validateBoard(next);
      commit(next);
      return true;
    },
    finish: () => gestureRef.current === null && finishDraft(true),
    isPointerActive: () => gestureRef.current !== null,
  }));

  function handleAt(point: Point): { box: PositionedBox; side: HandleSide } | undefined {
    const box = layoutRef.current.find(({ id }) => id === selectionRef.current);
    if (!box) return;
    let result: { box: PositionedBox; side: HandleSide } | undefined;
    let nearest = Infinity;
    for (const side of handles) {
      const center = handleCenter(box.rect, side, cameraRef.current);
      const dx = Math.abs(center.x - point.x);
      if (dx <= 6 && Math.abs(center.y - point.y) <= 10 && dx < nearest) {
        nearest = dx;
        result = { box, side };
      }
    }
    return result;
  }

  function pointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary || draftRef.current || gestureRef.current) return;
    suppressDoubleClickRef.current = false;
    focusViewport();
    event.preventDefault();
    const start = clientToLocal(event.clientX, event.clientY);
    const currentCamera = cameraRef.current;
    const common = { pointerId: event.pointerId, start, camera: currentCamera, dragging: false };

    if (toolRef.current === 'hand' || spaceRef.current) {
      changeGesture({ ...common, kind: 'pan' });
      return;
    }

    const world = toWorld(start, currentCamera);
    const currentLayout = layoutRef.current;
    const box = hitBox(currentLayout, world);
    if (toolRef.current === 'arrow') {
      if (box) changeGesture({ ...common, kind: 'arrow', source: box.id });
      return;
    }

    const currentArrows = getVisibleArrows(boardRef.current, currentLayout);
    if (toolRef.current === 'text') {
      if (!box && hitArrow(currentArrows, world, currentCamera.scale) === undefined) {
        changeGesture({ ...common, kind: 'text' });
      }
      return;
    }

    const handle = handleAt(start);
    if (handle) {
      changeGesture({
        ...common, kind: 'resize', id: handle.box.id, original: handle.box.box,
        rect: handle.box.rect, side: handle.side,
      });
    } else if (box) {
      select(box.id);
      changeGesture({ ...common, kind: 'move', id: box.id, original: box.box });
    } else {
      select(hitArrow(currentArrows, world, currentCamera.scale) ?? null);
    }
  }

  function advanceGesture(event: PointerEvent, takeCapture: boolean): Gesture | null {
    const current = gestureRef.current;
    if (!current || current.pointerId !== event.pointerId) return null;
    const cursor = clientToLocal(event.clientX, event.clientY);
    const dx = cursor.x - current.start.x;
    const dy = cursor.y - current.start.y;
    const distance = current.kind === 'text' ? Math.abs(dx) : Math.hypot(dx, dy);
    if (!current.dragging && distance < DRAG_THRESHOLD) return current;

    if (!current.dragging && takeCapture) {
      try {
        viewportRef.current?.setPointerCapture(event.pointerId);
      } catch {
        // The pointer may have left the window before capture. The window handlers still can finish it.
      }
    }
    const dragged = { ...current, dragging: true };
    suppressDoubleClickRef.current = true;
    const cameraAtStart = current.camera;
    const worldCursor = toWorld(cursor, cameraAtStart);

    switch (dragged.kind) {
      case 'pan':
        changeCamera({ ...cameraAtStart, x: cameraAtStart.x + dx, y: cameraAtStart.y + dy });
        return dragged;
      case 'move':
      case 'resize':
        return { ...dragged, current: transformBox(dragged, dx / cameraAtStart.scale, dy / cameraAtStart.scale) };
      case 'text':
        return { ...dragged, current: worldCursor };
      case 'arrow': {
        const candidate = hitBox(layoutRef.current, worldCursor);
        const targetId = candidate && canConnect(boardRef.current, dragged.source, candidate.id) ? candidate.id : undefined;
        return { ...dragged, cursor: worldCursor, target: targetId };
      }
    }
  }

  function pointerMove(event: PointerEvent) {
    const next = advanceGesture(event, true);
    if (next && next !== gestureRef.current) changeGesture(next);
  }

  function pointerUp(event: PointerEvent) {
    if (event.button !== 0) return;
    const current = advanceGesture(event, false);
    if (!current) return;
    const previous = boardRef.current;
    if ((current.kind === 'move' || current.kind === 'resize') && current.current) {
      const { x, y, width } = current.current;
      commit(updateBox(previous, current.id, width === undefined ? { x, y } : { x, y, width }));
    } else if (current.kind === 'arrow' && current.target) {
      commit(connect(previous, 'a_' + crypto.randomUUID(), current.source, current.target));
    } else if (current.kind === 'text') {
      newDraft(toWorld(current.start, current.camera), current.current);
    }
    clearGesture();
  }

  function doubleClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.button !== 0 || draftRef.current || suppressDoubleClickRef.current || spaceRef.current) return;
    const active = toolRef.current;
    if (active !== 'select' && active !== 'text') return;
    const currentCamera = cameraRef.current;
    const world = toWorld(clientToLocal(event.clientX, event.clientY), currentCamera);
    const currentLayout = layoutRef.current;
    const box = hitBox(currentLayout, world);
    if (box) editDraft(box.id);
    else if (active === 'select' && !hitArrow(getVisibleArrows(boardRef.current, currentLayout), world, currentCamera.scale)) {
      newDraft(world);
    }
  }

  function keyDown(event: KeyboardEvent) {
    if (rootRef.current?.closest('[inert]') || (event.target instanceof Element && event.target.closest('[data-workspace-controls]'))) return;
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || composingRef.current) return;
    const key = event.key.toLowerCase();
    const command = event.metaKey || event.ctrlKey;

    if (draftRef.current && event.target === editorRef.current) {
      if (key === 'escape' || (command && key === 'enter')) {
        event.preventDefault();
        finishDraft(true);
      }
      return;
    }

    if (key === 'escape' && zoomOpenRef.current) {
      event.preventDefault();
      showZoom(false);
      focusViewport();
      return;
    }

    const focused = event.target;
    if (focused instanceof HTMLElement && (
      focused.isContentEditable || focused.closest('input, textarea, select, button')
    )) return;
    if (draftRef.current) return;

    if (key === 'escape') {
      event.preventDefault();
      clearGesture();
      choose('select');
      return;
    }

    if (key === ' ' && !command && !event.altKey) {
      event.preventDefault();
      spaceRef.current = true;
      setSpace(true);
      return;
    }

    if (gestureRef.current) return;
    if (command && !event.altKey && key === 'z') {
      event.preventDefault();
      editHistory(event.shiftKey ? 'redo' : 'undo');
      return;
    }

    if (command || event.altKey || event.shiftKey) return;
    if (Object.hasOwn(toolKeys, key)) {
      event.preventDefault();
      choose(toolKeys[key as keyof typeof toolKeys]);
      return;
    }

    const id = selectionRef.current;
    if (id === null || toolRef.current !== 'select') return;
    if (key === 'enter') {
      event.preventDefault();
      editDraft(id);
    } else if (key === 'delete' || key === 'backspace') {
      event.preventDefault();
      commit(removeEntity(boardRef.current, id));
    }
  }

  function editHistory(action: 'undo' | 'redo') {
    if (gestureRef.current || composingRef.current) return;
    const focused = document.activeElement;
    if (focused?.closest('[data-workspace-shortcut-recording]')) return;
    if (focused instanceof HTMLElement && (focused.isContentEditable || focused.matches('textarea, input'))) {
      window.boards?.nativeEdit(action);
    } else if (!draftRef.current && !rootRef.current?.closest('[inert]') && !focused?.closest('[data-workspace-controls]')) {
      if (action === 'undo') stepHistory(undo.current, redo.current);
      else stepHistory(redo.current, undo.current);
    }
  }

  function keyUp(event: KeyboardEvent) {
    if (event.key === ' ' && spaceRef.current) {
      spaceRef.current = false;
      setSpace(false);
    }
  }

  function pointerCancel(event: PointerEvent) {
    if (gestureRef.current?.pointerId === event.pointerId) clearGesture();
  }

  function windowBlur() {
    clearGesture();
    spaceRef.current = false;
    setSpace(false);
  }

  function outsidePointerDown(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return;
    const target = event.target;
    if (target.closest('[data-file-status]') || (target.closest('[data-canvas-editor]') && rootRef.current?.contains(target))) {
      return;
    }
    if (draftRef.current) {
      if (!finishDraft(false)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        editorRef.current?.focus({ preventScroll: true });
        return;
      }
      if (fontReady) measure(boardRef.current);
    }
    if (zoomOpenRef.current && !target.closest('[data-canvas-zoom]')) showZoom(false);
  }

  function wheel(event: WheelEvent) {
    event.preventDefault();
    if (gestureRef.current) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const horizontalUnit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientWidth : 1;
    const verticalUnit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    const dx = event.deltaX * horizontalUnit;
    const dy = event.deltaY * verticalUnit;
    const current = cameraRef.current;
    if (event.ctrlKey) {
      const anchor = clientToLocal(event.clientX, event.clientY);
      changeCamera(zoomAt(current, anchor, current.scale * Math.exp(-dy * 0.01)));
    } else {
      changeCamera({ ...current, x: current.x - dx, y: current.y - dy });
    }
  }

  const inputHandlers = useRef({ keyDown, keyUp, pointerMove, pointerUp, pointerCancel, windowBlur, outsidePointerDown, wheel, editHistory });
  useLayoutEffect(() => {
    inputHandlers.current = { keyDown, keyUp, pointerMove, pointerUp, pointerCancel, windowBlur, outsidePointerDown, wheel, editHistory };
  });

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const listeners = {
      keydown: (event: KeyboardEvent) => inputHandlers.current.keyDown(event),
      keyup: (event: KeyboardEvent) => inputHandlers.current.keyUp(event),
      pointermove: (event: PointerEvent) => inputHandlers.current.pointerMove(event),
      pointerup: (event: PointerEvent) => inputHandlers.current.pointerUp(event),
      pointercancel: (event: PointerEvent) => inputHandlers.current.pointerCancel(event),
      blur: () => inputHandlers.current.windowBlur(),
    };
    const outside = (event: PointerEvent) => inputHandlers.current.outsidePointerDown(event);
    const onWheel = (event: WheelEvent) => inputHandlers.current.wheel(event);
    window.addEventListener('keydown', listeners.keydown);
    window.addEventListener('keyup', listeners.keyup);
    window.addEventListener('pointermove', listeners.pointermove);
    window.addEventListener('pointerup', listeners.pointerup);
    window.addEventListener('pointercancel', listeners.pointercancel);
    window.addEventListener('blur', listeners.blur);
    document.addEventListener('pointerdown', outside, true);
    viewport?.addEventListener('wheel', onWheel, { passive: false });
    const unsubscribeEdit = window.boards?.onEdit((action) => inputHandlers.current.editHistory(action));
    return () => {
      window.removeEventListener('keydown', listeners.keydown);
      window.removeEventListener('keyup', listeners.keyup);
      window.removeEventListener('pointermove', listeners.pointermove);
      window.removeEventListener('pointerup', listeners.pointerup);
      window.removeEventListener('pointercancel', listeners.pointercancel);
      window.removeEventListener('blur', listeners.blur);
      document.removeEventListener('pointerdown', outside, true);
      viewport?.removeEventListener('wheel', onWheel);
      unsubscribeEdit?.();
    };
  }, []);

  function onToolbarTool(next: Tool, event: ReactMouseEvent<HTMLButtonElement>) {
    if (!finishDraft(false)) return;
    clearGesture();
    choose(next);
    if (event.detail > 0) focusViewport();
  }

  function zoomStep(direction: 'in' | 'out') {
    const viewport = viewportRef.current;
    if (!viewport || gestureRef.current) return;
    const current = cameraRef.current;
    changeCamera(zoomAt(current, { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 },
      direction === 'in' ? current.scale * 1.25 : current.scale / 1.25));
  }

  function menuZoom(action: 'in' | 'out' | 'fit') {
    if (action === 'fit') fit();
    else zoomStep(action);
    showZoom(false);
    focusViewport();
  }

  const activeCursor = gesture?.kind === 'pan' ? 'grabbing'
    : space || tool === 'hand' ? 'grab'
      : gesture?.kind === 'resize' ? 'ew-resize'
        : gesture?.kind === 'move' && gesture.dragging ? 'move'
          : tool === 'text' ? 'text' : tool === 'arrow' ? 'crosshair' : 'default';

  const widthGuide = gesture?.kind === 'text' && gesture.current
    ? (() => {
      const start = toWorld(gesture.start, gesture.camera);
      return {
        x: clampCoordinate(Math.min(start.x, gesture.current.x)),
        y: clampCoordinate(start.y),
        w: clamp(Math.abs(gesture.current.x - start.x), MIN_BOX_WIDTH, MAX_BOX_WIDTH),
        h: 24 * 1.35,
      };
    })()
    : undefined;

  return (
    <div className="wb-canvas-shell" ref={rootRef}>
      <div className="wb-viewport" data-testid="canvas" aria-label="Whiteboard canvas" role="region" tabIndex={0}
        ref={viewportRef} style={{ cursor: activeCursor }}
        onPointerDown={pointerDown} onDoubleClick={doubleClick}
        onLostPointerCapture={(event) => pointerCancel(event.nativeEvent)}>
        <div ref={mirrorRef} className="wb-text wb-measure" aria-hidden="true" />
        <svg className="wb-screen-svg" aria-hidden="true">
          {selectedBox && !draft && <ScreenOutline rect={selectedBox.rect} camera={camera} />}
          {source && <ScreenOutline rect={source.rect} camera={camera} />}
          {target && <ScreenOutline rect={target.rect} camera={camera} className="wb-outline wb-target" />}
          {widthGuide && <ScreenOutline rect={widthGuide} camera={camera} className="wb-outline wb-width-guide" />}
        </svg>
        <div className="wb-world" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})` }}>
          <svg className="wb-world-svg" aria-hidden="true">
            {arrows.map(({ id, geometry }) => (
              <path key={id} data-arrow-id={id} className="wb-connector"
                data-selected={tool === 'select' && selection === id ? 'true' : undefined} d={arrowPath(geometry)} />
            ))}
            {previewPath && <path d={previewPath} className="wb-connector wb-preview" />}
          </svg>
          {layout.map(({ id, box, rect }) => {
            const className = 'wb-text wb-label' + (box.width !== undefined ? ' wb-text-fixed' : '');
            return id === draftId && draft ? (
              <textarea key={id} className={className + ' wb-editor'} ref={editorRef} aria-label="Edit text"
                aria-invalid={draftTooLong || undefined} aria-describedby={draftTooLong ? 'wb-text-error' : undefined}
                data-canvas-editor data-box-id={draft.isNew ? undefined : id}
                style={boundsStyle(rect)} value={draft.box.text} rows={1}
                wrap={box.width === undefined ? 'off' : 'soft'}
                onChange={(event) => updateDraftText(event.currentTarget.value)}
                onCompositionStart={() => { composingRef.current = true; }}
                onCompositionEnd={(event) => {
                  composingRef.current = false;
                  updateDraftText(event.currentTarget.value);
                }} />
            ) : (
              <div key={id} className={className} data-box-id={id} style={boundsStyle(rect)}>
                {displayText(box.text)}
              </div>
            );
          })}
        </div>
        {selectedBox && !draft && handles.map((side) => {
          const point = handleCenter(selectedBox.rect, side, camera);
          return <div key={side} className="wb-resize-handle" data-resize-handle={side}
            style={{ left: point.x, top: point.y }} aria-hidden="true" />;
        })}
      </div>
      {draftTooLong && (
        <div className="wb-text-warning" data-canvas-editor>
          <span id="wb-text-error" role="alert">
            Text exceeds the {MAX_TEXT_LENGTH.toLocaleString('en-US')}-character limit. Shorten it to finish editing.
          </span>
          <button type="button" onClick={cancelDraft}>Cancel Edit</button>
        </div>
      )}
      <CanvasControls active={tool} percent={Math.round(camera.scale * 100)} zoomOpen={zoomOpen}
        onTool={onToolbarTool} onToggleZoom={() => { if (finishDraft(false)) showZoom(!zoomOpenRef.current); }}
        onZoom={menuZoom} />
    </div>
  );
});
