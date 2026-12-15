import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { defaultTreeLayoutMode } from '../shared/tree-layout-mode';
import { splitPane } from '../shared/pane-layout';
import type { FileAction, WindowState } from '../shared/ipc';
import { initialPaneId } from '../shared/ipc';
import type { WorkspaceToggle } from '../shared/workspace-shell';
import { Documents, type Snapshot } from './documents';
import { WorkspaceHeader } from './components/WorkspaceShell';
import { WorkspaceSettings } from './components/WorkspaceSettings';
import { useCodexConnection } from './components/useCodexConnection';
import { NamedVersionDialog } from './components/NamedVersionDialog';
import { VersionPreview, type VersionHandle } from './components/VersionPreview';
import { ModelPicker } from './components/ModelPicker';
import { CodexSidebar } from './components/CodexSidebar';
import { AirNavigator, type AirItem } from './components/AirNavigator';
import { DropHint, PaneWorkspace, targetAt, type Target } from './components/PaneWorkspace';
import './workspace.css';

type View = 'switcher' | 'history';
interface Drag { x:number; y:number; name:string; target:Target|null }
function message(error:unknown) {
  return String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method .*?: Error: /,'');
}

export default function App() {
  const [,render] = useReducer((n:number)=>n+1,0);
  const [hub] = useState(()=>new Documents(render));
  const [settings, setSettings] = useState(false);
  const [navigation, setNavigation] = useState<View|null>(null);
  const lastView = useRef<View>('switcher');
  const previousFocus = useRef<Element|null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [naming,setNaming] = useState(false);
  const [preview,setPreview] = useState<Snapshot|null>(null);
  const previewRef = useRef<VersionHandle>(null);
  const versions = useRef(new Map<string,VersionHandle>());
  const [modelPicker, setModelPicker] = useState(false);
  const [drag,setDrag] = useState<Drag|null>(null);
  const [error,setError] = useState('');
  const pending = useRef(false);
  const [busy,setBusy] = useState(false);
  const doc = hub.live;
  const state = doc?.state;
  const selectedSnapshot = hub.bindings.get(hub.active)?.snapshot;
  const layoutMode = state?.layoutMode ?? defaultTreeLayoutMode;
  const blocked = !!(settings || navigation || modelPicker || naming || preview);
  const connection = useCodexConnection(state?.token, chatOpen || settings);

  function focusView(id=hub.active) {
    requestAnimationFrame(()=>{
      // Navigation may finish one frame after the user has already begun
      // typing or pressed another shortcut. Never steal the new edit's caret.
      if (id !== hub.active || document.activeElement?.closest('[data-canvas-editor], .air-navigator, dialog[open]')) return;
      (hub.editor(id) ?? versions.current.get(id))?.focus();
    });
  }
  function showChat() {
    setChatOpen(true);
    requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('.workspace-chat-host:not([hidden]) textarea')?.focus({preventScroll:true}));
  }
  function dismissNavigation() {
    setDrag(null);
    setNavigation(null);
    focusView();
  }
  function showView(view:View) {
    lastView.current = view;
    setNavigation(view);
  }
  function restoreFocus() {
    const old = previousFocus.current;
    previousFocus.current = null;
    requestAnimationFrame(()=>{
      if (document.activeElement?.closest('[data-canvas-editor]')) return;
      if (old instanceof HTMLElement && old.isConnected && !old.closest('[inert],[hidden]')) {
        old.focus({preventScroll:true});
      } else if (!navigation && !preview) focusView();
    });
  }
  function closeSettings() { setSettings(false); restoreFocus(); }
  function closePreview() { setPreview(null);focusView(); }
  function toggle(target:WorkspaceToggle, nativeEdit?:'cut'|'copy'|'paste') {
    const focused = document.activeElement;
    if (focused?.closest('[data-workspace-shortcut-recording]')) return;
    const editable = focused instanceof HTMLElement && (focused.isContentEditable || focused.matches('input,textarea'));
    if (target==='native-edit' || target==='copy' || target==='plain-copy' || target==='cut' || target==='paste') {
      if (editable && nativeEdit) window.workspaceShell.nativeEdit(nativeEdit);
      else if (nativeEdit==='copy' && window.getSelection()?.toString() && focused?.closest('[data-workspace-controls]')) {
        window.workspaceShell.nativeEdit('copy');
      } else if (!editable && !blocked && target!=='native-edit' && !focused?.closest('[data-workspace-controls]')) {
        hub.editor()?.clipboard(target);
      }
      return;
    }
    if (pending.current) return;
    if (target==='settings') {
      if (settings) closeSettings();
      else if (!drag && (navigation || preview || modelPicker || naming || !hub.editor() || hub.editor()?.finish())) {
        previousFocus.current = document.activeElement; setSettings(true);
      }
      return;
    }
    if (settings || naming) return;
    if (target==='model-picker' && !navigation && !preview && !selectedSnapshot) {
      setModelPicker(!modelPicker); return;
    }
    if (modelPicker) return;
    if (target==='sidebar' || target==='switcher' || target==='history') {
      if (drag) return;
      if (navigation && (target==='sidebar' || target===navigation)) { dismissNavigation();return; }
      if (!navigation && hub.editor() && !hub.editor()?.finish()) return;
      if (selectedSnapshot && hub.lastLive !== hub.liveId) {
        hub.lastLive = hub.liveId;
        window.boards.focusPane(hub.lastLive);
        window.boards.focusPane(null);
      }
      setPreview(null);
      showView(target==='sidebar'?lastView.current:target);
      return;
    }
    if (navigation) return;
    if (target==='zoom-in' || target==='zoom-out') {
      const view = preview ? previewRef.current : hub.editor() ?? versions.current.get(hub.active);
      view?.zoomStep(target==='zoom-in'?'in':'out');
      return;
    }
    if (preview) return;
    if (target==='chat') {
      if (chatOpen) {setChatOpen(false);focusView();}
      else if (!selectedSnapshot && hub.editor()?.finish()) showChat();
      return;
    }
    if (target==='name-version') {
      if (state && !selectedSnapshot && hub.editor()?.finish()) {
        previousFocus.current=document.activeElement; setNaming(true);
      }
      return;
    }
    if (target==='local-graph' && (!focused?.closest('[data-workspace-controls]') || focused.closest('.local-graph'))) {
      hub.editor()?.toggleLocalGraph();
    }
    if(target==='tree' && !editable && !focused?.closest('[data-workspace-controls]')) hub.editor()?.toggleTree();
  }

  useEffect(()=>window.workspaceShell.onToggle(toggle));
  useEffect(()=>window.boards.onEdit((action,id)=>{
    const target = document.activeElement;
    if (target?.closest('[data-workspace-shortcut-recording]')) return;
    if (target instanceof HTMLElement && (target.matches('textarea,input') || target.isContentEditable)) {
      window.boards.nativeEdit(action);
    } else if (!blocked && id && id===hub.active) hub.editor(id)?.editHistory(action);
  }),[blocked,hub]);
  useEffect(()=>{
    if (!preview) return;
    window.boards.focusPane(null);
    if (!settings) previewRef.current?.focus();
    const key = (e:KeyboardEvent)=>{
      if (e.key==='Escape' && !settings && !pending.current) {
        e.preventDefault();setPreview(null);showView('history');
      }
    };
    window.addEventListener('keydown',key);
    return ()=>{
      window.removeEventListener('keydown',key);
      window.boards.focusPane(hub.bindings.get(hub.active)?.snapshot ? null : hub.active);
    };
  },[preview,settings]);
  useEffect(()=>{
    let mounted=true;
    const offState=window.boards.onState(next=>hub.receive(next));
    const offReplace=window.boards.onPaneReplace(({paneId,state})=>{
      hub.bind(paneId,state);
      hub.focus(paneId,true);
      setPreview(null);setModelPicker(false);setNaming(false);
      setNavigation(null);setDrag(null);setError('');
      focusView(paneId);
    });
    const offEditor=window.boards.onEditorRequest(request=>hub.handleRequest(request));
    void window.boards.start().then((first:WindowState)=>{
      if(mounted && !hub.bindings.has(initialPaneId)) hub.bind(initialPaneId,first);
    }).catch(e=>{if(mounted)setError(message(e));});
    return ()=>{mounted=false;offState();offEditor();offReplace();};
  },[hub]);

  async function guard<T>(work:()=>Promise<T>):Promise<T|undefined>{
    if (pending.current) return;
    pending.current=true; setBusy(true); setError('');
    try { return await work(); }
    finally { pending.current=false; setBusy(false); }
  }

  async function loadVersion(item:Extract<AirItem,{kind:'version'}>):Promise<Snapshot> {
    const {token,entry}=item;
    const origin = hub.docs.get(token);
    if (!origin) throw new Error('The source board is no longer open.');
    const board=await window.boardHistory.preview(token,entry.id);
    if (!hub.docs.has(token)) throw new Error('The source board changed while loading.');
    return {token,id:entry.id,name:entry.name,filename:origin.state.filename ?? 'Untitled',board};
  }

  async function activate(item:AirItem) {
    return await guard(async()=>{
      if(item.kind==='version') {
        const value = await loadVersion(item);
        setPreview(value);
      } else if (!item.entry.current) {
        const origin = hub.liveId;
        if (hub.active!==origin) hub.focus(origin);
        if (!await window.boardLibrary.open(item.entry.path)) return false;
      } else if(hub.active!==hub.liveId) hub.focus(hub.liveId);
      setNavigation(null);
      if (item.kind==='file') focusView();
      return true;
    }) ?? false;
  }

  async function drop(item:AirItem,x:number,y:number) {
    const target=targetAt(hub,x,y);
    setDrag(null);
    if (!target?.legal) return false;
    return await guard(async()=>{
      const id=crypto.randomUUID();
      const next=splitPane(hub.root,target.id,id,target.side);
      if (!next) return false;
      if (item.kind==='version') {
        const snapshot=await loadVersion(item);
        hub.bindings.set(id,{token:item.token,snapshot});
      } else {
        const added = item.entry.current
          ? await window.boards.duplicatePane(hub.liveId,id)
          : await window.boardLibrary.attach(item.entry.path,id);
        hub.bind(id,added);
      }
      hub.root=next;
      hub.focus(id,true);
      setNavigation(null);
      requestAnimationFrame(()=>{
        document.querySelector('[data-pane-id="'+id+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
        focusView(id);
      });
      return true;
    }) ?? false;
  }

  function closePane(id:string) {
    if (blocked) return;
    void guard(async()=>{
      const binding = hub.bindings.get(id);
      if (!binding || (!binding.snapshot && !await window.boards.closePane(id))) return;
      hub.remove(id);
      focusView();
    }).catch(e=>setError(message(e)));
  }

  function restore(snapshot:Snapshot) {
    if (!hub.docs.has(snapshot.token)) return;
    void guard(async()=>{
      const source = hub.ids(snapshot.token)[0];
      if (!source) return;
      if (!await window.boardHistory.restore(snapshot.token,snapshot.id)) throw new Error('Finish the current edit before restoring.');
      hub.focus(source,true);setPreview(null);focusView(source);
    }).catch(e=>setError(message(e)));
  }

  function action(id:string,operation:FileAction) {
    const owner=hub.forPane(id);
    if(!owner || hub.editor(id)?.isPointerActive())return;
    void guard(async()=>{await window.boards.action(operation,owner.state.token);}).catch(e=>setError(message(e)));
  }

  const dialogOwner = (modelPicker || naming) && document.querySelector<HTMLElement>('[data-pane-id="'+hub.liveId+'"] .canvas-column');
  const isOpen = useCallback((token:string)=>hub.docs.has(token),[hub]);
  return <main className="workspace-root">
    <div className="workspace-header-layer" data-workspace-controls inert={blocked}>
      <WorkspaceHeader filename={selectedSnapshot?.name ?? state?.filename ?? 'Untitled'}
        chatOpen={chatOpen && !selectedSnapshot} navigationOpen={navigation!==null} onChat={()=>toggle('chat')}
        onSwitcher={()=>toggle('switcher')} onSettings={()=>toggle('settings')}/>
    </div>
    <div className="workspace-content" inert={!!(navigation || settings || preview)}>
      <PaneWorkspace modal={modelPicker || naming} hub={hub} layoutMode={layoutMode} blocked={blocked} busy={busy}
        chatOpen={chatOpen} close={closePane} action={action} showChat={showChat}
        versions={versions.current} restore={id=>{const snap=hub.bindings.get(id)?.snapshot;if(snap)restore(snap);}}/>
      {[...hub.docs].map(([token,record])=>{
        const visible=chatOpen && state?.token===token && !selectedSnapshot;
        return <div key={token} className="workspace-chat-host" data-workspace-controls inert={blocked} hidden={!visible}>
          <CodexSidebar token={token} visible={visible && !blocked}
            boardTitle={record.state.filename?.replace(/\.whiteboard$/i,'') || 'Untitled'}
            onUndo={()=>void window.boardHistory.step(token,'undo').catch(e=>setError(message(e)))} canUndo={record.state.canUndo}
            draft={record.draft} draftVisible={!!record.draft && !record.hidden}
            onToggleLayer={()=>{record.hidden=!record.hidden;render();}} isCurrentDocument={isOpen}
            onDraftChange={(source,draft)=>{if(hub.docs.get(source)===record){record.draft=draft;record.hidden=false;render();}}}
            onClose={()=>{setChatOpen(false);focusView();}} connection={connection}
            onApplied={()=>{if(hub.live===record)focusView();}}
            onViewDraft={composer=>{record.hidden=false;render();hub.editor()?.fitDraft(composer);}}/>
        </div>;
      })}
    </div>
    {preview && <div className="quick-preview" data-workspace-controls inert={settings}>
      <VersionPreview ref={previewRef} board={preview.board} layoutMode={layoutMode} busy={busy} onExit={closePreview} onRestore={()=>restore(preview)}/>
      <div className="preview-name">{preview.name} · {preview.filename} · Read only</div>
    </div>}
    {navigation && state && <AirNavigator view={navigation} token={state.token} sequence={state.sequence}
      inactive={settings} onSelect={showView} onDismiss={dismissNavigation} onSettings={()=>toggle('settings')}
      onActivate={activate} onCancelDrag={()=>setDrag(null)} onDrop={drop}
      onDrag={(item,x,y)=>setDrag({x,y,name:item.kind==='file'?item.entry.filename:item.entry.name,target:targetAt(hub,x,y)})}/>}
    {drag && <DropHint drag={drag}/>}
    {modelPicker && dialogOwner && createPortal(<ModelPicker onDismiss={()=>setModelPicker(false)}/>,dialogOwner)}
    {naming && state && dialogOwner && createPortal(<NamedVersionDialog token={state.token} onDismiss={()=>{setNaming(false);restoreFocus();}}/>,dialogOwner)}
    {error && <div className="pane-error" role="alert">{error}<button onClick={()=>setError('')} aria-label="Dismiss error">×</button></div>}
    {settings && <div className="workspace-settings-host">
      <WorkspaceSettings layoutMode={layoutMode} onDismiss={closeSettings} connection={connection}/>
    </div>}
  </main>;
}
