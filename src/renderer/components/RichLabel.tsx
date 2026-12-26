import type { Box } from '../../shared/board';
import { textSegments } from '../../shared/inline-format';
import { useMemo, type ReactNode } from 'react';
import { listItems } from '../../shared/list-editing';
import { BoxImage } from './BoxImage';
import './rich-label.css';

export function RichLabel({ box, onToggleTodo }: { box: Box; onToggleTodo?(offset: number): void }) {
  const todos = useMemo(() => /[☐☑]/.test(box.text) ? listItems(box.text).filter(item => item.kind === 'todo') : [], [box.text]);
  if (box.image) return <BoxImage box={box} />;
  let todoIndex = 0;
  return <>{textSegments(box.text, box.formats).map(({ start, text, style }) => {
    const parts: ReactNode[] = [];
    const end = start + text.length;
    let offset = start;
    const slice = (from: number, to: number) => text.slice(from - start, to - start);
    while (offset < end && todoIndex < todos.length) {
      const { markerStart, checked, contentStart, end: itemEnd } = todos[todoIndex];
      if (markerStart >= end) break;
      if (onToggleTodo && offset <= markerStart) {
        parts.push(slice(offset, markerStart));
        parts.push(<span key={markerStart} className="wb-todo-toggle" role="checkbox" tabIndex={0}
          aria-checked={checked} aria-label={box.text.slice(contentStart, itemEnd).trim() || 'To-do item'} data-todo-offset={markerStart}
          onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }}
          onClick={event => { event.stopPropagation(); onToggleTodo(markerStart); }}
          onKeyDown={event => {
            if (event.key !== ' ' && event.key !== 'Enter') return;
            event.preventDefault(); event.stopPropagation();
            if (!event.repeat) onToggleTodo(markerStart);
          }}>{text[markerStart - start]}</span>);
        offset = markerStart + 1;
      }
      if (checked && itemEnd > contentStart) {
        const from = Math.max(offset, contentStart);
        const to = Math.min(end, itemEnd);
        if (from < to) {
          parts.push(slice(offset, from));
          parts.push(<span key={from} className="wb-todo-checked">{slice(from, to)}</span>);
          offset = to;
        }
        if (itemEnd > end) break;
      }
      todoIndex++;
    }
    parts.push(slice(offset, end));
    if (!style) return parts.length === 1 ? text : <span key={start}>{parts}</span>;
    return <span key={start} style={{
      fontWeight: style.bold ? 700 : undefined, fontStyle: style.italic ? 'italic' : undefined,
      textDecoration: style.underline ? 'underline' : undefined,
    }}>{parts}</span>;
  })}{(!box.text || /[\r\n]$/.test(box.text)) && '\u200b'}</>;
}
