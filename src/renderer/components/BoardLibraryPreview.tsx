import { useEffect, useRef } from 'react';
import { previewArrowStrokeWidth, previewSize, type BoardPreview } from '../../shared/board-library';
import { textSegments } from '../../shared/inline-format';
import { arrowPath } from '../../shared/geometry';

interface BoardLibraryPreviewProps {
  path: string;
  preview: BoardPreview | undefined;
  onVisible?(path: string): void;
}

export function BoardLibraryPreview({ path, preview, onVisible }: BoardLibraryPreviewProps) {
  const frame = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (preview || !frame.current || !onVisible) return;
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
          {miniature.arrows.map((arrow) => (
            <path key={arrow.id} className="wb-library-preview-arrow" data-preview-arrow-id={arrow.id} data-board-color={arrow.color}
              style={{ strokeWidth: previewArrowStrokeWidth }} d={arrowPath(arrow)} />
          ))}
          {miniature.boxes.map(({ id, x, y, w, h, labelPadding }) => labelPadding !== undefined && (
            <rect key={id} x={x - labelPadding} y={y - labelPadding}
              width={w + 2 * labelPadding} height={h + 2 * labelPadding} fill="var(--wb-canvas)" />
          ))}
          {miniature.boxes.map(({ id, x, y, lines, lineFormats, fontSize, color, font }) => (
            <text key={id} x={x} y={y} fontSize={fontSize} data-board-color={color} data-board-font={font}>
              {lines.map((line, i) => (
                <tspan key={i} x={x} y={y + fontSize * (1 + 1.35 * i)}>{lineFormats
                  ? textSegments(line, lineFormats[i]).map(({ start, text, style }) =>
                    <tspan key={start} fontWeight={style?.bold ? 700 : undefined} fontStyle={style?.italic ? 'italic' : undefined}
                      textDecoration={style?.underline ? 'underline' : undefined}>{text}</tspan>)
                  : line}</tspan>
              ))}
            </text>
          ))}
        </svg>
      )}
    </span>
  );
}
