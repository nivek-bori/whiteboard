import { useImperativeHandle, useLayoutEffect, useMemo, useState, useRef, type Ref } from 'react';
import { treeMembership, type Board } from '../../shared/board';
import { arrowPath, type Rect } from '../../shared/geometry';
import { layoutTrees } from '../../shared/trees';
import { treeLayoutEngine, type TreeLayoutMode } from '../../shared/tree-layout-mode';
import type { PositionedBox } from '../editor/layout';
import { getArrowRoutes } from '../editor/viewport';
import { RichLabel } from './RichLabel';
import './local-graph.css';

const minZoom = 0.25;
const maxZoom = 8;

export interface LocalGraphHandle {
  zoomIfFocused(direction: 'in' | 'out'): boolean;
}

export function LocalGraph({ ref, disabled, layoutMode, graph, measured, selection, onSelect, onClose }: {
  ref: Ref<LocalGraphHandle>; layoutMode: TreeLayoutMode;
  disabled?:boolean; graph: Board | null; measured: readonly PositionedBox[]; selection: ReadonlySet<string>;
  onSelect(id: string): void; onClose(): void;
}) {
  const [zoom, setZoom] = useState(1);
  const [width,setWidth] = useState(() => {
    try { const saved = Number(localStorage.getItem('graph-pane-width')); if (saved >= 120) return saved; } catch { /* optional preference */ }
    return 300;
  });
  const pane = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const center = useRef({ x: .5, y: .5 });
  function zoomStep(direction: 'in' | 'out') {
    const element = scroller.current;
    if (!element || disabled) return;
    center.current = {
      x: (element.scrollLeft + element.clientWidth / 2) / element.scrollWidth,
      y: (element.scrollTop + element.clientHeight / 2) / element.scrollHeight,
    };
    setZoom(value => direction === 'in' ? Math.min(maxZoom, value * 1.25) : Math.max(minZoom, value / 1.25));
  }
  useImperativeHandle(ref, () => ({
    zoomIfFocused(direction) {
      if (!pane.current?.contains(document.activeElement)) return false;
      zoomStep(direction);
      return true;
    },
  }));
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    element.scrollLeft = element.scrollWidth * center.current.x - element.clientWidth / 2;
    element.scrollTop = element.scrollHeight * center.current.y - element.clientHeight / 2;
  }, [zoom]);

  const drag = useRef<{x:number;width:number}|null>(null);
  function resize(value:number) {
    const parent = pane.current?.parentElement?.clientWidth ?? window.innerWidth;
    const next = Math.round(Math.min(Math.max(120,value), Math.max(120,parent * .50)));
    setWidth(next);
    try {localStorage.setItem('graph-pane-width',String(next));} catch { /* Width still applies for this session. */ }
  }
  const drawing = useMemo(() => {
    if (!graph) return null;
    const bounds = new Map<string, Rect>();
    for (const { id, rect } of measured) if (Object.hasOwn(graph.boxes, id)) bounds.set(id, rect);
    if (bounds.size !== Object.keys(graph.boxes).length) return null;
    const membership = treeMembership(graph);
    let left = 0;
    const nodes: {id: string; rect: Rect}[] = [];
    // Pack independent trees side by side even when their source anchors are far apart.
    const positions = layoutTrees(graph, bounds, treeLayoutEngine(layoutMode) === 'physics' ? layoutMode : 'compact').positions;
    for (const tree of Object.values(graph.trees ?? {})) {
      const group = tree.members.map(id => ({id, rect: positions.get(id)!}));
      const min = Math.min(...group.map(n => n.rect.x));
      const max = Math.max(...group.map(n => n.rect.x + n.rect.w));
      for (const {id, rect} of group) nodes.push({ id, rect: { ...rect, x: rect.x - min + left } });
      left += max - min + 48;
    }
    const arrows = getArrowRoutes(graph, nodes, 1, membership).arrows;
    const h = nodes.reduce((bottom, n) => Math.max(bottom, n.rect.y + n.rect.h), 0) + 32;
    const width = left - 48 + 32;
    const viewWidth = Math.max(280, width), viewHeight = Math.max(200, h);
    const viewBox = [ -16 - (viewWidth-width)/2, -16 - (viewHeight-h)/2, viewWidth, viewHeight ].join(' ');
    return {nodes, arrows, viewBox};
  }, [graph, measured, layoutMode]);
  return <aside inert={disabled} ref={pane} style={{width}} className="local-graph" aria-label="Local graph" data-workspace-controls tabIndex={-1}
    onMouseDown={event => {
      if (event.button === 0 && !(event.target as Element).closest('button, [role="separator"]')) {
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
      }
    }}>
    <div role="separator" aria-label="Resize local graph" aria-orientation="vertical" tabIndex={0}
      className="graph-resizer" aria-valuenow={width}
      onKeyDown={e => {if(e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); resize((pane.current?.clientWidth ?? width)+(e.key === 'ArrowLeft'?16:-16)); }}}
      onPointerDown={e => {if(e.button!==0)return; e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId); drag.current={x:e.clientX,width:pane.current!.clientWidth};}}
      onPointerMove={e => {if(drag.current) resize(drag.current.width + drag.current.x - e.clientX);}}
      onLostPointerCapture={() => {drag.current=null;}} />
    <header><button aria-label="Close local graph" onClick={onClose}>×</button></header>
    {drawing && graph && <div ref={scroller} className="local-graph-scroll" tabIndex={0} aria-label="Graph viewport">
      <svg aria-label="Connected objects" role="group" viewBox={drawing.viewBox}
        style={{width: zoom * 100 + '%', height: zoom * 100 + '%'}}>
        {drawing.arrows.map(({id, geometry}) =>
          <path key={id} data-local-arrow={id} data-active={selection.has(id)} d={arrowPath(geometry)} />)}
        {drawing.nodes.map(({id,rect:{x,y,w,h}}) => <foreignObject key={id} x={x-4} y={y-4} width={w+8} height={h+8}>
          <button className="local-graph-node" data-local-node={id} data-active={selection.has(id)}
            onClick={() => onSelect(id)} title={graph.boxes[id].text} aria-label={graph.boxes[id].text}>
            <span className="wb-text wb-text-fixed" style={{ width: w, minWidth: Math.min(16, w) }}
              data-board-color={graph.boxes[id].color} data-board-font={graph.boxes[id].font}>
              <RichLabel box={graph.boxes[id]} />
            </span>
          </button></foreignObject>)}
      </svg>
    </div>}
    {drawing && <footer aria-label="Graph zoom">
      <button aria-label="Zoom local graph out" aria-disabled={zoom <= minZoom} onClick={() => zoomStep('out')}>−</button>
      <output aria-label="Local graph zoom">{Math.round(zoom * 100)}%</output>
      <button aria-label="Zoom local graph in" aria-disabled={zoom >= maxZoom} onClick={() => zoomStep('in')}>+</button>
    </footer>}
  </aside>;
}
