import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { defaultTreeLayoutMode } from '../shared/tree-layout-mode';
import { splitPane } from '../shared/pane-layout';
import type { FileAction, WindowState } from '../shared/ipc';
import { initialPaneId } from '../shared/ipc';
import type { WorkspaceToggle } from '../shared/workspace-shell';
import { Documents, paneTitle, type Snapshot, type ToolKind } from './documents';
import { WorkspaceHeader } from './components/WorkspaceShell';
import { WorkspaceSettings } from './components/WorkspaceSettings';
import { useCodexConnection } from './components/useCodexConnection';
import { NamedVersionDialog } from './components/NamedVersionDialog';
import type { VersionHandle } from './components/VersionPreview';
import { ModelPicker } from './components/ModelPicker';
import { AirNavigator, type AirItem } from './components/AirNavigator';
import { PaneWorkspace } from './components/PaneWorkspace';
import { DropHint, PanePlacement, targetAt, type Drag, type Target } from './components/PanePlacement';
import './workspace.css';

type View = 'switcher' | 'history';
interface Placement { kind:ToolKind; source:string; token:string }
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
  const [placement,setPlacement] = useState<Placement|null>(null);
  const [naming,setNaming] = useState(false);
  const views = useRef(new Map<string,VersionHandle>());
  const [modelPicker, setModelPicker] = useState(false);
  const [drag,setDrag] = useState<Drag|null>(null);
  const [error,setError] = useState('');
  const pending = useRef(false);
  const [busy,setBusy] = useState(false);
  const binding = hub.bindings.get(hub.active);
  const state = hub.live?.state;
  const layoutMode = state?.layoutMode ?? defaultTreeLayoutMode;
  const blocked = !!(settings || navigation || modelPicker || naming || placement);
  const connection = useCodexConnection(state?.token, settings || [...hub.bindings.values()].some(view=>view.tool==='chat'));
  const reportError = (e:unknown)=>setError(message(e));

  const focusView = useCallback((id=hub.active)=>{
    requestAnimationFrame(()=>{
      if (id !== hub.active || document.activeElement?.closest('[data-canvas-editor], .air-navigator, dialog[open]')) return;
      const leaf = document.querySelector<HTMLElement>('[data-pane-id="'+id+'"]');
      leaf?.scrollIntoView({block:'nearest',inline:'nearest'});
      if (hub.bindings.get(id)?.tool==='chat') {
        leaf?.querySelector('textarea')?.focus({preventScroll:true});
      } else (hub.editor(id) ?? views.current.get(id))?.focus();
    });
  },[hub]);

  const cancelPlacement = useCallback(()=>{
    if (pending.current) return;
    setPlacement(null);
    focusView();
  },[focusView]);
  function beginPlacement(kind:ToolKind) {
    const source=hub.active;
    const view=hub.bindings.get(source);
    if (!view || view.snapshot || blocked || pending.current) return;
    if (hub.editor(source) && !hub.editor(source)?.finish()) return;
    const existing=hub.toolId(view.token,kind);
    if (existing) {
      if (kind==='graph') hub.select(source,view.selection ?? []);
      hub.focus(existing);
      focusView(existing);
      return;
    }
    setPlacement({kind,source,token:view.token});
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
      } else if (!navigation) focusView();
    });
  }
  function closeSettings() { setSettings(false); restoreFocus(); }
  function returnToBoard(id:string) { hub.showBoard(id);focusView(id); }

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
    if (target==='close-pane') {
      if (settings) closeSettings();
      else if (placement) cancelPlacement();
      else if (navigation) dismissNavigation();
      else if (modelPicker) setModelPicker(false);
      else if (naming) setNaming(false);
      else closePane(hub.active);
      return;
    }
    if (placement) return;
    if (target==='settings') {
      if (settings) closeSettings();
      else if (!drag && (navigation || modelPicker || naming || !hub.editor() || hub.editor()?.finish())) {
        previousFocus.current = document.activeElement; setSettings(true);
      }
      return;
    }
    if (settings || naming) return;
    if (target==='model-picker' && !navigation && !binding?.snapshot) {
      setModelPicker(!modelPicker); return;
    }
    if (modelPicker) return;
    if (target==='sidebar' || target==='switcher' || target==='history') {
      if (drag) return;
      if (navigation && (target==='sidebar' || target===navigation)) { dismissNavigation();return; }
      if (!navigation && hub.editor() && !hub.editor()?.finish()) return;
      showView(target==='sidebar'?lastView.current:target);
      return;
    }
    if (navigation) return;
    if (target==='zoom-in' || target==='zoom-out') {
      const view = hub.editor() ?? views.current.get(hub.active);
      view?.zoomStep(target==='zoom-in'?'in':'out');
      return;
    }
    if (target==='chat') {beginPlacement('chat');return;}
    if (target==='name-version') {
      if (state && hub.editor()?.finish()) {
        previousFocus.current=document.activeElement; setNaming(true);
      }
      return;
    }
    if (target==='local-graph' && !editable) hub.editor()?.toggleLocalGraph();
    if (target==='tree' && !editable && !focused?.closest('[data-workspace-controls]')) hub.editor()?.toggleTree();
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
    if (!binding?.snapshot || blocked) return;
    const key = (e:KeyboardEvent)=>{
      if (e.key==='Escape' && !pending.current) {
        e.preventDefault();showView('history');
      }
    };
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[binding,blocked]);
  useEffect(()=>{
    let mounted=true;
    const offState=window.boards.onState(next=>hub.receive(next));
    const offReplace=window.boards.onPaneReplace(({paneId,state})=>{
      hub.bind(paneId,state);
      hub.focus(paneId,true);
      setPlacement(null);setModelPicker(false);setNaming(false);
      setNavigation(null);setDrag(null);setError('');
      focusView(paneId);
    });
    const offEditor=window.boards.onEditorRequest(request=>hub.handleRequest(request));
    void window.boards.start().then((first:WindowState)=>{
      if(mounted && !hub.bindings.has(initialPaneId)) hub.bind(initialPaneId,first);
    }).catch(e=>{if(mounted)setError(message(e));});
    return ()=>{mounted=false;offState();offEditor();offReplace();};
  },[hub,focusView]);

  async function guard<T>(work:()=>Promise<T>):Promise<T|undefined>{
    if (pending.current) return;
    pending.current=true; setBusy(true); setError('');
    try { return await work(); }
    finally { pending.current=false; setBusy(false); }
  }

  async function loadVersion(item:Extract<AirItem,{kind:'version'}>):Promise<Snapshot> {
    const {token,entry}=item;
    if (!hub.docs.has(token)) throw new Error('The source board is no longer open.');
    const board=await window.boardHistory.preview(token,entry.id);
    if (!hub.docs.has(token)) throw new Error('The source board changed while loading.');
    return {token,id:entry.id,name:entry.name,frame:entry.frame,board};
  }

  async function activate(item:AirItem) {
    return await guard(async()=>{
      const id=hub.active;
      if (item.kind==='version') {
        const snapshot=await loadVersion(item);
        if (hub.bindings.get(id)?.token!==snapshot.token) return false;
        hub.bindings.set(id,{token:item.token,snapshot});
        hub.focus(id,true);
      } else if (!item.entry.current) {
        if (!await window.boardLibrary.open(item.entry.path)) return false;
      } else if (binding?.snapshot || binding?.tool) hub.showBoard(id);
      setNavigation(null);
      focusView(id);
      return true;
    }) ?? false;
  }

  async function addPane(item:AirItem|Placement,target:Target) {
    if (!target.legal) return false;
    return await guard(async()=>{
      const id=crypto.randomUUID();
      const next=splitPane(hub.root,target.id,id,target.side);
      if (!next) return false;
      const source='source' in item ? item.source : hub.active;
      const origin=hub.bindings.get(source);
      if (!origin || ('token' in item && item.token!==origin.token)) return false;
      const snapshot=item.kind==='version' ? await loadVersion(item) : undefined;
      const added=item.kind==='file' && !item.entry.current
        ? await window.boardLibrary.attach(item.entry.path,id)
        : await window.boards.duplicatePane(source,id);
      hub.bind(id,added);
      if (snapshot) hub.bindings.set(id,{token:added.token,snapshot});
      if ('source' in item) {
        hub.bindings.set(id,{token:added.token,tool:item.kind,source,selection:origin.selection});
      }
      hub.root=next;
      hub.focus(id,true);
      setPlacement(null);setNavigation(null);
      focusView(id);
      return true;
    }) ?? false;
  }
  async function drop(item:AirItem,x:number,y:number) {
    const target=targetAt(hub,x,y);
    setDrag(null);
    return target ? addPane(item,target) : false;
  }

  function closePane(id:string) {
    if (blocked) return;
    void guard(async()=>{
      const view = hub.bindings.get(id);
      if (!view) return;
      if (hub.root.kind==='leaf') {
        await window.boards.action('close',view.token);
      } else if (await window.boards.closePane(id)) {
        hub.remove(id);
        focusView();
      }
    }).catch(reportError);
  }

  function restore(id:string) {
    const snapshot=hub.bindings.get(id)?.snapshot;
    if (!snapshot) return;
    void guard(async()=>{
      if (!await window.boardHistory.restore(snapshot.token,snapshot.id)) throw new Error('Finish the current edit before restoring.');
      const source=hub.ids(snapshot.token)[0];
      if (source) {hub.focus(source,true);focusView(source);}
      else returnToBoard(id);
    }).catch(reportError);
  }

  function action(id:string,operation:FileAction) {
    const owner=hub.forPane(id);
    if(!owner || hub.editor(id)?.isPointerActive())return;
    void guard(async()=>{await window.boards.action(operation,owner.state.token);}).catch(reportError);
  }

  const dialogOwner = (modelPicker || naming) && document.querySelector<HTMLElement>('[data-pane-id="'+hub.active+'"] .pane-body');
  const title = state && binding && hub.root.kind==='leaf' ? paneTitle(binding,state) : '';
  return <main className="workspace-root">
    <div className="workspace-header-layer" data-workspace-controls inert={(blocked && !navigation) || settings || !!drag}
      onKeyDown={e=>{if(navigation && e.key==='Escape'){e.preventDefault();dismissNavigation();}}}>
      <WorkspaceHeader filename={title} chatDisabled={!binding || !!binding.snapshot}
        chatOpen={!!state && !!hub.toolId(state.token,'chat')} navigationOpen={navigation!==null} onChat={()=>toggle('chat')}
        onSwitcher={()=>navigation?dismissNavigation():toggle('switcher')} onSettings={()=>toggle('settings')}/>
    </div>
    <div className="workspace-content" inert={!!(navigation || settings || placement)}>
      <PaneWorkspace connection={connection} modal={modelPicker || naming} hub={hub} layoutMode={layoutMode} blocked={blocked} busy={busy}
        action={action} showChat={()=>beginPlacement('chat')} showGraph={()=>beginPlacement('graph')}
        viewHandles={views.current} restore={restore} returnToBoard={returnToBoard} reportError={reportError}/>
    </div>
    {navigation && state && <AirNavigator view={navigation} token={state.token} sequence={state.sequence}
      inactive={settings} onSelect={showView} onDismiss={dismissNavigation}
      onActivate={activate} onCancelDrag={()=>setDrag(null)} onDrop={drop}
      onDrag={(item,x,y)=>setDrag({x,y,name:item.kind==='file'?item.entry.filename:item.entry.name,target:targetAt(hub,x,y)})}/>}
    {drag && <DropHint drag={drag}/>}
    {placement && <PanePlacement hub={hub} tool={placement.kind} cancel={cancelPlacement}
      place={target=>void addPane(placement,target).catch(e=>{setPlacement(null);reportError(e);})}/>}
    {modelPicker && dialogOwner && createPortal(<ModelPicker onDismiss={()=>setModelPicker(false)}/>,dialogOwner)}
    {naming && state && dialogOwner && createPortal(<NamedVersionDialog token={state.token} onDismiss={()=>{setNaming(false);restoreFocus();}}/>,dialogOwner)}
    {error && <div className="pane-error" role="alert">{error}<button onClick={()=>setError('')} aria-label="Dismiss error">×</button></div>}
    {settings && <div className="workspace-settings-host">
      <WorkspaceSettings layoutMode={layoutMode} onDismiss={closeSettings} connection={connection}/>
    </div>}
  </main>;
}
