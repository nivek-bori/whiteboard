import type { Box } from '../../shared/board';
import { textSegments, type TextHighlight } from '../../shared/inline-format';

export function RichLabel({ box, highlights }: { box: Box; highlights?: readonly TextHighlight[] }) {
  return <>{textSegments(box.text, box.formats, highlights).map(({ start, text, style, colors }) => {
    if (!style && !colors.length) return text;
    const bands = colors.map((color, i) => `${color} ${100 * i / colors.length}% ${100 * (i + 1) / colors.length}%`);
    return <span key={start} data-text-highlight={colors.length || undefined}
      data-highlight-start={colors.length ? start : undefined}
      data-highlight-end={colors.length ? start + text.length : undefined} style={{
      fontWeight: style?.bold ? 700 : undefined, fontStyle: style?.italic ? 'italic' : undefined,
      textDecoration: style?.underline ? 'underline' : undefined,
      backgroundColor: colors.length === 1 ? colors[0] : undefined,
      backgroundImage: colors.length > 1 ? `linear-gradient(to bottom, ${bands.join(', ')})` : undefined,
    }}>{text}</span>;
  })}{(!box.text || /[\r\n]$/.test(box.text)) && '\u200b'}</>;
}
