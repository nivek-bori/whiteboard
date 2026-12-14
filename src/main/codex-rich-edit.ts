import type { Box } from '../shared/board';
import { appendRun, splitsSurrogate, textSegments, type FormatRun, type Mark, type Marks } from '../shared/inline-format';

export function validateOffsets(text: string, start: number, end: number) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length ||
      splitsSurrogate(text, start) || splitsSurrogate(text, end)) {
    throw new Error('The text range must use valid UTF-16 boundaries within the current label.');
  }
}

export function replaceTextRange(box: Box, start: number, end: number, value: string): Partial<Box> {
  validateOffsets(box.text, start, end);
  const position = start === end ? Math.max(0, start - 1) : start;
  const formats: FormatRun[] = [];
  const delta = value.length - (end - start);
  for (const run of box.formats ?? []) {
    appendRun(formats, run.start, Math.min(run.end, start), run);
    if (position >= run.start && position < run.end) appendRun(formats, start, start + value.length, run);
    appendRun(formats, Math.max(run.start, end) + delta, run.end + delta, run);
  }
  return { text: box.text.slice(0, start) + value + box.text.slice(end), formats };
}

export function formatTextRange(box: Box, start: number, end: number, mark: Mark, enabled: boolean): FormatRun[] {
  validateOffsets(box.text, start, end);
  const formats: FormatRun[] = [];
  for (const part of textSegments(box.text, box.formats)) {
    const partEnd = part.start + part.text.length;
    const style = part.style ?? {};
    appendRun(formats, part.start, Math.min(start, partEnd), style);
    const changed: Marks = { ...style };
    if (enabled) changed[mark] = true;
    else delete changed[mark];
    appendRun(formats, Math.max(start, part.start), Math.min(end, partEnd), changed);
    appendRun(formats, Math.max(end, part.start), partEnd, style);
  }
  return formats;
}
