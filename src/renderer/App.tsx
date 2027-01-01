import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { ChatContextInsertion } from '../shared/chat-context';
import { closeLeaf, leafIds, movePane, replaceLeaf, replacePane, splitPane } from '../shared/pane-layout';
import { boardAtPath } from '../shared/subboard';
import type { FileAction } from '../shared/ipc';
import { readIndentSize, type IndentSize } from '../shared/list-editing';
import { shortcutFromKey, type TextWidthState, type WorkspaceToggle } from '../shared/workspace-shell';
import { boardViewPath, Documents, paneTitle, type Snapshot, type ToolKind } from './documents';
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
interface Placement { kind:ToolKind; source:string; token:string; ownerPath?:string[]; boardPath?:string[]; mentions?:ChatContextInsertion['mentions'] }
function message(error:unknown) {
  return String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method .*?: Error: /,'');
}

const rootPath: string[] = [];

const zenKey = 'whiteboard-zen';
const indentSizeKey = 'whiteboard-indent-size';
function storedZen() {
  try { return localStorage.getItem(zenKey) === '1'; } catch { return false; }
}

function storedIndentSize() {
  try { return readIndentSize(localStorage.getItem(indentSizeKey)); } catch { return readIndentSize(null); }
}

export default function App() {
  const [,render] = useReducer((n:number)=>n+1,0);
  const [hub] = useState(()=>new Documents(render));
  const [settings, setSettings] = useState(false);
  const [zen, setZen] = useState(storedZen);
  const [typewriter, setTypewriter] = useState(() => {
    try { return localStorage.getItem('whiteboard-typewriter') === '1'; } catch { return false; }
  });
  const [indentSize, setIndentSize] = useState(storedIndentSize);
  function changeIndentSize(size: IndentSize) {
    localStorage.setItem(indentSizeKey, String(size));
    setIndentSize(size);
  }
  const [textWidthState, setTextWidthState] = useState<TextWidthState>(null);
  const reportTextWidth = useCallback((id: string, state: TextWidthState) => {
    if (hub.active === id) setTextWidthState(state);
  }, [hub]);
  const [navigation, setNavigation] = useState<View|null>(null);
  const lastView = useRef<View>('switcher');
  const previousFocus = useRef<Element|null>(null);
  const previousEditorSelection = useRef<{ anchor: Node; anchorOffset: number; focus: Node; focusOffset: number } | null>(null);
  const [placement,setPlacement] = useState<Placement|null>(null);
  const [naming,setNaming] = useState(false);
  const views = useRef(new Map<string,VersionHandle>());
  const [modelPicker, setModelPicker] = useState(false);
  const [drag,setDrag] = useState<Drag|null>(null);
  const [error,setError] = useState('');
  const pending = useRef(false);
  const [busy,setBusy] = useState(false);
  const [restoredPane,setRestoredPane] = useState<string|null>(null);
  const [workspaceReady,setWorkspaceReady] = useState(false);
  const rememberedWorkspace = useRef('');
  const [capturingWorkspace,setCapturingWorkspace] = useState(false);
  const capturing = useRef(false);
  const binding = hub.bindings.get(hub.active);
  const state = hub.live?.state;
  const boardPath = binding?.snapshot?.ownerPath ?? boardViewPath(binding) ?? binding?.targetPath ?? rootPath;
  const blocked = !workspaceReady || capturingWorkspace || !!(settings || navigation || modelPicker || naming || placement);
  const connection = useCodexConnection(state?.token, settings || [...hub.bindings.values()].some(view=>view.tool==='chat'));
  const reportError = (e:unknown)=>setError(message(e));

  const focusView = useCallback((id=hub.active)=>{
    requestAnimationFrame(()=>{
      if (id !== hub.active) return;
      const focused = document.activeElement;
      if (focused?.closest('[data-board-title-input], .air-navigator, dialog[open]')) return;
      if (focused?.closest('[data-pane-id]')?.getAttribute('data-pane-id') === id &&
          focused.closest('[data-canvas-editor]')) return;
      const leaf = document.querySelector<HTMLElement>('[data-pane-id="'+id+'"]');
      leaf?.scrollIntoView({block:'nearest',inline:'nearest'});
      if (hub.bindings.get(id)?.tool==='chat') {
        leaf?.querySelector<HTMLElement>('[aria-label="Message"]')?.focus({preventScroll:true});
      } else {
        const editor = hub.editor(id) ?? views.current.get(id);
        if (editor) editor.focus();
        else leaf?.querySelector<HTMLElement>('.wb-subwindow-empty')?.focus({preventScroll:true});
      }
    });
  },[hub]);

  const cancelPlacement = useCallback(()=>{
    if (pending.current) return;
    setPlacement(null);
    focusView();
  },[focusView]);
  function beginPlacement(kind:ToolKind, source=hub.active, owner?:string) {
    const view=hub.bindings.get(source);
    if (!view || view.snapshot || blocked || pending.current) return;
    const graphSource = view.tool === 'graph' && view.source ? hub.bindings.get(view.source) : undefined;
    const parentPath = view.tool === 'chat' ? view.targetPath ?? [] :
      view.tool === 'graph' ? view.targetPath ?? (graphSource?.token === view.token ? boardViewPath(graphSource) : undefined) :
      boardViewPath(view);
    if (!parentPath || (kind === 'subwindow' && view.tool !== 'subwindow' && view.tool)) return;
    if (hub.editor(source) && !hub.editor(source)?.finish()) return;
    const scopedBoard = boardAtPath(hub.docs.get(view.token)!.local.board, parentPath);
    if (kind === 'subwindow' && (!owner || !scopedBoard || !Object.hasOwn(scopedBoard.boxes, owner))) return;
    const existing = kind === 'chat' ? hub.chatId(view.token, parentPath) :
      kind === 'graph' ? hub.toolId(view.token, kind, parentPath) : undefined;
    if (existing) {
      if (kind === 'graph') hub.select(source, view.selection ?? []);
      hub.focus(existing);
      focusView(existing);
      return;
    }
    if (!scopedBoard) return;
    setPlacement({ kind, source, token: view.token, ...(kind === 'subwindow' && owner
      ? { ownerPath: [...parentPath, owner] } : { boardPath: [...parentPath] }) });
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
    const selection = previousEditorSelection.current;
    previousFocus.current = null;
    previousEditorSelection.current = null;
    requestAnimationFrame(()=>{
      if (document.activeElement?.closest('[data-canvas-editor]')) return;
      if (old instanceof HTMLElement && old.isConnected && !old.closest('[inert],[hidden]')) {
        old.focus({preventScroll:true});
        if (selection && old.contains(selection.anchor) && old.contains(selection.focus)) {
          document.getSelection()?.setBaseAndExtent(selection.anchor, selection.anchorOffset, selection.focus, selection.focusOffset);
        }
      } else if (!navigation) focusView();
    });
  }
  function closeSettings() { setSettings(false); restoreFocus(); }
  function returnToBoard(id:string) { hub.showBoard(id);focusView(id); }

  function focusPaneShortcut(id:string) {
    if (id === hub.active || blocked || drag || pending.current || capturing.current || !hub.bindings.has(id)) return;
    const editor = hub.editor();
    if (editor && !editor.finish()) return;
    hub.focus(id);
    focusView(id);
  }

  function toggle(target:WorkspaceToggle, nativeEdit?:'cut'|'copy'|'paste') {
    if (capturing.current) return;
    const focused = document.activeElement;
    if (focused?.closest('[data-workspace-shortcut-recording]')) return;
    if (target==='zen') { setZen(on=>!on); return; }
    if (target==='typewriter') { setTypewriter(on=>!on); return; }
    if (target==='fixed-width' || target==='flexible-width') {
      if (!blocked && !focused?.closest('[data-board-title-input],.codex-sidebar,[data-workspace-shortcut-recording]')) {
        hub.editor()?.setTextWidth(target === 'fixed-width' ? 'fixed' : 'flexible');
      }
      return;
    }
    const editable = focused instanceof HTMLElement && (focused.isContentEditable || focused.matches('input,textarea'));
    if (target==='native-edit' || target==='copy' || target==='cut' || target==='paste') {
      if (editable && nativeEdit) window.workspaceShell.nativeEdit(nativeEdit);
      else if (nativeEdit==='copy' && window.getSelection()?.toString() && focused?.closest('[data-workspace-controls]')) {
        window.workspaceShell.nativeEdit('copy');
      } else if (!editable && !blocked && target!=='native-edit' && !focused?.closest('[data-workspace-controls]')) {
        hub.editor()?.clipboard(target);
      }
      return;
    }
    if (focused?.closest('[data-board-title-input]')) return;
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
      else if (!drag) {
        previousFocus.current = document.activeElement;
        const selection = document.getSelection();
        if (selection?.anchorNode && selection.focusNode && previousFocus.current?.matches('.wb-editor') &&
            previousFocus.current.contains(selection.anchorNode) && previousFocus.current.contains(selection.focusNode)) {
          previousEditorSelection.current = { anchor: selection.anchorNode, anchorOffset: selection.anchorOffset,
            focus: selection.focusNode, focusOffset: selection.focusOffset };
        }
        setSettings(true);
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
      const requested=target==='sidebar'?lastView.current:target;
      showView(requested);
      return;
    }
    if (navigation) return;
    if (target==='zoom-in' || target==='zoom-out') {
      const view = hub.editor() ?? views.current.get(hub.active);
      view?.zoomStep(target==='zoom-in'?'in':'out');
      return;
    }
    if (target==='chat') {beginPlacement('chat');return;}
    if (target==='add-chat-context') {
      if (blocked || drag) return;
      const context = hub.selectedChatContext();
      if (!context) return;
      const chat = hub.chatId(context.token, context.boardPath);
      if (chat) {
        hub.insertChatContext(context.token, context.boardPath, context.mentions);
        hub.focus(chat);
        focusView(chat);
      } else setPlacement({kind:'chat',...context});
      return;
    }
    if (target==='name-version') {
      if (state && boardViewPath(binding) && hub.editor()?.finish()) {
        previousFocus.current=document.activeElement; setNaming(true);
      }
      return;
    }
    if (target==='local-graph' && !editable) hub.editor()?.toggleLocalGraph();
    if (!blocked && !editable) {
      if (target==='duplicate') hub.editor()?.duplicate();
      if (target==='prohibit-ai' || target==='allow-ai') hub.editor()?.setAiProtection(target==='prohibit-ai');
    }
  }

  useEffect(()=>window.workspaceShell.onToggle(toggle));
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === indentSizeKey || event.key === null) setIndentSize(storedIndentSize());
    };
    window.addEventListener('storage', sync);
    setIndentSize(storedIndentSize());
    return () => window.removeEventListener('storage', sync);
  }, []);
  useEffect(() => {
    try { localStorage.setItem('whiteboard-typewriter', typewriter ? '1' : '0'); } catch { /* Session preference remains usable. */ }
    void window.workspaceShell.setTypewriter(typewriter).catch(reportError);
  }, [typewriter]);
  useEffect(() => {
    const available = !blocked && binding && !binding.snapshot && (!binding.tool || binding.tool === 'subwindow');
    void window.workspaceShell.setTextWidthState(available ? textWidthState : null).catch(reportError);
  }, [blocked, binding, textWidthState]);
  useEffect(()=>{
    try { localStorage.setItem(zenKey,zen?'1':'0'); } catch { /* The preference lasts for this session. */ }
    void window.workspaceShell.setZen(zen).catch(()=>{});
  },[zen]);
  useLayoutEffect(()=>{
    const edit = (action:'undo'|'redo', id:string|null, holdId?:string) => {
      if (capturing.current) return;
      const target = document.activeElement;
      if (target?.closest('[data-workspace-shortcut-recording]')) return;
      if (target instanceof HTMLElement && (target.matches('textarea,input') || target.isContentEditable)) {
        if (target.closest('[data-canvas-editor]')) hub.editor()?.editHistory(action,holdId);
        else window.boards.nativeEdit(action,holdId);
      } else if (!blocked && id && id===hub.active) {
        const editor=hub.editor(id);
        if (editor) editor.editHistory(action,holdId);
        else if (hub.bindings.get(id)?.tool==='subwindow') {
          const doc=hub.forPane(id);
          if (doc) void window.boardHistory.step(doc.local.token,action,boardViewPath(hub.bindings.get(id)),holdId).catch(reportError);
        }
      }
    };
    const isMac = navigator.platform.startsWith('Mac');
    const key = (event:KeyboardEvent)=>{
      if (event.isComposing || (event.target instanceof Element && event.target.closest('[data-workspace-shortcut-recording]'))) return;
      const chord=shortcutFromKey(event,isMac);
      if (chord!=='CommandOrControl+Z' && chord!=='CommandOrControl+Shift+Z') return;
      event.preventDefault();
      if (!event.repeat) edit(chord==='CommandOrControl+Z'?'undo':'redo',hub.active);
    };
    const offEdit=window.boards.onEdit(edit);
    window.addEventListener('keydown',key,true);
    return ()=>{
      offEdit();
      window.removeEventListener('keydown',key,true);
    };
  },[blocked,hub]);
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
      if (hub.bindings.get(paneId)?.token === state.token) { hub.receive(state); return; }
      hub.bind(paneId,state);
      hub.focus(paneId,true);
      setPlacement(null);setModelPicker(false);setNaming(false);
      setNavigation(null);setDrag(null);setError('');
      focusView(paneId);
    });
    const offFocus=window.boards.onFocusPane(paneId=>{
      if (capturing.current || !hub.bindings.has(paneId)) return;
      const editor=hub.editor();
      if (editor && !editor.finish()) return;
      hub.focus(paneId,true);
      focusView(paneId);
    });
    const offCapture=window.boards.onWorkspaceCaptureCancelled(()=>{
      capturing.current=false;
      setCapturingWorkspace(false);
      focusView();
    });
    const offEditor=window.boards.onEditorRequest(request=>{
      if (request.action !== 'capture-workspace') {
        hub.handleRequest(request);
        return;
      }
      const { id, token, expiresAt } = request;
      try {
        if (Date.now() >= expiresAt || !hub.docs.has(token)) {
          window.boards.editorResult({ id, token, allowed: false });
          return;
        }
        const workspace = hub.captureWorkspace(views.current);
        capturing.current=true;
        flushSync(()=>setCapturingWorkspace(true));
        window.boards.editorResult({ id, token, allowed: true, workspace });
      } catch {
        window.boards.editorResult({ id, token, allowed: false });
      }
    });
    void window.boards.startWorkspace().then(workspace=>{
      if (!mounted) return;
      hub.restoreWorkspace(workspace);
      setRestoredPane(workspace.layout.active);
      if (workspace.notices.length) setError(workspace.notices.join(' '));
    }).catch(e=>{if(mounted)setError(message(e));});
    return ()=>{mounted=false;offState();offEditor();offReplace();offCapture();offFocus();};
  },[hub,focusView]);
  useEffect(()=>{
    if (restoredPane === null) return;
    const frame = requestAnimationFrame(()=>{
      void window.boards.workspaceReady().then(()=>{
        flushSync(()=>setWorkspaceReady(true));
        hub.focus(restoredPane,true);
        focusView(restoredPane);
      }).catch(error=>setError(message(error)));
    });
    return ()=>cancelAnimationFrame(frame);
  },[hub,focusView,restoredPane]);

  useLayoutEffect(() => {
    if (!workspaceReady || capturingWorkspace) return;
    const layout = hub.captureWorkspace(views.current);
    const serialized = JSON.stringify(layout);
    if (serialized === rememberedWorkspace.current) return;
    rememberedWorkspace.current = serialized;
    window.boards.rememberWorkspace(layout);
  });
  useLayoutEffect(() => {
    if (!workspaceReady) return;
    // Camera movement can change a canvas without rendering the workspace.
    const capture = () => {
      if (capturing.current) return;
      hub.finishActiveEdits();
      window.boards.rememberWorkspace(hub.captureWorkspace(views.current), true);
    };
    window.addEventListener('beforeunload', capture);
    return () => window.removeEventListener('beforeunload', capture);
  }, [hub, workspaceReady]);

  async function guard<T>(work:()=>Promise<T>):Promise<T|undefined>{
    if (pending.current) return;
    pending.current=true; setBusy(true); setError('');
    try { return await work(); }
    finally { pending.current=false; setBusy(false); }
  }

  async function loadVersion(item:Extract<AirItem,{kind:'version'}>):Promise<Snapshot> {
    const {token,entry,ownerPath}=item;
    if (!hub.docs.has(token)) throw new Error('The source board is no longer open.');
    const board=await window.boardHistory.preview(token,entry.id,ownerPath);
    if (!hub.docs.has(token)) throw new Error('The source board changed while loading.');
    return {token,id:entry.id,name:entry.name,frame:entry.frame,board,ownerPath};
  }

  async function activate(item:AirItem) {
    return await guard(async()=>{
      const id=hub.active;
      if (item.kind==='version') {
        const origin = hub.bindings.get(id);
        const snapshot=await loadVersion(item);
        if (hub.bindings.get(id)!==origin || origin?.token!==snapshot.token) return false;
        hub.bindings.set(id,{token:item.token,snapshot,source:origin.source});
        hub.focus(id,true);
      } else if (!item.entry.current) {
        if (!await window.boardLibrary.open(item.entry.path)) return false;
      } else if (binding?.snapshot || binding?.tool) hub.showBoard(id);
      setNavigation(null);
      focusView(id);
      return true;
    }) ?? false;
  }

  async function closeBoundPane(id:string) {
    return window.boards.closePane(id);
  }
  async function closeReplaced(replaced:string,incoming:string) {
    let closed=false;
    try { closed=await closeBoundPane(replaced); }
    finally {
      if (!closed) {
        await window.boards.closePane(incoming).catch(()=>false);
        hub.release(incoming);
      }
    }
    return closed;
  }
  function reveal(id:string) {
    requestAnimationFrame(()=>document.querySelector('[data-pane-id="'+id+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'}));
  }
  function movePaneTo(id:string,target:Target) {
    if (target.mode==='split') {
      const next=movePane(hub.root,id,target.id,target.side,target.incomingRatio);
      if (next) {hub.root=next;hub.focus(id,true);reveal(id);}
      return;
    }
    void guard(async()=>{
      if (!hub.bindings.has(id) || !replacePane(hub.root,id,target.id)) return;
      if (!await closeBoundPane(target.id)) return;
      hub.release(target.id);
      hub.root=replacePane(hub.root,id,target.id) ?? closeLeaf(hub.root,target.id);
      hub.focus(id,true);
      reveal(id);
    }).catch(reportError);
  }

  async function addPane(item:AirItem|Placement,target:Target) {
    if (!target.legal) return false;
    const replacing=target.mode==='replace';
    return await guard(async()=>{
      const id=crypto.randomUUID();
      const next=replacing ? replaceLeaf(hub.root,target.id,id) : splitPane(hub.root,target.id,id,target.side,target.incomingRatio);
      if (!next) return false;
      const source='source' in item ? item.source : hub.active;
      const origin=hub.bindings.get(source);
      if (!origin || ('token' in item && item.token!==origin.token)) return false;
      if (item.kind==='subwindow' && (origin.snapshot || !item.ownerPath)) return false;
      if (item.kind==='chat' && (!item.boardPath || origin.snapshot || hub.chatId(item.token, item.boardPath) ||
        !boardAtPath(hub.docs.get(item.token)!.local.board, item.boardPath))) return false;
      const snapshot=item.kind==='version' ? await loadVersion(item) : undefined;
      const added=item.kind==='file' && !item.entry.current
        ? await window.boardLibrary.attach(item.entry.path,id)
        : await window.boards.duplicatePane(source,id);
      if ('source' in item && (added.token!==item.token || hub.bindings.get(source)!==origin)) {
        await window.boards.closePane(id);
        throw new Error('The source whiteboard changed during placement.');
      }
      hub.bind(id,added);
      if (replacing && !await closeReplaced(target.id,id)) return false;
      if (snapshot) hub.bindings.set(id,{token:added.token,snapshot});
      if (item.kind==='subwindow') {
        if (!hub.bindSubwindow(id,source,item.ownerPath ?? [])) {
          if (!replacing) {
            await window.boards.closePane(id);
            hub.release(id);
            return false;
          }
          reportError('The source pane changed during placement. This pane shows the original whiteboard.');
        }
      } else if ('source' in item) {
        hub.bindings.set(id,{token:added.token,tool:item.kind,source,selection:origin.selection,
          targetPath:item.boardPath});
        if (item.kind==='chat') {
          const chat = hub.ensureChat(added.token, item.boardPath!);
          chat.source = hub.chatSource(added.token, item.boardPath!) ?? source;
          chat.selection = origin.selection ?? chat.selection;
        }
      }
      if (replacing) {
        hub.release(target.id);
        hub.root=replaceLeaf(hub.root,target.id,id) ?? next;
      } else hub.root=next;
      hub.focus(id,true);
      setPlacement(null);setNavigation(null);
      if ('source' in item && item.mentions) hub.insertChatContext(item.token,item.boardPath!,item.mentions);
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
      } else if (await closeBoundPane(id)) {
        hub.remove(id);
        focusView();
      }
    }).catch(reportError);
  }

  function restore(id:string) {
    const snapshot=hub.bindings.get(id)?.snapshot;
    if (!snapshot) return;
    void guard(async()=>{
      if (!await window.boardHistory.restore(snapshot.token,snapshot.id,snapshot.ownerPath)) throw new Error('Finish the current edit before restoring.');
      const source=hub.chatSource(snapshot.token,snapshot.ownerPath ?? rootPath);
      if (source) {hub.focus(source,true);focusView(source);}
      else returnToBoard(id);
    }).catch(reportError);
  }

  function action(id:string,operation:FileAction) {
    const owner=hub.forPane(id);
    if(!owner || hub.editor(id)?.isPointerActive())return;
    void guard(async()=>{await window.boards.action(operation,owner.state.token);}).catch(reportError);
  }

  async function rename(id:string,token:string,name:string) {
    const owner = hub.bindings.get(id);
    if (!owner || owner.token !== token || owner.snapshot || owner.tool || blocked) return false;
    try {
      return await guard(async()=>window.boards.rename(id,token,name)) ?? false;
    } catch (error) {
      reportError(error);
      return false;
    }
  }

  const dialogOwner = (modelPicker || naming) && document.querySelector<HTMLElement>('[data-pane-id="'+hub.active+'"] .pane-body');
  const headerPane = hub.root.kind === 'leaf' ? hub.root.id : undefined;
  const headerBinding = headerPane ? hub.bindings.get(headerPane) : undefined;
  const headerDoc = headerBinding && hub.docs.get(headerBinding.token);
  const title = headerDoc && headerBinding ? paneTitle(headerBinding,headerDoc.state,headerDoc.local.board) : '';
  return <main className="workspace-root" data-split={hub.root.kind === 'split'} data-zen={zen ? '' : undefined} inert={capturingWorkspace}
    style={{ '--wb-indent-size': indentSize } as CSSProperties}>
    <div className="workspace-header-layer" data-workspace-controls inert={(blocked && !navigation) || settings || !!drag}
      onKeyDown={e=>{if(navigation && e.key==='Escape'){e.preventDefault();dismissNavigation();}}}>
      <WorkspaceHeader filename={title} titleKey={headerPane && `${headerPane}-${headerBinding?.token}`}
        renameDisabled={busy || blocked}
        onRename={headerPane && headerBinding && !headerBinding.snapshot && !headerBinding.tool ? name=>rename(headerPane,headerBinding.token,name) : undefined}
        navigationOpen={navigation!==null}
        onSwitcher={()=>navigation?dismissNavigation():toggle('switcher')} onSettings={()=>toggle('settings')}/>
    </div>
    <div className="workspace-content" inert={!!(navigation || settings || placement)}>
      <PaneWorkspace key={restoredPane === null ? 'loading' : 'restored'} connection={connection} modal={modelPicker || naming} hub={hub} blocked={blocked} busy={busy}
        typewriter={typewriter} indentSize={indentSize} onTextWidthState={reportTextWidth}
        focusPaneShortcut={focusPaneShortcut}
        action={action} rename={rename} showChat={id=>beginPlacement('chat',id)} showGraph={id=>beginPlacement('graph',id)}
        showSubwindow={(id,owner)=>beginPlacement('subwindow',id,owner)}
        viewHandles={views.current} restore={restore} returnToBoard={returnToBoard} reportError={reportError} movePane={movePaneTo}/>
    </div>
    {navigation && state && <AirNavigator view={navigation} token={state.token} ownerPath={boardPath} sequence={state.sequence}
      inactive={settings} onSelect={showView} onDismiss={dismissNavigation}
      onActivate={activate} onCancelDrag={()=>setDrag(null)} onDrop={drop}
      onDrag={(item,x,y)=>setDrag({x,y,name:item.kind==='file'?item.entry.filename:item.entry.name,target:targetAt(hub,x,y)})}/>}
    {drag && <DropHint drag={drag}/>}
    {placement && <PanePlacement hub={hub} tool={placement.kind} token={placement.token} source={placement.source} cancel={cancelPlacement}
      place={target=>void addPane(placement,target).catch(e=>{setPlacement(null);reportError(e);})}/>}
    {modelPicker && dialogOwner && createPortal(<ModelPicker onDismiss={()=>setModelPicker(false)}/>,dialogOwner)}
    {naming && state && dialogOwner && createPortal(<NamedVersionDialog token={state.token} ownerPath={boardPath} onDismiss={()=>{setNaming(false);restoreFocus();}}/>,dialogOwner)}
    {error && <div className="pane-error" role="alert">{error}<button onClick={()=>setError('')} aria-label="Dismiss error">×</button></div>}
    {settings && <div className="workspace-settings-host">
      <WorkspaceSettings onDismiss={closeSettings} connection={connection} indentSize={indentSize} onIndentSize={changeIndentSize}/>
    </div>}
  </main>;
}
