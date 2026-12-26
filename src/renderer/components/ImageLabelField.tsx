import { useLayoutEffect, useRef, useState } from 'react';
import { MAX_IMAGE_LABEL } from '../../shared/board-image';
import type { Point } from '../../shared/geometry';

export function ImageLabelField({ text, position, width, onDone }: {
  text: string; position: Point; width: number; onDone(value: string | null): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const [value, setValue] = useState(text);
  useLayoutEffect(() => {
    done.current = false;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
    return () => { done.current = true; };
  }, []);
  function finish(result: string | null) {
    if (done.current) return;
    done.current = true;
    onDone(result);
  }
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation();
  return <input ref={input} className="wb-image-label-field" aria-label="Image name" type="text" maxLength={MAX_IMAGE_LABEL}
    value={value} data-canvas-editor style={{ left: position.x, top: position.y + 6, width: Math.max(160, width) }}
    onChange={event => setValue(event.target.value)}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); finish(value); }
      else if (event.key === 'Escape') { event.preventDefault(); finish(null); }
    }}
    onKeyUp={stop} onPointerDown={stop} onPointerUp={stop} onDoubleClick={stop} onContextMenu={stop}
    onBlur={() => finish(value)} />;
}
