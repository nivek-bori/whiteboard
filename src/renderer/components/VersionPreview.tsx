import { type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Board } from '../../shared/board';
import type { IndentSize } from '../../shared/list-editing';
import { arrowPath, arrowStrokeWidth, fitCamera, zoomAt, type Camera } from '../../shared/geometry';
import { measureBoxes, type BoxLayoutCache, type PositionedBox } from '../editor/layout';
import { attachMiddlePan, navigateCamera, wheelNavigation } from '../editor/navigation';
import { getArrowRoutes, initialCamera } from '../editor/viewport';
import { RichLabel } from './RichLabel';
import type { PaneViewState } from '../../shared/workspace-session';

export interface VersionHandle {
  zoomStep(direction:'in'|'out'):void; focus():void;
  getViewState(): PaneViewState; restoreViewState(state: PaneViewState): void;
}
export function VersionPreview({board, versionTitle, onExit, onRestore, busy, ref, indentSize}: {
  board: Board; versionTitle?: string; onExit?(): void;
  onRestore?(): void; busy?:boolean; ref?:Ref<VersionHandle>; indentSize: IndentSize;
}) {
  const host = useRef<HTMLDivElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const cache = useRef<BoxLayoutCache>(new Map());
  const [boxes,setBoxes] = useState<PositionedBox[]>([]);
  const [camera,setCamera] = useState<Camera>(initialCamera);
  const cameraRef = useRef(camera);
  const restored = useRef(false);
  cameraRef.current = camera;
  useImperativeHandle(ref, () => ({
    getViewState: () => ({ camera: { ...cameraRef.current } }),
    restoreViewState(state) {
      if (!state.camera) return;
      restored.current = true;
      cameraRef.current = { ...state.camera };
      setCamera(cameraRef.current);
    },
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
      const measured = measureBoxes(board,mirror.current,cache.current,indentSize);
      setBoxes(measured);
      if (!restored.current) setCamera(fitCamera(measured.map(n=>n.rect),{w:el.clientWidth,h:el.clientHeight},1.5));
    };
    fit();
    void document.fonts.ready.then(() => {
      if (!active) return;
      cache.current.clear();
      fit();
    });
    let width=el.clientWidth, height=el.clientHeight;
    let top=el.getBoundingClientRect().top;
    let zen=!!el.closest('.workspace-root')?.hasAttribute('data-zen');
    const observer = new ResizeObserver(()=>{
      const dx=el.clientWidth-width, dy=el.clientHeight-height;
      const nextTop=el.getBoundingClientRect().top;
      const nextZen=!!el.closest('.workspace-root')?.hasAttribute('data-zen');
      if (nextZen !== zen) flushSync(()=>setCamera(c=>({...c,y:c.y+top-nextTop})));
      else if (dx || dy) setCamera(c=>({...c,x:c.x+dx/2,y:c.y+dy/2}));
      width=el.clientWidth; height=el.clientHeight;
      top=nextTop;
      zen=nextZen;
    });
    observer.observe(el);
    return () => { active=false; observer.disconnect(); };
  },[board,indentSize]);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const detachPan = attachMiddlePan(el, (dx, dy) => {
      if (!dx && !dy) return;
      restored.current = true;
      setCamera(c => ({ ...c, x: c.x + dx, y: c.y + dy }));
    });
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const navigation = wheelNavigation(event, el);
      if (!navigation) return;
      const rect = el.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      restored.current = true;
      setCamera(c => navigateCamera(c, anchor, navigation));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { detachPan(); el.removeEventListener('wheel', wheel); };
  }, []);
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
      {boxes.map(({id,box,rect,hang})=><div key={id} className={'wb-label wb-text'+(box.width!==undefined?' wb-text-fixed':'')}
        data-version-box={id} data-board-color={box.color} data-board-font={box.font}
        style={{left:rect.x,top:rect.y,width:rect.w,height:rect.h,...hang}}><RichLabel box={box}/></div>)}
    </div>
    {(onExit || onRestore) && <div className="version-actions">
      {onExit && <button className="return-current" disabled={busy} onClick={onExit}>Return to current board</button>}
      {onRestore && <div className="version-restore-action">
        <button className="wb-primary-button" disabled={busy} onClick={onRestore}>Restore Version</button>
        {versionTitle && <span className="version-restore-title" title={versionTitle}>{versionTitle}</span>}
      </div>}
    </div>}
  </div>;
}
