import { useEffectEvent, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { chatScopeKey } from '../../shared/codex-chat';
import { panes, paneShortcutOrder, resizePane, type Box, type Divider } from '../../shared/pane-layout';
import { boardViewPath, paneTitle, type Binding, type Documents } from '../documents';
import { absolute, PaneCaption, type Target } from './PanePlacement';
import { chatBackgroundFocusEvent } from './CodexSidebar';
import type { CodexConnectionControls } from './useCodexConnection';
import { ChatPane, GraphPane } from './PaneTools';
import type { FileAction } from '../../shared/ipc';
import type { TextWidthState } from '../../shared/workspace-shell';
import { Canvas, type CanvasHandle } from './Canvas';
import { VersionPreview, type VersionHandle } from './VersionPreview';
import { FileStatus } from './FileStatus';
import { watchPaneShortcuts } from './pane-shortcuts';
import './pane-workspace.css';

const isMac = navigator.platform.startsWith('Mac');

function DividerBar({divider:d,hub}:{divider:Divider;hub:Documents}) {
  const drag = useRef<{pointer:number;axis:number;offset:number;ratio:number}|null>(null);
  const [hovered,setHovered] = useState(false);
  const [focused,setFocused] = useState(false);
  const [dragging,setDragging] = useState(false);
  const highlighted = hovered || focused || dragging;
  const vertical = d.axis === 'x';
  const pointer = (e:PointerEvent) => vertical ? e.clientX : e.clientY;
  function resize(ratio:number) {
    hub.root = resizePane(hub.root,d.id,ratio);
    hub.render();
  }
  function move(to:number) { resize(Math.min(d.high,Math.max(d.low,to))/d.range); }
  function pointerHover(event:PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'touch') { setHovered(false); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    const xPad = vertical ? 4 : 0, yPad = vertical ? 0 : 4;
    setHovered(event.clientX >= rect.left-xPad && event.clientX <= rect.right+xPad &&
      event.clientY >= rect.top-yPad && event.clientY <= rect.bottom+yPad);
  }
  function endDrag(pointerId:number,cancel=false) {
    const start = drag.current;
    if (start?.pointer !== pointerId) return;
    drag.current=null;
    setDragging(false);
    if (cancel) resize(start.ratio);
  }
  return <div className="pane-divider" tabIndex={0} role="separator" data-workspace-controls data-highlighted={highlighted}
      aria-label={vertical?'Resize left and right panes':'Resize upper and lower panes'}
      aria-orientation={vertical?'vertical':'horizontal'} aria-valuemin={d.low} aria-valuemax={d.high} aria-valuenow={d.offset}
      style={absolute(d)}
      onPointerEnter={event=>{if (event.pointerType!=='touch') setHovered(true);}}
      onPointerLeave={()=>setHovered(false)}
      onFocus={event=>setFocused(event.currentTarget.matches(':focus-visible'))}
      onBlur={()=>setFocused(false)}
      onPointerDown={event=>{
        if (event.button!==0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.focus({preventScroll:true});
        setFocused(false);
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current={pointer:event.pointerId,axis:pointer(event),offset:d.offset,ratio:d.ratio};
        setDragging(true);
      }}
      onPointerMove={event=>{
        pointerHover(event);
        const start = drag.current;
        if (start?.pointer === event.pointerId) move(start.offset+pointer(event)-start.axis);
      }}
      onPointerUp={event=>{pointerHover(event);endDrag(event.pointerId);}}
      onPointerCancel={event=>{setHovered(false);endDrag(event.pointerId,true);}}
      onLostPointerCapture={event=>endDrag(event.pointerId)}
      onKeyDown={event=>{
        setFocused(event.currentTarget.matches(':focus-visible'));
        const [low,high] = vertical ? ['ArrowLeft','ArrowRight']:['ArrowUp','ArrowDown'];
        if (event.key === 'Escape' && drag.current) {
          event.preventDefault(); endDrag(drag.current.pointer,true);
        } else if (event.key===low || event.key===high) {
          event.preventDefault(); move(d.offset+(event.key===low?-1:1)*(event.shiftKey?32:8));
        }
      }}
    />;
}

interface WorkspaceProps {
  typewriter: boolean;
  onTextWidthState(id: string, state: TextWidthState): void;
  hub:Documents;
  modal:boolean;
  connection:CodexConnectionControls;
  blocked:boolean;
  busy:boolean;
  showGraph(id:string):void;
  showSubwindow(id:string,owner:string):void;
  reportError(error:unknown):void;
  returnToBoard(id:string):void;
  action(id:string,operation:FileAction):void;
  rename(id:string,token:string,name:string):Promise<boolean>;
  showChat(id:string):void;
  viewHandles: Map<string, VersionHandle>;
  restore(id:string):void;
  movePane(id:string,target:Target):void;
  focusPaneShortcut(id:string):void;
}

function BoardView({hub,id,token,blocked,busy,action,showChat,showGraph,showSubwindow,typewriter,onTextWidthState,reportError,path}: WorkspaceProps & {id:string;token:string;path:readonly string[]}) {
  const editor = useRef<CanvasHandle>(null);
  const doc = hub.docs.get(token)!;
  const chat = hub.chatRecord(token, path);
  const subwindow = path.length > 0;
  useLayoutEffect(()=>{
    const unmount = subwindow ? hub.mountSubwindow(id, path, editor) : hub.mountBoard(id, editor);
    if (subwindow && hub.active === id && document.activeElement === document.body) editor.current?.focus();
    return unmount;
  },[hub,id,doc]);
  return <Canvas ref={editor} token={token} paneId={id} subwindow={subwindow} isActive={()=>hub.active===id}
    typewriter={typewriter} onTextWidthState={state=>onTextWidthState(id,state)}
    savingStatus={doc.state.saving || !!doc.managed?.lane.pending.length ? 'saving' : doc.state.dirty ? 'unsaved' : undefined}
    graphOpen={!!hub.toolId(token,'graph',path)} onGraph={()=>showGraph(id)} onSelection={ids=>hub.select(id,ids)}
    onOpenSubwindow={owner=>showSubwindow(id,owner)}
    blocked={blocked} codexDraft={chat?.draft ?? null} draftVisible={!!chat?.draft && !chat.hidden}
    onCommit={(board,textEdit,before,sizes,restore)=>{
      try {
        if (subwindow) return hub.commitSubwindow(id,token,path,editor,board,textEdit,before,sizes,restore);
        hub.commit(id,token,board,textEdit,before,sizes,restore);
      } catch (error) { reportError(error); return false; }
    }} onActivity={active=>subwindow ? hub.subwindowActivity(id,token,editor,active) : hub.activity(id,token,active)}
    canMeasureLayout={()=>hub.canMeasureLayout(id)}
    prepareLayout={reason=>hub.prepareLayout(id, reason)}
    onTextEditEnd={session=>hub.finishTextEdit(id,token,session)}
    onHistoryStep={(direction,holdId)=>hub.stepHistory(token,path,direction,holdId)}>
    <FileStatus state={doc.state} requestError={null}
      blocked={busy || doc.state.saving || !!editor.current?.isPointerActive()}
      onAction={operation=>action(id,operation)} />
    {chat?.draft && !blocked && !hub.chatId(token, path) && <button type="button" className="workspace-draft-label workspace-draft-reopen"
      data-workspace-controls aria-label="Open Draft" onClick={()=>showChat(id)}>Draft</button>}
  </Canvas>;
}

export function PaneWorkspace(props: WorkspaceProps) {
  const {hub,blocked,viewHandles} = props;
  const host = useRef<HTMLDivElement>(null);
  const chatPress = useRef<{pane: HTMLElement; pointer: number; x: number; y: number; released: boolean} | null>(null);
  const split = hub.root.kind === 'split';
  const [size,setSize] = useState({w:0,h:0});
  const [scroll,setScroll] = useState({x:0,y:0});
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
  const shortcutIds = isMac && size.w > 0
    ? paneShortcutOrder(layout.leaves).filter(id=>hub.bindings.has(id)).slice(0,9) : [];
  const shortcutsBlocked = blocked || props.busy;
  const [showShortcuts,setShowShortcuts] = useState(false);
  const shortcuts = useRef<ReturnType<typeof watchPaneShortcuts> | null>(null);
  const shortcutsAvailable = useEffectEvent(()=>!shortcutsBlocked && shortcutIds.length > 0 &&
    !hub.editor()?.isPointerActive() &&
    !document.activeElement?.closest('[data-workspace-shortcut-recording], [data-board-title-input], dialog[open], [aria-modal="true"]'));
  const activateShortcut = useEffectEvent((number:number)=>{
    const id = shortcutIds[number-1];
    if (!id) return false;
    props.focusPaneShortcut(id);
    return true;
  });
  useLayoutEffect(()=>{
    if (!isMac) return;
    const watcher = watchPaneShortcuts(window, {
      available:()=>shortcutsAvailable(), activate:number=>activateShortcut(number), showHints:setShowShortcuts,
    });
    const off = window.workspaceShell.onShortcutConsumed(watcher.dismiss);
    shortcuts.current = watcher;
    return ()=>{off();watcher.dispose();shortcuts.current=null;};
  },[]);
  useLayoutEffect(()=>{
    if (shortcutsBlocked) shortcuts.current?.dismiss();
  },[shortcutsBlocked]);
  const views: {id: string; box?: Box; binding: Binding}[] = [];
  for (const [id,box] of layout.leaves) {
    const binding = hub.bindings.get(id);
    if (binding) views.push({id,box,binding});
  }
  for (const [token, doc] of hub.docs) {
    for (const chat of doc.chats.values()) {
      if (!hub.chatId(token, chat.path)) views.push({id:'',binding:{token,tool:'chat',targetPath:chat.path}});
    }
  }
  function startChatClick(event: PointerEvent<HTMLElement>) {
    chatPress.current = null;
    if (event.button !== 0 || !event.isPrimary || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
      !(event.target instanceof Element)) return;
    for (let element: Element | null = event.target; element && element !== event.currentTarget; element = element.parentElement) {
      if (!(element instanceof HTMLElement)) continue;
      if (element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight) continue;
      const bounds = element.getBoundingClientRect();
      if ((element.offsetWidth > element.clientWidth + 2 &&
          event.clientX >= bounds.left + element.clientLeft + element.clientWidth) ||
          (element.offsetHeight > element.clientHeight + 2 &&
          event.clientY >= bounds.top + element.clientTop + element.clientHeight)) return;
    }
    chatPress.current = {pane:event.currentTarget,pointer:event.pointerId,x:event.clientX,y:event.clientY,released:false};
  }
  function trackChatClick(event: PointerEvent<HTMLElement>) {
    const press = chatPress.current;
    if (press?.pointer !== event.pointerId) return;
    if (press.pane !== event.currentTarget || Math.hypot(event.clientX-press.x,event.clientY-press.y)>4) {
      chatPress.current = null;
    } else if (event.type === 'pointerup') press.released = true;
  }
  function cancelChatClick() { chatPress.current = null; }
  function focusChatBackground(event: MouseEvent<HTMLElement>) {
    const press = chatPress.current;
    chatPress.current = null;
    const pane = event.currentTarget;
    if (press?.pane !== pane || !press.released || event.button !== 0 || event.detail !== 1 ||
      event.defaultPrevented || pane.closest('[hidden],[inert]') || !(event.target instanceof Element) ||
      event.target.closest('button,a,input,textarea,select,summary,[contenteditable]')) return;
    const selection = pane.ownerDocument.getSelection();
    const log = pane.querySelector('[role="log"]');
    if (selection && !selection.isCollapsed && log && selection.containsNode(log, true)) return;
    pane.querySelector('[data-chat-background-composer]')?.dispatchEvent(new Event(chatBackgroundFocusEvent));
  }
  return <div className="workspace-board" data-split={split}>
    <div className="pane-stage" ref={host} data-pane-stage inert={blocked && !props.modal}
      onScroll={event=>{cancelChatClick();setScroll({x:event.currentTarget.scrollLeft,y:event.currentTarget.scrollTop});}}>
      <div className="pane-plane" style={split ? {width:layout.w,height:layout.h} : {width:"100%",height:"100%"}}>
        {size.w > 0 && views.map(({id,box,binding})=>{
          const {token,snapshot,tool} = binding;
          const doc = hub.docs.get(token)!;
          const state = doc.state;
          const label = paneTitle(binding,state,doc.local.board);
          const kind = tool ?? (snapshot ? 'version':'board');
          const path = boardViewPath(binding);
          const shortcut = shortcutIds.indexOf(id)+1;
          return <section className="pane-leaf" key={tool==='chat'?chatScopeKey(token,binding.targetPath):id}
            hidden={!box} data-pane-id={id || undefined} data-active={id===hub.active}
            data-title-left={box && box.y < scroll.y + 36 && box.y + 32 > scroll.y && box.x - scroll.x < 82}
            data-title-right={box && box.y < scroll.y + 36 && box.y + 32 > scroll.y &&
              box.x + box.w - scroll.x > size.w - 82}
            data-kind={kind} data-snapshot={!!snapshot} inert={props.modal && hub.active!==id}
            aria-label={label} aria-keyshortcuts={shortcut ? `Meta+${shortcut}` : undefined}
            style={split && box ? absolute(box) : {inset:0}}
            onPointerDownCapture={event=>{hub.focus(id);if(tool==='chat')startChatClick(event);}}
            onFocusCapture={()=>hub.focus(id)}
            onPointerMoveCapture={tool==='chat' ? trackChatClick : undefined}
            onPointerUpCapture={tool==='chat' ? trackChatClick : undefined}
            onPointerCancelCapture={tool==='chat' ? cancelChatClick : undefined}
            onPointerLeave={tool==='chat' ? cancelChatClick : undefined}
            onScrollCapture={tool==='chat' ? cancelChatClick : undefined}
            onWheelCapture={tool==='chat' ? cancelChatClick : undefined}
            onClick={tool==='chat' ? focusChatBackground : undefined}>
            {split && box && <PaneCaption hub={hub} id={id} title={label} disabled={blocked} busy={props.busy}
              token={token} onMove={props.movePane}
              onRename={kind==='board' ? name=>props.rename(id,token,name) : undefined}/>}
            <div className="pane-body">
              {tool==='chat' ? <ChatPane hub={hub} connection={props.connection} token={token}
                targetPath={binding.targetPath} visible={!!box}/>
                : tool==='graph' ? <GraphPane hub={hub} binding={binding}
                  blocked={blocked} ref={handle=>{if(handle) {viewHandles.set(id,handle);hub.restorePaneView(id,handle);}else viewHandles.delete(id);}}/>
                : snapshot ? <VersionPreview ref={handle=>{if(handle) {viewHandles.set(id,handle);hub.restorePaneView(id,handle);}else viewHandles.delete(id);}}
                  board={snapshot.board} versionTitle={snapshot.name}
                  onExit={()=>props.returnToBoard(id)} onRestore={()=>props.restore(id)} busy={props.busy}/>
                : path ? <BoardView key={JSON.stringify([token,path])} {...props} id={id} token={token} path={path}/>
                : <div className="wb-subwindow-empty" tabIndex={0} role="status">Select an object to open its subwindow.</div>}
            </div>
            {shortcut > 0 && shortcutIds.length > 1 && showShortcuts && !shortcutsBlocked &&
              <kbd className="pane-shortcut-badge" aria-hidden="true">⌘{shortcut}</kbd>}
          </section>;
        })}
        {layout.dividers.map(divider=><DividerBar key={divider.id} hub={hub} divider={divider}/>)}
      </div>
    </div>
  </div>;
}
