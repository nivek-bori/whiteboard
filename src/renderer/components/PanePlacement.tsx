import { createPortal } from 'react-dom';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { dropSide, movePane, panes, splitPane, type Box, type Side } from '../../shared/pane-layout';
import type { Documents, ToolKind } from '../documents';

export interface Target { id:string; side:Side; legal:boolean; box:Box }
export interface Drag { x:number; y:number; name:string; target:Target|null }
export const absolute = (b: Box): CSSProperties => ({left:b.x,top:b.y,width:b.w,height:b.h});

export function targetAt(hub:Documents,x:number,y:number,source?:string):Target|null {
  const stage = document.querySelector<HTMLElement>('[data-pane-stage]');
  if (!stage) return null;
  const outer = stage.getBoundingClientRect();
  if (x < outer.left || x > outer.right || y < outer.top || y > outer.bottom) return null;
  for (const leaf of stage.querySelectorAll<HTMLElement>('[data-pane-id]')) {
    const id = leaf.dataset.paneId!;
    const rect = leaf.getBoundingClientRect();
    const side = dropSide(x-rect.left,y-rect.top,rect.width,rect.height);
    if (!side || source === id) continue;
    const candidate = source ?? 'candidate';
    const next = source ? movePane(hub.root,source,id,side) : splitPane(hub.root,id,candidate,side);
    if (!next) return {id, side, box:{x:rect.left,y:rect.top,w:rect.width,h:rect.height}, legal:false};
    // Removing a leaf can expand its destination. Preview the final geometry,
    // including the window drag strip that appears on the first split.
    const top = hub.root.kind === 'leaf' ? 40 : outer.top;
    const layout = panes(next,stage.clientWidth,stage.clientHeight-(top-outer.top));
    const incoming = layout.leaves.get(candidate)!;
    const box = {...incoming, x:incoming.x+outer.left-stage.scrollLeft, y:incoming.y+top-stage.scrollTop};
    return {id,side,box,legal:true};
  }
  return null;
}

export function DropHint({drag}:{drag:Drag}) {
  const {target,x,y,name} = drag;
  return <div className="pane-drag" aria-hidden="true">
    {target && <div className="pane-drop-half" data-drop-side={target.side} data-legal={target.legal} style={absolute(target.box)}/>}
    <div className="pane-ghost" style={{left:Math.min(innerWidth-238,Math.max(8,x+12)),top:Math.max(8,Math.min(innerHeight-48,y+16))}}>
      {!target ? 'Choose another pane' : !target.legal ? 'Split limit reached' : name}
    </div>
  </div>;
}

export function PanePlacement({hub,tool,cancel,place}: {
  hub:Documents; tool:ToolKind; cancel():void; place(target:Target):void;
}) {
  const [hover,setHover] = useState<Drag|null>(null);
  const name=tool==='chat'?'Chat':'Local graph';
  const overlay = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    overlay.current?.focus({preventScroll:true});
    window.addEventListener('blur',cancel);
    return ()=>window.removeEventListener('blur',cancel);
  },[cancel]);
  function aim(x:number,y:number) {
    const target=targetAt(hub,x,y);
    setHover(target ? {x,y,target,name:'Place '+name} : null);
    return target;
  }
  return <div className="pane-placement" data-workspace-controls tabIndex={-1} ref={overlay}
    role="dialog" aria-label={'Place '+name} onPointerMove={e=>aim(e.clientX,e.clientY)}
    onContextMenu={e=>{e.preventDefault();cancel();}}
    onClick={e=>{const target=aim(e.clientX,e.clientY);if(target?.legal)place(target);}}
    onKeyDown={e=>{
      if (e.key==='Escape') { e.preventDefault();cancel();return; }
      if (e.key==='Enter' && hover?.target?.legal) { e.preventDefault();place(hover.target);return; }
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
    {hover ? <DropHint drag={hover}/> : <div role="status" className="pane-placement-prompt">Click a pane edge to place {name} · Esc to cancel</div>}
  </div>;
}

export function PaneCaption({hub,id,title,dirty,disabled}: {
  hub:Documents; id:string; title:string; dirty:boolean; disabled:boolean;
}) {
  const start=useRef<{pointer:number;x:number;y:number}|null>(null);
  const [drag,setDrag]=useState<Drag|null>(null);
  function clear() {start.current=null;setDrag(null);}
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if (start.current && e.key==='Escape'){e.preventDefault();e.stopPropagation();clear();}};
    window.addEventListener('keydown',key,true);
    window.addEventListener('blur',clear);
    return ()=>{window.removeEventListener('keydown',key,true);window.removeEventListener('blur',clear);};
  },[]);
  function dragging(e:PointerEvent) {
    const from=start.current;
    return from && e.pointerId===from.pointer && (drag || Math.hypot(e.clientX-from.x,e.clientY-from.y)>5);
  }
  return <header className="pane-caption" inert={disabled} data-workspace-controls tabIndex={-1}
    onPointerDown={e=>{
      if (e.button!==0 || !e.isPrimary) return;
      e.preventDefault();
      e.currentTarget.focus({preventScroll:true});
      e.currentTarget.setPointerCapture(e.pointerId);
      start.current={pointer:e.pointerId,x:e.clientX,y:e.clientY};
    }}
    onPointerMove={e=>{
      if (!dragging(e)) return;
      setDrag({x:e.clientX,y:e.clientY,name:title,target:targetAt(hub,e.clientX,e.clientY,id)});
    }}
    onPointerUp={e=>{
      if (dragging(e)) {
        const target=targetAt(hub,e.clientX,e.clientY,id);
        const next=target && movePane(hub.root,id,target.id,target.side);
        if (next) {
          hub.root=next;
          hub.focus(id,true);
          requestAnimationFrame(()=>document.querySelector('[data-pane-id="'+id+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'}));
        }
      }
      clear();
    }} onLostPointerCapture={clear} onPointerCancel={clear}>
    <span title={title}>{title}</span>
    {dirty && <i aria-label="Edited"/>}
    {drag && createPortal(<DropHint drag={drag}/>,document.body)}
  </header>;
}
