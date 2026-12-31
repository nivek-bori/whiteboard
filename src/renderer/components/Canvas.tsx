import type { LayoutFrame, LayoutRuntime } from '../editor/layout-runtime';
import type { LayoutSize } from '../../shared/layout-physics';
import {
  forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type ClipboardEvent as ReactClipboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { validateBoard, type Board, type Box } from '../../shared/board';
import { hasSubboard, sameBoard, stripSubboards } from '../../shared/subboard';
import { assertAiEditAllowed, selectionAiProtected, setAiProtection } from '../../shared/ai-protection';
import {
  copyFragment, decodeRichClipboard, duplicateSelection, encodeRichSelection, pasteFragment, pasteImages, pasteText, plainCopyText,
  richClipboardType,
} from '../../shared/board-clipboard';
import {
  imageIds, MAX_ADD_BYTES, MAX_ASPECT_RATIO, MAX_IMAGES_PER_ADD, MAX_INPUT_BYTES, type AddedImage, type BoardImage,
} from '../../shared/board-image';
import { currentAddress, ensurePng, markNewImages } from '../editor/image-files';
import { ImageLabelField } from './ImageLabelField';
import { convertMarkdown, insertMarkdown, type FormattedText } from '../../shared/markdown-paste';
import { substituteEmDashes } from '../../shared/text-substitution';
import { preservesText, typewriterAllowsInput } from '../../shared/typewriter';
import { getTextWidthState, type SpellingContext, type TextWidthState } from '../../shared/workspace-shell';
import { editList, listItems, normalizeListMarkers, type ListAction } from '../../shared/list-editing';
import type { PaneViewState } from '../../shared/workspace-session';
import { applyListInput, moveListMarkerCaret, snapListPrefixSelection } from '../editor/list-input';
import type { BoardStyle } from '../../shared/board-style';
import type { CodexDraft } from '../../shared/codex-chat';
import { addBox, canConnect, connect, removeEntities, removeEntity, setTextWidths, styleSelection, toggleBoxesMark, updateBox } from '../../shared/commands';
import {
  fitCamera, screenToWorld as toWorld, worldToScreen as toScreen, zoomAt,
  type Camera, type Point, type Rect,
} from '../../shared/geometry';
import { preflightTopology, type TopologyResult } from '../../shared/board-topology';
import { componentMode, componentSelection, connectionMode, nextComponentMode, switchComponentSelection, type ComponentMode } from '../editor/component-layout';
import { CanvasControls } from '../editor/CanvasControls';
import { alignMove, alignResize, prepareSnapping } from '../editor/snapping';
import { SnapGuides } from '../editor/SnapGuides';
import { capturePointer, MIDDLE_BUTTON, MIDDLE_BUTTON_MASK, navigateCamera, preventMiddleDefault, wheelNavigation } from '../editor/navigation';
import {
  clampCoordinate, CLICK_SLOP, DOUBLE_CLICK_DURATION, dragAxis, dragThreshold, withBoxOverride,
  type Draft, type Gesture, type HandleSide, type Tool,
} from '../editor/gestures';
import {
  applyLayoutFrame, boxBounds, clamp, isValidDraftLength, MAX_BOX_WIDTH, MAX_TEXT_LENGTH, measureBoxes,
  MIN_BOX_WIDTH, type BoxLayoutCache, type PositionedBox,
} from '../editor/layout';
import { nextPaintDetail, paintArrowDetail, paintsInViewport, paintViewport, type PaintDetail } from '../editor/paint-detail';
import { marqueeSelection, rectBetween } from '../editor/marquee';
import {
  arrowStrokeWidth, arrowPath, boundArrowPreview, canvasArrowRouter, freeArrowPath, getArrowRoutes, getVisibleArrows, hitArrow,
  hitBox, initialCamera, routeBounds, selectionHaloWidth, type ArrowRouteMemory, type ArrowRoutingWork,
} from '../editor/viewport';
import { CanvasContextMenu, type CanvasMenuAction, type ClipboardAction, type TextWidthAction } from './CanvasContextMenu';
import { DraftOverlay, type DraftOverlayHandle } from './DraftOverlay';
import { localGraph } from '../../shared/local-graph';
import { SelectionInspector } from './SelectionInspector';
import { RichLabel } from './RichLabel';
import { noteNativeLineBreak, observeCheckedTodos, readRichText, selectRichRange, writeEditorText, writeRichText, type EditorRange } from '../editor/rich-text';
import { observeSpelling, type SpellingHit, type SpellingObserver } from '../editor/spelling';
import { extendSelectionByParagraph, sameFormats, type Mark } from '../../shared/inline-format';
import './canvas.css';

export type CanvasProps = {
  token: string;
  codexDraft: CodexDraft | null;
  draftVisible: boolean;
  paneId: string;
  isActive(): boolean;
  graphOpen: boolean;
  onGraph?(): void;
  onSelection?(ids: readonly string[]): void;
  onOpenSubwindow?(owner: string): void;
  subwindow?: boolean;
  children?: React.ReactNode;
  blocked?: boolean;
  typewriter?: boolean;
  savingStatus?: 'saving' | 'unsaved';
  onTextWidthState?(state: TextWidthState): void;
  onHistoryStep(direction:'undo'|'redo', holdId?: string): Promise<unknown>;
  canMeasureLayout?(): boolean;
  prepareLayout?(reason: 'next-action' | 'text-start'): Promise<void> | undefined;
  onCommit(board: Board, textEdit?: string, before?: Board, sizes?: ReadonlyMap<string, LayoutSize>, restore?: true): void | boolean;
  onTextEditEnd?(session: string): void;
  onActivity(active: boolean): void;
};
export type CanvasHandle = {
  getViewState(): PaneViewState;
  restoreViewState(state: PaneViewState): void;
  load(board: Board, fit: boolean): void;
  syncSubboard(owner: string, subboard: Board | undefined, enclosingBoard?: Board): void;
  finish(reason?: 'save' | 'cancel'): boolean;
  attachLayout(runtime: LayoutRuntime | undefined): void;
  publishPose(frame: LayoutFrame): void;
  syncCommitted(board: Board, poseOnly?: boolean): void;
  cancelPointer(): void;
  endLayoutCapture(): void;
  waitForLayoutGesture(): Promise<void> | undefined;
  isPointerActive(): boolean;
  focus(): void;
  clearSelection(): void;
  applyHistoryEdit(board: Board): boolean;
  canApplyCodexEdit(board: Board): boolean;
  applyCodexEdit(board: Board): boolean;
  fitDraft(): void;
  zoomStep(direction: 'in' | 'out'): void;
  clipboard(action: ClipboardAction): void;
  duplicate(): void;
  setAiProtection(protectedValue: boolean): void;
  toggleLocalGraph(): void;
  selectGraphNode(id: string): void;
  editHistory(action: 'undo' | 'redo', holdId?: string): void;
  setTextWidth(mode: 'fixed' | 'flexible'): void;
};

type LayoutGesture = Extract<Gesture, { kind: 'move' | 'resize' }>;

const emptyBoard: Board = { schemaVersion: 1, boxes: {}, arrows: {} };
const handles = ['left', 'right'] as const;
const EDGE_REACH = 5;
const INSPECTOR_DWELL_MS = 200;
const SELECTION_FIT_MS = 200;
const TYPEWRITER_NOTICE = 'Typewriter mode prevents deleting or replacing text. Turn it off in View to edit existing text.';
const toolKeys = { v: 'select', h: 'select', a: 'arrow', t: 'text' } as const;
const NO_ROOM = 'This board has no room for this image. Remove an image or use another board.';
const NOT_STORED = 'This image couldn’t be stored on this Mac. Save the board to a file to keep it.';
const BOARD_CHANGED = 'The board changed while the image was being added. Add it again.';
const URL_DROP = 'Drop an image file, or copy the image and paste it.';

type OpenMenu = {
  screen: Point;
  world: Point;
  ids: readonly string[];
  editor?: { id: string; range?: EditorRange };
  spelling?: SpellingHit;
};


function hasEntity(board: Board, id: string): boolean {
  return Object.hasOwn(board.boxes, id) || Object.hasOwn(board.arrows, id);
}

function naturalSize(address: string) {
  return new Promise<{ w: number; h: number }>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ w: image.naturalWidth, h: image.naturalHeight });
    image.onerror = () => reject(new Error('This image couldn’t be displayed.'));
    image.src = address;
  });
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

