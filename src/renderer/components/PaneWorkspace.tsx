import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { dropSide, panes, resizePane, splitPane, type Box, type Divider, type Side } from '../../shared/pane-layout';
import type { Documents } from '../documents';
import type { TreeLayoutMode } from '../../shared/tree-layout-mode';
import type { FileAction } from '../../shared/ipc';
import { Canvas, type CanvasHandle } from './Canvas';
import { VersionPreview, type VersionHandle } from './VersionPreview';
import { FileStatus } from './FileStatus';
import './pane-workspace.css';

export interface Target { id:string; side:Side; legal:boolean; box:Box }
const absolute = (b: Box): CSSProperties => ({left:b.x,top:b.y,width:b.w,height:b.h});
export function targetAt(hub:Documents,x:number,y:number):Target|null {
  const stage = document.querySelector<HTMLElement>('[data-pane-stage]');
  if (!stage) return null;
  const outer = stage.getBoundingClientRect();
  if (x < outer.left || x > outer.right || y < outer.top || y > outer.bottom) return null;
  for (const leaf of stage.querySelectorAll<HTMLElement>('[data-pane-id]')) {
    const id = leaf.dataset.paneId!;
    const rect = leaf.getBoundingClientRect();
    const side = dropSide(x-rect.left,y-rect.top,rect.width,rect.height);
    if (!side) continue;
    const box = {x:rect.left,y:rect.top,w:rect.width,h:rect.height};
    if (side === 'left' || side === 'right') {
      box.w /= 2;
      if (side === 'right') box.x += box.w;
    } else {
      box.h /= 2;
      if (side === 'bottom') box.y += box.h;
    }
    return {id, side, box, legal:!!splitPane(hub.root,id,'candidate',side)};
  }
  return null;
}

export function DropHint({drag}:{drag:{x:number;y:number;name:string;target:Target|null}}) {
  const {target,x,y,name} = drag;
  return <div className="pane-drag" aria-hidden="true">
    {target && <div className="pane-drop-half" data-drop-side={target.side} data-legal={target.legal} style={absolute(target.box)}/>}
    <div className="pane-ghost" style={{left:Math.min(innerWidth-238,Math.max(8,x+12)),top:Math.max(8,Math.min(innerHeight-48,y+16))}}>
      {!target ? 'Drop over a pane' : !target.legal ? 'Split limit reached' : name}
    </div>
  </div>;
}

function DividerBar({divider:d,hub}:{divider:Divider;hub:Documents}) {
  const drag = useRef<{pointer:number;axis:number;offset:number;ratio:number}|null>(null);
  const vertical = d.axis === 'x';
  const pointer = (e:PointerEvent) => vertical ? e.clientX : e.clientY;
  function resize(ratio:number) {
    hub.root = resizePane(hub.root,d.id,ratio);
    hub.render();
  }
  function move(to:number) { resize(Math.min(d.high,Math.max(d.low,to))/d.range); }
  return <div className="pane-divider" tabIndex={0} role="separator" data-workspace-controls
    aria-label={vertical?'Resize left and right panes':'Resize upper and lower panes'}
    aria-orientation={vertical?'vertical':'horizontal'} aria-valuemin={d.low} aria-valuemax={d.high} aria-valuenow={d.offset}
    style={absolute(d)}
    onPointerDown={event=>{
      if (event.button!==0 || !event.isPrimary) return;
      event.preventDefault();
      event.currentTarget.focus({preventScroll:true});
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current={pointer:event.pointerId,axis:pointer(event),offset:d.offset,ratio:d.ratio};
    }}
    onPointerMove={event=>{
      const start = drag.current;
      if (start?.pointer === event.pointerId) move(start.offset+pointer(event)-start.axis);
    }}
    onPointerCancel={()=>{if (drag.current) resize(drag.current.ratio);drag.current=null;}}
    onLostPointerCapture={()=>{drag.current=null;}}
    onKeyDown={event=>{
      const [low,high] = vertical ? ['ArrowLeft','ArrowRight']:['ArrowUp','ArrowDown'];
      if (event.key === 'Escape' && drag.current) {
        event.preventDefault(); resize(drag.current.ratio); drag.current=null;
      } else if (event.key===low || event.key===high) {
        event.preventDefault(); move(d.offset+(event.key===low?-1:1)*(event.shiftKey?32:8));
      }
    }}
  />;
}

interface WorkspaceProps {
  hub:Documents;
  modal:boolean;
  layoutMode:TreeLayoutMode;
  blocked:boolean;
  busy:boolean;
  close(id:string):void;
  action(id:string,operation:FileAction):void;
  showChat():void;
  versions: Map<string, VersionHandle>;
  restore(id:string):void;
}

