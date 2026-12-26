import boardSchema from '../../schema/whiteboard-v1.schema.json';
import { appendRun, splitsSurrogate, type FormatRun, type Marks } from './inline-format';

export type FormattedText = { text: string; formats?: FormatRun[] };
type Emphasis = '*' | '_';
type EmphasisCounts = { bold: number; italic: number };
type Delimiter = {
  marker: Emphasis;
  length: number;
  canClose: boolean;
  open: EmphasisCounts;
  close: EmphasisCounts;
};

const maxTextLength = boardSchema.$defs.box.properties.text.maxLength;
const whitespace = /\s/u;
const punctuation = /[\p{P}\p{S}]/u;

function neighborBefore(text: string, index: number): string {
  return text.slice(index - (splitsSurrogate(text, index - 1) ? 2 : 1), index);
}

function backtickClosers(text: string) {
  const nextByLength = new Map<number, number>();
  const closers = new Map<number, number>();
  for (const run of [...text.matchAll(/`+/g)].reverse()) {
    const next = nextByLength.get(run[0].length);
    if (next !== undefined) closers.set(run.index, next);
    nextByLength.set(run[0].length, run.index);
  }
  return closers;
}

export function convertMarkdown(source: string): FormattedText {
  if (!/[\\*_]/.test(source)) return { text: source };
  const tokens: (string | Delimiter)[] = [];
  const active: Delimiter[] = [];
  const openers: Record<Emphasis, Delimiter[]> = { '*': [], _: [] };
  const closers = backtickClosers(source);
  const pattern = /\\[\\*_`]|`+|\*+|_+|(?:\r\n|\r(?!\n)|(?<!\r)\n)[\t ]*(?:\r\n|\r(?!\n)|\n)/g;
  let offset = 0;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    const [value] = match;
    tokens.push(source.slice(offset, match.index));
    offset = pattern.lastIndex;
    if (value.startsWith('\\')) {
      tokens.push(value.slice(1));
      continue;
    }
    if (value.startsWith('`')) {
      const closer = closers.get(match.index);
      if (closer !== undefined) offset = pattern.lastIndex = closer + value.length;
      tokens.push(source.slice(match.index, offset));
      continue;
    }
    if (value.startsWith('\r') || value.startsWith('\n')) {
      active.length = openers['*'].length = openers._.length = 0;
      tokens.push(value);
      continue;
    }

    const marker = value[0] as Emphasis;
    const before = neighborBefore(source, match.index);
    const nextPoint = source.codePointAt(offset);
    const after = nextPoint === undefined ? '' : String.fromCodePoint(nextPoint);
    const beforeSpace = !before || whitespace.test(before);
    const afterSpace = !after || whitespace.test(after);
    const beforePunctuation = punctuation.test(before);
    const afterPunctuation = punctuation.test(after);
    const left = !afterSpace && (!afterPunctuation || beforeSpace || beforePunctuation);
    const right = !beforeSpace && (!beforePunctuation || afterSpace || afterPunctuation);
    const canOpen = left && (marker === '*' || !right || beforePunctuation);
    const canClose = right && (marker === '*' || !left || afterPunctuation);
    const delimiter: Delimiter = {
      marker, length: value.length, canClose, open: { bold: 0, italic: 0 }, close: { bold: 0, italic: 0 },
    };

    while (canClose && delimiter.length) {
      const opener = openers[marker].at(-1);
      if (!opener) break;
      if ((opener.canClose || canOpen) && (opener.length + delimiter.length) % 3 === 0 &&
        (opener.length % 3 !== 0 || delimiter.length % 3 !== 0)) break;
      while (active.at(-1) !== opener) {
        openers[active.pop()!.marker].pop();
      }
      const count = Math.min(delimiter.length, opener.length);
      opener.open.bold += Math.floor(count / 2);
      delimiter.close.bold += Math.floor(count / 2);
      opener.open.italic += count % 2;
      delimiter.close.italic += count % 2;
      opener.length -= count;
      delimiter.length -= count;
      if (!opener.length) {
        active.pop();
        openers[marker].pop();
      }
    }
    if (canOpen && delimiter.length) {
      active.push(delimiter);
      openers[marker].push(delimiter);
    }
    tokens.push(delimiter);
  }
  tokens.push(source.slice(offset));

  let text = '';
  let bold = 0;
  let italic = 0;
  const formats: FormatRun[] = [];
  function append(value: string) {
    const start = text.length;
    text += value;
    appendRun(formats, start, text.length, { bold: bold > 0 ? true : undefined, italic: italic > 0 ? true : undefined });
  }
  for (const token of tokens) {
    if (typeof token === 'string') append(token);
    else {
      bold -= token.close.bold;
      italic -= token.close.italic;
      append(token.marker.repeat(token.length));
      bold += token.open.bold;
      italic += token.open.italic;
    }
  }
  return formats.length ? { text, formats } : { text };
}

export function insertMarkdown(
  current: FormattedText, range: { start: number; end: number }, source: string, inserted = convertMarkdown(source),
  mode: 'inherit' | 'preserve' = 'inherit',
): (FormattedText & { range: { start: number; end: number } }) | null {
  const { start, end } = range;
  if (!source || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start ||
    end > current.text.length || splitsSurrogate(current.text, start) || splitsSurrogate(current.text, end)) return null;
  const caret = start + inserted.text.length;
  const text = current.text.slice(0, start) + inserted.text + current.text.slice(end);
  if (splitsSurrogate(text, start) || splitsSurrogate(text, caret)) return null;
  if (text.length > maxTextLength) {
    let length = 0;
    for (const _ of text) if (++length > maxTextLength) return null;
  }

  const formats: FormatRun[] = [];
  const inheritedAt = start === end && start > 0 ? start - 1 : start;
  let inherited: Marks = {};
  for (const run of current.formats ?? []) {
    appendRun(formats, run.start, Math.min(run.end, start), run);
    if (mode === 'inherit' && run.start <= inheritedAt && inheritedAt < run.end) inherited = run;
  }
  let consumed = 0;
  for (const run of inserted.formats ?? []) {
    appendRun(formats, start + consumed, start + run.start, inherited);
    appendRun(formats, start + run.start, start + run.end, { ...inherited, ...run });
    consumed = run.end;
  }
  appendRun(formats, start + consumed, caret, inherited);
  const delta = caret - end;
  for (const run of current.formats ?? []) {
    appendRun(formats, Math.max(end, run.start) + delta, run.end + delta, run);
  }
  return { text, formats: formats.length ? formats : undefined, range: { start: caret, end: caret } };
}
