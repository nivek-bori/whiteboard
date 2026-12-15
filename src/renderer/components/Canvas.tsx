import {
  forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
} from 'react';
import { treeLayoutEngine, type TreeLayoutMode } from '../../shared/tree-layout-mode';
import { treeMembership, validateBoard, type Board } from '../../shared/board';
import { copyFragment, pasteFragment, pasteText, plainCopyText } from '../../shared/board-clipboard';
import type { BoardStyle } from '../../shared/board-style';
import type { CodexDraft } from '../../shared/codex-chat';
import { addBox, canConnect, connect, removeEntity, setTextWidths, styleSelection, updateBox } from '../../shared/commands';
import {
  fitCamera, screenToWorld as toWorld, worldToScreen as toScreen, zoomAt,
  type Camera, type Point, type Rect,
} from '../../shared/geometry';
import { canTreeConnect, groupNodes, materializeTreePositions, moveNodes, ungroupNodes } from '../../shared/trees';
import { CanvasControls } from '../editor/CanvasControls';
import {
  clampCoordinate, DRAG_THRESHOLD, resizeBox, withBoxOverride,
  type Draft, type Gesture, type HandleSide, type Tool,
} from '../editor/gestures';
import {
  boxBounds, clamp, isValidDraftLength, MAX_BOX_WIDTH, MAX_TEXT_LENGTH, measureBoxes,
  MIN_BOX_WIDTH, positionBoxes, type BoxLayoutCache, type PositionedBox,
} from '../editor/layout';
import { marqueeSelection, rectBetween } from '../editor/marquee';
import { useTreeMotion } from '../editor/tree-motion';
import {
  arrowStrokeWidth, arrowPath, canvasArrowRouter, freeArrowPath, getArrowRoutes, getVisibleArrows, hitArrow,
  hitBox, initialCamera, selectionHaloWidth,
} from '../editor/viewport';
import { CanvasContextMenu, type CanvasMenuAction, type ClipboardAction, type TextWidthAction } from './CanvasContextMenu';
import { DraftOverlay, type DraftOverlayHandle } from './DraftOverlay';
import { localGraph } from '../../shared/local-graph';
import { SelectionInspector } from './SelectionInspector';
import { RichLabel } from './RichLabel';
import { InlineToolbar } from './InlineToolbar';
import { readRichText, selectRichRange, writeRichText, type EditorRange } from '../editor/rich-text';
import { sameFormats, type Mark } from '../../shared/inline-format';
import './canvas.css';

export type CanvasProps = {
  layoutMode: TreeLayoutMode;
  codexDraft: CodexDraft | null;
  draftVisible: boolean;
  paneId: string;
  isActive(): boolean;
  graphOpen: boolean;
  onGraph(): void;
  onSelection(ids: readonly string[]): void;
  children?: React.ReactNode;
  blocked?: boolean;
  onHistoryStep(direction:'undo'|'redo'): Promise<unknown>;
  onCommit(board: Board): void;
  onActivity(active: boolean): void;
};
export type CanvasHandle = {
  load(board: Board, fit: boolean): void;
  finish(): boolean;
  isPointerActive(): boolean;
  focus(): void;
  applyHistoryEdit(board: Board): boolean;
  applyCodexEdit(board: Board): boolean;
  fitDraft(): void;
  zoomStep(direction: 'in' | 'out'): void;
  clipboard(action: ClipboardAction): void;
  toggleTree(): void;
  toggleLocalGraph(): void;
  selectGraphNode(id: string): void;
  editHistory(action: 'undo' | 'redo'): void;
};

const emptyBoard: Board = { schemaVersion: 1, boxes: {}, arrows: {} };
const handles = ['left', 'right'] as const;
const toolKeys = { v: 'select', h: 'select', a: 'arrow', t: 'text' } as const;

type OpenMenu = {
  screen: Point;
  world: Point;
  ids: readonly string[];
  editor?: { id: string; range?: Range };
};

function hasEntity(board: Board, id: string): boolean {
  return Object.hasOwn(board.boxes, id) || Object.hasOwn(board.arrows, id);
}

function treeAction(boxIds: readonly string[], membership: ReadonlyMap<string, string>): 'tree' | 'untree' | undefined {
  if (!boxIds.length) return;
  const firstTree = membership.get(boxIds[0]);
  return firstTree !== undefined && boxIds.every((id) => membership.get(id) === firstTree) ? 'untree' : 'tree';
}

function boundsStyle({ x, y, w, h }: Rect) {
  return { left: x, top: y, width: w, height: h };
}

function handleCenter(rect: Rect, side: HandleSide, camera: Camera): Point {
  const center = toScreen({ x: side === 'left' ? rect.x : rect.x + rect.w, y: rect.y + rect.h / 2 }, camera);
  // At overview zoom both handles can otherwise cover the entire label.
  if (rect.w * camera.scale < 24 || rect.h * camera.scale < 10) center.x += side === 'left' ? -6 : 6;
  return center;
}

function ScreenOutline({ rect, camera, className = 'wb-outline', marquee }: {
  rect: Rect; camera: Camera; className?: string; marquee?: boolean;
}) {
  const { x, y } = toScreen(rect, camera);
  const minimum = marquee ? 1 : 0;
  return <rect className={className} data-marquee={marquee || undefined} x={x} y={y}
    width={Math.max(minimum, rect.w * camera.scale)} height={Math.max(minimum, rect.h * camera.scale)} />;
}