export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas({ token, codexDraft, draftVisible, paneId, isActive, graphOpen: showGraph, onGraph, onSelection, onOpenSubwindow, subwindow, children, blocked: interactionBlocked, typewriter = false, savingStatus, onTextWidthState, onHistoryStep, onCommit, onTextEditEnd, onActivity, prepareLayout, canMeasureLayout }, ref) {
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const codexPreview = useRef<DraftOverlayHandle>(null);
  const richEditor = useRef<HTMLDivElement>(null);
  const savedRichSelection = useRef<Range | null>(null);
  const boardRef = useRef<Board>(emptyBoard);
  const selectionRef = useRef<readonly string[]>([]);
  const toolRef = useRef<Tool>('select');
  const draftRef = useRef<Draft | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const gesturePointer = useRef<PointerEvent | null>(null);
  const cameraRef = useRef(initialCamera);
  const cameraFrame = useRef<number | null>(null);
  const activityRef = useRef(false);
  const composingRef = useRef(false);
  const compositionStartText = useRef<string | null>(null);
  const compositionSnapshot = useRef<(FormattedText & { range: EditorRange | null }) | null>(null);
  const inputSelection = useRef<EditorRange | null>(null);
  const substitutingText = useRef(false);
  const listSelections = useRef<{ before: FormattedText; after: FormattedText;
    from: EditorRange; to: EditorRange; backward: boolean; nextBackward: boolean }[]>([]);
  const spaceRef = useRef(false);
  const suppressDoubleClickRef = useRef(false);
  const lastBoxClick = useRef<{id:string;time:number;x:number;y:number}|null>(null);
  const fitPending = useRef(false);
  const fittedCamera = useRef<Camera | null>(null);
  const cache = useRef<BoxLayoutCache>(new Map());
  const layoutDrag = useRef<{ latest: LayoutGesture; finished: boolean; pending?: Promise<void> } | undefined>(undefined);
  const layoutRuntime = useRef<LayoutRuntime | undefined>(undefined);
  const poseFrame = useRef<LayoutFrame | undefined>(undefined);
  const measuredLayout = useRef<PositionedBox[]>([]);
  const measurementIdentity = useRef(0);
  const [managed, setManaged] = useState(false);
  const [layoutSettled, setLayoutSettled] = useState(true);
  const [routePass, setRoutePass] = useState(0);
  const [hoveredArrow, setHoveredArrow] = useState<string>();
  const [focusedPaintBox, setFocusedPaintBox] = useState<string>();
  const paintDetail = useRef<PaintDetail>('full');
  const layoutRef = useRef<PositionedBox[]>([]);
  const layoutScene = useRef<Board>(emptyBoard);
  const layoutBoard = useRef<Board | null>(null);
  const routeMemory = useRef<ArrowRouteMemory>(new Map());
  const zoomOpenRef = useRef(false);
  const menuRef = useRef<OpenMenu | null>(null);
  const pendingEditorMenu = useRef<{ menu: OpenMenu; session?: string; time: number; x: number; y: number } | null>(null);
  const spellingHandler = useRef<(context: SpellingContext) => void>(() => {});
  const spellingObserver = useRef<SpellingObserver | null>(null);
  const pointerRef = useRef<Point | null>(null);
  const inspectorTimer = useRef<number | undefined>(undefined);
  const inspectorPointer = useRef<Point | null>(null);
  const clipboardVersion = useRef(0);
  const copyNumber = useRef(0);
  const loadCount = useRef(0);
  const [edgeHover, setEdgeHover] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string } | null>(null);

  const [board, setBoard] = useState<Board>(emptyBoard);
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
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [cycleWitness, setCycleWitness] = useState<{ message: string; boxIds: ReadonlySet<string>; arrowIds: ReadonlySet<string> } | null>(null);
  const witness = cycleWitness?.message === operationError ? cycleWitness : null;
  const [inspectorRevealed, setInspectorRevealed] = useState(false);

  const draggedBoard = !managed && gesture?.kind === 'move' ? gesture.current : undefined;
  const resized = !managed && gesture?.kind === 'resize' && gesture.current ? gesture : undefined;
  const overrideId = draft?.id ?? resized?.id;
  const overrideBox = draft?.box ?? resized?.current;
  const scene = useMemo(
    () => overrideId && overrideBox ? withBoxOverride(board, overrideId, overrideBox) : draggedBoard ?? board,
    [board, draggedBoard, overrideId, overrideBox],
  );
  const detail = managed ? paintDetail.current : 'full';
  const router = useMemo(() => canvasArrowRouter(layout, camera.scale, managed), [layout, camera.scale, managed]);
  const routing = useMemo(() => {
    let work: ArrowRoutingWork | undefined;
    const routes = getArrowRoutes(board, layout, camera.scale, router, routeMemory.current, managed ? {
      kind: 'managed', settled: layoutSettled, detail, onWork: result => { work = result; },
    } : undefined);
    return { ...routes, work };
  }, [board, layout, camera.scale, router, managed, layoutSettled, detail, routePass]);
  const { arrows, blocked } = routing;
  const arrowBounds = useMemo(() => managed ? new Map(arrows.map(arrow => [arrow.id, routeBounds(arrow.geometry)])) : undefined, [managed, arrows]);
  useEffect(() => {
    if (!managed || !layoutSettled || !routing.work?.qualityRemaining || !routing.work.qualitySearches) return;
    const frame = requestAnimationFrame(() => setRoutePass(pass => pass + 1));
    return () => cancelAnimationFrame(frame);
  }, [managed, layoutSettled, routing]);
  const [affected, setAffected] = useState<{draftId:string;boxes:Set<string>;arrows:Set<string>}|null>(null);
  const mask = draftVisible && affected?.draftId === codexDraft?.id ? affected : null;
  const selectableLayout = (items: readonly PositionedBox[]) => mask ? items.filter(n=>!mask.boxes.has(n.id)) : items;
  const neighborhood = useMemo(() => localGraph(board, selection), [board, selection]);
  const editingOrDragging = !!gesture || !!draft;
  function toggleGraph() { if (neighborhood && !interactionBlocked) onGraph?.(); }

  const [viewportSize, setViewportSize] = useState({ w: 0, h: 0 });
  const viewportWidth = viewportSize.w;
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const area = viewport.closest<HTMLElement>('.pane-body') ?? viewport;
    let w = area.clientWidth, h = area.clientHeight;
    let top = area.getBoundingClientRect().top;
    let zen = !!area.closest('.workspace-root')?.hasAttribute('data-zen');
    const observer = new ResizeObserver(() => {
      const nw = area.clientWidth, nh = area.clientHeight;
      const nextTop = area.getBoundingClientRect().top;
      const nextZen = !!area.closest('.workspace-root')?.hasAttribute('data-zen');
      const width = viewport.clientWidth, height = viewport.clientHeight;
      setViewportSize(size => size.w === width && size.h === height ? size : { w: width, h: height });
      const zenChanged = nextZen !== zen;
      if (w && h && nw && nh && (zenChanged || (!gestureRef.current && (nw !== w || nh !== h)))) {
        const current = cameraRef.current;
        const wasFitted = fittedCamera.current === current;
        if (zenChanged) {
          const adjusted = { ...current, y: current.y + top - nextTop };
          flushSync(() => changeCamera(adjusted));
          if (wasFitted) fittedCamera.current = adjusted;
        }
        else if (wasFitted && area.closest('[data-split=true]')) fit();
        else changeCamera({...current, x:current.x+(nw-w)/2, y:current.y+(nh-h)/2});
      }
      w = nw;
      h = nh;
      top = nextTop;
      zen = nextZen;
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
  const layoutSelection = useMemo(() => managed ? componentSelection(board, selection) : undefined,
    [board, managed, selection]);
  const menuLayoutSelection = managed && menu && !menu.editor ? componentSelection(board, menu.ids) : undefined;
  const marquee = gesture?.kind === 'marquee' ? gesture.rect : undefined;
  const selectedBox = tool === 'select' && !marquee && selection.length === 1
    ? layout.find(({ id }) => selectedIds.has(id) && !mask?.boxes.has(id)) : undefined;
  const menuBoxes = menu?.ids.filter((id) => Object.hasOwn(board.boxes, id)) ?? [];
  const menuWidthBoxes = menu?.editor && draft?.id === menu.editor.id ? [draft.box]
    : menuBoxes.map(id => board.boxes[id]).filter(box => !box.image);
  const menuWidthAction = menuWidthBoxes.length === 0 ? undefined
    : menuWidthBoxes.some(box => box.width === undefined) ? 'fix-width' : 'flexible-width';
  const arrowDrag = gesture?.kind === 'arrow' ? gesture : undefined;
  const source = arrowDrag && layout.find(({ id }) => id === arrowDrag.source);
  const target = arrowDrag?.target && layout.find(({ id }) => id === arrowDrag.target);
  const boundPreview = source && target && boundArrowPreview(source, target, router, camera.scale,
    managed && board.schemaVersion === 2 ? connectionMode(board, source.id, target.id) : undefined, arrows);
  const previewPath = boundPreview ? arrowPath(boundPreview)
    : source && arrowDrag?.cursor && !target ? freeArrowPath(source, arrowDrag.cursor, router,
      managed && board.schemaVersion === 2 ? componentMode(board, source.id) : undefined) : undefined;
  const blockedPreview = source && target && !boundPreview;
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

  function select(ids: readonly string[], notify = true) {
    const previous = selectionRef.current;
    if (ids.length === previous.length && ids.every((id, index) => previous[index] === id)) return;
    stopCameraAnimation();
    clipboardVersion.current += 1;
    selectionRef.current = ids;
    setSelection(ids);
    if (notify) onSelection?.(ids);
  }

  function choose(next: Tool) {
    toolRef.current = next;
    setTool(next);
  }

  function showZoom(open: boolean) {
    zoomOpenRef.current = open;
    setZoomOpen(open);
  }

  function stopCameraAnimation() {
    if (cameraFrame.current !== null) cancelAnimationFrame(cameraFrame.current);
    cameraFrame.current = null;
  }

  function publishCamera(next: Camera) {
    paintDetail.current = nextPaintDetail(next.scale, paintDetail.current);
    cameraRef.current = next;
    setCamera(next);
  }

  function changeCamera(next: Camera) {
    stopCameraAnimation();
    publishCamera(next);
  }

  function animateCamera(target: Camera, center: Point) {
    stopCameraAnimation();
    const start = cameraRef.current;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reducedMotion.matches || (start.x === target.x && start.y === target.y && start.scale === target.scale)) {
      publishCamera(target);
      return;
    }
    const from = toWorld(center, start);
    const to = toWorld(center, target);
    const logRatio = Math.log(target.scale / start.scale);
    const startTime = performance.now();

    function frame(time: number) {
      const t = reducedMotion.matches ? 1 : clamp((time - startTime) / SELECTION_FIT_MS, 0, 1);
      const progress = t ** 3 * (t * (t * 6 - 15) + 10);
      const scale = start.scale * Math.exp(logRatio * progress);
      const next = t === 1 ? target : {
        x: center.x - (from.x + (to.x - from.x) * progress) * scale,
        y: center.y - (from.y + (to.y - from.y) * progress) * scale,
        scale,
      };
      cameraFrame.current = t < 1 ? requestAnimationFrame(frame) : null;
      // Keep input coordinates in sync with the frame React has rendered.
      flushSync(() => publishCamera(next));
    }

    cameraFrame.current = requestAnimationFrame(frame);
  }

  function changeDraft(next: Draft | null) {
    pendingEditorMenu.current = null;
    if (next && !draftRef.current) {
      stopCameraAnimation();
      clipboardVersion.current += 1;
      next = { ...next, session: crypto.randomUUID(), original: next.isNew ? undefined : boardRef.current.boxes[next.id] };
    }
    if (!next) {
      savedRichSelection.current = null;
      compositionSnapshot.current = null;
      inputSelection.current = null;
    }
    draftRef.current = next;
    setDraft(next);
    reportActivity();
    if (next && !composingRef.current) persistTextDraft(next);
  }

  function changeGesture(next: Gesture | null) {
    gestureRef.current = next;
    setGesture(next);
    reportActivity();
  }

  function replaceBoard(next: Board) {
    stopCameraAnimation();
    clipboardVersion.current += 1;
    boardRef.current = next;
    setBoard(next);
    select(selectionRef.current.filter((id) => hasEntity(next, id)));
  }

  function commit(next: Board, textEdit?: string) {
    const previous = boardRef.current;
    if (next === previous) return true;
    if (layoutRuntime.current) {
      if (onCommit(next, textEdit, previous, layoutSizes(measure(next))) === false) return false;
      if (boardRef.current === previous) syncCommitted(next);
      return true;
    }
    if (subwindow && onCommit(next, textEdit) === false) return false;
    replaceBoard(next);
    if (!subwindow) onCommit(next, textEdit);
    return true;
  }

  function persistTextDraft(editing: Draft): boolean {
    if (!isValidDraftLength(editing.box.text)) return true;
    if (!editing.box.text.trim()) return true;
    const previous = boardRef.current;
    try {
      const next = Object.hasOwn(previous.boxes, editing.id)
        ? updateBox(previous, editing.id, { text: editing.box.text, formats: editing.box.formats,
          color: editing.box.color, font: editing.box.font, width: editing.box.width })
        : editing.isNew ? addBox(previous, editing.id, editing.box) : previous;
      return commit(next, editing.session);
    } catch (error) {
      showOperationError(error);
      return false;
    }
  }

  function revertTextDraft(editing: Draft): boolean {
    const previous = boardRef.current;
    const original = editing.original;
    try {
      const next = editing.isNew ? removeEntity(previous, editing.id)
        : original ? updateBox(previous, editing.id, { text: original.text, formats: original.formats,
          color: original.color, font: original.font, width: original.width }) : previous;
      return commit(next, editing.session);
    } catch (error) {
      showOperationError(error);
      return false;
    }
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
      if (pointer) richEditor.current?.focus({ preventScroll: true });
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
    pendingEditorMenu.current = null;
    const current = menuRef.current;
    if (!current) return;
    menuRef.current = null;
    setMenu(null);
    if (!restoreFocus) return;
    const editor = current.editor;
    if (editor && draftRef.current?.id === editor.id) {
      const rich = richEditor.current;
      rich?.focus({ preventScroll: true });
      if (rich && editor.range) selectRichRange(rich, editor.range);
    } else focusViewport();
  }

  function showOperationError(error: unknown) {
    setOperationError(error instanceof Error ? error.message : String(error));
  }

  function acceptTopology(result: TopologyResult, previous: Board) {
    if (result.ok) {
      if (result.board !== previous) {
        setOperationError(null);
        setCycleWitness(null);
        commit(result.board);
      }
      return;
    }
    if (result.witness) {
      const labels = result.witness.boxIds.map(id => previous.boxes[id]?.text.split(/\r?\n/, 1)[0].trim() || id);
      const message = 'Tree requires a cycle-free layout. ' + labels.join(' → ');
      setCycleWitness({ message, boxIds: new Set(result.witness.boxIds), arrowIds: new Set(result.witness.arrowIds) });
      setOperationError(message);
    } else {
      setCycleWitness(null);
      showOperationError(result.message);
    }
  }

  function changeComponentMode(mode: ComponentMode, ids = selectionRef.current) {
    const previous = boardRef.current;
    if (!layoutRuntime.current || previous.schemaVersion !== 2 || interactionBlocked || gestureRef.current || draftRef.current) return;
    if (mask && ids.some(id => mask.boxes.has(id) || mask.arrows.has(id))) return;
    acceptTopology(switchComponentSelection(previous, ids, mode), previous);
    focusViewport();
  }

  function blockedTyping() {
    showOperationError(TYPEWRITER_NOTICE);
  }

  useLayoutEffect(() => {
    setOperationError(old => old === TYPEWRITER_NOTICE ? null : old);
  }, [typewriter]);

  function readEditorRange(): EditorRange | null {
    return richEditor.current ? readRichText(richEditor.current).range : null;
  }

  function syncRichText(event?: InputEvent, previousText?: string) {
    const current = draftRef.current;
    const rich = richEditor.current;
    if (!rich || !current || substitutingText.current) return;
    if (event?.inputType === 'insertLineBreak') noteNativeLineBreak(rich);
    let contents = readRichText(rich);
    const baseline = compositionSnapshot.current ?? current.box;
    if (typewriter && !composingRef.current && !preservesText(baseline.text, contents.text)) {
      writeEditorText(rich, { ...current.box, text: baseline.text, formats: baseline.formats });
      const saved = compositionSnapshot.current?.range ?? inputSelection.current;
      const range = saved ?? { start: baseline.text.length, end: baseline.text.length };
      selectRichRange(rich, { start: Math.min(range.start, baseline.text.length), end: Math.min(range.end, baseline.text.length) });
      if (current.box.text !== baseline.text || !sameFormats(current.box.formats, baseline.formats)) {
        changeDraft({ ...current, box: { ...current.box, text: baseline.text, formats: baseline.formats } });
      }
      blockedTyping();
      return;
    }
    if (event?.inputType === 'historyUndo' || event?.inputType === 'historyRedo') {
      const undo = event.inputType === 'historyUndo';
      const entry = [...listSelections.current].reverse().find(entry => {
        const from = undo ? entry.after : entry.before;
        const to = undo ? entry.before : entry.after;
        return from.text === current.box.text && to.text === contents.text &&
          sameFormats(from.formats, current.box.formats) && sameFormats(to.formats, contents.formats);
      });
      if (entry) {
        selectRichRange(rich, undo ? entry.from : entry.to);
        if (undo ? entry.backward : entry.nextBackward) {
          const selection = document.getSelection();
          const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
          if (selection && range) selection.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset);
        }
      }
    }
    if (!typewriter && !composingRef.current && (previousText !== undefined || event?.inputType?.startsWith('insert'))) {
      const before = previousText ?? current.box.text;
      let start = 0, oldEnd = before.length, newEnd = contents.text.length;
      while (start < oldEnd && start < newEnd && before[start] === contents.text[start]) start++;
      while (oldEnd > start && newEnd > start && before[oldEnd - 1] === contents.text[newEnd - 1]) { oldEnd--; newEnd--; }
      const converted = substituteEmDashes(contents, { start, end: newEnd });
      if (converted.replacements.length) {
        const range = contents.range;
        const selection = document.getSelection();
        const domRange = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
        const backward = domRange && !selection!.isCollapsed && selection!.anchorNode === domRange.endContainer &&
          selection!.anchorOffset === domRange.endOffset;
        substitutingText.current = true;
        try {
          for (const replacement of [...converted.replacements].reverse()) {
            selectRichRange(rich, replacement);
            document.execCommand('insertText', false, replacement.text);
          }
          if (range) {
            selectRichRange(rich, converted.mapRange(range));
            if (backward && selection?.rangeCount) {
              const restored = selection.getRangeAt(0);
              selection.setBaseAndExtent(restored.endContainer, restored.endOffset, restored.startContainer, restored.startOffset);
            }
          }
        } finally { substitutingText.current = false; }
        contents = readRichText(rich);
      }
    }
    const { text, formats } = contents;
    if (current.box.text !== text || !sameFormats(formats, current.box.formats)) {
      setOperationError(old => old === TYPEWRITER_NOTICE ? null : old);
      changeDraft({ ...current, box: { ...current.box, text, formats } });
    } else if (previousText !== undefined && !composingRef.current) persistTextDraft(current);
  }

  function pasteEditor(event: ReactClipboardEvent<HTMLElement>) {
    const current = draftRef.current;
    if (!current || composingRef.current) return;
    event.preventDefault();
    const source = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (!source) return;
    const original = decodeRichClipboard(event.clipboardData.getData(richClipboardType), source);
    const mode = original ? 'preserve' : 'inherit';
    const rich = richEditor.current;
    const contents = rich ? readRichText(rich) : current.box;
    const range = readEditorRange();
    if (!range) return;
    if (typewriter && range.start !== range.end) { blockedTyping(); return; }
    const before = contents.text.slice(0, range.start);
    const startsParagraph = range.start === 0 || /\n[\t ]*$/.test(before);
    // Include destination context so a paste inside a fenced block stays literal.
    const normalized = startsParagraph && !original
      ? normalizeListMarkers({ text: before + source }).text.slice(normalizeListMarkers({ text: before }).text.length)
      : source;
    const formatted = substituteEmDashes(original ?? convertMarkdown(normalized));
    const inserted = insertMarkdown(contents, range, source, formatted, mode);
    if (!inserted) {
      showOperationError('This paste exceeds the text limit or has an invalid selection.');
      return;
    }
    setOperationError(null);
    if (rich) pasteRichMarkdown(rich, source, range, formatted, mode);
  }

  function copyEditor(event: ReactClipboardEvent<HTMLElement>): boolean {
    const current = draftRef.current;
    if (!current || composingRef.current) return false;
    const range = readEditorRange();
    if (!range || range.start === range.end) return false;
    const copied = encodeRichSelection(richEditor.current ? readRichText(richEditor.current) : current.box, range);
    if (!copied) return false;
    event.preventDefault();
    event.clipboardData.setData('text/plain', copied.text);
    if (copied.rich) event.clipboardData.setData(richClipboardType, copied.rich);
    return true;
  }

  function cutEditor(event: ReactClipboardEvent<HTMLElement>) {
    if (typewriter) { event.preventDefault(); blockedTyping(); return; }
    if (!copyEditor(event)) return;
    document.execCommand('delete');
    syncRichText();
  }

  function pasteRichMarkdown(rich: HTMLDivElement, source: string, range: EditorRange, formatted: FormattedText, mode: 'preserve' | 'inherit') {
    const current = draftRef.current;
    if (!current) return;
    const inserted = insertMarkdown(readRichText(rich), range, source, formatted, mode);
    if (!inserted) return;
    const text = inserted.text.slice(range.start, inserted.range.start);
    const formats = inserted.formats?.flatMap(run => {
      const start = Math.max(range.start, run.start);
      const end = Math.min(inserted.range.start, run.end);
      return end > start ? [{ ...run, start: start - range.start, end: end - range.start }] : [];
    });
    const fragment = document.createElement('span');
    fragment.style.whiteSpace = 'pre-wrap';
    fragment.style.fontWeight = 'normal';
    fragment.style.fontStyle = 'normal';
    fragment.style.textDecoration = 'none';
    const write = inserted.range.start === inserted.text.length ? writeEditorText : writeRichText;
    write(fragment, { ...current.box, text, formats });
    selectRichRange(rich, range);
    substitutingText.current = true;
    try { document.execCommand('insertHTML', false, fragment.outerHTML); }
    finally { substitutingText.current = false; }
    selectRichRange(rich, inserted.range);
    syncRichText(undefined, current.box.text);
  }

  function toggleMark(mark: Mark) {
    const current = draftRef.current;
    if (!current || composingRef.current) return;
    if (!richEditor.current) return;
    const rich = richEditor.current;
    if (!readEditorRange() && savedRichSelection.current) {
      const selection = document.getSelection();
      rich.focus({ preventScroll: true });
      selection?.removeAllRanges();
      selection?.addRange(savedRichSelection.current);
    }
    document.execCommand(mark);
    syncRichText();
  }

  function listCommand(action: ListAction) {
    const rich = richEditor.current;
    if (!rich || !draftRef.current || composingRef.current || substitutingText.current) return false;
    const contents = readRichText(rich);
    if (!contents.range) return false;
    const selection = document.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    const backward = !!range && !selection!.isCollapsed && selection!.anchorNode === range.endContainer && selection!.anchorOffset === range.endOffset;
    const next = editList({ ...contents, range: contents.range, backward }, action);
    if (!next) return false;
    if (typewriter && !preservesText(contents.text, next.text)) { blockedTyping(); return true; }
    const typingMarks = (['bold', 'italic', 'underline'] as const).map(mark => [mark, document.queryCommandState(mark)] as const);
    substitutingText.current = true;
    let changed = false;
    try {
      changed = applyListInput(rich, next);
      if (changed && next.range.start === next.range.end) {
        for (const [mark, active] of typingMarks) if (document.queryCommandState(mark) !== active) document.execCommand(mark);
      }
    }
    finally { substitutingText.current = false; }
    if (changed) {
      listSelections.current.push({ before: { text: contents.text, formats: contents.formats },
        after: { text: next.text, formats: next.formats }, from: contents.range, to: next.range, backward, nextBackward: next.backward });
      if (listSelections.current.length > 100) listSelections.current.shift();
      syncRichText();
    }
    return changed;
  }

  function refreshLayout(scene: Board, sourceBoard: Board) {
    layoutScene.current = scene;
    layoutBoard.current = sourceBoard;
    measuredLayout.current = measure(scene);
    publishLayout(applyLayoutFrame(measuredLayout.current, poseFrame.current, draftRef.current?.id));
    if (!draftRef.current && !gestureRef.current && canMeasureLayout?.()) reportMeasurement('restore');
    if (fitPending.current) {
      fitPending.current = false;
      fit();
    }
  }

  useLayoutEffect(() => {
    if (fontReady) refreshLayout(scene, board);
  }, [fontReady, scene, board, managed]);

  useLayoutEffect(() => {
    const rich = richEditor.current;
    if (!rich) return;
    const beforeInput = (event: InputEvent) => {
      if (substitutingText.current) return;
      const range = readEditorRange();
      inputSelection.current = range;
      if (typewriter && !event.isComposing && !composingRef.current) {
        const replaces = !!range && range.start !== range.end || [...(event.getTargetRanges?.() ?? [])]
          .some(target => target.startContainer !== target.endContainer || target.startOffset !== target.endOffset);
        if (!typewriterAllowsInput(event.inputType, replaces)) {
          if (event.cancelable) event.preventDefault();
          blockedTyping();
          return;
        }
      }
      if (typewriter && event.inputType === 'insertText' && event.data === ' ') return;
      if (event.cancelable && !event.isComposing && event.inputType === 'insertText' && event.data === ' ' && listCommand('space')) event.preventDefault();
    };
    rich.addEventListener('beforeinput', beforeInput);
    return () => rich.removeEventListener('beforeinput', beforeInput);
  });

  function toggleTodo(id: string, offset: number) {
    if (interactionBlocked || gestureRef.current || draftRef.current) return;
    const box = boardRef.current.boxes[id];
    if (!box) return;
    const next = editList({ ...box, range: { start: offset, end: offset } }, { type: 'toggle', offset });
    if (next) commit(updateBox(boardRef.current, id, { text: next.text, formats: next.formats }));
  }

  function editorPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.metaKey || event.altKey || event.shiftKey || event.ctrlKey || composingRef.current) return;
    const rich = event.currentTarget;
    const contents = readRichText(rich);
    if (!/[☐☑]/.test(contents.text)) return;
    const hit = document.caretRangeFromPoint(event.clientX, event.clientY);
    const selection = document.getSelection();
    if (!hit || !selection || !rich.contains(hit.startContainer)) return;
    const original = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined;
    const backward = original && !selection.isCollapsed && selection.anchorNode === original.endContainer && selection.anchorOffset === original.endOffset;
    selection.removeAllRanges(); selection.addRange(hit);
    const at = readRichText(rich).range?.start;
    const item = listItems(contents.text).find(item => item.kind === 'todo' && (item.markerStart === at || item.markerStart + 1 === at));
    let inside = false;
    if (item) {
      selectRichRange(rich, { start: item.markerStart, end: item.markerStart + 1 });
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    }
    selection.removeAllRanges();
    if (original) {
      selection.addRange(original);
      if (backward) selection.setBaseAndExtent(original.endContainer, original.endOffset, original.startContainer, original.startOffset);
    }
    if (inside && item) {
      rich.focus({ preventScroll: true });
      if (!readEditorRange()) selectRichRange(rich, { start: item.markerStart, end: item.markerStart });
      if (listCommand({ type: 'toggle', offset: item.markerStart })) event.preventDefault();
    }
  }

  function markSelection(mark: Mark) {
    const ids = selectionRef.current.filter(id => !mask?.boxes.has(id));
    if (!ids.length) return;
    setOperationError(null);
    try {
      commit(toggleBoxesMark(boardRef.current, ids, mark));
    } catch (error) {
      showOperationError(error);
    }
  }

  function selectByParagraph(direction: 'up' | 'down') {
    const rich = richEditor.current;
    if (rich) {
      const { text, range } = readRichText(rich);
      if (range) selectRichRange(rich, extendSelectionByParagraph(text, range, direction));
      return;
    }
  }

  function newDraft(start: Point, end?: Point) {
    void prepareLayout?.('text-start')?.catch(showOperationError);
    listSelections.current = [];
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
    const box = current.boxes[id];
    if (box.image) {
      select([id]);
      setRenaming({ id });
      return;
    }
    void prepareLayout?.('text-start')?.catch(showOperationError);
    const rect = layoutBoard.current === current ? layoutRef.current.find(item => item.id === id)?.rect : undefined;
    listSelections.current = [];
    select([id]);
    changeDraft({ id, box: rect ? { ...box, x: clampCoordinate(rect.x), y: clampCoordinate(rect.y) } : box, isNew: false });
  }

  function finishDraft(focus: boolean): boolean {
    const current = draftRef.current;
    if (!current) return true;
    if (composingRef.current || !isValidDraftLength(current.box.text)) return false;
    if (current.box.text.trim() !== '') {
      if (!persistTextDraft(current)) return false;
      select([current.id]);
    } else if (current.isNew) {
      if (!revertTextDraft(current)) return false;
    } else {
      try {
        const next = removeEntity(boardRef.current, current.id);
        if (!commit(next, current.session)) return false;
      } catch (error) { showOperationError(error); return false; }
    }
    if (current.session) onTextEditEnd?.(current.session);
    choose('select');
    changeDraft(null);
    if (focus) focusViewport();
    return true;
  }

  function cancelDraft() {
    const current = draftRef.current;
    if (current && !revertTextDraft(current)) return;
    if (current?.session) onTextEditEnd?.(current.session);
    composingRef.current = false;
    choose('select');
    changeDraft(null);
    focusViewport();
  }

  function measure(measuredBoard: Board): PositionedBox[] {
    if (!mirrorRef.current) return [];
    return measureBoxes(measuredBoard, mirrorRef.current, cache.current);
  }

  function layoutSizes(items: readonly PositionedBox[]): ReadonlyMap<string, LayoutSize> {
    return new Map(items.map(({ id, rect }) => [id, { w: rect.w, h: rect.h }]));
  }

  function reportMeasurement(cause: 'restore' | 'edit') {
    const runtime = layoutRuntime.current;
    const frame = poseFrame.current;
    if (runtime && frame && measuredLayout.current.length) {
      runtime.measure({ scope: runtime.scope, epoch: frame.epoch, pane: paneId,
        identity: ++measurementIdentity.current, sizes: layoutSizes(measuredLayout.current) }, cause);
    }
  }

  function publishPose(frame: LayoutFrame) {
    poseFrame.current = frame;
    setLayoutSettled(frame.settled);
    publishLayout(applyLayoutFrame(measuredLayout.current, frame, draftRef.current?.id));
  }

  function syncCommitted(next: Board, poseOnly = false) {
    if (next === boardRef.current) return;
    const previous = boardRef.current;
    boardRef.current = next;
    if (!poseOnly) {
      clipboardVersion.current += 1;
      setBoard(next);
      select(selectionRef.current.filter(id => hasEntity(next, id)), false);
    } else if (layoutBoard.current === previous) {
      layoutBoard.current = next;
    }
  }

  function publishLayout(next: PositionedBox[]) {
    layoutRef.current = next;
    setLayout(next);
  }

  function resetLayout() {
    routeMemory.current.clear();
    poseFrame.current = undefined;
    measuredLayout.current = [];
    layoutBoard.current = null;
    layoutScene.current = emptyBoard;
    publishLayout([]);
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

  function fitSelection() {
    const viewport = viewportRef.current;
    const ids = new Set(selectionRef.current);
    if (!viewport || !ids.size) return;
    const rectangles = layoutRef.current.filter(box => ids.has(box.id)).map(box => box.rect);
    const visible = layoutRuntime.current ? visibleArrowGeometry(layoutRef.current)
      : getVisibleArrows(boardRef.current, layoutRef.current, cameraRef.current.scale);
    for (const { id, geometry } of visible) {
      if (!ids.has(id)) continue;
      const points = [geometry.start, geometry.end, geometry.left, geometry.right,
        ...(geometry.pieces ?? []).flatMap(piece => piece.control ? [piece.end, piece.control] : [piece.end])];
      const xs = points.map(point => point.x), ys = points.map(point => point.y);
      rectangles.push({ x: Math.min(...xs), y: Math.min(...ys),
        w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
    }
    if (!rectangles.length) return;
    const size = { w: viewport.clientWidth, h: viewport.clientHeight };
    const center = { x: size.w / 2, y: size.h / 2 };
    const fitted = fitCamera(rectangles, size, viewport.closest('[data-split=true]') ? 1.5 : 4);
    animateCamera(zoomAt(fitted, center, fitted.scale * 0.85), center);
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
    const faces = ['400 24px "Shantell Sans"', ...['400', '700', 'italic 400', 'italic 700'].map(face => `${face} 24px "Whiteboard Serif"`)];
    void Promise.allSettled(faces.map(face => document.fonts.load(face))).then(markReady);
    return () => { subscribed = false; };
  }, []);

  useLayoutEffect(() => {
    const rich = richEditor.current;
    const current = draftRef.current;
    if (draftId && current && rich) {
      writeEditorText(rich, current.box);
      const clearCheckedTodos = observeCheckedTodos(rich);
      rich.focus({ preventScroll: true });
      const atEnd = current.box.text.length;
      selectRichRange(rich, { start: atEnd, end: atEnd });
      const update = () => {
        const selection = document.getSelection();
        if (!selection?.rangeCount || !rich.contains(selection.anchorNode) || !rich.contains(selection.focusNode)) return;
        if (!composingRef.current && !substitutingText.current) snapListPrefixSelection(rich, selection);
        savedRichSelection.current = selection.getRangeAt(0).cloneRange();
      };
      update();
      document.addEventListener('selectionchange', update);
      return () => {
        clearCheckedTodos();
        document.removeEventListener('selectionchange', update);
      };
    }
  }, [draftId]);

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
    setOperationError(null);
    try {
      if (!commit(removeEntities(previous, ids))) {
        showOperationError('Could not delete the selected objects.');
      }
    } catch (error) {
      showOperationError(error);
    }
  }

  function protectSelection(ids: readonly string[], protectedValue: boolean) {
    if (clipboardBlocked()) return;
    setOperationError(null);
    commit(setAiProtection(boardRef.current, ids, protectedValue));
  }

  function duplicateObjects(ids: readonly string[]) {
    if (clipboardBlocked() || !ids.length) return;
    setOperationError(null);
    try {
      const distance = 24 / cameraRef.current.scale;
      const result = duplicateSelection(boardRef.current, ids, boxBounds(layoutRef.current), { x: distance, y: distance });
      if (!result.ids.length || !commit(result.board)) return;
      choose('select');
      select(result.ids);
    } catch (error) {
      showOperationError(error);
    }
  }

  function finishRename(id: string, value: string | null) {
    setRenaming(current => current?.id === id ? null : current);
    focusViewport();
    const box = boardRef.current.boxes[id];
    const text = value?.trim();
    if (!text || !box?.image || text === box.text) return;
    setOperationError(null);
    try { commit(updateBox(boardRef.current, id, { text })); }
    catch (error) { showOperationError(error); }
  }

  async function insertImages(images: readonly AddedImage[], at: Point, skipped: number, reasons: string[] = []) {
    const loads = loadCount.current;
    const total = images.length + skipped;
    const ready: { image: BoardImage; text: string; stored: boolean }[] = [];
    for (const added of images) {
      try {
        const { w, h } = await naturalSize(currentAddress(added.id));
        if (!w || !h || h / w > MAX_ASPECT_RATIO) throw new Error('This image is too tall for its width.');
        if (!await window.boardImages.fits(token, [...ready.map(item => item.image.id), added.id])) throw new Error(NO_ROOM);
        ready.push({ image: { id: added.id, w, h }, text: added.name, stored: added.stored });
      } catch (error) {
        reasons.push(error instanceof Error ? error.message : String(error));
      }
    }
    const failed = total - ready.length;
    const failure = failed ? `${failed} of ${total} ${total === 1 ? 'image' : 'images'} weren’t added. ${reasons[0] ?? 'A file couldn’t be read, or is over the size limits.'}` : null;
    if (!ready.length) {
      if (failure) showOperationError(failure);
      return;
    }
    const root = rootRef.current;
    if (loads !== loadCount.current || gestureRef.current || draftRef.current || composingRef.current ||
        !root?.isConnected || root.closest('[inert]')) {
      showOperationError(BOARD_CHANGED);
      return;
    }
    try {
      const pasted = pasteImages(boardRef.current, ready, at);
      markNewImages(ready.map(item => item.image.id));
      if (!pasted.ids.length || !commit(pasted.board)) return;
      choose('select');
      select(pasted.ids);
      if (failure) showOperationError(failure);
      else if (ready.some(item => !item.stored)) showOperationError(NOT_STORED);
    } catch (error) {
      showOperationError(error);
    }
  }

  function dragOver(event: React.DragEvent<HTMLDivElement>) {
    const types = event.dataTransfer.types;
    if (!types.includes('Files') && !types.includes('text/uri-list')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  async function drop(event: React.DragEvent<HTMLDivElement>) {
    const types = event.dataTransfer.types;
    if (!types.includes('Files') && !types.includes('text/uri-list')) return;
    event.preventDefault();
    const files = [...event.dataTransfer.files];
    const at = toWorld(clientToLocal(event.clientX, event.clientY), cameraRef.current);
    if (interactionBlocked || gestureRef.current) return;
    finishDraft(false);
    focusViewport();
    setOperationError(null);
    if (!files.length) {
      showOperationError(URL_DROP);
      return;
    }
    const added: AddedImage[] = [];
    const reasons: string[] = [];
    let skipped = 0;
    let bytes = 0;
    for (const file of files) {
      if (added.length >= MAX_IMAGES_PER_ADD || file.size > MAX_INPUT_BYTES || bytes + file.size > MAX_ADD_BYTES) {
        skipped++;
        reasons.push(added.length >= MAX_IMAGES_PER_ADD ? 'Add at most 20 images at once.' : 'This image is over the size limit.');
        continue;
      }
      try {
        const result = await window.boardImages.add(file.name, new Uint8Array(await file.arrayBuffer()));
        if ('error' in result) throw new Error(result.error);
        bytes += file.size;
        added.push(result);
      } catch (error) {
        skipped++;
        reasons.push(error instanceof Error ? error.message : String(error));
      }
    }
    await insertImages(added, at, skipped, reasons);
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
        if (content.kind === 'images') {
          await insertImages(content.images, anchor, content.skipped);
          return;
        }
        if (!stillCurrent() || content.kind === 'empty') return;
        if (content.kind === 'fragment' && imageIds(content.board).length) {
          if (!await window.boardImages.fits(token, imageIds(content.board))) throw new Error(NO_ROOM);
          if (!stillCurrent()) return;
        }
        const current = boardRef.current;
        const pasted = content.kind === 'fragment'
          ? pasteFragment(current, content.board, anchor)
          : pasteText(current, content.text, anchor);
        if (pasted.board === current || pasted.ids.length === 0) return;
        if (!commit(pasted.board)) return;
        choose('select');
        select(pasted.ids);
        return;
      }

      const bounds = boxBounds(layoutRef.current);
      const fragment = copyFragment(previous, ids, bounds);
      if (fragment === null) return;
      const copy = ++copyNumber.current;
      const image = ids.length === 1 && Object.hasOwn(previous.boxes, ids[0]) ? previous.boxes[ids[0]].image : undefined;
      const pngId = image && await ensurePng(image.id) ? image.id : undefined;
      if (copy !== copyNumber.current) return;
      const written = await window.boardClipboard.write(fragment, plainCopyText(previous, ids, bounds), pngId);
      if (!stillCurrent()) return;
      if (!written) throw new Error('Could not write to the clipboard.');
      if (action === 'cut') deleteSelection(boardRef.current, ids);
    } catch (error) {
      if (stillCurrent()) showOperationError(error);
    }
  }

  function captureMenu(screen: Point, ids: readonly string[], editing?: Draft): OpenMenu {
    const selection = document.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    const rich = richEditor.current;
    return { screen, ids, world: toWorld(screen, cameraRef.current),
      editor: editing && { id: editing.id,
        range: range && rich?.contains(range.commonAncestorContainer) ? readRichText(rich).range ?? undefined : undefined } };
  }

  function showMenu(next: OpenMenu) {
    showZoom(false);
    setOperationError(null);
    menuRef.current = next;
    setMenu(next);
  }

  function openMenu(screen: Point, ids: readonly string[], editing?: Draft) {
    showMenu(captureMenu(screen, ids, editing));
  }

  spellingHandler.current = (context) => {
    const pending = pendingEditorMenu.current;
    pendingEditorMenu.current = null;
    if (!pending || performance.now() - pending.time > 2000 || !isActive() || interactionBlocked ||
        Math.abs(pending.x - context.x) > 4 || Math.abs(pending.y - context.y) > 4 ||
        composingRef.current || richEditor.current !== document.activeElement ||
        !pending.menu.editor || draftRef.current?.id !== pending.menu.editor.id || draftRef.current?.session !== pending.session ||
        menuRef.current) return;
    const nativeMenu = captureMenu(pending.menu.screen, pending.menu.ids, draftRef.current ?? undefined);
    showMenu({ ...pending.menu, editor: { ...pending.menu.editor, range: nativeMenu.editor?.range } });
  };

  useEffect(() => window.workspaceShell.onSpellingContext(context => spellingHandler.current(context)), []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = observeSpelling(viewport);
    spellingObserver.current = observer;
    const changed = window.workspaceShell.onSpellingChanged(word => observer.refresh(word));
    const focus = () => observer.refresh();
    window.addEventListener('focus', focus);
    return () => {
      observer.dispose();
      spellingObserver.current = null;
      changed();
      window.removeEventListener('focus', focus);
    };
  }, []);

  function contextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    const editing = draftRef.current;
    const editorTarget = event.target instanceof Node && richEditor.current?.contains(event.target);
    pendingEditorMenu.current = null;
    const screen = clientToLocal(event.clientX, event.clientY);
    if (editing && editorTarget) {
      if (!composingRef.current && isActive() && !interactionBlocked) {
        pendingEditorMenu.current = { menu: { ...captureMenu(screen, [editing.id], editing),
          spelling: spellingObserver.current?.hit(event.clientX, event.clientY) ?? undefined }, session: editing.session,
          time: performance.now(), x: event.clientX, y: event.clientY };
      } else event.preventDefault();
      return;
    }
    event.preventDefault();
    if (gestureRef.current || !finishDraft(false)) return;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    const spelling = spellingObserver.current?.hit(event.clientX, event.clientY) ?? undefined;
    const world = toWorld(screen, cameraRef.current);
    const id = hitBox(selectableLayout(layoutRef.current), world)?.id ?? arrowAt(world);
    if (id && !selectionRef.current.includes(id)) select([id]);
    showMenu({ ...captureMenu(screen, id ? selectionRef.current : []), spelling });
  }

  function menuAction(action: CanvasMenuAction) {
    const current = menuRef.current;
    if (!current) return;
    dismissMenu(true);
    if (action === 'layout-graph' || action === 'layout-tree' || action === 'layout-none') {
      if (!current.editor) changeComponentMode(action.slice(7) as ComponentMode, current.ids);
      return;
    }
    if (action === 'add-to-dictionary') {
      if (current.spelling && spellingObserver.current?.valid(current.spelling) && !composingRef.current) {
        void window.workspaceShell.learnSpelling(current.spelling.word).catch(showOperationError);
      }
      return;
    }
    if (action === 'fix-width' || action === 'flexible-width') {
      changeTextWidth(action, current);
      return;
    }
    if (current.editor) {
      if (draftRef.current?.id === current.editor.id &&
          (action === 'copy' || action === 'cut' || action === 'paste')) {
        void window.workspaceShell.nativeEdit(action).catch(showOperationError);
      }
      return;
    }
    if (clipboardBlocked()) return;
    if (action === 'prohibit-ai' || action === 'allow-ai') protectSelection(current.ids, action === 'prohibit-ai');
    else if (action === 'duplicate') duplicateObjects(current.ids);
    else void runClipboard(action, current.ids, current.world);
  }

  function changeTextWidth(action: TextWidthAction, menu: Pick<OpenMenu, 'ids' | 'editor'>) {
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

  function visibleArrowGeometry(currentLayout: PositionedBox[]) {
    const scale = cameraRef.current.scale;
    const current = boardRef.current;
    const managed = !!layoutRuntime.current;
    const sameTopology = managed ? board.arrows === current.arrows && board.trees === current.trees : board === current;
    return sameTopology && layout === currentLayout && camera.scale === scale
      ? arrows
      : getArrowRoutes(current, currentLayout, scale, undefined, managed ? routeMemory.current : undefined,
        managed ? { kind: 'managed', settled: false } : undefined).arrows;
  }

  function arrowAt(world: Point, currentLayout = layoutRef.current): string | undefined {
    const visible = visibleArrowGeometry(currentLayout);
    return hitArrow(mask ? visible.filter(a => !mask.arrows.has(a.id)) : visible, world, cameraRef.current.scale);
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
    else if (current?.kind === 'move' && current.shiftSelection) select(current.shiftSelection);
    layoutDrag.current = undefined;
    layoutRuntime.current?.cancel(paneId);
    clearGesture();
  }

  function load(next: Board, fitCamera: boolean) {
    stopCameraAnimation();
    dismissMenu(true);
    setOperationError(null);
    const previousGesture = gestureRef.current;
    lastBoxClick.current = null;
    if (fitCamera) select([]);
    else if (previousGesture?.kind === 'marquee') select(previousGesture.originalSelection);
    else if (previousGesture?.kind === 'move' && previousGesture.shiftSelection) select(previousGesture.shiftSelection);
    layoutDrag.current = undefined;
    gestureRef.current = null;
    setGesture(null);
    if (previousGesture) releasePointer(previousGesture.pointerId);
    composingRef.current = false;
    loadCount.current += 1;
    setRenaming(null);
    if (!fitCamera && !previousGesture && !draftRef.current && next === boardRef.current) return;
    changeDraft(null);
    resetLayout();
    replaceBoard(next);
    fitPending.current = fitCamera;
    if (fontReady && next === board && !previousGesture && !draft) refreshLayout(next, next);
    reportActivity();
  }

  function canApplyCodexEdit(next: Board) {
    if (interactionBlocked) return false;
    if (gestureRef.current || draftRef.current || composingRef.current) return false;
    validateBoard(next);
    const before = boardRef.current;
    const protectedObjects = Object.values(before.boxes).some(box => box.aiProtected) ||
      Object.values(before.arrows).some(arrow => arrow.aiProtected);
    const mirror = mirrorRef.current;
    if (protectedObjects && (!fontReady || !mirror)) return false;
    const measuredBounds = protectedObjects && mirror ? {
      before: boxBounds(measureBoxes(before, mirror, cache.current)),
      after: boxBounds(measureBoxes(next, mirror, cache.current)),
      scale: cameraRef.current.scale,
    } : undefined;
    try {
      assertAiEditAllowed(before, next, { measuredBounds });
    } catch (error) {
      showOperationError(error);
      return false;
    }
    return true;
  }

  useImperativeHandle(ref, () => ({
    setTextWidth(mode) {
      const editing = draftRef.current;
      changeTextWidth(mode === 'fixed' ? 'fix-width' : 'flexible-width', {
        ids: selectionRef.current, editor: editing ? { id: editing.id } : undefined,
      });
    },
    getViewState: () => ({ camera: { ...cameraRef.current }, selection: [...selectionRef.current] }),
    restoreViewState(state) {
      stopCameraAnimation();
      fitPending.current = false;
      fittedCamera.current = null;
      if (state.camera) changeCamera({ ...state.camera });
      if (state.selection) select(state.selection.filter(id => hasEntity(boardRef.current, id)), false);
    },
    load,
    attachLayout(runtime) {
      layoutRuntime.current = runtime;
      if (!runtime) poseFrame.current = undefined;
      if (!runtime) {
        layoutDrag.current = undefined;
        setLayoutSettled(true);
      }
      setManaged(!!runtime);
    },
    publishPose,
    syncCommitted,
    cancelPointer: cancelGesture,
    endLayoutCapture: clearGesture,
    waitForLayoutGesture: () => layoutDrag.current?.pending,
    syncSubboard(owner, next, enclosingBoard) {
      const current = boardRef.current;
      if (current === enclosingBoard || (!enclosingBoard && !Object.hasOwn(current.boxes, owner))) return;
      if (!enclosingBoard && current.boxes[owner].subboard === next) return;
      let replacement: Board;
      if (enclosingBoard) replacement = enclosingBoard;
      else {
        const box: Box = { ...current.boxes[owner] };
        if (next) box.subboard = next;
        else delete box.subboard;
        replacement = withBoxOverride(current, owner, box);
      }
      if (sameBoard(stripSubboards(current), stripSubboards(replacement))) {
        if (layoutBoard.current === current) layoutBoard.current = replacement;
        if (layoutScene.current === current) layoutScene.current = replacement;
      }
      replaceBoard(replacement);
    },
    focus() {
      const editing = richEditor.current;
      if (editing) editing.focus({preventScroll:true});
      else focusViewport();
    },
    clearSelection() {
      cancelGesture();
      select([], false);
    },
    zoomStep,
    selectGraphNode(id) { if (Object.hasOwn(boardRef.current.boxes,id)) select([id]); },
    fitDraft,
    toggleLocalGraph: toggleGraph,
    editHistory,
    clipboard(action) {
      if (clipboardBlocked()) return;
      dismissMenu(true);
      void runClipboard(action, selectionRef.current);
    },
    setAiProtection(protectedValue) {
      if (clipboardBlocked()) return;
      dismissMenu(true);
      protectSelection(selectionRef.current, protectedValue);
    },
    duplicate() {
      if (clipboardBlocked()) return;
      dismissMenu(true);
      duplicateObjects(selectionRef.current);
    },
    applyHistoryEdit(next) {
      if (gestureRef.current || draftRef.current || composingRef.current) return false;
      validateBoard(next);
      if (layoutRuntime.current) return onCommit(next, undefined, boardRef.current, undefined, true) !== false;
      if (subwindow && onCommit(next) === false) return false;
      resetLayout();
      replaceBoard(next);
      if (fontReady && next === board) refreshLayout(next, next);
      if (!subwindow) onCommit(next);
      return true;
    },
    canApplyCodexEdit,
    applyCodexEdit(next) {
      if (!canApplyCodexEdit(next)) return false;
      if (!commit(next)) return false;
      choose('select');
      lastBoxClick.current = null;
      return true;
    },
    finish(reason) {
      const gesture = gestureRef.current;
      if (gesture) {
        if (reason === 'cancel') cancelGesture();
        else if (reason === 'save' && layoutRuntime.current && (gesture.kind === 'move' || gesture.kind === 'resize')) {
          if (gesture.dragging) releaseLayoutGesture();
          clearGesture();
        } else return false;
      }
      if (!finishDraft(true)) return false;
      clipboardVersion.current += 1;
      dismissMenu(true);
      return true;
    },
    isPointerActive: () => gestureRef.current !== null,
  }));

  function handleAt(point: Point, yieldOutsideToArrow = false, currentLayout = layoutRef.current): { box: PositionedBox; side: HandleSide } | undefined {
    if (selectionRef.current.length !== 1 || mask?.boxes.has(selectionRef.current[0])) return;
    const box = currentLayout.find(({ id }) => id === selectionRef.current[0]);
    if (!box) return;
    const currentCamera = cameraRef.current;
    const top = toScreen(box.rect, currentCamera).y;
    const bottom = top + box.rect.h * currentCamera.scale;
    let result: { box: PositionedBox; side: HandleSide } | undefined;
    let nearest = Infinity;
    for (const side of handles) {
      const center = handleCenter(box.rect, side, currentCamera);
      const reach = box.rect.w * currentCamera.scale / 4;
      const pill = Math.abs(center.x - point.x);
      const edgeX = toScreen({ x: side === 'left' ? box.rect.x : box.rect.x + box.rect.w, y: 0 }, currentCamera).x;
      const outside = side === 'left' ? point.x < edgeX : point.x > edgeX;
      const edge = Math.abs(edgeX - point.x);
      const onPill = pill <= Math.min(6, reach) && Math.abs(center.y - point.y) <= 9;
      const onEdge = edge <= Math.min(EDGE_REACH, reach) && point.y >= top && point.y <= bottom && !(outside && yieldOutsideToArrow);
      const distance = onPill ? pill : onEdge ? edge : Infinity;
      if (distance < nearest) {
        nearest = distance;
        result = { box, side };
      }
    }
    return result;
  }

  function pointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const middle = event.button === MIDDLE_BUTTON;
    if (!event.isPrimary || (!middle && (event.button !== 0 || event.ctrlKey || draftRef.current))) return;
    stopCameraAnimation();
    if (gestureRef.current) cancelGesture();
    pointerRef.current = { x: event.clientX, y: event.clientY };
    event.preventDefault();
    const start = clientToLocal(event.clientX, event.clientY);
    const currentCamera = cameraRef.current;
    const common = { pointerId: event.pointerId, start, startTime: event.timeStamp, camera: currentCamera, dragging: false };

    if (middle) {
      event.stopPropagation();
      if (!draftRef.current) focusViewport();
      changeGesture({ ...common, kind: 'pan', button: MIDDLE_BUTTON });
      capturePointer(viewportRef.current, event.pointerId);
      return;
    }

    setOperationError(null);
    suppressDoubleClickRef.current = event.shiftKey;
    if (spaceRef.current) {
      focusViewport();
      changeGesture({ ...common, kind: 'pan', button: 0 });
      return;
    }

    const world = toWorld(start, currentCamera);
    // Duplicate can commit before React paints the copy over the original.
    const needsMeasure = fontReady && layoutBoard.current !== boardRef.current;
    const currentLayout = needsMeasure ? measure(boardRef.current) : layoutRef.current;
    const directId = !needsMeasure && event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-box-id]')?.dataset.boxId : undefined;
    const box = (directId && !mask?.boxes.has(directId) ? currentLayout.find(n => n.id === directId) : undefined)
      ?? hitBox(selectableLayout(currentLayout), world);
    if (toolRef.current === 'arrow') {
      focusViewport();
      if (box) changeGesture({ ...common, kind: 'arrow', source: box.id });
      return;
    }

    const arrow = box ? undefined : arrowAt(world, currentLayout);
    const hit = box ?? (!arrow ? hitBox(selectableLayout(currentLayout), world, 3 / currentCamera.scale) : undefined);
    const id = hit?.id ?? arrow;
    if (toolRef.current === 'text') {
      focusViewport();
      if (!id) changeGesture({ ...common, kind: 'text' });
      return;
    }

    const handle = !event.shiftKey && (!box || selectionRef.current.includes(box.id)) && handleAt(start, !!arrow, currentLayout);
    focusViewport();
    if (handle) {
      changeGesture({
        ...common, kind: 'resize', id: handle.box.id,
        original: layoutRuntime.current ? { ...handle.box.box, x: handle.box.rect.x, y: handle.box.rect.y } : handle.box.box,
        rect: handle.box.rect, side: handle.side,
      });
    } else if (hit) {
      const selected = selectionRef.current;
      const shiftSelection = event.shiftKey ? selected : undefined;
      const ids = selected.includes(hit.id) ? selected : shiftSelection ? [...selected, hit.id] : [hit.id];
      if (!shiftSelection) select(ids);
      const previous = boardRef.current;
      let baseBoard: Board | undefined;
      if (layoutRuntime.current) {
        const boxes = { ...previous.boxes };
        for (const { id, rect } of currentLayout) if (ids.includes(id)) boxes[id] = { ...boxes[id], x: rect.x, y: rect.y };
        baseBoard = { ...previous, boxes };
      }
      changeGesture({ ...common, kind: 'move', id: hit.id, ids, baseLayout: currentLayout, shiftSelection, baseBoard });
    } else if (id) {
      if (event.shiftKey) changeGesture({ ...common, kind: 'toggle', id, shiftSelection: selectionRef.current });
      else select([id]);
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
    if (!current.dragging && distance < dragThreshold(current.kind, event.timeStamp - current.startTime)) return current;

    if (!current.dragging && takeCapture) capturePointer(viewportRef.current, event.pointerId);
    const dragged = { ...current, dragging: true };
    suppressDoubleClickRef.current = true;
    const cameraAtStart = current.camera;
    const worldCursor = toWorld(cursor, cameraAtStart);
    if ((dragged.kind === 'move' || dragged.kind === 'resize') && dragged.snapping === undefined) {
      const viewport = viewportRef.current;
      const origin = toWorld({ x: 0, y: 0 }, cameraAtStart);
      const snappingLayout = dragged.kind === 'move' && layoutScene.current !== boardRef.current
        ? dragged.baseLayout : layoutRef.current;
      dragged.snapping = viewport ? prepareSnapping(dragged, dragged.kind === 'move' ? dragged.baseBoard ?? boardRef.current : boardRef.current, snappingLayout,
        { ...origin, w: viewport.clientWidth / cameraAtStart.scale, h: viewport.clientHeight / cameraAtStart.scale }, mask?.boxes) : null;
    }

    switch (dragged.kind) {
      case 'pan':
        changeCamera({ ...cameraAtStart, x: cameraAtStart.x + dx, y: cameraAtStart.y + dy });
        return dragged;
      case 'move': {
        if (!current.dragging && dragged.shiftSelection) select(dragged.ids);
        dragged.axis = dragAxis(dx, dy, event.shiftKey);
        const aligned = alignMove(dragged, dragged.baseBoard ?? boardRef.current, dx / cameraAtStart.scale, dy / cameraAtStart.scale, event.metaKey);
        moveLayoutGesture(aligned);
        return aligned;
      }
      case 'toggle':
        return dragged;
      case 'marquee': {
        const rect = rectBetween(toWorld(dragged.start, cameraAtStart), worldCursor);
        select(marqueeSelection(rect, selectableLayout(layoutRef.current), mask ? arrows.filter(a=>!mask.arrows.has(a.id)) : arrows, dragged.additive ? dragged.originalSelection : [], cameraAtStart.scale));
        return { ...dragged, rect };
      }
      case 'resize': {
        const aligned = alignResize(dragged, dx / cameraAtStart.scale, event.metaKey);
        moveLayoutGesture(aligned);
        return aligned;
      }
      case 'text':
        return { ...dragged, current: worldCursor };
      case 'arrow': {
        const candidate = hitBox(selectableLayout(layoutRef.current), worldCursor, 3 / cameraAtStart.scale);
        const targetId = candidate && canConnect(boardRef.current, dragged.source, candidate.id) ? candidate.id : undefined;
        return { ...dragged, cursor: worldCursor, target: targetId };
      }
    }
  }

  function moveLayoutGesture(gesture: LayoutGesture) {
    if (!layoutRuntime.current) return;
    const current = layoutDrag.current;
    if (current) {
      current.latest = gesture;
      if (!current.pending) pinLayoutGesture(gesture);
      return;
    }
    const drag = { latest: gesture, finished: false, pending: undefined as Promise<void> | undefined };
    layoutDrag.current = drag;
    const prepare = prepareLayout?.('next-action');
    if (!prepare) {
      pinLayoutGesture(gesture);
      return;
    }
    drag.pending = prepare.then(() => {
      if (layoutDrag.current !== drag) return;
      drag.pending = undefined;
      pinLayoutGesture(drag.latest);
      if (drag.finished) releaseLayoutGesture();
    }).catch(error => {
      if (layoutDrag.current !== drag) return;
      cancelGesture();
      showOperationError(error);
      throw error;
    });
    void drag.pending.catch(() => {});
  }

  function releaseLayoutGesture() {
    const drag = layoutDrag.current;
    if (drag?.pending) {
      drag.finished = true;
      return;
    }
    layoutDrag.current = undefined;
    layoutRuntime.current?.release(paneId);
  }

  function pinLayoutGesture(gesture: LayoutGesture) {
    const runtime = layoutRuntime.current;
    if (!runtime || !gesture.current || boardRef.current.schemaVersion !== 2) return;
    const ids = gesture.kind === 'move' ? gesture.ids : [gesture.id];
    if (runtime.status === 'idle') runtime.begin(paneId, ids, gesture.kind === 'resize' ? 'geometry' : 'move');
    if (gesture.kind === 'move') {
      const board = gesture.current;
      runtime.pin(paneId, Object.fromEntries(ids.map(id => {
        const { x, y } = board.boxes[id];
        return [id, { x, y }];
      })));
    } else {
      const { x, y, width } = gesture.current;
      const next = updateBox(boardRef.current, gesture.id, { x, y, width });
      if (next.schemaVersion === 2) {
        runtime.pin(paneId, { [gesture.id]: { x, y } }, next, layoutSizes(measure(next)));
      }
    }
  }

  function pointerMove(event: PointerEvent) {
    const current = gestureRef.current;
    if (current?.pointerId === event.pointerId) {
      if (current.kind === 'pan' && current.button === MIDDLE_BUTTON && !(event.buttons & MIDDLE_BUTTON_MASK)) {
        // A chorded middle release arrives as pointermove until the final button is released.
        if (event.button === MIDDLE_BUTTON) pointerUp(event);
        else clearGesture();
        return;
      }
      gesturePointer.current = event;
    }
    const overViewport = event.isPrimary && event.target instanceof Node && !!viewportRef.current?.contains(event.target);
    if (overViewport) pointerRef.current = { x: event.clientX, y: event.clientY };
    if (event.isPrimary) {
      const point = clientToLocal(event.clientX, event.clientY);
      const selectHover = overViewport && !gestureRef.current && !draftRef.current && toolRef.current === 'select' && !spaceRef.current;
      const handle = selectHover && handleAt(point);
      const world = toWorld(point, cameraRef.current);
      const detailHover = selectHover && layoutRuntime.current && paintDetail.current !== 'full'
        && !hitBox(selectableLayout(layoutRef.current), world);
      const arrow = handle || detailHover ? arrowAt(world) : undefined;
      setEdgeHover(!!handle && !!handleAt(point, !!arrow));
      if (layoutRuntime.current) setHoveredArrow(detailHover && !handleAt(point, !!arrow) ? arrow : undefined);
    }
    const next = advanceGesture(event, true);
    if (next && next !== gestureRef.current) changeGesture(next);
  }

  function pointerUp(event: PointerEvent) {
    const gesture = gestureRef.current;
    if (gesture?.pointerId !== event.pointerId || event.button !== (gesture.kind === 'pan' ? gesture.button : 0)) return;
    let subwindowOwner: string | undefined;
    try {
      const current = advanceGesture(event, false);
      if (!current) return;
      const previous = boardRef.current;
      const last = lastBoxClick.current;
      lastBoxClick.current = null;
      if ((current.kind === 'move' || current.kind === 'toggle') && current.shiftSelection && !current.dragging) {
        const { id, shiftSelection } = current;
        select(shiftSelection.includes(id) ? shiftSelection.filter(entry => entry !== id) : [...shiftSelection, id]);
      } else if ((current.kind === 'move' || current.kind === 'resize') && !current.dragging) {
        const plainClick = !event.altKey && !event.metaKey && !event.shiftKey && !event.ctrlKey;
        if (plainClick && last && last.id === current.id && event.timeStamp - last.time <= DOUBLE_CLICK_DURATION &&
            Math.hypot(event.clientX - last.x, event.clientY - last.y) <= CLICK_SLOP) {
          editDraft(current.id);
        } else {
          select([current.id]);
          if (event.metaKey && !event.shiftKey && !event.altKey && !event.ctrlKey) subwindowOwner = current.id;
          if (plainClick) lastBoxClick.current = { id: current.id, time: event.timeStamp, x: event.clientX, y: event.clientY };
        }
      } else if (current.kind === 'move') {
        if (layoutRuntime.current) releaseLayoutGesture();
        else if (current.current) commit(current.current);
      } else if (current.kind === 'resize' && current.current) {
        const { x, y, width } = current.current;
        if (layoutRuntime.current) releaseLayoutGesture();
        else commit(updateBox(previous, current.id, width === undefined ? { x, y } : { x, y, width }));
      } else if (current.kind === 'arrow') {
        const target = current.target ?? (layoutRuntime.current && current.cursor
          ? hitBox(selectableLayout(layoutRef.current), current.cursor, 3 / current.camera.scale)?.id : undefined);
        if (target) {
          const id = 'a_' + crypto.randomUUID();
          if (layoutRuntime.current && previous.schemaVersion === 2) {
            acceptTopology(preflightTopology(previous, { kind: 'connect', id,
              arrow: { from: current.source, to: target, ...(creationArrow.color && { color: creationArrow.color }) },
            }), previous);
          } else commit(connect(previous, id, current.source, target, creationArrow.color));
        }
      } else if (current.kind === 'text') {
        newDraft(toWorld(current.start, current.camera), current.current);
      } else if (current.kind === 'marquee' && !current.dragging) {
        select([]);
      }
    } catch (error) {
      showOperationError(error);
    } finally {
      clearGesture();
    }
    if (subwindowOwner) onOpenSubwindow?.(subwindowOwner);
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
    else if (active === 'select' && !(layoutRuntime.current ? arrowAt(world, currentLayout)
      : hitArrow(getVisibleArrows(boardRef.current, currentLayout, currentCamera.scale), world, currentCamera.scale))) {
      newDraft(world);
    }
  }

  function updateSnapModifier(event: KeyboardEvent) {
    const gesture = gestureRef.current;
    const pointer = gesturePointer.current;
    if ((event.key !== 'Meta' && event.key !== 'Shift') || !pointer || !gesture?.dragging ||
        (gesture.kind !== 'move' && gesture.kind !== 'resize')) return;
    const next = advanceGesture(new PointerEvent('pointermove', {
      pointerId: gesture.pointerId, clientX: pointer.clientX, clientY: pointer.clientY, metaKey: event.metaKey, shiftKey: event.shiftKey,
    }), false);
    if (next) changeGesture(next);
  }

  function keyDown(event: KeyboardEvent) {
    if (!isActive() || interactionBlocked) return;
    updateSnapModifier(event);
    lastBoxClick.current = null;
    if (rootRef.current?.closest('[inert]') || (event.target instanceof Element && event.target.closest('[data-workspace-controls]'))) return;
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || composingRef.current) return;
    const key = event.key.toLowerCase();
    const command = event.metaKey || event.ctrlKey;
    const opensMenu = (key === 'contextmenu' || (event.shiftKey && key === 'f10')) && !command && !event.altKey;

    if (draftRef.current && event.target === richEditor.current) {
      if (typewriter && !event.isComposing && !composingRef.current &&
          (key === 'backspace' || key === 'delete' || command && key === 'z')) {
        event.preventDefault(); blockedTyping(); return;
      }
      if (!command && !event.altKey && !event.isComposing && !composingRef.current) {
        if ((key === 'arrowleft' || key === 'arrowright') && richEditor.current &&
            moveListMarkerCaret(richEditor.current, key === 'arrowleft' ? 'left' : 'right', event.shiftKey)) {
          event.preventDefault();
          return;
        }
        const action = key === 'enter' ? event.shiftKey ? 'soft-enter' : 'enter'
          : key === 'tab' ? event.shiftKey ? 'outdent' : 'indent'
          : key === 'backspace' && !event.shiftKey ? 'backspace' : undefined;
        if (action && listCommand(action)) { event.preventDefault(); return; }
      }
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
      if (event.altKey && event.shiftKey && !command && (key === 'arrowup' || key === 'arrowdown')) {
        event.preventDefault();
        selectByParagraph(key === 'arrowup' ? 'up' : 'down');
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
      if (gestureRef.current || layoutDrag.current) cancelGesture();
      else if (layoutRuntime.current?.status !== 'idle') {
        void layoutRuntime.current?.finish('escape').then(result => {
          if (result.status === 'blocked') showOperationError(new Error(result.message));
        });
      }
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
    if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && key === 'z') {
      event.preventDefault();
      fitSelection();
      return;
    }
    if (command && !event.altKey && key === 'z') {
      event.preventDefault();
      editHistory(event.shiftKey ? 'redo' : 'undo');
      return;
    }

    if (command && !event.altKey && !event.shiftKey && (key === 'b' || key === 'i' || key === 'u') && toolRef.current === 'select') {
      event.preventDefault();
      markSelection(key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline');
      return;
    }

    const deleting = key === 'delete' || key === 'backspace';
    if (command || event.altKey || (event.shiftKey && !deleting)) return;
    if (key === 'g' && !event.repeat) {
      const groups = componentSelection(boardRef.current, selectionRef.current);
      if (groups?.complete) {
        event.preventDefault();
        changeComponentMode(nextComponentMode(groups.mode));
      }
      return;
    }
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
    } else if (deleting) {
      event.preventDefault();
      deleteSelection(boardRef.current, ids);
    }
  }

  function editHistory(action: 'undo' | 'redo', holdId?: string) {
    if (!isActive() || interactionBlocked) return;
    if (gestureRef.current && layoutRuntime.current) cancelGesture();
    if (gestureRef.current || composingRef.current) return;
    const focused = document.activeElement;
    if (focused?.closest('[data-workspace-shortcut-recording]')) return;
    if (focused instanceof HTMLElement && (focused.isContentEditable || focused.matches('textarea, input'))) {
      if (typewriter && focused === richEditor.current) { blockedTyping(); return; }
      window.boards?.nativeEdit(action, holdId);
    } else if (!draftRef.current && !rootRef.current?.closest('[inert]') && !focused?.closest('[data-workspace-controls]')) {
      dismissMenu(true);
      setOperationError(null);
      void onHistoryStep(action, holdId).catch(showOperationError);
    }
  }

  function keyUp(event: KeyboardEvent) {
    updateSnapModifier(event);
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
    cancelInspectorReveal();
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
        richEditor.current?.focus({ preventScroll: true });
        return;
      }
    }
    if (zoomOpenRef.current && !target.closest('[data-canvas-zoom]')) showZoom(false);
  }

  function wheel(event: WheelEvent) {
    event.preventDefault();
    if (gestureRef.current) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const navigation = wheelNavigation(event, viewport);
    if (!navigation) return;
    dismissMenu(true);
    const anchor = clientToLocal(event.clientX, event.clientY);
    changeCamera(navigateCamera(cameraRef.current, anchor, navigation));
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
    viewport?.addEventListener('mousedown', preventMiddleDefault, true);
    viewport?.addEventListener('auxclick', preventMiddleDefault, true);
    return () => {
      stopCameraAnimation();
      window.removeEventListener('keydown', listeners.keydown);
      window.removeEventListener('keyup', listeners.keyup);
      window.removeEventListener('pointermove', listeners.pointermove);
      window.removeEventListener('pointerup', listeners.pointerup);
      window.removeEventListener('pointercancel', listeners.pointercancel);
      window.removeEventListener('blur', listeners.blur);
      document.removeEventListener('pointerdown', outside, true);
      viewport?.removeEventListener('wheel', onWheel);
      viewport?.removeEventListener('mousedown', preventMiddleDefault, true);
      viewport?.removeEventListener('auxclick', preventMiddleDefault, true);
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
          : edgeHover ? 'ew-resize'
            : tool === 'text' ? 'text' : tool === 'arrow' ? 'crosshair' : 'default';
  const strokeWidth = arrowStrokeWidth(camera.scale);
  const paneActive = isActive();
  const textWidthState = interactionBlocked || !!gesture ? null : getTextWidthState(draft ? [draft.box]
    : selection.flatMap(id => Object.hasOwn(board.boxes, id) && !board.boxes[id].image ? [board.boxes[id]] : []));
  const renamedBox = renaming && Object.hasOwn(board.boxes, renaming.id) && board.boxes[renaming.id].image
    ? layout.find(item => item.id === renaming.id) : undefined;
  useLayoutEffect(() => {
    if (renaming && !(Object.hasOwn(board.boxes, renaming.id) && board.boxes[renaming.id].image)) setRenaming(null);
  }, [renaming, board]);
  useLayoutEffect(() => {
    if (paneActive) onTextWidthState?.(textWidthState);
  }, [paneActive, textWidthState, onTextWidthState]);
  const creation = draft ? { tool: 'text' as const, style: draft.box }
    : tool === 'text' ? { tool, style: creationText }
    : tool === 'arrow' ? { tool, style: creationArrow } : undefined;
  const hiddenSelection = mask && selection.some(id => mask.boxes.has(id) || mask.arrows.has(id));
  const showSelectionInspector = !gesture && selection.length > 0 && !hiddenSelection;
  const inspector = !menu && (creation || showSelectionInspector)
    ? <SelectionInspector board={board} selection={creation ? [] : selection} creation={creation} onStyle={applyStyle} /> : null;
  const inspectorHoverEnabled = !interactionBlocked && !menu && !creation && showSelectionInspector && isActive();

  function cancelInspectorReveal() {
    window.clearTimeout(inspectorTimer.current);
    inspectorTimer.current = undefined;
    inspectorPointer.current = null;
    setInspectorRevealed(false);
  }

  useLayoutEffect(() => {
    cancelInspectorReveal();
    return () => window.clearTimeout(inspectorTimer.current);
  }, [inspectorHoverEnabled, paneId]);

  function inInspectorFootprint(inspector: HTMLElement, point: Point) {
    const { left, top, right, bottom } = inspector.getBoundingClientRect();
    return point.x >= left && point.x < right && point.y >= top && point.y < bottom;
  }

  function hoverInspector(event: ReactPointerEvent<HTMLDivElement>) {
    if (!inspectorHoverEnabled || !event.isPrimary || event.pointerType === 'touch') return;
    const panel = event.currentTarget.querySelector<HTMLElement>('[data-selection-inspector]');
    const point = { x: event.clientX, y: event.clientY };
    if (!panel || !inInspectorFootprint(panel, point)) {
      if (inspectorRevealed || inspectorTimer.current !== undefined) cancelInspectorReveal();
      return;
    }
    if (event.buttons && inspectorTimer.current !== undefined) cancelInspectorReveal();
    inspectorPointer.current = point;
    if (event.buttons || inspectorRevealed || inspectorTimer.current !== undefined || getComputedStyle(panel).visibility !== 'hidden') return;
    inspectorTimer.current = window.setTimeout(() => {
      inspectorTimer.current = undefined;
      const pointer = inspectorPointer.current;
      if (pointer && panel.isConnected && isActive() && !gestureRef.current && selectionRef.current.length &&
          inInspectorFootprint(panel, pointer) && getComputedStyle(panel).visibility === 'hidden') setInspectorRevealed(true);
    }, INSPECTOR_DWELL_MS);
  }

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
  const clip = managed ? paintViewport(camera, viewportSize.w, viewportSize.h) : undefined;
  const boxPaint = (id: string, rect: Rect) => selectedIds.has(id) || id === draftId || id === focusedPaintBox
    || id === renamedBox?.id || witness?.boxIds.has(id) || paintsInViewport(rect, clip);

  return (
    <div className="canvas-and-graph">
      <div className="canvas-column">
      <div className="wb-canvas-shell" data-typewriter={typewriter || undefined} data-inspector-revealed={inspectorHoverEnabled && inspectorRevealed || undefined}
        inert={interactionBlocked} ref={rootRef} onPointerMove={hoverInspector} onPointerLeave={cancelInspectorReveal}>
      <div className="wb-viewport" data-testid="canvas" aria-label="Whiteboard canvas" role="region" tabIndex={0}
        ref={viewportRef} style={{ cursor: activeCursor }} data-paint-detail={managed ? detail : undefined}
        onPointerLeave={managed ? () => setHoveredArrow(undefined) : undefined}
        onFocusCapture={managed ? event => setFocusedPaintBox((event.target as HTMLElement).closest('[data-box-id]')?.getAttribute('data-box-id') ?? undefined) : undefined}
        onBlurCapture={managed ? event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFocusedPaintBox(undefined);
        } : undefined}
        onPointerDown={pointerDown} onDoubleClick={doubleClick} onContextMenu={contextMenu}
        onDragOver={dragOver} onDrop={event => { void drop(event); }}
        onPointerDownCapture={event => { if (event.button === MIDDLE_BUTTON) pointerDown(event); }}
        onLostPointerCapture={event => {
          // Capture can transfer during a fast drag. Window handlers still own
          // its move/up events; only actual cancellation should roll it back.
          if (event.target !== event.currentTarget) return;
          const current = gestureRef.current;
          const lostMiddlePan = current?.kind === 'pan' && current.button === MIDDLE_BUTTON &&
            !event.currentTarget.hasPointerCapture(event.pointerId);
          if (event.buttons === 0 || lostMiddlePan) pointerCancel(event.nativeEvent);
        }}>
        <div ref={mirrorRef} className="wb-text wb-measure" aria-hidden="true" />
        <svg className="wb-arrow-layer" aria-hidden="true">
          <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}
            strokeWidth={strokeWidth}>
            {arrows.map(({ id, geometry, paintPath, overviewPath }) => {
              if (mask?.arrows.has(id)) return null;
              const { color } = board.arrows[id];
              const picked = selectedIds.has(id);
              const selected = tool === 'select' && picked;
              const emphasized = picked || id === hoveredArrow || !!witness?.arrowIds.has(id);
              const bounds = arrowBounds?.get(id);
              if (!emphasized && bounds && !paintsInViewport(bounds, clip)) return null;
              const path = paintArrowDetail(paintPath ?? arrowPath(geometry), overviewPath, emphasized);
              return <g key={id}>
                {selected && color && <path className="wb-connector wb-connector-selection" d={path}
                  strokeWidth={selectionHaloWidth(camera.scale)} />}
                <path data-arrow-id={id} className="wb-connector" data-board-color={color}
                  data-selection={picked ? 'true' : undefined} data-selected={selected ? 'true' : undefined}
                  data-cycle-witness={witness?.arrowIds.has(id) || undefined} d={path} />
              </g>;
            })}
            {previewPath && <path d={previewPath} className="wb-connector wb-preview" data-board-color={creationArrow.color} />}
          </g>
        </svg>
        <svg className="wb-screen-svg" aria-hidden="true">
          <SnapGuides guides={gesture?.snapGuides} camera={camera}
            rect={gesture?.kind === 'resize' ? layout.find(item => item.id === gesture.id)?.rect : gesture?.snapRect} />
          {tool === 'select' && !draft && layout.filter(({ id }) => selectedIds.has(id) && !mask?.boxes.has(id)).map(({ id, rect }) => (
            <ScreenOutline key={id} rect={rect} camera={camera} />
          ))}
          {witness && layout.filter(({ id }) => witness.boxIds.has(id)).map(({ id, rect }) => (
            <ScreenOutline key={id} rect={rect} camera={camera} className="wb-outline wb-cycle-witness" />
          ))}
          {source && <ScreenOutline rect={source.rect} camera={camera} />}
          {target && <ScreenOutline rect={target.rect} camera={camera} className="wb-outline wb-target" />}
          {widthGuide && <ScreenOutline rect={widthGuide} camera={camera} className="wb-outline wb-width-guide" />}
          {marquee && <ScreenOutline rect={marquee} camera={camera} className="wb-outline wb-marquee" marquee />}
        </svg>
        <div className="wb-world" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})` }}>
          {layout.map(({ id, box, rect, fixedWidth }) => {
            if ((mask?.boxes.has(id) && id !== draftId) || !boxPaint(id, rect)) return null;
            const className = 'wb-text wb-label' + ((fixedWidth ?? (box.width !== undefined)) ? ' wb-text-fixed' : '');
            return id === draftId && draft ? (
              <div key={'rich-' + id} ref={richEditor} contentEditable spellCheck suppressContentEditableWarning role="textbox" data-spelling-root
                aria-label="Edit text" aria-multiline="true" aria-invalid={draftTooLong || undefined}
                aria-describedby={draftTooLong ? 'wb-text-error' : undefined}
                className={className + ' wb-editor'} data-canvas-editor data-box-id={draft.isNew ? undefined : id}
                data-board-color={box.color} data-board-font={box.font} style={{ ...boundsStyle(rect), minWidth: Math.min(16, rect.w) }}
                data-selection={selectedIds.has(id) ? 'true' : undefined}
                onCompositionStart={() => {
                  pendingEditorMenu.current = null;
                  dismissMenu(false);
                  compositionSnapshot.current = richEditor.current ? readRichText(richEditor.current) : null;
                  if (richEditor.current) spellingObserver.current?.compositionStart(richEditor.current);
                  composingRef.current = true; compositionStartText.current = draftRef.current?.box.text ?? '';
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                  syncRichText(undefined, compositionStartText.current ?? undefined);
                  if (richEditor.current) spellingObserver.current?.compositionEnd(richEditor.current);
                  compositionStartText.current = null;
                  compositionSnapshot.current = null;
                }}
                onInput={event => syncRichText(event.nativeEvent as InputEvent)}
                onBlur={event => {
                  const target = event.relatedTarget;
                  if (!(target instanceof Element)) return;
                  const samePane = target.closest('[data-pane-id]')?.getAttribute('data-pane-id') === paneId;
                  if (samePane && target.closest('[data-canvas-editor], [data-selection-inspector], [data-file-status], [data-canvas-context-menu]')) return;
                  finishDraft(false);
                }}
                onPointerDown={editorPointerDown}
                onPaste={pasteEditor}
                onCopy={copyEditor}
                onCut={cutEditor}
                onDrop={event => event.preventDefault()} />
            ) : (
              <div key={id} className={className + (hasSubboard(box) ? ' wb-subwindow-owner' : '')} data-box-id={id} data-cycle-witness={witness?.boxIds.has(id) || undefined} data-spelling-root={box.image ? undefined : true} style={{ ...boundsStyle(rect), minWidth: Math.min(16, rect.w) }}
                data-board-color={box.color} data-board-font={box.font}
                data-selection={selectedIds.has(id) ? 'true' : undefined}>
                <RichLabel box={box} onToggleTodo={offset => toggleTodo(id, offset)} />
              </div>
            );
          })}
        </div>
        {fontReady && codexDraft && (
          <DraftOverlay onAffected={setAffected} key={codexDraft.id} visible={draftVisible} draft={codexDraft} live={board} camera={camera}
            selectedIds={selectedIds} ref={codexPreview} />
        )}
        {renamedBox && (
          <ImageLabelField key={renamedBox.id} text={renamedBox.box.text}
            position={toScreen({ x: renamedBox.rect.x, y: renamedBox.rect.y + renamedBox.rect.h }, camera)}
            width={renamedBox.rect.w * camera.scale} onDone={value => finishRename(renamedBox.id, value)} />
        )}
        {selectedBox && !draft && handles.map((side) => {
          const point = handleCenter(selectedBox.rect, side, camera);
          return <div key={side} className="wb-resize-handle" data-resize-handle={side}
            style={{ left: point.x, top: point.y, height: Math.min(16, Math.max(7, selectedBox.rect.h*camera.scale)) }} aria-hidden="true" />;
        })}
      </div>
      {inspector}
      {menu && <CanvasContextMenu position={menu.screen} selectionCount={menu.ids.length}
        componentLayout={menuLayoutSelection && {
          enabled: menuLayoutSelection.complete && !editingOrDragging && !interactionBlocked && !hiddenSelection,
          mode: menuLayoutSelection.complete ? menuLayoutSelection.mode : undefined,
        }}
        addToDictionary={!!menu.spelling}
        widthAction={menuWidthAction}
        aiAction={!menu.editor && menu.ids.length ? selectionAiProtected(board, menu.ids) ? 'allow-ai' : 'prohibit-ai' : undefined}
        canDuplicate={!menu.editor && menu.ids.length > 0}
        onAction={menuAction} onDismiss={dismissMenu} />}
      {draftTooLong && (
        <div className="wb-text-warning" data-canvas-editor>
          <span id="wb-text-error" role="alert">
            Text exceeds the {MAX_TEXT_LENGTH.toLocaleString('en-US')}-character limit. Shorten it to finish editing.
          </span>
          <button type="button" onClick={cancelDraft}>Cancel Edit</button>
        </div>
      )}
      {operationError && !draftTooLong && (
        <div className="wb-text-warning" data-cycle-warning={!!witness || undefined} role="alert">{operationError}</div>
      )}
      {(blocked.length > 0 || blockedPreview) && (
        <div className="wb-route-status" role="status" data-testid="blocked-connectors" data-blocked-count={blocked.length}>
          {blockedPreview ? 'Connector path unavailable'
            : blocked.length === 1 ? '1 connector path unavailable' : `${blocked.length} connector paths unavailable`}
        </div>
      )}
      <CanvasControls savingStatus={savingStatus} localGraphOpen={neighborhood ? showGraph : undefined} toggleLocalGraph={toggleGraph} active={tool} percent={Math.round(camera.scale * 100)} zoomOpen={zoomOpen}
        componentLayout={layoutSelection && {
          enabled: layoutSelection.complete && !editingOrDragging && !interactionBlocked && !hiddenSelection,
          incomplete: !layoutSelection.complete,
          mode: layoutSelection.complete ? layoutSelection.mode : undefined,
          change: changeComponentMode,
        }}
        onTool={onToolbarTool} onToggleZoom={() => { if (finishDraft(false)) showZoom(!zoomOpenRef.current); }}
        onZoom={menuZoom} />
      </div>
      {children}
      </div>
    </div>
  );
});
