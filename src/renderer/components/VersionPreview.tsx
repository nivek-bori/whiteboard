import { type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Board } from '../../shared/board';
import type { TreeLayoutMode } from '../../shared/tree-layout-mode';
import { arrowPath, arrowStrokeWidth, fitCamera, zoomAt, type Camera } from '../../shared/geometry';
import { measureBoxes, positionBoxes, type BoxLayoutCache, type PositionedBox } from '../editor/layout';
import { getArrowRoutes, initialCamera } from '../editor/viewport';
import { RichLabel } from './RichLabel';

export interface VersionHandle { zoomStep(direction:'in'|'out'):void; focus():void }
export function VersionPreview({board, layoutMode, onExit, onRestore, busy, ref}: {
  board: Board; layoutMode: TreeLayoutMode; onExit?(): void;
  onRestore?(): void; busy?:boolean; ref?:Ref<VersionHandle>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const cache = useRef<BoxLayoutCache>(new Map());
  const [boxes,setBoxes] = useState<PositionedBox[]>([]);
  const [camera,setCamera] = useState<Camera>(initialCamera);
  useImperativeHandle(ref, () => ({
    focus() { host.current?.focus({preventScroll:true}); },
    zoomStep(direction) {
      const el = host.current;
      if (el) setCamera(c=>zoomAt(c,{x:el.clientWidth/2,y:el.clientHeight/2},c.scale*(direction==='in'?1.25:0.8)));
    },
  }));
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !mirror.current) return;
    let active = true;
    const fit = () => {
      if (!active || !mirror.current) return;
      const measured = positionBoxes(board,measureBoxes(board,mirror.current,cache.current),layoutMode);
      setBoxes(measured);
      setCamera(fitCamera(measured.map(n=>n.rect),{w:el.clientWidth,h:el.clientHeight},1.5));
    };
    fit();
    void document.fonts.ready.then(() => {
      if (!active) return;
      cache.current.clear();
      fit();
    });
    let width=el.clientWidth, height=el.clientHeight;
    const observer = new ResizeObserver(()=>{
      const dx=el.clientWidth-width, dy=el.clientHeight-height;
      if (dx || dy) setCamera(c=>({...c,x:c.x+dx/2,y:c.y+dy/2}));
      width=el.clientWidth; height=el.clientHeight;
    });
    observer.observe(el);
    const wheel = (e:WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      setCamera(c => e.ctrlKey ? zoomAt(c,{x:e.clientX-rect.left,y:e.clientY-rect.top},c.scale*Math.exp(-e.deltaY/100))
        : {...c,x:c.x-e.deltaX,y:c.y-e.deltaY});
    };
    el.addEventListener('wheel',wheel,{passive:false});
    return () => { active=false; observer.disconnect(); el.removeEventListener('wheel',wheel); };
  },[board,layoutMode]);
  const paths = useMemo(()=>getArrowRoutes(board,boxes,camera.scale).arrows,[board,boxes,camera.scale]);
  return <div className="version-preview" ref={host} tabIndex={-1} role="region" aria-label="Version preview" data-workspace-controls>
    <div ref={mirror} className="wb-text wb-measure"/>
    <svg className="wb-arrow-layer" aria-hidden>
      <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}>
        {paths.map(({id,geometry})=><path key={id} className="wb-connector" data-board-color={board.arrows[id].color}
          d={arrowPath(geometry)} strokeWidth={arrowStrokeWidth(camera.scale)}/>)}
      </g>
    </svg>
    <div className="wb-world" style={{transform:`translate(${camera.x}px,${camera.y}px) scale(${camera.scale})`}}>
      {boxes.map(({id,box,rect})=><div key={id} className={'wb-label wb-text'+(box.width!==undefined?' wb-text-fixed':'')}
        data-version-box={id} data-board-color={box.color} data-board-font={box.font}
        style={{left:rect.x,top:rect.y,width:rect.w,height:rect.h}}><RichLabel box={box}/></div>)}
    </div>
    {(onExit || onRestore) && <div className="version-actions">
      {onExit && <button className="return-current" disabled={busy} onClick={onExit}>Return to current board</button>}
      {onRestore && <button className="wb-primary-button" disabled={busy} onClick={onRestore}>Restore Version</button>}
    </div>}
  </div>;
}
