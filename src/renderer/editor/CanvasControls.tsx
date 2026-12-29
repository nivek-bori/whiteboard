import { useId, type MouseEvent } from 'react';
import type { ComponentMode } from './component-layout';
import type { Tool } from './gestures';

const tools = [
  { id: 'select', name: 'Select', shortcut: 'V' },
  { id: 'arrow', name: 'Arrow', shortcut: 'A' },
  { id: 'text', name: 'Text', shortcut: 'T' },
] as const;

const iconSize = 18;

function ToolIcon({ tool }: { tool: Tool }) {
  return (
    <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {tool === 'select' && <path d="M6 3.6v15.2l4.3-4 2.6 5.6 2.5-1.2-2.6-5.5h6.1L6 3.6Z" />}
      {tool === 'arrow' && <path d="M4.5 19.5 19 5m-7 0h7v7" />}
      {tool === 'text' && <path d="M6.5 6.5V5h11v1.5M12 5v14m-3 0h6" />}
    </svg>
  );
}

type ControlsProps = {
  active: Tool;
  localGraphOpen?: boolean;
  toggleLocalGraph(): void;
  componentLayout?: { enabled: boolean; incomplete: boolean; mode?: ComponentMode; change(mode: ComponentMode): void };
  percent: number;
  zoomOpen: boolean;
  savingStatus?: 'saving' | 'unsaved';
  onTool(tool: Tool, event: MouseEvent<HTMLButtonElement>): void;
  onToggleZoom(): void;
  onZoom(action: 'in' | 'out' | 'fit'): void;
};

export function CanvasControls({ active, percent, zoomOpen, savingStatus, localGraphOpen, toggleLocalGraph, componentLayout, onTool, onToggleZoom, onZoom }: ControlsProps) {
  const zoomActionsId = useId();
  const layoutHint = componentLayout?.incomplete ? 'Select every box in each selected component to change its layout' : undefined;
  const savingLabel = savingStatus === 'saving' ? 'Saving…' : 'Unsaved changes';
  return (
    <>
      <div className="wb-tool-tray" role="group" aria-label="Canvas tools">
        {tools.map(({ id, name, shortcut }) => (
          <button key={id} type="button" aria-label={name} title={name + ' (' + shortcut + ')'}
            aria-keyshortcuts={shortcut} aria-pressed={active === id} onClick={(event) => onTool(id, event)}>
            <ToolIcon tool={id} />
          </button>
        ))}
        {localGraphOpen !== undefined && <button type="button" aria-label="Local graph" title="Local graph"
          aria-pressed={localGraphOpen} onClick={toggleLocalGraph}>
          <svg viewBox="0 0 24 24" width={iconSize} height={iconSize} fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden>
            <rect x="3" y="3" width="7" height="5" rx="1"/><path d="M6.5 8v11h7M6.5 12h7"/><rect x="14" y="9.5" width="7" height="5" rx="1"/><rect x="14" y="16.5" width="7" height="5" rx="1"/>
          </svg>
        </button>}
        {componentLayout && <div className="wb-component-layout" role="group" aria-label="Component layout"
          title={layoutHint} aria-description={layoutHint}>
          <button type="button" disabled={!componentLayout.enabled} aria-label="Tree layout"
            aria-pressed={componentLayout.mode === 'tree'} onClick={() => componentLayout.change('tree')}>Tree</button>
          <button type="button" disabled={!componentLayout.enabled} aria-label="Graph layout"
            aria-pressed={componentLayout.mode === 'graph'} onClick={() => componentLayout.change('graph')}>Graph</button>
        </div>}
      </div>
      <div className="wb-zoom-control" data-canvas-zoom>
        {zoomOpen && (
          <div className="wb-zoom-actions" id={zoomActionsId} role="group" aria-label="Zoom actions">
            <button type="button" onClick={() => onZoom('in')}>Zoom In</button>
            <button type="button" onClick={() => onZoom('out')}>Zoom Out</button>
            <button type="button" onClick={() => onZoom('fit')}>Fit</button>
          </div>
        )}
        <button type="button" aria-expanded={zoomOpen} aria-controls={zoomOpen ? zoomActionsId : undefined} aria-label={'Zoom ' + percent + '%'}
          onClick={onToggleZoom}>{percent}%</button>
        {savingStatus && <span className="wb-save-dot" role="status" aria-label={savingLabel} title={savingLabel} />}
      </div>
    </>
  );
}
