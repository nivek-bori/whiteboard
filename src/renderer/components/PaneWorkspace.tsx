import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { panes, resizePane, type Box, type Divider } from '../../shared/pane-layout';
import { paneTitle, type Binding, type Documents } from '../documents';
import { absolute, PaneCaption } from './PanePlacement';
import type { CodexConnectionControls } from './useCodexConnection';
import { ChatPane, GraphPane } from './PaneTools';
import type { TreeLayoutMode } from '../../shared/tree-layout-mode';
import type { FileAction } from '../../shared/ipc';
import { Canvas, type CanvasHandle } from './Canvas';
import { VersionPreview, type VersionHandle } from './VersionPreview';
import { FileStatus } from './FileStatus';
import './pane-workspace.css';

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
  connection:CodexConnectionControls;
  layoutMode:TreeLayoutMode;
  blocked:boolean;
  busy:boolean;
  showGraph():void;
  reportError(error:unknown):void;
  returnToBoard(id:string):void;
  action(id:string,operation:FileAction):void;
  showChat():void;
  viewHandles: Map<string, VersionHandle>;
  restore(id:string):void;
}

function BoardView({hub,id,token,layoutMode,blocked,busy,action,showChat,showGraph}: WorkspaceProps & {id:string;token:string}) {
  const editor = useRef<CanvasHandle>(null);
  const doc = hub.docs.get(token)!;
  useLayoutEffect(()=>{
    hub.ports.set(id,editor);
    editor.current?.load(doc.local.board,true);
    return ()=>{if(hub.ports.get(id)===editor) hub.ports.delete(id);};
  },[hub,id,doc]);
  return <Canvas ref={editor} paneId={id} isActive={()=>hub.active===id}
    graphOpen={!!hub.toolId(token,'graph')} onGraph={showGraph} onSelection={ids=>hub.select(id,ids)}
    layoutMode={layoutMode} blocked={blocked} codexDraft={doc.draft} draftVisible={!!doc.draft && !doc.hidden}
    onCommit={board=>hub.commit(id,token,board)} onActivity={active=>hub.activity(id,token,active)}
    onHistoryStep={direction=>window.boardHistory.step(token,direction)}>
    <FileStatus state={doc.state} requestError={null}
      blocked={busy || doc.state.saving || !!editor.current?.isPointerActive()}
      onAction={operation=>action(id,operation)} />
    {doc.draft && !blocked && !hub.toolId(token,'chat') && <button type="button" className="workspace-draft-label workspace-draft-reopen"
      data-workspace-controls aria-label="Open Draft" onClick={showChat}>Draft</button>}
  </Canvas>;
}

export function PaneWorkspace(props: WorkspaceProps) {
  const {hub,blocked,viewHandles} = props;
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
  },[split]);
  const layout = panes(hub.root,size.w,size.h);
  const views: {id: string; box?: Box; binding: Binding}[] = [];
  for (const [id,box] of layout.leaves) {
    const binding = hub.bindings.get(id);
    if (binding) views.push({id,box,binding});
  }
  // Keep the conversation component mounted while its pane is closed. The
  // key is scoped to the document, not the temporary position of the pane.
  for (const token of hub.docs.keys()) {
    if (!hub.toolId(token,'chat')) views.push({id:'',binding:{token,tool:'chat'}});
  }
  return <div className="workspace-board" data-split={split}>
    <div className="pane-stage" ref={host} data-pane-stage inert={blocked && !props.modal}>
      <div className="pane-plane" style={split ? {width:layout.w,height:layout.h} : {width:"100%",height:"100%"}}>
        {size.w > 0 && views.map(({id,box,binding})=>{
          const {token,snapshot,tool} = binding;
          const state = hub.docs.get(token)!.state;
          const label = paneTitle(binding,state);
          const kind = tool ?? (snapshot ? 'version':'board');
          return <section className="pane-leaf" key={tool==='chat'?'chat-'+token:id}
            hidden={!box} data-pane-id={id || undefined} data-active={id===hub.active}
            data-kind={kind} data-snapshot={!!snapshot} inert={props.modal && hub.active!==id}
            aria-label={label} style={split && box ? absolute(box) : {inset:0}}
            onPointerDownCapture={()=>hub.focus(id)} onFocusCapture={()=>hub.focus(id)}>
            {split && box && <PaneCaption hub={hub} id={id} title={label} disabled={blocked || props.busy}
              dirty={state.dirty && kind==='board'}/>}
            <div className="pane-body">
              {tool==='chat' ? <ChatPane hub={hub} connection={props.connection} token={token} visible={!!box} reportError={props.reportError}/>
                : tool==='graph' ? <GraphPane hub={hub} binding={binding} layoutMode={props.layoutMode}
                  blocked={blocked} ref={handle=>{if(handle) viewHandles.set(id,handle);else viewHandles.delete(id);}}/>
                : snapshot ? <VersionPreview ref={handle=>{if(handle) viewHandles.set(id,handle);else viewHandles.delete(id);}}
                  board={snapshot.board} layoutMode={props.layoutMode}
                  onExit={()=>props.returnToBoard(id)} onRestore={()=>props.restore(id)} busy={props.busy}/>
                : <BoardView key={token} {...props} id={id} token={token}/>}
            </div>
          </section>;
        })}
        {layout.dividers.map(divider=><DividerBar key={divider.id} hub={hub} divider={divider}/>)}
      </div>
    </div>
  </div>;
}
