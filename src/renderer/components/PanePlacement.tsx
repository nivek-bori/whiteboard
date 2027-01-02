import { createPortal } from 'react-dom';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { paneDrop, movePane, panes, replaceLeaf, replacePane, splitPane, type Box, type PaneDrop } from '../../shared/pane-layout';
import type { Documents, Incoming, ToolKind } from '../documents';
import { BoardTitle, type RenameTitle } from './WorkspaceShell';
export type Target = {id:string; legal:boolean; box:Box} & PaneDrop;
export interface Drag { x:number; y:number; name:string; target:Target|null }
export const absolute = (b: Box): CSSProperties => ({left:b.x,top:b.y,width:b.w,height:b.h});

export function targetAt(hub:Documents,x:number,y:number,incoming:Incoming={}):Target|null {
  const stage = document.querySelector<HTMLElement>('[data-pane-stage]');
  if (!stage) return null;
  const outer = stage.getBoundingClientRect();
  if (x < outer.left || x > outer.right || y < outer.top || y > outer.bottom) return null;
  for (const leaf of stage.querySelectorAll<HTMLElement>('[data-pane-id]')) {
    const id = leaf.dataset.paneId!;
    const rect = leaf.getBoundingClientRect();
    const zone = paneDrop(x-rect.left,y-rect.top,rect.width,rect.height);
    const source = incoming.pane;
    if (!zone || source === id) continue;
    const candidate = source ?? 'candidate';
    const whole = {x:rect.left,y:rect.top,w:rect.width,h:rect.height};
    if (zone.mode==='replace' && !hub.replaceable(id,incoming)) return {id,...zone,box:whole,legal:false};
    const root = hub.root;
    const next = zone.mode==='replace'
      ? source ? replacePane(root,source,id) : replaceLeaf(root,id,candidate)
      : source ? movePane(root,source,id,zone.side,zone.incomingRatio) : splitPane(root,id,candidate,zone.side,zone.incomingRatio);
    if (!next) return {id,...zone,box:whole,legal:false};
    const outerWidth = Math.floor(outer.width), outerHeight = Math.floor(outer.height);
    if (next.kind==='leaf') return {id,...zone,legal:true,
      box:{x:outer.left,y:outer.top,w:outerWidth,h:outerHeight}};
    let width = outerWidth, height = outerHeight;
    let layout = panes(next,width,height);
    if (layout.w>width || layout.h>height) {
      const probe = document.createElement('div');
      probe.style.cssText='position:absolute;left:0;top:0;width:100px;height:100px;overflow:scroll;visibility:hidden;pointer-events:none';
      probe.style.scrollbarWidth=getComputedStyle(stage).scrollbarWidth;
      stage.append(probe);
      const verticalGutter=probe.offsetWidth-probe.clientWidth, horizontalGutter=probe.offsetHeight-probe.clientHeight;
      probe.remove();
      for (let pass=0;pass<3;pass++) {
        const availableWidth=outerWidth-(layout.h>height ? verticalGutter : 0);
        const availableHeight=outerHeight-(layout.w>width ? horizontalGutter : 0);
        if (width===availableWidth && height===availableHeight) break;
        width=availableWidth; height=availableHeight;
        layout=panes(next,width,height);
      }
    }
    const placed = layout.leaves.get(candidate)!;
    const scrollX = Math.min(stage.scrollLeft,Math.max(0,layout.w-width));
    const scrollY = Math.min(stage.scrollTop,Math.max(0,layout.h-height));
    const box = {...placed, x:placed.x+outer.left-scrollX, y:placed.y+outer.top-scrollY};
    return {id,...zone,box,legal:true};
  }
  return null;
}

export function DropHint({drag}:{drag:Drag}) {
  const {target,x,y,name} = drag;
  return <div className="pane-drag" aria-hidden="true">
    {target && <div className="pane-drop-half" data-drop-side={target.mode==='replace' ? 'replace' : target.side}
      data-legal={target.legal} style={absolute(target.box)}/>}
    <div className="pane-ghost" style={{left:Math.min(innerWidth-238,Math.max(8,x+12)),top:Math.max(8,Math.min(innerHeight-48,y+16))}}>
      {!target ? 'Choose another pane' : !target.legal ? (target.mode==='replace' ? 'Can’t replace this pane' : 'Split limit reached') : name}
    </div>
  </div>;
}

