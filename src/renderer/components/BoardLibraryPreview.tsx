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
          {miniature.arrows.map(({ id, start, end, left, right, color }) => (
            <path key={id} className="wb-library-preview-arrow" data-board-color={color}
              d={`M ${start.x} ${start.y} L ${end.x} ${end.y} M ${left.x} ${left.y} L ${end.x} ${end.y} L ${right.x} ${right.y}`} />
          ))}
          {miniature.boxes.map(({ id, x, y, w, h, labelPadding }) => labelPadding !== undefined && (
            <rect key={id} x={x - labelPadding} y={y - labelPadding}
              width={w + 2 * labelPadding} height={h + 2 * labelPadding} fill="var(--wb-canvas)" />
          ))}
          {miniature.boxes.map(({ id, x, y, lines, fontSize, color, font }) => (
            <text key={id} x={x} y={y} fontSize={fontSize} data-board-color={color} data-board-font={font}>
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
