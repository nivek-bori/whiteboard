export const marks = ['bold', 'italic', 'underline'] as const;
export type Mark = typeof marks[number];
export type Marks = Partial<Record<Mark, true>>;
export interface FormatRun extends Marks { start: number; end: number }

export function sameMarks(a: Marks, b: Marks) {
  return marks.every(key => a[key] === b[key]);
}

export function sameFormats(a?: readonly FormatRun[], b?: readonly FormatRun[]) {
  return a === b || (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((run, i) => {
    const other = b![i];
    return run.start === other.start && run.end === other.end && sameMarks(run, other);
  });
}

export function appendRun(result: FormatRun[], start: number, end: number, flags: Marks) {
  if (end <= start || !marks.some(key => flags[key])) return;
  const last = result.at(-1);
  if (last && last.end === start && sameMarks(last, flags)) last.end = end;
  else {
    const run: FormatRun = { start, end };
    for (const key of marks) if (flags[key]) run[key] = true;
    result.push(run);
  }
}

/** Text-only replacements (e.g. an external agent command) retain untouched marks.
 * Inserted characters inherit formatting from the replaced/preceding character. */
export function remapFormats(oldText: string, newText: string, formats?: FormatRun[]) {
  if (!formats || oldText === newText) return formats;
  let left = 0;
  let right = 0;
  while (left < oldText.length && left < newText.length && oldText[left] === newText[left]) left++;
  while (right < oldText.length - left && right < newText.length - left &&
    oldText[oldText.length - 1 - right] === newText[newText.length - 1 - right]) right++;
  // Common UTF-16 prefixes/suffixes can end halfway through different emoji.
  if (splitsSurrogate(oldText, left) || splitsSurrogate(newText, left)) left--;
  if (splitsSurrogate(oldText, oldText.length - right) || splitsSurrogate(newText, newText.length - right)) right--;
  const oldEnd = oldText.length - right;
  const newEnd = newText.length - right;
  const delta = newEnd - oldEnd;
  const insertionStyleAt = left === oldEnd && left > 0 ? left - 1 : left;
  const result: FormatRun[] = [];
  for (const run of formats) {
    appendRun(result, run.start, Math.min(run.end, left), run);
    if (run.start <= insertionStyleAt && insertionStyleAt < run.end) appendRun(result, left, newEnd, run);
    appendRun(result, Math.max(oldEnd, run.start) + delta, run.end + delta, run);
  }
  return result.length ? result : undefined;
}

export function splitsSurrogate(text: string, offset: number) {
  const first = text.charCodeAt(offset - 1);
  const second = text.charCodeAt(offset);
  return first >= 0xd800 && first <= 0xdbff && second >= 0xdc00 && second <= 0xdfff;
}

export function textSegments(text: string, formats: readonly FormatRun[] = []) {
  const boundaries = new Set<number>([0, text.length]);
  for (const { start, end } of formats) {
    boundaries.add(Math.min(text.length, Math.max(0, start)));
    boundaries.add(Math.min(text.length, Math.max(0, end)));
  }
  const offsets = [...boundaries].sort((a, b) => a - b);
  let run = 0;
  return offsets.slice(0, -1).map((start, index) => {
    while (run < formats.length && formats[run].end <= start) run++;
    const style = formats[run]?.start <= start ? formats[run] : undefined;
    return { start, text: text.slice(start, offsets[index + 1]), style };
  });
}

export type TextRange = { start: number; end: number };

function paragraphStart(text: string, offset: number) {
  return offset <= 0 ? 0 : text.lastIndexOf('\n', offset - 1) + 1;
}

function paragraphEnd(text: string, offset: number) {
  const index = text.indexOf('\n', offset);
  return index === -1 ? text.length : index;
}

/** Moves only the start ('up') or only the end ('down') of a selection by one paragraph boundary.
 * A paragraph is the text between hard line breaks. */
export function extendSelectionByParagraph(text: string, range: TextRange, direction: 'up' | 'down'): TextRange {
  if (direction === 'up') {
    const own = paragraphStart(text, range.start);
    return { start: own < range.start ? own : paragraphStart(text, range.start - 1), end: range.end };
  }
  const own = paragraphEnd(text, range.end);
  return { start: range.start, end: own > range.end ? own : range.end < text.length ? paragraphEnd(text, range.end + 1) : range.end };
}