export function PanePlacement({hub,tool,token,source,dragPointerId,cancel,place}: {
  hub:Documents; tool:ToolKind; token:string; source:string; dragPointerId?:number; cancel():void; place(target:Target):void;
}) {
  const [hover,setHover] = useState<Drag|null>(null);
  const name=tool==='chat'?'Chat':tool==='graph'?'Local graph':'Subwindow';
  const overlay = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const dragPointer = useRef(dragPointerId);
  useEffect(()=>{
    overlay.current?.focus({preventScroll:true});
    const releaseCommand=(event:KeyboardEvent)=>{ if (event.key==='Meta' && !event.metaKey) cancel(); };
    if (dragPointerId!==undefined) window.addEventListener('keyup',releaseCommand);
    window.addEventListener('blur',cancel);
    return ()=>{
      window.removeEventListener('keyup',releaseCommand);
      window.removeEventListener('blur',cancel);
    };
  },[cancel,dragPointerId]);
  function aim(x:number,y:number) {
    const target=targetAt(hub,x,y,{tool:{token,source}});
    setHover(target ? {x,y,target,name:'Place '+name} : null);
    return target;
  }
  function placeAt(x:number,y:number) {
    const target=aim(x,y);
    if (target?.legal) place(target);
  }
  return <div className="pane-placement" data-workspace-controls tabIndex={-1} ref={overlay}
    role="dialog" aria-label={'Place '+name} onPointerMove={e=>aim(e.clientX,e.clientY)}
    onContextMenu={e=>{e.preventDefault();cancel();}}
    onClick={e=>{
      if (tool==='subwindow' && !pressed.current) return;
      pressed.current=false;
      placeAt(e.clientX,e.clientY);
    }}
    onPointerDown={e=>{
      if (!e.isPrimary || e.button!==0) return;
      pressed.current=true;
      dragPointer.current=undefined;
    }}
    onPointerUp={e=>{
      if (e.pointerId!==dragPointer.current || e.button!==0) return;
      dragPointer.current=undefined;
      if (hover?.target && e.metaKey) placeAt(e.clientX,e.clientY);
    }}
    onKeyDown={e=>{
      if (e.key==='Escape') { e.preventDefault();cancel();return; }
      if (e.key==='Enter' && hover?.target) {
        e.preventDefault();
        placeAt(hover.x,hover.y);
        return;
      }
      const offsets:Record<string,[number,number]>={ArrowLeft:[.12,.5],ArrowRight:[.88,.5],ArrowUp:[.5,.12],ArrowDown:[.5,.88]};
      const ids = [...hub.bindings.keys()];
      const id = hover?.target?.id ?? hub.active;
      if (e.key!=='Tab' && !Object.hasOwn(offsets,e.key)) return;
      e.preventDefault();
      const next=e.key==='Tab'?ids[(ids.indexOf(id)+(e.shiftKey?-1:1)+ids.length)%ids.length]:id;
      const el=document.querySelector<HTMLElement>('[data-pane-id="'+next+'"]');
      if(!el)return;
      el.scrollIntoView({block:'nearest',inline:'nearest'});
      const r=el.getBoundingClientRect(), [u,v]=offsets[e.key] ?? [.88,.5];
      aim(r.left+r.width*u,r.top+r.height*v);
    }}>
    {hover && <DropHint drag={hover}/>}
  </div>;
}

export function PaneCaption({hub,id,title,disabled,busy,token,onRename,onMove}: {
  hub:Documents; id:string; title:string; disabled:boolean; busy:boolean;
  token:string; onRename?:RenameTitle; onMove(id:string,target:Target):void;
}) {
  const start=useRef<{pointer:number;x:number;y:number}|null>(null);
  const [drag,setDrag]=useState<Drag|null>(null);
  function release() {
    start.current=null;
  }
  function clear() {release();setDrag(null);}
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if (start.current && e.type==='keydown' && e.key==='Escape') {
        e.preventDefault();e.stopPropagation();clear();
      }
    };
    window.addEventListener('keydown',key,true);
    window.addEventListener('blur',clear);
    return ()=>{
      window.removeEventListener('keydown',key,true);
      window.removeEventListener('blur',clear);
      release();
    };
  },[]);
  function dragging(e:PointerEvent) {
    const from=start.current;
    return from && e.pointerId===from.pointer && (drag || Math.hypot(e.clientX-from.x,e.clientY-from.y)>5);
  }
  return <header className="pane-caption" inert={disabled} data-workspace-controls tabIndex={-1}
    onPointerDown={e=>{
      if (start.current || busy || e.button!==0 || !e.isPrimary || !(e.target instanceof HTMLElement) || e.target.closest('[data-board-title-input]')) return;
      const titleButton = e.target.closest('[data-board-title-button]');
      if (titleButton) titleButton.setPointerCapture(e.pointerId);
      else {
        e.preventDefault();
        e.currentTarget.focus({preventScroll:true});
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      start.current={pointer:e.pointerId,x:e.clientX,y:e.clientY};
    }}
    onPointerMove={e=>{
      if (e.pointerId!==start.current?.pointer) return;
      if (!dragging(e)) return;
      setDrag({x:e.clientX,y:e.clientY,name:title,target:targetAt(hub,e.clientX,e.clientY,{pane:id})});
    }}
    onPointerUp={e=>{
      if (e.pointerId!==start.current?.pointer) return;
      if (dragging(e)) {
        const target=targetAt(hub,e.clientX,e.clientY,{pane:id});
        if (target?.legal) onMove(id,target);
      }
      clear();
    }} onLostPointerCapture={e=>{if(e.pointerId===start.current?.pointer)clear();}}
    onPointerCancel={e=>{if(e.pointerId===start.current?.pointer)clear();}}>
    <BoardTitle key={token} title={title} disabled={busy} onRename={onRename} />
    {drag && createPortal(<DropHint drag={drag}/>,document.body)}
  </header>;
}