export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas({ layoutMode, codexDraft, draftVisible, paneId, isActive, graphOpen: showGraph, onGraph, onSelection, children, blocked: interactionBlocked, onHistoryStep, onCommit, onActivity }, ref) {
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const codexPreview = useRef<DraftOverlayHandle>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const richEditor = useRef<HTMLDivElement>(null);
  const [richId, setRichId] = useState<string | null>(null);
  const pendingMark = useRef<{ range: EditorRange; mark: Mark } | null>(null);
  const [pressedMarks, setPressedMarks] = useState<Partial<Record<Mark, boolean>>>({});
  const savedRichSelection = useRef<Range | null>(null);
  const boardRef = useRef(emptyBoard);
  const selectionRef = useRef<readonly string[]>([]);
  const toolRef = useRef<Tool>('select');
  const draftRef = useRef<Draft | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const cameraRef = useRef(initialCamera);
  const activityRef = useRef(false);
  const composingRef = useRef(false);
  const spaceRef = useRef(false);
  const suppressDoubleClickRef = useRef(false);
  const lastBoxClick = useRef<{id:string;time:number;x:number;y:number}|null>(null);
  const fitPending = useRef(false);
  const fittedCamera = useRef<Camera | null>(null);
  const cache = useRef<BoxLayoutCache>(new Map());
  const layoutRef = useRef<PositionedBox[]>([]);
  const zoomOpenRef = useRef(false);
  const menuRef = useRef<OpenMenu | null>(null);
  const pointerRef = useRef<Point | null>(null);
  const clipboardVersion = useRef(0);

  const [board, setBoard] = useState(emptyBoard);
  const [selection, setSelection] = useState<readonly string[]>([]);
  const [creationText, setCreationText] = useState<BoardStyle>({});
  const [creationArrow, setCreationArrow] = useState<BoardStyle>({});
  const [tool, setTool] = useState<Tool>('select');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [camera, setCamera] = useState(initialCamera);
  const [space, setSpace] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [fontReady, setFontReady] = useState(false);
  const [layout, setLayout] = useState<PositionedBox[]>([]);
  const treeMotion = useTreeMotion(publishLayout);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);

  const draggedBoard = gesture?.kind === 'move' ? gesture.current : undefined;
  const resized = gesture?.kind === 'resize' && gesture.current ? gesture : undefined;
  const overrideId = draft?.id ?? resized?.id;
  const overrideBox = draft?.box ?? resized?.current;
  const scene = useMemo(
    () => overrideId && overrideBox ? withBoxOverride(board, overrideId, overrideBox) : draggedBoard ?? board,
    [board, draggedBoard, overrideId, overrideBox],
  );
  const membership = useMemo(() => treeMembership(board), [board]);
  const router = useMemo(() => canvasArrowRouter(layout, membership, camera.scale), [layout, membership, camera.scale]);
  const { arrows, blocked } = useMemo(
    () => getArrowRoutes(board, layout, camera.scale, membership, router), [board, layout, camera.scale, membership, router],
  );
  const [affected, setAffected] = useState<{draftId:string;boxes:Set<string>;arrows:Set<string>}|null>(null);
  const mask = draftVisible && affected?.draftId === codexDraft?.id ? affected : null;
  const selectableLayout = (items: readonly PositionedBox[]) => mask ? items.filter(n=>!mask.boxes.has(n.id)) : items;
  const neighborhood = useMemo(() => localGraph(board, selection, membership), [board, selection, membership]);
  const editingOrDragging = !!gesture || !!draft;
  function toggleGraph() { if (neighborhood && !interactionBlocked) onGraph(); }

  const [viewportWidth,setViewportWidth] = useState(0);
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const area = viewport.closest<HTMLElement>('.pane-body') ?? viewport;
    let w = area.clientWidth, h = area.clientHeight;
    const observer = new ResizeObserver(() => {
      const nw = area.clientWidth, nh = area.clientHeight;
      setViewportWidth(viewport.clientWidth);
      if (w && h && nw && nh && !gestureRef.current && (nw !== w || nh !== h)) {
        const current = cameraRef.current;
        if (fittedCamera.current === current && area.closest('[data-split=true]')) fit();
        else changeCamera({...current, x:current.x+(nw-w)/2, y:current.y+(nh-h)/2});
      }
      w = nw;
      h = nh;
    });
    observer.observe(area);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);
  const framedSelection = useRef('');
  useLayoutEffect(() => {
    if (!showGraph) { framedSelection.current = ''; return; }
    const viewport = viewportRef.current;
    if (!viewport || editingOrDragging) return;
    const key = JSON.stringify([selection,viewportWidth]);
    if (key === framedSelection.current) return;
    const xValues: number[] = [];
    for (const id of selection) {
      const box = layout.find(item => item.id === id);
      if (box) xValues.push(box.rect.x, box.rect.x + box.rect.w);
      else {
        const arrow = arrows.find(item => item.id === id);
        if (arrow) xValues.push((arrow.geometry.start.x + arrow.geometry.end.x) / 2);
      }
    }
    if (!xValues.length) return;
    framedSelection.current = key;
    const camera = cameraRef.current;
    const left = camera.x + Math.min(...xValues) * camera.scale;
    const right = camera.x + Math.max(...xValues) * camera.scale;
    const width = viewport.clientWidth, margin = 18;
    const shift = right - left > width - 2 * margin ? (width - right - left) / 2
      : left < margin ? margin-left : Math.min(0,width-margin-right);
    if (shift) changeCamera({...camera,x:camera.x+shift});
  }, [showGraph,selection,layout,arrows,editingOrDragging,viewportWidth]);
  const selectedIds = useMemo(() => new Set(selection), [selection]);
  const marquee = gesture?.kind === 'marquee' ? gesture.rect : undefined;
  const selectedBox = tool === 'select' && !marquee && selection.length === 1
    ? layout.find(({ id }) => selectedIds.has(id) && !mask?.boxes.has(id)) : undefined;
  const menuBoxes = menu?.ids.filter((id) => Object.hasOwn(board.boxes, id)) ?? [];
  const menuTreeAction = menu?.editor ? undefined : treeAction(menuBoxes, membership);
  const menuWidthBoxes = menu?.editor && draft?.id === menu.editor.id ? [draft.box] : menuBoxes.map(id => board.boxes[id]);
  const menuWidthAction = menuWidthBoxes.length === 0 ? undefined
    : menuWidthBoxes.some(box => box.width === undefined) ? 'fix-width' : 'flexible-width';
  const arrowDrag = gesture?.kind === 'arrow' ? gesture : undefined;
  const source = arrowDrag && layout.find(({ id }) => id === arrowDrag.source);
  const target = arrowDrag?.target && layout.find(({ id }) => id === arrowDrag.target);
  const boundPreview = source && target && router.bound(source, target);
  const previewPath = boundPreview ? arrowPath(boundPreview)
    : source && arrowDrag?.cursor && !target ? freeArrowPath(source, arrowDrag.cursor, membership.has(source.id), router) : undefined;
  const blockedPreview = source && target && !boundPreview && (membership.has(source.id) || membership.has(target.id));
  const draftLayout = draft && layout.find(({ id }) => id === draft.id);
  const draftId = draftLayout?.id;
  const richEditing = !!draft && (draft.id === richId || Boolean(draft.box.formats?.length));
  const draftTooLong = draft !== null && !isValidDraftLength(draft.box.text);

  function reportActivity() {
    const active = draftRef.current !== null || gestureRef.current !== null;
    if (activityRef.current !== active) {
      activityRef.current = active;
      onActivity(active);
    }
  }

  function select(ids: readonly string[]) {
    const previous = selectionRef.current;
    if (ids.length === previous.length && ids.every((id, index) => previous[index] === id)) return;
    clipboardVersion.current += 1;
    selectionRef.current = ids;
    setSelection(ids);
    onSelection(ids);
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
    if (next && !draftRef.current) clipboardVersion.current += 1;
    if (!next) {
      setRichId(null);
      pendingMark.current = null;
      savedRichSelection.current = null;
      setPressedMarks({});
    }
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
    clipboardVersion.current += 1;
    boardRef.current = next;
    setBoard(next);
    select(selectionRef.current.filter((id) => hasEntity(next, id)));
  }

  function commit(next: Board) {
    const previous = boardRef.current;
    if (next === previous) return;
    if (next.trees && mirrorRef.current && fontReady) {
      next = materializeTreePositions(next, boxBounds(measureBoxes(next, mirrorRef.current, cache.current)), layoutMode);
    }
    replaceBoard(next);
    onCommit(next);
  }

  function focusViewport() {
    viewportRef.current?.focus({ preventScroll: true });
  }

  function applyStyle(style: BoardStyle, pointer: boolean) {
    setOperationError(null);
    const editing = draftRef.current;
    if (editing) {
      changeDraft({ ...editing, box: { ...editing.box, ...style } });
      if (editing.isNew) setCreationText(current => ({ ...current, ...style }));
      if (pointer) (richEditor.current ?? editorRef.current)?.focus({ preventScroll: true });
    } else if (toolRef.current === 'text') {
      setCreationText(current => ({ ...current, ...style }));
      if (pointer) focusViewport();
    } else if (toolRef.current === 'arrow') {
      setCreationArrow(current => ({ ...current, ...style }));
      if (pointer) focusViewport();
    } else {
      commit(styleSelection(boardRef.current, selectionRef.current, style));
      if (pointer) focusViewport();
    }
  }

  function dismissMenu(restoreFocus: boolean) {
    const current = menuRef.current;
    if (!current) return;
    menuRef.current = null;
    setMenu(null);
    if (!restoreFocus) return;
    const editor = current.editor;
    if (editor && draftRef.current?.id === editor.id) {
      const rich = richEditor.current;
      (rich ?? editorRef.current)?.focus({ preventScroll: true });
      if (rich && editor.range && rich.contains(editor.range.commonAncestorContainer)) {
        const selection = document.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(editor.range);
      }
    } else focusViewport();
  }

  function showOperationError(error: unknown) {
    setOperationError(error instanceof Error ? error.message : String(error));
  }

  function updateDraftText(text: string) {
    const current = draftRef.current;
    if (current && current.box.text !== text) changeDraft({ ...current, box: { ...current.box, text } });
  }

  function readEditorRange(): EditorRange | null {
    if (richEditor.current) return readRichText(richEditor.current).range;
    const input = editorRef.current;
    if (!input) return null;
    const text = draftRef.current?.box.text ?? input.value;
    function sourceOffset(offset: number): number {
      // Native textarea selections count a CRLF pair as one newline.
      if (!text.includes('\r\n')) return offset;
      let i = 0;
      for (let visible = 0; visible < offset && i < text.length; visible++) {
        i += text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1;
      }
      return i;
    }
    return { start: sourceOffset(input.selectionStart), end: sourceOffset(input.selectionEnd) };
  }

  function syncRichText() {
    const current = draftRef.current;
    if (!richEditor.current || !current) return;
    const { text, formats } = readRichText(richEditor.current);
    if (current.box.text !== text || !sameFormats(formats, current.box.formats)) {
      changeDraft({ ...current, box: { ...current.box, text, formats } });
    }
  }

  function toggleMark(mark: Mark) {
    const current = draftRef.current;
    if (!current || composingRef.current) return;
    if (!richEditor.current) {
      const range = readEditorRange();
      if (!range) return;
      pendingMark.current = { range, mark };
      setRichId(current.id);
      return;
    }
    const rich = richEditor.current;
    if (!readEditorRange() && savedRichSelection.current) {
      const selection = document.getSelection();
      rich.focus({ preventScroll: true });
      selection?.removeAllRanges();
      selection?.addRange(savedRichSelection.current);
    }
    document.execCommand(mark);
    syncRichText();
    setPressedMarks({ bold: document.queryCommandState('bold'), italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline') });
  }

  function newDraft(start: Point, end?: Point) {
    const width = end && clamp(Math.abs(end.x - start.x), MIN_BOX_WIDTH, MAX_BOX_WIDTH);
    const x = end ? Math.min(start.x, end.x) : start.x;
    select([]);
    changeDraft({
      id: 'b_' + crypto.randomUUID(),
      box: {
        x: clampCoordinate(x), y: clampCoordinate(start.y), text: '', ...creationText,
        ...(width === undefined ? {} : { width }),
      },
      isNew: true,
    });
  }

  function editDraft(id: string) {
    const current = boardRef.current;
    if (!Object.hasOwn(current.boxes, id)) return;
    select([id]);
    if (current.boxes[id].formats?.length) setRichId(id);
    changeDraft({ id, box: current.boxes[id], isNew: false });
  }

  function finishDraft(focus: boolean): boolean {
    const current = draftRef.current;
    if (!current) return true;
    if (composingRef.current || !isValidDraftLength(current.box.text)) return false;
    if (current.box.text.trim() !== '') {
      const previous = boardRef.current;
      commit(current.isNew ? addBox(previous, current.id, current.box)
        : updateBox(previous, current.id, { text: current.box.text, formats: current.box.formats,
          color: current.box.color, font: current.box.font, width: current.box.width }));
      select([current.id]);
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
    return positionBoxes(measuredBoard, measureBoxes(measuredBoard, mirrorRef.current, cache.current), layoutMode);
  }

  function publishLayout(next: PositionedBox[]) {
    layoutRef.current = next;
    setLayout(next);
  }

  function fit(view = layoutRef.current) {
    const viewport = viewportRef.current;
    if (viewport) {
      const max = viewport.closest('[data-split=true]') ? 1.5 : 4;
      const camera = fitCamera(view.map(({ rect }) => rect), { w: viewport.clientWidth, h: viewport.clientHeight }, max);
      fittedCamera.current = camera;
      changeCamera(camera);
    }
  }

  function fitDraft() {
    const viewport = viewportRef.current?.getBoundingClientRect();
    const bounds = codexPreview.current?.bounds();
    if (!viewport || !bounds || gestureRef.current) return;
    changeCamera(fitCamera([bounds], { w: viewport.width, h: viewport.height }, 1));
  }

  useLayoutEffect(() => {
    let subscribed = true;
    const markReady = () => { if (subscribed) setFontReady(true); };
    void document.fonts.load('400 24px "Shantell Sans"').then(markReady, markReady);
    return () => { subscribed = false; };
  }, []);

  useLayoutEffect(() => {
    if (!fontReady) return;
    const moving = gestureRef.current;
    const dragging = moving?.kind === 'move' && moving.current === scene ? moving : undefined;
    const physics = treeLayoutEngine(layoutMode) === 'physics';
    const pins = new Map<string, Point>();
    const dragOffsets = new Map<string, Point>();
    if (dragging) {
      const selected = new Set(dragging.ids);
      const translated = dragging.baseLayout.map(item => {
        const box = scene.boxes[item.id];
        if (!physics && box === item.box) return item;
        const treeId = membership.get(item.id);
        const oldOrigin = treeId === undefined ? item.box : board.trees![treeId];
        const newOrigin = treeId === undefined ? box : scene.trees![treeId];
        const delta = { x: newOrigin.x - oldOrigin.x, y: newOrigin.y - oldOrigin.y };
        const rect = { ...item.rect, x: item.rect.x + delta.x, y: item.rect.y + delta.y };
        if (treeId !== undefined && selected.has(item.id)) {
          pins.set(item.id, rect);
          if (physics) dragOffsets.set(treeId, delta);
        }
        return { ...item, box, rect };
      });
      if (!physics) {
        treeMotion.stop();
        publishLayout(translated);
        return;
      }
      for (const treeId of dragOffsets.keys()) {
        if (board.trees![treeId].members.every(id => selected.has(id))) dragOffsets.delete(treeId);
      }
    }
    const next = measure(scene);
    if (fitPending.current) {
      fitPending.current = false;
      treeMotion.stop();
      publishLayout(next);
      fit(next);
    } else {
      treeMotion.display(scene, next, layoutRef.current, layoutMode, pins, dragOffsets);
    }
  }, [fontReady, scene, layoutMode]);

  useLayoutEffect(() => {
    const rich = richEditor.current;
    const current = draftRef.current;
    if (draftId && current && rich) {
      writeRichText(rich, current.box);
      rich.focus({ preventScroll: true });
      const atEnd = current.box.text.length;
      const pending = pendingMark.current;
      pendingMark.current = null;
      selectRichRange(rich, pending?.range ?? { start: atEnd, end: atEnd });
      if (pending) toggleMark(pending.mark);
      const update = () => {
        const selection = document.getSelection();
        if (!selection?.rangeCount || !rich.contains(selection.anchorNode) || !rich.contains(selection.focusNode)) return;
        savedRichSelection.current = selection.getRangeAt(0).cloneRange();
        setPressedMarks({ bold: document.queryCommandState('bold'), italic: document.queryCommandState('italic'),
          underline: document.queryCommandState('underline') });
      };
      update();
      document.addEventListener('selectionchange', update);
      return () => document.removeEventListener('selectionchange', update);
    }
    const textarea = editorRef.current;
    if (draftId && textarea) {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }, [draftId, richEditing]);

  function clientToLocal(clientX: number, clientY: number): Point {
    const bounds = viewportRef.current?.getBoundingClientRect();
    return { x: clientX - (bounds?.left ?? 0), y: clientY - (bounds?.top ?? 0) };
  }

  function viewportCenter(): Point {
    const viewport = viewportRef.current;
    return { x: (viewport?.clientWidth ?? 0) / 2, y: (viewport?.clientHeight ?? 0) / 2 };
  }

  function clipboardBlocked() {
    const root = rootRef.current;
    const focused = document.activeElement;
    return !isActive() || !root || root.closest('[inert]') || gestureRef.current || draftRef.current || composingRef.current
      || (focused instanceof HTMLElement && (focused.isContentEditable
        || focused.closest('textarea, input, select, [data-workspace-controls]')));
  }

  function deleteSelection(previous: Board, ids: readonly string[]) {
    commit(ids.reduce(removeEntity, previous));
  }

  async function runClipboard(action: ClipboardAction, ids: readonly string[], at?: Point) {
    if (action !== 'paste' && ids.length === 0) return;
    const version = clipboardVersion.current;
    const previous = boardRef.current;
    const stillCurrent = () => version === clipboardVersion.current && !clipboardBlocked();
    setOperationError(null);
    try {
      if (action === 'paste') {
        const pointer = pointerRef.current;
        const anchor = at ?? toWorld(pointer ? clientToLocal(pointer.x, pointer.y) : viewportCenter(), cameraRef.current);
        const content = await window.boardClipboard.read();
        if (!stillCurrent() || content.kind === 'empty') return;
        const pasted = content.kind === 'fragment'
          ? pasteFragment(previous, content.board, anchor)
          : pasteText(previous, content.text, anchor);
        if (pasted.board === previous || pasted.ids.length === 0) return;
        commit(pasted.board);
        choose('select');
        select(pasted.ids);
        return;
      }

      const bounds = boxBounds(layoutRef.current);
      const text = plainCopyText(previous, ids, bounds);
      const fragment = action === 'plain-copy' ? null : copyFragment(previous, ids, bounds);
      if (fragment === null && text === '') return;
      const written = await window.boardClipboard.write(fragment, text);
      if (!stillCurrent()) return;
      if (!written) throw new Error('Could not write to the clipboard.');
      if (action === 'cut' && fragment) deleteSelection(previous, ids);
    } catch (error) {
      if (stillCurrent()) showOperationError(error);
    }
  }

  function openMenu(screen: Point, ids: readonly string[], editing?: Draft) {
    const selection = document.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    const next: OpenMenu = { screen, ids, world: toWorld(screen, cameraRef.current),
      editor: editing && { id: editing.id,
        range: range && richEditor.current?.contains(range.commonAncestorContainer) ? range.cloneRange() : undefined } };
    showZoom(false);
    setOperationError(null);
    menuRef.current = next;
    setMenu(next);
  }

  function contextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    const editing = draftRef.current;
    const editorTarget = event.target === editorRef.current
      || (event.target instanceof Node && richEditor.current?.contains(event.target));
    event.preventDefault();
    const screen = clientToLocal(event.clientX, event.clientY);
    if (editing && editorTarget) {
      if (!composingRef.current) openMenu(screen, [editing.id], editing);
      return;
    }
    if (gestureRef.current || !finishDraft(false)) return;
    if (fontReady) measure(boardRef.current);
    pointerRef.current = { x: event.clientX, y: event.clientY };
    const world = toWorld(screen, cameraRef.current);
    const id = hitBox(selectableLayout(layoutRef.current), world)?.id ?? arrowAt(world);
    if (id && !selectionRef.current.includes(id)) select([id]);
    openMenu(screen, id ? selectionRef.current : []);
  }

  function menuAction(action: CanvasMenuAction) {
    const current = menuRef.current;
    if (!current) return;
    dismissMenu(true);
    if (action === 'fix-width' || action === 'flexible-width') {
      changeTextWidth(action, current);
      return;
    }
    if (current.editor) {
      if (draftRef.current?.id === current.editor.id && action !== 'tree' && action !== 'untree') {
        void window.workspaceShell.nativeEdit(action === 'plain-copy' ? 'copy' : action).catch(showOperationError);
      }
      return;
    }
    if (clipboardBlocked()) return;
    if (action === 'tree' || action === 'untree') runTreeCommand(current.ids);
    else void runClipboard(action, current.ids, current.world);
  }

  function changeTextWidth(action: TextWidthAction, menu: OpenMenu) {
    if (gestureRef.current || composingRef.current || rootRef.current?.closest('[inert]')) return;
    const editing = draftRef.current;
    const fixing = action === 'fix-width';
    function capturedWidth(rect?: Rect) {
      return rect && clamp(rect.w, MIN_BOX_WIDTH, MAX_BOX_WIDTH);
    }
    if (menu.editor) {
      if (!editing || editing.id !== menu.editor.id) return;
      const width = fixing ? capturedWidth(layoutRef.current.find(box => box.id === editing.id)?.rect) : undefined;
      if (fixing && width === undefined) return;
      const box = { ...editing.box };
      if (width === undefined) delete box.width;
      else box.width = width;
      changeDraft({ ...editing, box });
      return;
    }
    if (editing) return;
    const previous = boardRef.current;
    const bounds = fixing ? boxBounds(layoutRef.current) : undefined;
    const widths = new Map<string, number | undefined>();
    for (const id of menu.ids) {
      if (!Object.hasOwn(previous.boxes, id) || (previous.boxes[id].width === undefined) !== fixing) continue;
      const width = capturedWidth(bounds?.get(id));
      if (fixing && width === undefined) continue;
      widths.set(id, width);
    }
    commit(setTextWidths(previous, widths));
  }

  function runTreeCommand(ids: readonly string[]) {
    const previous = boardRef.current;
    const boxes = ids.filter((id) => Object.hasOwn(previous.boxes, id));
    const action = treeAction(boxes, treeMembership(previous));
    if (!action) return;
    setOperationError(null);
    const bounds = boxBounds(layoutRef.current);
    try {
      const next = action === 'tree'
        ? groupNodes(previous, boxes, 't_' + crypto.randomUUID(), bounds)
        : ungroupNodes(previous, boxes, bounds);
      commit(next);
      choose('select');
    } catch (error) {
      showOperationError(error);
    }
  }

  function arrowAt(world: Point): string | undefined {
    const scale = cameraRef.current.scale;
    const visible = board === boardRef.current && layout === layoutRef.current && camera.scale === scale
      ? arrows : getVisibleArrows(boardRef.current, layoutRef.current, scale);
    return hitArrow(mask ? visible.filter(a=>!mask.arrows.has(a.id)) : visible, world, scale);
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

  function cancelGesture() {
    const current = gestureRef.current;
    if (current?.kind === 'marquee') select(current.originalSelection);
    clearGesture();
  }

  function load(next: Board, fitCamera: boolean) {
    dismissMenu(true);
    setOperationError(null);
    const previousGesture = gestureRef.current;
    lastBoxClick.current = null;
    if (fitCamera) select([]);
    else if (previousGesture?.kind === 'marquee') select(previousGesture.originalSelection);
    gestureRef.current = null;
    setGesture(null);
    if (previousGesture) releasePointer(previousGesture.pointerId);
    composingRef.current = false;
    changeDraft(null);
    replaceBoard(next);
    fitPending.current = fitCamera && !fontReady;
    if (fontReady && fitCamera) {
      treeMotion.stop();
      const nextLayout = measure(next);
      publishLayout(nextLayout);
      fit(nextLayout);
    }
    reportActivity();
  }

  useImperativeHandle(ref, () => ({
    load,
    focus() {
      const editing = richEditor.current ?? editorRef.current;
      if (editing) editing.focus({preventScroll:true});
      else focusViewport();
    },
    zoomStep,
    selectGraphNode(id) { if (Object.hasOwn(boardRef.current.boxes,id)) select([id]); },
    fitDraft,
    toggleLocalGraph: toggleGraph,
    editHistory,
    toggleTree() {
      if (clipboardBlocked() || zoomOpenRef.current) return;
      const members = menuRef.current?.ids ?? selectionRef.current;
      dismissMenu(true);
      runTreeCommand(members);
    },
    clipboard(action) {
      if (clipboardBlocked()) return;
      dismissMenu(true);
      void runClipboard(action, selectionRef.current);
    },
    applyHistoryEdit(next) {
      if (gestureRef.current || draftRef.current || composingRef.current) return false;
      validateBoard(next);
      replaceBoard(next);
      onCommit(next);
      return true;
    },
    applyCodexEdit(next) {
      if (interactionBlocked) return false;
      if (gestureRef.current || draftRef.current || composingRef.current) return false;
      validateBoard(next);
      commit(next);
      return true;
    },
    finish() {
      if (gestureRef.current || !finishDraft(true)) return false;
      clipboardVersion.current += 1;
      dismissMenu(true);
      return true;
    },
    isPointerActive: () => gestureRef.current !== null,
  }));

  function handleAt(point: Point): { box: PositionedBox; side: HandleSide } | undefined {
    if (selectionRef.current.length !== 1 || mask?.boxes.has(selectionRef.current[0])) return;
    const box = layoutRef.current.find(({ id }) => id === selectionRef.current[0]);
    if (!box) return;
    let result: { box: PositionedBox; side: HandleSide } | undefined;
    let nearest = Infinity;
    for (const side of handles) {
      const center = handleCenter(box.rect, side, cameraRef.current);
      const dx = Math.abs(center.x - point.x);
      if (dx <= Math.min(6, box.rect.w * cameraRef.current.scale / 4) && Math.abs(center.y - point.y) <= 9 && dx < nearest) {
        nearest = dx;
        result = { box, side };
      }
    }
    return result;
  }

  function pointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.ctrlKey || !event.isPrimary || draftRef.current) return;
    if (gestureRef.current) cancelGesture();
    pointerRef.current = { x: event.clientX, y: event.clientY };
    setOperationError(null);
    suppressDoubleClickRef.current = false;
    event.preventDefault();
    const start = clientToLocal(event.clientX, event.clientY);
    const currentCamera = cameraRef.current;
    const common = { pointerId: event.pointerId, start, camera: currentCamera, dragging: false };

    if (spaceRef.current) {
      focusViewport();
      changeGesture({ ...common, kind: 'pan' });
      return;
    }

    const world = toWorld(start, currentCamera);
    const currentLayout = layoutRef.current;
    const directId = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-box-id]')?.dataset.boxId : undefined;
    const box = (directId && !mask?.boxes.has(directId) ? currentLayout.find(n => n.id === directId) : undefined)
      ?? hitBox(selectableLayout(currentLayout), world);
    if (toolRef.current === 'arrow') {
      focusViewport();
      if (box) changeGesture({ ...common, kind: 'arrow', source: box.id });
      return;
    }

    const arrow = box ? undefined : arrowAt(world);
    const hit = box ?? (!arrow ? hitBox(selectableLayout(currentLayout), world, 3 / currentCamera.scale) : undefined);
    const id = hit?.id ?? arrow;
    if (toolRef.current === 'text') {
      focusViewport();
      if (!id) changeGesture({ ...common, kind: 'text' });
      return;
    }

    if (event.shiftKey && id) {
      focusViewport();
      const selected = selectionRef.current;
      select(selected.includes(id) ? selected.filter((entry) => entry !== id) : [...selected, id]);
      return;
    }

    const handle = !event.shiftKey && (!box || selectionRef.current.includes(box.id)) && handleAt(start);
    focusViewport();
    if (handle) {
      changeGesture({
        ...common, kind: 'resize', id: handle.box.id,
        original: handle.box.box,
        grouped: Object.values(boardRef.current.trees ?? {}).some(({ members }) => members.includes(handle.box.id)),
        rect: handle.box.rect, side: handle.side,
      });
    } else if (hit) {
      if (!selectionRef.current.includes(hit.id)) select([hit.id]);
      changeGesture({ ...common, kind: 'move', id: hit.id, ids: selectionRef.current, baseLayout: currentLayout });
    } else if (id) {
      select([id]);
    } else {
      changeGesture({ ...common, kind: 'marquee', originalSelection: selectionRef.current, additive: event.shiftKey });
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
        return {
          ...dragged,
          current: moveNodes(boardRef.current, dragged.ids, dx / cameraAtStart.scale, dy / cameraAtStart.scale),
        };
      case 'marquee': {
        const rect = rectBetween(toWorld(dragged.start, cameraAtStart), worldCursor);
        select(marqueeSelection(rect, selectableLayout(layoutRef.current), mask ? arrows.filter(a=>!mask.arrows.has(a.id)) : arrows, dragged.additive ? dragged.originalSelection : [], cameraAtStart.scale));
        return { ...dragged, rect };
      }
      case 'resize':
        return { ...dragged, current: resizeBox(dragged, dx / cameraAtStart.scale) };
      case 'text':
        return { ...dragged, current: worldCursor };
      case 'arrow': {
        const candidate = hitBox(selectableLayout(layoutRef.current), worldCursor, 3 / cameraAtStart.scale);
        const targetId = candidate && canConnect(boardRef.current, dragged.source, candidate.id) ? candidate.id : undefined;
        return { ...dragged, cursor: worldCursor, target: targetId };
      }
    }
  }

  function pointerMove(event: PointerEvent) {
    if (event.isPrimary && event.target instanceof Node && viewportRef.current?.contains(event.target)) {
      pointerRef.current = { x: event.clientX, y: event.clientY };
    }
    const next = advanceGesture(event, true);
    if (next && next !== gestureRef.current) changeGesture(next);
  }

  function pointerUp(event: PointerEvent) {
    if (event.button !== 0) return;
    if (gestureRef.current?.pointerId !== event.pointerId) return;
    try {
      const current = advanceGesture(event, false);
      if (!current) return;
      const previous = boardRef.current;
      const last = lastBoxClick.current;
      lastBoxClick.current = null;
      if (current.kind === 'move') {
        if (current.dragging) {
          if (current.current) commit(current.current);
        } else {
          const plainClick = !event.altKey && !event.metaKey && !event.shiftKey && !event.ctrlKey;
          if (plainClick && last && last.id === current.id && event.timeStamp - last.time <= 450 &&
              Math.hypot(event.clientX - last.x, event.clientY - last.y) <= 4) {
            editDraft(current.id);
          } else {
            select([current.id]);
            if (plainClick) lastBoxClick.current = { id: current.id, time: event.timeStamp, x: event.clientX, y: event.clientY };
          }
        }
      } else if (current.kind === 'resize' && current.current) {
        const { x, y, width } = current.current;
        commit(updateBox(previous, current.id, width === undefined ? { x, y } : { x, y, width }));
      } else if (current.kind === 'arrow') {
        if (current.target) {
          commit(connect(previous, 'a_' + crypto.randomUUID(), current.source, current.target, creationArrow.color));
        } else if (current.cursor) {
          const candidate = hitBox(layoutRef.current, current.cursor);
          if (candidate && candidate.id !== current.source && !canTreeConnect(previous, current.source, candidate.id)) {
            showOperationError('Arrows within a tree cannot form a cycle.');
          }
        }
      } else if (current.kind === 'text') {
        newDraft(toWorld(current.start, current.camera), current.current);
      } else if (current.kind === 'marquee' && !current.dragging) {
        if (!current.additive) select([]);
      }
    } catch (error) {
      showOperationError(error);
    } finally {
      clearGesture();
    }
  }

  function doubleClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || draftRef.current || suppressDoubleClickRef.current || spaceRef.current) return;
    const active = toolRef.current;
    if (active !== 'select' && active !== 'text') return;
    const currentCamera = cameraRef.current;
    const world = toWorld(clientToLocal(event.clientX, event.clientY), currentCamera);
    const currentLayout = layoutRef.current;
    const directId = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-box-id]')?.dataset.boxId : undefined;
    const box = (directId && !mask?.boxes.has(directId) ? currentLayout.find(n=>n.id===directId) : undefined)
      ?? hitBox(selectableLayout(currentLayout), world, 3 / currentCamera.scale);
    if (box) editDraft(box.id);
    else if (active === 'select' && !hitArrow(getVisibleArrows(boardRef.current, currentLayout, currentCamera.scale), world, currentCamera.scale)) {
      newDraft(world);
    }
  }

  function keyDown(event: KeyboardEvent) {
    if (!isActive() || interactionBlocked) return;
    lastBoxClick.current = null;
    if (rootRef.current?.closest('[inert]') || (event.target instanceof Element && event.target.closest('[data-workspace-controls]'))) return;
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || composingRef.current) return;
    const key = event.key.toLowerCase();
    const command = event.metaKey || event.ctrlKey;
    const opensMenu = (key === 'contextmenu' || (event.shiftKey && key === 'f10')) && !command && !event.altKey;

    if (draftRef.current && (event.target === editorRef.current || event.target === richEditor.current)) {
      if (opensMenu) {
        event.preventDefault();
        const editing = draftRef.current;
        const rect = layoutRef.current.find(({ id }) => id === editing.id)?.rect;
        const point = rect && { x: rect.x + rect.w / 2, y: rect.y + rect.h };
        openMenu(point ? toScreen(point, cameraRef.current) : viewportCenter(), [editing.id], editing);
        return;
      }
      if (command && !event.altKey && !event.shiftKey && (key === 'b' || key === 'i' || key === 'u')) {
        event.preventDefault();
        toggleMark(key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline');
        return;
      }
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
    if (focused instanceof Element && focused.closest('[data-selection-inspector]')) {
      if (key === 'escape') {
        event.preventDefault();
        focusViewport();
      } else if (command && !event.altKey && key === 'z') {
        event.preventDefault();
        editHistory(event.shiftKey ? 'redo' : 'undo');
      }
      return;
    }
    if (focused instanceof HTMLElement && (
      focused.isContentEditable || focused.closest('input, textarea, select, button')
    )) return;
    if (draftRef.current) return;

    if (opensMenu && !gestureRef.current) {
      event.preventDefault();
      const ids = selectionRef.current;
      const box = layoutRef.current.find(({ id }) => ids.includes(id));
      const point = box && { x: box.rect.x + box.rect.w / 2, y: box.rect.y + box.rect.h };
      openMenu(point ? toScreen(point, cameraRef.current) : viewportCenter(), ids);
      return;
    }

    if (key === 'escape') {
      event.preventDefault();
      cancelGesture();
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

    const ids = selectionRef.current;
    if (!ids.length || toolRef.current !== 'select') return;
    if (key === 'enter' && ids.length === 1) {
      event.preventDefault();
      editDraft(ids[0]);
    } else if (key === 'delete' || key === 'backspace') {
      event.preventDefault();
      setOperationError(null);
      deleteSelection(boardRef.current, ids);
    }
  }

  function editHistory(action: 'undo' | 'redo') {
    if (!isActive() || interactionBlocked) return;
    if (gestureRef.current || composingRef.current) return;
    const focused = document.activeElement;
    if (focused?.closest('[data-workspace-shortcut-recording]')) return;
    if (focused instanceof HTMLElement && (focused.isContentEditable || focused.matches('textarea, input'))) {
      window.boards?.nativeEdit(action);
    } else if (!draftRef.current && !rootRef.current?.closest('[inert]') && !focused?.closest('[data-workspace-controls]')) {
      dismissMenu(true);
      setOperationError(null);
      void onHistoryStep(action).catch(showOperationError);
    }
  }

  function keyUp(event: KeyboardEvent) {
    if (event.key === ' ' && spaceRef.current) {
      spaceRef.current = false;
      setSpace(false);
    }
  }

  function pointerCancel(event: PointerEvent) {
    if (gestureRef.current?.pointerId === event.pointerId) cancelGesture();
  }

  function windowBlur() {
    cancelGesture();
    dismissMenu(false);
    spaceRef.current = false;
    setSpace(false);
  }

  function outsidePointerDown(event: PointerEvent) {
    if (!event.isPrimary || !(event.target instanceof Element)) return;
    const target = event.target;
    if (!viewportRef.current?.contains(target) || event.button !== 0 || event.shiftKey) lastBoxClick.current = null;
    const samePane = target.closest('[data-pane-id]')?.getAttribute('data-pane-id') === paneId;
    if (samePane && target.closest('[data-canvas-context-menu]')) return;
    dismissMenu(false);
    if (event.button !== 0) return;
    if ((samePane && target.closest('[data-file-status], [data-selection-inspector]')) || (target.closest('[data-canvas-editor]') && rootRef.current?.contains(target))) {
      return;
    }
    if (draftRef.current) {
      if (!finishDraft(false)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        (richEditor.current ?? editorRef.current)?.focus({ preventScroll: true });
        return;
      }
      if (fontReady) measure(boardRef.current);
    }
    if (zoomOpenRef.current && !target.closest('[data-canvas-zoom]')) showZoom(false);
  }

  function wheel(event: WheelEvent) {
    event.preventDefault();
    if (gestureRef.current) return;
    dismissMenu(true);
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
    return () => {
      window.removeEventListener('keydown', listeners.keydown);
      window.removeEventListener('keyup', listeners.keyup);
      window.removeEventListener('pointermove', listeners.pointermove);
      window.removeEventListener('pointerup', listeners.pointerup);
      window.removeEventListener('pointercancel', listeners.pointercancel);
      window.removeEventListener('blur', listeners.blur);
      document.removeEventListener('pointerdown', outside, true);
      viewport?.removeEventListener('wheel', onWheel);
    };
  }, []);

  function onToolbarTool(next: Tool, event: ReactMouseEvent<HTMLButtonElement>) {
    if (!finishDraft(false)) return;
    cancelGesture();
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
    : space ? 'grab'
      : gesture?.kind === 'resize' ? 'ew-resize'
        : gesture?.kind === 'move' && gesture.dragging ? 'move'
          : tool === 'text' ? 'text' : tool === 'arrow' ? 'crosshair' : 'default';
  const strokeWidth = arrowStrokeWidth(camera.scale);
  const creation = draft ? { tool: 'text' as const, style: draft.box }
    : tool === 'text' ? { tool, style: creationText }
    : tool === 'arrow' ? { tool, style: creationArrow } : undefined;
  const hiddenSelection = mask && selection.some(id => mask.boxes.has(id) || mask.arrows.has(id));
  const inspector = !menu && (creation || (!gesture && selection.length > 0 && !hiddenSelection))
    ? <SelectionInspector board={board} selection={creation ? [] : selection} creation={creation} onStyle={applyStyle} /> : null;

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
    <div className="canvas-and-graph">
      <div className="canvas-column">
      <div className="wb-canvas-shell" inert={interactionBlocked} ref={rootRef}>
      <div className="wb-viewport" data-has-trees={membership.size > 0 || undefined} data-testid="canvas" aria-label="Whiteboard canvas" role="region" tabIndex={0}
        ref={viewportRef} style={{ cursor: activeCursor }}
        onPointerDown={pointerDown} onDoubleClick={doubleClick} onContextMenu={contextMenu}
        onLostPointerCapture={(event) => pointerCancel(event.nativeEvent)}>
        <div ref={mirrorRef} className="wb-text wb-measure" aria-hidden="true" />
        <svg className="wb-arrow-layer" aria-hidden="true">
          <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}
            strokeWidth={strokeWidth}>
            {arrows.map(({ id, geometry }) => {
              if (mask?.arrows.has(id)) return null;
              const { color, from, to } = board.arrows[id];
              const routed = membership.has(from) || membership.has(to);
              const picked = selectedIds.has(id);
              const selected = tool === 'select' && picked;
              const path = arrowPath(geometry);
              return <g key={id}>
                {selected && color && <path className="wb-connector wb-connector-selection" d={path}
                  strokeWidth={selectionHaloWidth(camera.scale, routed)} />}
                <path data-arrow-id={id} className="wb-connector" data-board-color={color}
                  data-selection={picked ? 'true' : undefined} data-selected={selected ? 'true' : undefined} d={path} />
              </g>;
            })}
            {previewPath && <path d={previewPath} className="wb-connector wb-preview" data-board-color={creationArrow.color} />}
          </g>
        </svg>
        <svg className="wb-screen-svg" aria-hidden="true">
          {tool === 'select' && !draft && layout.filter(({ id }) => selectedIds.has(id) && !mask?.boxes.has(id)).map(({ id, rect }) => (
            <ScreenOutline key={id} rect={rect} camera={camera} />
          ))}
          {source && <ScreenOutline rect={source.rect} camera={camera} />}
          {target && <ScreenOutline rect={target.rect} camera={camera} className="wb-outline wb-target" />}
          {widthGuide && <ScreenOutline rect={widthGuide} camera={camera} className="wb-outline wb-width-guide" />}
          {marquee && <ScreenOutline rect={marquee} camera={camera} className="wb-outline wb-marquee" marquee />}
        </svg>
        <div className="wb-world" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})` }}>
          {layout.map(({ id, box, rect }) => {
            if (mask?.boxes.has(id) && id !== draftId) return null;
            const className = 'wb-text wb-label' + (box.width !== undefined ? ' wb-text-fixed' : '')
              + (membership.has(id) ? ' wb-tree-member' : '');
            return id === draftId && draft && richEditing ? (
              <div key={'rich-' + id} ref={richEditor} contentEditable suppressContentEditableWarning role="textbox"
                aria-label="Edit text" aria-multiline="true" aria-invalid={draftTooLong || undefined}
                aria-describedby={draftTooLong ? 'wb-text-error' : undefined}
                className={className + ' wb-editor'} data-canvas-editor data-box-id={draft.isNew ? undefined : id}
                data-board-color={box.color} data-board-font={box.font} style={{ ...boundsStyle(rect), minWidth: Math.min(16, rect.w) }}
                data-selection={selectedIds.has(id) ? 'true' : undefined}
                onCompositionStart={() => { composingRef.current = true; }}
                onCompositionEnd={() => { composingRef.current = false; syncRichText(); }}
                onInput={syncRichText}
                onPaste={event => {
                  event.preventDefault();
                  document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
                }}
                onDrop={event => event.preventDefault()} />
            ) : id === draftId && draft ? (
              <textarea key={id} className={className + ' wb-editor'} ref={editorRef} aria-label="Edit text"
                aria-invalid={draftTooLong || undefined} aria-describedby={draftTooLong ? 'wb-text-error' : undefined}
                data-canvas-editor data-box-id={draft.isNew ? undefined : id}
                data-board-color={box.color} data-board-font={box.font}
                data-selection={selectedIds.has(id) ? 'true' : undefined}
                style={{ ...boundsStyle(rect), minWidth: Math.min(16, rect.w) }} value={draft.box.text} rows={1}
                wrap={box.width === undefined ? 'off' : 'soft'}
                onChange={(event) => updateDraftText(event.currentTarget.value)}
                onCompositionStart={() => { composingRef.current = true; }}
                onCompositionEnd={(event) => {
                  composingRef.current = false;
                  updateDraftText(event.currentTarget.value);
                }} />
            ) : (
              <div key={id} className={className} data-box-id={id} style={{ ...boundsStyle(rect), minWidth: Math.min(16, rect.w) }}
                data-board-color={box.color} data-board-font={box.font}
                data-selection={selectedIds.has(id) ? 'true' : undefined}>
                <RichLabel box={box} />
              </div>
            );
          })}
        </div>
        {fontReady && codexDraft && (
          <DraftOverlay onAffected={setAffected} key={codexDraft.id} visible={draftVisible} draft={codexDraft} live={board} camera={camera}
            layoutMode={layoutMode} ref={codexPreview} />
        )}
        {selectedBox && !draft && handles.map((side) => {
          const point = handleCenter(selectedBox.rect, side, camera);
          return <div key={side} className="wb-resize-handle" data-resize-handle={side}
            style={{ left: point.x, top: point.y, height: Math.min(16, Math.max(7, selectedBox.rect.h*camera.scale)) }} aria-hidden="true" />;
        })}
      </div>
      {inspector}
      {menu && <CanvasContextMenu position={menu.screen} selectionCount={menu.ids.length}
        hasText={menuWidthBoxes.length > 0} widthAction={menuWidthAction} canTree={menuTreeAction === 'tree'} canUntree={menuTreeAction === 'untree'}
        onAction={menuAction} onDismiss={dismissMenu} />}
      {draft && <InlineToolbar onMark={toggleMark} pressed={pressedMarks} />}
      {draftTooLong && (
        <div className="wb-text-warning" data-canvas-editor>
          <span id="wb-text-error" role="alert">
            Text exceeds the {MAX_TEXT_LENGTH.toLocaleString('en-US')}-character limit. Shorten it to finish editing.
          </span>
          <button type="button" onClick={cancelDraft}>Cancel Edit</button>
        </div>
      )}
      {operationError && !draftTooLong && <div className="wb-text-warning" role="alert">{operationError}</div>}
      {(blocked.length > 0 || blockedPreview) && (
        <div className="wb-route-status" role="status" data-testid="blocked-connectors" data-blocked-count={blocked.length}>
          {blockedPreview ? 'Connector path unavailable'
            : blocked.length === 1 ? '1 connector path unavailable' : `${blocked.length} connector paths unavailable`}
        </div>
      )}
      <CanvasControls localGraphOpen={neighborhood ? showGraph : undefined} toggleLocalGraph={toggleGraph} active={tool} percent={Math.round(camera.scale * 100)} zoomOpen={zoomOpen}
        onTool={onToolbarTool} onToggleZoom={() => { if (finishDraft(false)) showZoom(!zoomOpenRef.current); }}
        onZoom={menuZoom} />
      </div>
      {children}
      </div>
    </div>
  );
});
