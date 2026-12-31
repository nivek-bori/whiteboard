import { useImperativeHandle, useLayoutEffect, useMemo, useState, useRef, type Ref } from 'react';
import { type Board } from '../../shared/board';
import { arrowPath, clampZoom, MAX_CAMERA_SCALE, MIN_CAMERA_SCALE, type Rect } from '../../shared/geometry';
import { layerGraph } from '../../shared/local-graph';
import type { PositionedBox } from '../editor/layout';
import { attachMiddlePan, navZoomScale, wheelNavigation } from '../editor/navigation';
import { getArrowRoutes } from '../editor/viewport';
import { RichLabel } from './RichLabel';
import type { PaneViewState } from '../../shared/workspace-session';
import './local-graph.css';

export interface LocalGraphHandle {
  getViewState(): PaneViewState;
  restoreViewState(state: PaneViewState): void;
  focus(): void;
  zoomStep(direction: 'in' | 'out'): void;
}

export function LocalGraph({ ref, disabled, graph, measured, selection, onSelect }: {
  ref: Ref<LocalGraphHandle>;
  disabled?:boolean; graph: Board | null; measured: readonly PositionedBox[]; selection: ReadonlySet<string>;
  onSelect(id: string): void;
}) {
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  const pane = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const zoomAnchor = useRef<{ screen: DOMPoint; world: DOMPoint }>(null);
  const pendingView = useRef<PaneViewState['camera']>(undefined);

  function zoomAt(next: number, x: number, y: number) {
    if (next === zoomRef.current) return;
    const matrix = svg.current?.getScreenCTM();
    if (matrix) {
      const screen = new DOMPoint(x, y);
      zoomAnchor.current = { screen, world: screen.matrixTransform(matrix.inverse()) };
    }
    zoomRef.current = next;
    setZoom(next);
  }

  function zoomStep(direction: 'in' | 'out') {
    const element = scroller.current;
    if (!element || disabled) return;
    const rect = element.getBoundingClientRect();
    const next = clampZoom(zoomRef.current * (direction === 'in' ? 1.25 : 0.8));
    zoomAt(next, rect.left + element.clientWidth / 2, rect.top + element.clientHeight / 2);
  }
  useImperativeHandle(ref, () => ({
    getViewState: () => ({ camera: pendingView.current ?? { x: scroller.current?.scrollLeft ?? 0, y: scroller.current?.scrollTop ?? 0, scale: zoomRef.current } }),
    restoreViewState(state) {
      if (!state.camera) return;
      pendingView.current = { ...state.camera };
      zoomAnchor.current = null;
      zoomRef.current = clampZoom(state.camera.scale);
      setZoom(zoomRef.current);
    },
    focus() { pane.current?.focus({ preventScroll: true }); },
    zoomStep,
  }));
  const drawing = useMemo(() => {
    if (!graph) return null;
    const bounds = new Map<string, Rect>();
    for (const { id, rect } of measured) if (Object.hasOwn(graph.boxes, id)) bounds.set(id, rect);
    if (bounds.size !== Object.keys(graph.boxes).length) return null;
    const layout = layerGraph([...bounds].map(([id, { w, h }]) => ({ id, w, h })),
      Object.values(graph.arrows).map(({ from, to }) => [from, to]));
    const hangs = new Map(measured.map(node => [node.id, node.hang]));
    const nodes = [...bounds].map(([id, rect]) => ({ id, hang: hangs.get(id), rect: { ...rect, ...layout.positions.get(id)! } }));
    const arrows = getArrowRoutes(graph, nodes).arrows;
    const h = layout.height + 32;
    const width = layout.width + 32;
    const viewWidth = Math.max(280, width), viewHeight = Math.max(200, h);
    const viewBox = [ -16 - (viewWidth-width)/2, -16 - (viewHeight-h)/2, viewWidth, viewHeight ].join(' ');
    return {nodes, arrows, viewBox};
  }, [graph, measured]);
  useLayoutEffect(() => {
    const element = scroller.current;
    const view = pendingView.current;
    if (!element || !drawing) return;
    if (view) {
      element.scrollLeft = view.x;
      element.scrollTop = view.y;
      pendingView.current = undefined;
    }
    const anchor = zoomAnchor.current;
    zoomAnchor.current = null;
    const matrix = anchor && svg.current?.getScreenCTM();
    if (matrix) {
      const newScreen = anchor.world.matrixTransform(matrix);
      element.scrollLeft += newScreen.x - anchor.screen.x;
      element.scrollTop += newScreen.y - anchor.screen.y;
    }
  }, [drawing, zoom]);

  const hasDrawing = !!drawing;
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!hasDrawing || !element || disabled) return;
    const detachPan = attachMiddlePan(element, (dx, dy) => {
      element.scrollLeft -= dx;
      element.scrollTop -= dy;
    });
    const wheel = (event: WheelEvent) => {
      const next = navZoomScale(zoomRef.current, wheelNavigation(event, element));
      if (next === undefined) return;
      event.preventDefault();
      zoomAt(next, event.clientX, event.clientY);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => { detachPan(); element.removeEventListener('wheel', wheel); };
  }, [hasDrawing, disabled]);
  return <aside inert={disabled} ref={pane} className="local-graph" aria-label="Local graph" data-workspace-controls tabIndex={-1}
    onMouseDown={event => {
      if (event.button === 0 && !(event.target as Element).closest('button, [role="separator"]')) {
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
      }
    }}>
    {drawing && graph ? <div ref={scroller} className="local-graph-scroll" tabIndex={0} aria-label="Graph viewport">
      <svg ref={svg} aria-label="Connected objects" role="group" viewBox={drawing.viewBox}
        style={{width: zoom * 100 + '%', height: zoom * 100 + '%'}}>
        {drawing.arrows.map(({id, geometry}) =>
          <path key={id} data-local-arrow={id} data-active={selection.has(id)} d={arrowPath(geometry)} />)}
        {drawing.nodes.map(({id,hang,rect:{x,y,w,h}}) => <foreignObject key={id} x={x-4} y={y-4} width={w+8} height={h+8}>
          <button className="local-graph-node" data-local-node={id} data-active={selection.has(id)}
            onClick={() => onSelect(id)} title={graph.boxes[id].text} aria-label={graph.boxes[id].text}>
            <span className="wb-text wb-text-fixed" style={{ width: w, minWidth: Math.min(16, w), ...hang }}
              data-board-color={graph.boxes[id].color} data-board-font={graph.boxes[id].font}>
              <RichLabel box={graph.boxes[id]} />
            </span>
          </button></foreignObject>)}
      </svg>
    </div> : <div className="local-graph-empty" role="status">
      {graph ? 'No connected objects to show.' : 'Select an object on the board to see its local graph.'}
    </div>}
    {drawing && graph && <footer aria-label="Graph zoom">
      <button aria-label="Zoom local graph out" aria-disabled={zoom <= MIN_CAMERA_SCALE} onClick={() => zoomStep('out')}>−</button>
      <output aria-label="Local graph zoom">{Math.round(zoom * 100)}%</output>
      <button aria-label="Zoom local graph in" aria-disabled={zoom >= MAX_CAMERA_SCALE} onClick={() => zoomStep('in')}>+</button>
    </footer>}
  </aside>;
}
