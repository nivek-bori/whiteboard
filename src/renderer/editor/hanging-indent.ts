import type { Box } from '../../shared/board';
import { listLines } from '../../shared/list-editing';
import { richTextRange, writeRichText } from './rich-text';

const minWrapWidth = 24;
export const hangProperties = ['--wb-hang-content', '--wb-hang-width', '--wb-hang-height', '--wb-hang-shape'] as const;
export type HangStyle = Record<typeof hangProperties[number], string>;

export function hangingIndent(mirror: HTMLDivElement, box: Box): HangStyle | undefined {
  const limit = box.width;
  if (limit === undefined) return;
  const lines = listLines(box);
  if (!lines.some(line => line.prefix)) return;
  const rows = lines.map(({ text, formats }) => {
    const row = mirror.ownerDocument.createElement('div');
    writeRichText(row, { x: 0, y: 0, text, formats }, true);
    return row;
  });
  mirror.replaceChildren(...rows);
  const indents = lines.map(({ prefix }, index) => {
    const width = prefix ? richTextRange(rows[index], { start: 0, end: prefix })?.getBoundingClientRect().width ?? 0 : 0;
    return width <= limit - minWrapWidth ? width : 0;
  });
  indents.forEach((indent, index) => {
    if (!indent) return;
    rows[index].style.paddingLeft = indent + 'px';
    rows[index].style.textIndent = -indent + 'px';
  });
  const lineHeight = parseFloat(getComputedStyle(mirror).lineHeight);
  const points = ['0 0'];
  let top = 0;
  let widest = 0;
  rows.forEach((row, index) => {
    const bottom = top + row.getBoundingClientRect().height;
    const indent = indents[index];
    if (indent && bottom - top > lineHeight * 1.5) {
      const from = top + lineHeight + 1;
      const to = bottom - 1;
      points.push(`0 ${from}px`, `${indent}px ${from}px`, `${indent}px ${to}px`, `0 ${to}px`);
      widest = Math.max(widest, indent);
    }
    top = bottom;
  });
  if (!widest) return;
  points.push(`0 ${top - 1}px`);
  return {
    '--wb-hang-content': '""',
    '--wb-hang-width': widest + 'px',
    '--wb-hang-height': top - 1 + 'px',
    '--wb-hang-shape': `polygon(${points.join(',')})`,
  };
}
