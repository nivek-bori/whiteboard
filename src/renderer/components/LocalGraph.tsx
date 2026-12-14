import { useMemo, useState, type ReactNode } from 'react';
import { treeMembership, type Board } from '../../shared/board';
import { arrowPath, type Rect } from '../../shared/geometry';
import { layoutTrees } from '../../shared/trees';
import type { PositionedBox } from '../editor/layout';
import { getArrowRoutes } from '../editor/viewport';
import { RichLabel } from './RichLabel';
import './local-graph.css';

export function LocalGraph({ graph, measured, selection, inspector, onSelect, onClose }: {
  graph: Board; measured: readonly PositionedBox[]; selection: ReadonlySet<string>;
  inspector: ReactNode;
  onSelect(id: string): void; onClose(): void;
}) {
  const [zoom, setZoom] = useState(1);
  const drawing = useMemo(() => {
    const bounds = new Map<string, Rect>();
    for (const { id, rect } of measured) if (Object.hasOwn(graph.boxes, id)) bounds.set(id, rect);
    if (bounds.size !== Object.keys(graph.boxes).length) return null;
    const membership = treeMembership(graph);
    let left = 0;
    const nodes: {id: string; rect: Rect}[] = [];
    // Pack independent trees side by side even when their source anchors are far apart.
    const positions = layoutTrees(graph, bounds, 'compact').positions;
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
  }, [graph, measured]);
  return <aside className="local-graph" aria-label="Local graph" data-workspace-controls>
    <header><h2>Local graph</h2><button aria-label="Close local graph" onClick={onClose}>×</button></header>
    {drawing && <div className="local-graph-scroll">
      <svg aria-label="Connected objects" role="group" viewBox={drawing.viewBox}
        style={{width: zoom * 100 + '%', height: zoom * 100 + '%'}}>
        {drawing.arrows.map(({id, geometry}) =>
          <path key={id} data-local-arrow={id} data-active={selection.has(id)} d={arrowPath(geometry)} />)}
        {drawing.nodes.map(({id,rect:{x,y,w,h}}) => <foreignObject key={id} x={x-4} y={y-4} width={w+8} height={h+8}>
          <button className="local-graph-node" data-local-node={id} data-active={selection.has(id)}
            onClick={() => onSelect(id)} title={graph.boxes[id].text} aria-label={graph.boxes[id].text}>
            <span className={'wb-text' + (graph.boxes[id].width !== undefined ? ' wb-text-fixed' : '')}
              data-board-color={graph.boxes[id].color} data-board-font={graph.boxes[id].font}>
              <RichLabel box={graph.boxes[id]} />
            </span>
          </button></foreignObject>)}
      </svg>
    </div>}
    {inspector}
    <footer aria-label="Graph zoom">
      <button aria-label="Zoom local graph out" disabled={zoom <= 1} onClick={() => setZoom(v=>Math.max(1,v/1.5))}>−</button>
      <button aria-label="Zoom local graph in" disabled={zoom >= 8} onClick={() => setZoom(v=>Math.min(8,v*1.5))}>+</button>
    </footer>
  </aside>;
}
