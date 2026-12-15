import { useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import type { Binding, Documents } from '../documents';
import type { TreeLayoutMode } from '../../shared/tree-layout-mode';
import { localGraph } from '../../shared/local-graph';
import { measureBoxes, type BoxLayoutCache, type PositionedBox } from '../editor/layout';
import { LocalGraph, type LocalGraphHandle } from './LocalGraph';
import { CodexSidebar } from './CodexSidebar';
import type { CodexConnectionControls } from './useCodexConnection';

const emptySelection: readonly string[] = [];

export function GraphPane({hub, binding, layoutMode, blocked, ref}: {
  hub: Documents; binding: Binding; layoutMode: TreeLayoutMode; blocked: boolean; ref: Ref<LocalGraphHandle>;
}) {
  const board = hub.docs.get(binding.token)!.local.board;
  const selection = binding.selection ?? emptySelection;
  const graph = useMemo(()=>localGraph(board,selection),[board,selection]);
  const mirror = useRef<HTMLDivElement>(null);
  const cache = useRef<BoxLayoutCache>(new Map());
  const [measured,setMeasured] = useState<PositionedBox[]>([]);
  useLayoutEffect(()=>{
    if (!graph || !mirror.current) return;
    let active = true;
    const measure = () => {
      if (active && mirror.current) setMeasured(measureBoxes(graph,mirror.current,cache.current));
    };
    measure();
    if (document.fonts.status === 'loading') void document.fonts.ready.then(()=>{
      if (active) { cache.current.clear(); measure(); }
    });
    return ()=>{active=false;};
  },[graph]);
  return <>
    <div className="wb-text wb-measure" aria-hidden="true" ref={mirror}/>
    <LocalGraph ref={ref} graph={graph} layoutMode={layoutMode} measured={measured}
      disabled={blocked} selection={new Set(selection)} onSelect={node=>{
        const boards=hub.ids(binding.token);
        const source=binding.source && boards.includes(binding.source) ? binding.source : boards[0];
        binding.selection = [node];
        if (source) hub.editor(source)?.selectGraphNode(node);
        hub.render();
      }}/>
  </>;
}

export function ChatPane({hub, token, visible, reportError, connection}: {
  hub: Documents; token: string; visible: boolean; connection: CodexConnectionControls; reportError(error: unknown): void;
}) {
  const record = hub.docs.get(token)!;
  const board = () => {
    const source = hub.bindings.get(hub.toolId(token,'chat') ?? '')?.source;
    const boards = hub.ids(token);
    return source && boards.includes(source) ? source : boards[0];
  };
  return <div className="workspace-chat-host" data-workspace-controls>
    <CodexSidebar token={token} visible={visible}
      onUndo={()=>void window.boardHistory.step(token,'undo').catch(reportError)} canUndo={record.state.canUndo}
      draft={record.draft} draftVisible={!!record.draft && !record.hidden}
      onToggleLayer={()=>{record.hidden=!record.hidden;hub.render();}}
      isCurrentDocument={source=>hub.docs.has(source)}
      onDraftChange={(source,draft)=>{
        if (hub.docs.get(source)===record) {record.draft=draft;record.hidden=false;hub.render();}
      }}
      connection={connection}
      onApplied={()=>{
        const id = board();
        if (id) { hub.focus(id); hub.editor(id)?.focus(); }
      }}
      onViewDraft={()=>{
        record.hidden=false;
        hub.render();
        const id = board();
        if (id) hub.editor(id)?.fitDraft();
      }}/>
  </div>;
}
