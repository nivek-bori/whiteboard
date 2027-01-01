import { useCallback, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { boardViewPath, type Binding, type Documents } from '../documents';
import type { WorkspaceChatState } from '../../shared/workspace-session';
import { localGraph } from '../../shared/local-graph';
import { boardAtPath } from '../../shared/subboard';
import type { IndentSize } from '../../shared/list-editing';
import { measureBoxes, type BoxLayoutCache, type PositionedBox } from '../editor/layout';
import { LocalGraph, type LocalGraphHandle } from './LocalGraph';
import { CodexSidebar } from './CodexSidebar';
import type { CodexConnectionControls } from './useCodexConnection';

const emptySelection: readonly string[] = [];
const rootPath: string[] = [];

export function GraphPane({hub, binding, blocked, ref, indentSize}: {
  hub: Documents; binding: Binding; blocked: boolean; ref: Ref<LocalGraphHandle>; indentSize: IndentSize;
}) {
  const root = hub.docs.get(binding.token)!.local.board;
  const origin = binding.source ? hub.bindings.get(binding.source) : undefined;
  const path = binding.targetPath ?? (origin?.token === binding.token ? boardViewPath(origin) : undefined);
  const board = path && boardAtPath(root, path);
  const selection = binding.selection ?? emptySelection;
  const graph = useMemo(()=>board ? localGraph(board,selection) : null,[board,selection]);
  const mirror = useRef<HTMLDivElement>(null);
  const cache = useRef<BoxLayoutCache>(new Map());
  const [measured,setMeasured] = useState<PositionedBox[]>([]);
  useLayoutEffect(()=>{
    if (!graph || !mirror.current) return;
    let active = true;
    const measure = () => {
      if (active && mirror.current) setMeasured(measureBoxes(graph,mirror.current,cache.current,indentSize));
    };
    measure();
    if (document.fonts.status === 'loading') void document.fonts.ready.then(()=>{
      if (active) { cache.current.clear(); measure(); }
    });
    return ()=>{active=false;};
  },[graph,indentSize]);
  return <>
    <div className="wb-text wb-measure" aria-hidden="true" ref={mirror}/>
    <LocalGraph ref={ref} graph={graph} measured={measured}
      disabled={blocked} selection={new Set(hub.bindings.get(hub.active) === binding ? selection : emptySelection)} onSelect={node=>{
        const source = path && hub.chatSource(binding.token, path);
        binding.selection = [node];
        if (source && hub.active === source) hub.editor(source)?.selectGraphNode(node);
        hub.render();
      }}/>
  </>;
}

export function ChatPane({hub, token, targetPath = rootPath, visible, connection}: {
  hub: Documents; token: string; targetPath?: string[]; visible: boolean; connection: CodexConnectionControls;
}) {
  const doc = hub.docs.get(token)!;
  const record = hub.chatRecord(token, targetPath)!;
  const workspaceRef = useCallback((capture: (() => WorkspaceChatState | undefined) | null) => {
    if (capture) record.captureChat = capture;
    else if (record.captureChat) {
      record.savedChat = record.captureChat();
      delete record.captureChat;
    }
  }, [record]);
  return <div className="workspace-chat-host" data-workspace-controls>
    <CodexSidebar token={token} boardPath={targetPath} visible={visible} available={!!boardAtPath(doc.local.board, targetPath)}
      initialChat={record.savedChat} workspaceRef={workspaceRef}
      contextInsertion={record.contextInsertions?.[0]}
      onContextInserted={(key: number)=>hub.acknowledgeChatContext(token,targetPath,key)}
      draft={record.draft} draftVisible={!!record.draft && !record.hidden}
      onHideDraft={()=>{record.hidden=true;hub.render();}}
      isCurrentDocument={source=>hub.chatRecord(source,targetPath) === record}
      onDraftChange={(source,draft)=>{
        if (hub.chatRecord(source,targetPath) === record) {record.draft=draft;record.hidden=false;hub.render();}
      }}
      connection={connection}
      onApplied={()=>{
        const id = hub.chatSource(token,targetPath);
        if (id) { hub.focus(id); hub.editor(id)?.focus(); }
      }}
      onViewDraft={()=>{
        record.hidden=false;
        hub.render();
        const id = hub.chatSource(token,targetPath);
        if (id) {
          hub.focus(id);
          hub.editor(id)?.focus();
          requestAnimationFrame(() => hub.editor(id)?.fitDraft());
        }
      }}/>
  </div>;
}
