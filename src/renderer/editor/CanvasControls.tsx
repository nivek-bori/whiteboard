import type { MouseEvent } from 'react';
import type { Tool } from './gestures';

const tools = [
  { id: 'select', name: 'Select', shortcut: 'V' },
  { id: 'hand', name: 'Hand', shortcut: 'H' },
  { id: 'arrow', name: 'Arrow', shortcut: 'A' },
  { id: 'text', name: 'Text', shortcut: 'T' },
] as const;

function ToolIcon({ tool }: { tool: Tool }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {tool === 'select' && <path d="M5 3.5v15.2l4.3-4 2.6 5.6 2.5-1.2-2.6-5.5h6.1L5 3.5Z" />}
      {tool === 'hand' && <path d="M8.5 12V5.4a1.5 1.5 0 0 1 3 0V11m0-1.8V4.5a1.5 1.5 0 0 1 3 0V11m0-1.2V6a1.5 1.5 0 0 1 3 0v6m0-.6V8.7a1.5 1.5 0 0 1 3 0v5.6c0 4.4-2.5 6.7-6.7 6.7h-.7c-2.5 0-4-1.7-5.4-3.8l-3.1-4.5a1.6 1.6 0 0 1 2.5-1.9l2.4 2.7" />}
      {tool === 'arrow' && <path d="M4.5 19.5 19 5m-7 0h7v7" />}
      {tool === 'text' && <path d="M4 7V5h16v2M12 5v14m-3 0h6" />}
    </svg>
  );
}

type ControlsProps = {
  active: Tool;
  percent: number;
  zoomOpen: boolean;
  onTool(tool: Tool, event: MouseEvent<HTMLButtonElement>): void;
  onToggleZoom(): void;
  onZoom(action: 'in' | 'out' | 'fit'): void;
};

export function CanvasControls({ active, percent, zoomOpen, onTool, onToggleZoom, onZoom }: ControlsProps) {
  return (
    <>
      <div className="wb-tool-tray" role="group" aria-label="Canvas tools">
        {tools.map(({ id, name, shortcut }) => (
          <button key={id} type="button" aria-label={name} title={name + ' (' + shortcut + ')'}
            aria-keyshortcuts={shortcut} aria-pressed={active === id} onClick={(event) => onTool(id, event)}>
            <ToolIcon tool={id} />
          </button>
        ))}
      </div>
      <div className="wb-zoom-control" data-canvas-zoom>
        {zoomOpen && (
          <div className="wb-zoom-actions" role="group" aria-label="Zoom actions">
            <button type="button" onClick={() => onZoom('in')}>Zoom In</button>
            <button type="button" onClick={() => onZoom('out')}>Zoom Out</button>
            <button type="button" onClick={() => onZoom('fit')}>Fit</button>
          </div>
        )}
        <button type="button" aria-expanded={zoomOpen} aria-label={'Zoom ' + percent + '%'}
          onClick={onToggleZoom}>{percent}%</button>
      </div>
    </>
  );
}
