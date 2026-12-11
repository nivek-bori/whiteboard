import { useEffect, useRef } from 'react';
import { previewSize, type BoardPreview } from '../../shared/board-library';

interface BoardLibraryPreviewProps {
  path: string;
  preview: BoardPreview | undefined;
  onVisible(path: string): void;
}

export function BoardLibraryPreview({ path, preview, onVisible }: BoardLibraryPreviewProps) {
  const frame = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (preview || !frame.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      onVisible(path);
    }, { rootMargin: '80px' });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [onVisible, path, preview]);

  const miniature = preview?.kind === 'ready' ? preview.miniature : undefined;
  const notice = preview?.kind === 'unavailable' ? 'Preview unavailable'
    : preview?.kind === 'too-large' ? 'Preview omitted for large board'
    : miniature?.boxes.length === 0 ? 'Empty board'
    : null;

  return (
    <span className="wb-library-preview" ref={frame} aria-hidden="true">
      {notice && <span className="wb-library-preview-notice">{notice}</span>}
      {miniature && miniature.boxes.length > 0 && (
        <svg
          className="wb-library-preview-graph"
          viewBox={`0 0 ${previewSize.width} ${previewSize.height}`}
          focusable="false"
        >
          {miniature.lines?.map(({ x1, x2, y }, i) => (
            <line key={i} x1={x1} x2={x2} y1={y} y2={y} stroke="currentColor" opacity={0.2} />
          ))}
          {miniature.arrows.map(({ id, start, end, left, right }) => (
            <path key={id} className="wb-library-preview-arrow"
              d={`M ${start.x} ${start.y} L ${end.x} ${end.y} M ${left.x} ${left.y} L ${end.x} ${end.y} L ${right.x} ${right.y}`} />
          ))}
          {miniature.boxes.map(({ id, x, y, lines, fontSize }) => (
            <text key={id} x={x} y={y} fontSize={fontSize}>
              {lines.map((line, i) => (
                <tspan key={i} x={x} y={y + fontSize * (1 + 1.35 * i)}>{line}</tspan>
              ))}
            </text>
          ))}
        </svg>
      )}
    </span>
  );
}
