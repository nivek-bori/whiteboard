import type { Box } from '../../shared/board';
import { textSegments } from '../../shared/inline-format';

export function RichLabel({ box }: { box: Box }) {
  return <>{textSegments(box.text, box.formats).map(({ start, text, style }) => {
    if (!style) return text;
    return <span key={start} style={{
      fontWeight: style.bold ? 700 : undefined, fontStyle: style.italic ? 'italic' : undefined,
      textDecoration: style.underline ? 'underline' : undefined,
    }}>{text}</span>;
  })}{(!box.text || /[\r\n]$/.test(box.text)) && '\u200b'}</>;
}
