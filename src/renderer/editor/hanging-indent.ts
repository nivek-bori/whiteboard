import type { Box } from '../../shared/board';
import { listLines } from '../../shared/list-editing';
import { richTextRange, writeRichText } from './rich-text';

const minContentWidth = 36;
export const hangProperties = ['--wb-hang-content', '--wb-hang-width', '--wb-hang-height', '--wb-hang-shape'] as const;
export type HangStyle = Record<typeof hangProperties[number], string>;

export function hangingIndent(mirror: HTMLDivElement, box: Box): { minWidth: number; width: number; style?: HangStyle } | undefined {
  if (box.width === undefined) return;
  const lines = listLines(box);
  if (!lines.some(line => line.prefix)) return;
  for (const name of hangProperties) mirror.style.removeProperty(name);
  const rows = lines.map(({ text, formats }) => {
    const row = mirror.ownerDocument.createElement('div');
    writeRichText(row, { x: 0, y: 0, text, formats }, true);
    return row;
  });
  for (const row of rows) {
    row.style.width = 'max-content';
    row.style.whiteSpace = 'pre';
  }
  mirror.replaceChildren(...rows);
  let minWidth = 0;
  const indents = lines.map(({ prefix }, index) => {
    if (!prefix) return 0;
    const indent = richTextRange(rows[index], { start: 0, end: prefix })!.getBoundingClientRect().width;
    minWidth = Math.max(minWidth, Math.ceil(Math.min(rows[index].getBoundingClientRect().width, indent + minContentWidth)));
    return indent;
  });
  const width = Math.max(box.width, minWidth);
  mirror.style.width = width + 'px';
  const lineHeight = parseFloat(getComputedStyle(mirror).lineHeight);
  indents.forEach((indent, index) => {
    const row = rows[index];
    row.style.width = '';
    row.style.whiteSpace = '';
    if (!indent) return;
    row.className = 'wb-hang-row';
    const height = (lines[index].text.length + 1) * lineHeight;
    row.style.setProperty('--wb-hang-content', '""');
    row.style.setProperty('--wb-hang-width', indent + 'px');
    row.style.setProperty('--wb-hang-height', height + 'px');
    row.style.setProperty('--wb-hang-shape', `inset(${lineHeight + 1}px 0 0)`);
  });
  const points = ['0 0'];
  let top = 0;
  let widest = 0;
  rows.forEach((row, index) => {
    const rowRect = row.getBoundingClientRect();
    const contentHeight = indents[index] ? Math.round((richTextRange(row, { start: 0, end: lines[index].text.length })!
      .getBoundingClientRect().bottom - rowRect.top) / lineHeight) * lineHeight : rowRect.height;
    const bottom = top + Math.max(lineHeight, contentHeight);
    const indent = indents[index];
    if (indent && bottom - top > lineHeight * 1.5) {
      const from = top + lineHeight + 1;
      const to = bottom - 1;
      points.push(`0 ${from}px`, `${indent}px ${from}px`, `${indent}px ${to}px`, `0 ${to}px`);
      widest = Math.max(widest, indent);
    }
    top = bottom;
  });
  if (!widest) return { minWidth, width };
  points.push(`0 ${top - 1}px`);
  return {
    minWidth,
    width,
    style: {
      '--wb-hang-content': '""',
      '--wb-hang-width': widest + 'px',
      '--wb-hang-height': top - 1 + 'px',
      '--wb-hang-shape': `polygon(${points.join(',')})`,
    },
  };
}
