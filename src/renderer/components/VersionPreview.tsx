import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Board } from '../../shared/board';
import type { TreeLayoutMode } from '../../shared/tree-layout-mode';
import { arrowPath, arrowStrokeWidth, fitCamera, zoomAt, type Camera } from '../../shared/geometry';
import { measureBoxes, positionBoxes, type BoxLayoutCache, type PositionedBox } from '../editor/layout';
import { getArrowRoutes, initialCamera } from '../editor/viewport';
import { RichLabel } from './RichLabel';

export function VersionPreview({board, layoutMode, maxTextWidth, onExit}: {
  board: Board; layoutMode: TreeLayoutMode; maxTextWidth?: number|null; onExit(): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const cache = useRef<BoxLayoutCache>(new Map());
  const [boxes,setBoxes] = useState<PositionedBox[]>([]);
  const [camera,setCamera] = useState<Camera>(initialCamera);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !mirror.current) return;
    let active = true;
    const fit = () => {
      if (!active || !mirror.current) return;
      const measured = positionBoxes(board,measureBoxes(board,mirror.current,cache.current,maxTextWidth),layoutMode);
      setBoxes(measured);
      setCamera(fitCamera(measured.map(n=>n.rect),{w:el.clientWidth,h:el.clientHeight},1.5));
    };
    fit();
    void document.fonts.ready.then(fit);
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    const wheel = (e:WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      setCamera(c => e.ctrlKey ? zoomAt(c,{x:e.clientX-rect.left,y:e.clientY-rect.top},c.scale*Math.exp(-e.deltaY/100))
        : {...c,x:c.x-e.deltaX,y:c.y-e.deltaY});
    };
    el.addEventListener('wheel',wheel,{passive:false});
    return () => { active=false; observer.disconnect(); el.removeEventListener('wheel',wheel); };
  },[board,layoutMode,maxTextWidth]);
  const paths = useMemo(()=>getArrowRoutes(board,boxes,camera.scale).arrows,[board,boxes,camera.scale]);
  return <div className="version-preview" ref={host} role="region" aria-label="Version preview" data-workspace-controls>
    <div ref={mirror} className="wb-text wb-measure"/>
    <svg className="wb-arrow-layer" aria-hidden>
      <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}>
        {paths.map(({id,geometry})=><path key={id} className="wb-connector" data-board-color={board.arrows[id].color}
          d={arrowPath(geometry)} strokeWidth={arrowStrokeWidth(camera.scale)}/>)}
      </g>
    </svg>
    <div className="wb-world" style={{transform:`translate(${camera.x}px,${camera.y}px) scale(${camera.scale})`}}>
      {boxes.map(({id,box,rect})=><div key={id} className={'wb-label wb-text'+(box.width!==undefined||maxTextWidth!=null?' wb-text-fixed':'')}
        data-version-box={id} data-board-color={box.color} data-board-font={box.font}
        style={{left:rect.x,top:rect.y,width:rect.w,height:rect.h}}><RichLabel box={box}/></div>)}
    </div>
    <button className="return-current" onClick={onExit}>Return to current board</button>
  </div>;
}