function BoardView({hub,id,token,layoutMode,blocked,busy,action,showChat}: WorkspaceProps & {id:string;token:string}) {
  const editor = useRef<CanvasHandle>(null);
  const doc = hub.docs.get(token)!;
  useLayoutEffect(()=>{
    hub.ports.set(id,editor);
    editor.current?.load(doc.local.board,true);
    return ()=>{if(hub.ports.get(id)===editor) hub.ports.delete(id);};
  },[hub,id,doc]);
  return <Canvas ref={editor} paneId={id} isActive={()=>hub.active===id}
    layoutMode={layoutMode} blocked={blocked} codexDraft={doc.draft} draftVisible={!!doc.draft && !doc.hidden}
    onCommit={board=>hub.commit(id,token,board)} onActivity={active=>hub.activity(id,token,active)}
    onHistoryStep={direction=>window.boardHistory.step(token,direction)}>
    <FileStatus state={doc.state} requestError={null}
      blocked={busy || doc.state.saving || !!editor.current?.isPointerActive()}
      onAction={operation=>action(id,operation)} />
    {doc.draft && !blocked && <button type="button" className="workspace-draft-label workspace-draft-reopen"
      data-workspace-controls aria-label="Open Draft" onClick={showChat}>Draft</button>}
  </Canvas>;
}

export function PaneWorkspace(props: WorkspaceProps & {chatOpen:boolean; children?:ReactNode}) {
  const {hub,blocked,versions} = props;
  const host = useRef<HTMLDivElement>(null);
  const split = hub.root.kind === 'split';
  const [size,setSize] = useState({w:0,h:0});
  useLayoutEffect(()=>{
    const el = host.current!;
    const update = () => {
      // clientWidth rounds to a whole pixel. Rounding a fractional CSS width
      // up by even a fraction can toggle both scrollbars on every frame.
      const bounds = el.getBoundingClientRect();
      const w = Math.min(el.clientWidth, Math.floor(bounds.width));
      const h = Math.min(el.clientHeight, Math.floor(bounds.height));
      setSize(old => old.w === w && old.h === h ? old : {w,h});
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[props.chatOpen,split]);
  const layout = panes(hub.root,size.w,size.h);
  const liveCount = [...hub.bindings.values()].filter(item=>!item.snapshot).length;
  return <div className="workspace-board" data-split={split} data-chat={props.chatOpen}>
    <div className="pane-stage" ref={host} data-pane-stage inert={blocked && !props.modal}>
      <div className="pane-plane" style={split ? {width:layout.w,height:layout.h} : {width:"100%",height:"100%"}}>
        {size.w > 0 && [...layout.leaves].map(([id,box])=>{
          const binding = hub.bindings.get(id);
          if (!binding) return null;
          const {token,snapshot} = binding;
          const state = hub.docs.get(token)?.state;
          const label = snapshot ? snapshot.name+' · '+snapshot.filename : state?.filename ?? 'Untitled';
          const canClose = !!snapshot || liveCount>1;
          return <section className="pane-leaf" key={id} data-pane-id={id} data-active={id===hub.active}
            data-snapshot={!!snapshot} inert={props.modal && hub.active!==id} aria-label={label} style={split ? absolute(box) : {inset:0}}
            onPointerDownCapture={event=>{
              if (event.target instanceof Element && event.target.closest('[data-close-pane]')) return;
              hub.focus(id);
            }}
            onFocusCapture={event=>{if (!event.target.closest('[data-close-pane]')) hub.focus(id);}}>
            {split && <header className="pane-caption" inert={props.modal} data-workspace-controls>
              <span title={label}>{label}</span>
              {snapshot && <small>Read only</small>}
              {state?.dirty && !snapshot && <i aria-label="Edited"/>}
              {canClose && <button className="close-pane" type="button" data-close-pane aria-label={'Close pane '+label}
                title="Close pane" onClick={()=>props.close(id)}>×</button>}
            </header>}
            <div className="pane-body">
              {snapshot ? <VersionPreview ref={handle=>{if(handle) versions.set(id,handle);else versions.delete(id);}}
                board={snapshot.board} layoutMode={props.layoutMode}
                onRestore={state ? ()=>props.restore(id) : undefined} busy={props.busy}/>
                : <BoardView key={token} {...props} id={id} token={token}/>}
            </div>
          </section>;
        })}
        {layout.dividers.map(divider=><DividerBar key={divider.id} hub={hub} divider={divider}/>)}
      </div>
    </div>
    {props.children}
  </div>;
}
