import boardSchema from '../../schema/whiteboard-v1.schema.json';
import { appendRun, splitsSurrogate, type FormatRun, type TextRange } from './inline-format';

type Contents = { text: string; formats?: readonly FormatRun[] };
type Output = { text: string; formats?: FormatRun[] };
type Patch = TextRange & { text: string; inherit?: true };
type Affinity = 'before' | 'after';

export type ListItem = {
  kind: 'bullet' | 'number' | 'todo';
  depth: number;
  start: number;
  end: number;
  markerStart: number;
  contentStart: number;
  number?: string;
  checked?: boolean;
};

export type ListAction = 'space' | 'enter' | 'soft-enter' | 'indent' | 'outdent' | 'backspace'
  | { type: 'toggle'; offset: number };

export type ListEdit = Output & {
  /** One source range and a fragment with relative format offsets. */
  replacements: [TextRange & Output];
  range: TextRange;
  backward: boolean;
};

type Line = TextRange & {
  text: string;
  fenced: boolean;
  tabbed?: boolean;
  item?: ListItem;
  owner: number;
  parent: number;
  previous: number;
  first: number;
};

const indent = '  ';
const completeIndent = /^(?:  |\t)*$/;
const leadingIndent = /^[ \t]*/;
export const indentSizes = [2, 4, 6, 8] as const;
export type IndentSize = typeof indentSizes[number];
const defaultIndentSize: IndentSize = 4;

export function readIndentSize(value: string | null): IndentSize {
  return indentSizes.find(size => String(size) === value) ?? defaultIndentSize;
}

const canonical = /^((?:  |\t)*)(•|☐|☑|[1-9]\d*\.) /;
const markdown = /^((?:  |\t)*)(?:[-*+] (\[[ xX]?\]) |(\[[ xX]?\]|[-*+]) )/;
const typed = /^((?:  |\t)*)(?:(?:[-*+•] )?(\[[ xX]?\])|([-*+]|1\.))$/;
const fenceMarker = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
const maxLength = boardSchema.$defs.box.properties.text.maxLength;

function indentDepth(prefix: string) {
  return (prefix.match(/  |\t/g) ?? []).length;
}

function readLines(text: string, markdownFragment = false): Line[] {
  const lines: Line[] = [];
  const ancestors: number[] = [];
  let fence: string | undefined;
  let start = 0;
  let owner = -1;

  function add(end: number) {
    const value = text.slice(start, end);
    const line: Line = { start, end, text: value, fenced: false, owner: -1, parent: -1, previous: -1, first: -1 };
    const delimiter = fenceMarker.exec(value);
    const prefix = leadingIndent.exec(value)![0];
    const continuation = owner >= 0 && (!lines[owner].tabbed || prefix.includes('\t')) &&
      indentDepth(prefix) > lines[owner].item!.depth;
    if (fence || (delimiter && (markdownFragment || !continuation || completeIndent.test(delimiter[1])))) {
      line.fenced = true;
      if (!fence) fence = delimiter![2];
      else if (delimiter && delimiter[2][0] === fence[0] && delimiter[2].length >= fence.length && !delimiter[3].trim()) fence = undefined;
    } else {
      const match = canonical.exec(value);
      if (match) {
        const [, spaces, marker] = match;
        const depth = indentDepth(spaces);
        const kind = marker === '•' ? 'bullet' : marker.endsWith('.') ? 'number' : 'todo';
        const item: ListItem = { kind, depth, start, end, markerStart: start + spaces.length, contentStart: start + match[0].length };
        if (kind === 'number') item.number = marker.slice(0, -1);
        if (kind === 'todo') item.checked = marker === '☑';
        let previous = -1;
        while (ancestors.length && lines[ancestors.at(-1)!].item!.depth >= depth) previous = ancestors.pop()!;
        line.parent = ancestors.at(-1) ?? -1;
        if (kind === 'number' && previous >= 0 && lines[previous].item?.depth === depth && lines[previous].item?.kind === 'number') {
          line.previous = previous;
        }
        line.first = line.previous < 0 ? lines.length : lines[line.previous].first;
        line.tabbed = spaces.includes('\t');
        owner = lines.length;
        line.item = item;
        ancestors.push(owner);
      } else if (continuation) {
        line.owner = owner;
      }
    }
    if (!line.item && line.owner < 0) {
      ancestors.length = 0;
      owner = -1;
    }
    lines.push(line);
  }

  for (const newline of text.matchAll(/\r\n?|\n/g)) {
    add(newline.index);
    start = newline.index + newline[0].length;
  }
  add(text.length);
  return lines;
}

export function listItems(text: string): ListItem[] {
  return readLines(text).flatMap(line => line.item ? [line.item] : []);
}

export function isInsideListFence(before: string) {
  return readLines(before).at(-1)!.fenced;
}

export function listLines(source: Contents) {
  return readLines(source.text).map(line => {
    const marker = line.item ? line.item.contentStart - line.start : 0;
    const prefix = line.item || line.owner >= 0 ? marker + /^[ \t]*/.exec(line.text.slice(marker))![0].length : 0;
    return { ...fragment(source, line.start, line.end), prefix };
  });
}

function previousLineEnd(text: string, lineStart: number) {
  return lineStart - (text.slice(lineStart - 2, lineStart) === '\r\n' ? 2 : 1);
}

export function listMarkerSelection(text: string, anchor: number, focus: number, direction: 'left' | 'right', extend: boolean) {
  if (!extend && anchor !== focus) return;
  for (const { start, contentStart } of listItems(text)) {
    const target = direction === 'left'
      ? focus >= start && focus <= contentStart ? start ? previousLineEnd(text, start) : contentStart : undefined
      : focus < contentStart && (focus >= start || start > 0 && focus === previousLineEnd(text, start)) ? contentStart : undefined;
    if (target !== undefined) return { anchor: extend ? anchor : target, focus: target };
  }
}

export function normalizeListPrefixRange(text: string, range: TextRange, clampAll = false): TextRange | undefined {
  let { start, end } = range;
  const collapsed = start === end;
  if (!collapsed && !clampAll && start === 0 && end === text.length) return;
  for (const item of listItems(text)) {
    const inPrefix = (offset: number) => offset >= item.start && offset < item.contentStart;
    if (collapsed) {
      if (inPrefix(start)) start = end = item.contentStart;
      continue;
    }
    if (inPrefix(end)) {
      end = item.start > 0 && range.start < previousLineEnd(text, item.start) ? previousLineEnd(text, item.start) : item.contentStart;
    }
    if (inPrefix(start)) start = item.contentStart;
  }
  if (start !== range.start || end !== range.end) return { start, end };
}

function fragment(contents: Contents, start: number, end: number): Output {
  const formats: FormatRun[] = [];
  for (const run of contents.formats ?? []) {
    appendRun(formats, Math.max(start, run.start) - start, Math.min(end, run.end) - start, run);
  }
  return { text: contents.text.slice(start, end), formats: formats.length ? formats : undefined };
}

/** Keep surviving spans and derive coordinates in both text versions. */
function applyPatches(source: Contents, patches: readonly Patch[]) {
  const parts: string[] = [];
  const formats: FormatRun[] = [];
  const sourceFormats = source.formats ?? [];
  let consumed = 0;
  let length = 0;
  let index = 0;

  function keep(end: number) {
    parts.push(source.text.slice(consumed, end));
    while (index < sourceFormats.length && sourceFormats[index].start < end) {
      const run = sourceFormats[index];
      appendRun(formats, length + Math.max(run.start, consumed) - consumed, length + Math.min(run.end, end) - consumed, run);
      if (run.end > end) break;
      index++;
    }
    length += end - consumed;
    consumed = end;
  }

  const spans = patches.map(patch => {
    keep(patch.start);
    const start = length;
    const run = sourceFormats[index];
    if (patch.inherit && run && run.start <= patch.start && patch.start < run.end) {
      appendRun(formats, start, start + patch.text.length, run);
    }
    parts.push(patch.text);
    length += patch.text.length;
    consumed = patch.end;
    return { before: { start: patch.start, end: patch.end }, after: { start, end: length } };
  });
  keep(source.text.length);

  function map(offset: number, affinity: Affinity, from: 'before' | 'after' = 'before'): number {
    let low = 0;
    let high = spans.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const start = spans[middle][from].start;
      if (start < offset || (start === offset && affinity === 'after')) low = middle + 1;
      else high = middle;
    }
    const span = spans[low - 1];
    if (!span) return offset;
    const input = span[from];
    const output = span[from === 'before' ? 'after' : 'before'];
    if (offset === input.start && input.start < input.end) return output.start;
    if (offset >= input.end) return offset + output.end - input.end;
    return affinity === 'before' ? output.start : output.end;
  }

  return { contents: { text: parts.join(''), formats: formats.length ? formats : undefined }, map };
}

export function projectListIndents(source: Contents): { contents: Contents; map: ReturnType<typeof applyPatches>['map'] } {
  const lines = readLines(source.text);
  const patches: Patch[] = [];
  for (let first = 0; first < lines.length;) {
    if (!lines[first].item) { first++; continue; }
    let last = first + 1;
    while (last < lines.length && (lines[last].item || lines[last].owner >= 0)) last++;
    const group = lines.slice(first, last);
    const hasTabs = group.some(line => line.tabbed);
    const depths = [...new Set([0, ...group.flatMap(line => line.item ? [line.item.depth] : [])])].sort((a, b) => a - b);
    const legacyStep = defaultIndentSize / indent.length;
    const fourSpaceLevels = depths.every(depth => depth % legacyStep === 0);
    const displayDepth = new Map(depths.map((depth, index) => [depth, hasTabs ? depth : fourSpaceLevels ? depth / legacyStep : index]));
    for (const line of group) {
      const item = line.item ?? lines[line.owner].item!;
      const width = item.markerStart - item.start;
      const depth = displayDepth.get(item.depth)!;
      const before = line.item ? line.text.slice(0, width) : leadingIndent.exec(line.text)![0];
      let after = '\t'.repeat(depth);
      if (!line.item) {
        if (before.includes('\t')) {
          const tabs = /^\t*/.exec(before)![0].length;
          if (tabs && !before.slice(tabs).includes('\t')) after += '\t'.repeat(Math.max(1, tabs - item.depth)) + before.slice(tabs);
          else after += '\t'.repeat(Math.max(1, indentDepth(before) - item.depth)) + before.replace(/  |\t/g, '');
        } else {
          const extra = before.length - width;
          after += '\t' + before.slice(width + Math.min(defaultIndentSize, extra - extra % indent.length));
        }
        const body = line.text.slice(before.length);
        if (!completeIndent.test(before) && completeIndent.test(after) &&
            (canonical.test(body) || fenceMarker.test(body))) after += ' ';
      }
      if (before !== after) patches.push({ start: line.start, end: line.start + before.length, text: after, inherit: true });
    }
    first = last;
  }
  return patches.length ? applyPatches(source, patches) : { contents: source, map: (offset: number) => offset };
}

function todoMarker(value: string) {
  return /x/i.test(value) ? '☑' : '☐';
}

/** Normalize list markers in a standalone Markdown fragment. */
export function normalizeListMarkers(source: Contents): Output {
  const patches = readLines(source.text, true).flatMap(line => {
    const match = !line.fenced && markdown.exec(line.text);
    if (!match) return [];
    const [, spaces, task, raw] = match;
    const start = line.start + spaces.length;
    const marker = task ?? raw;
    return [{ start, end: line.start + match[0].length - 1, text: marker.startsWith('[') ? todoMarker(marker) : '•', inherit: true as const }];
  });
  return applyPatches(source, patches).contents;
}

function shiftLine(line: Line, delta: number, unit: string): Patch {
  const tokens = /^(?:  |\t)*/.exec(line.text)![0].match(/  |\t/g) ?? [];
  const removed = tokens.slice(0, Math.max(0, -delta)).join('').length;
  return { start: line.start, end: line.start + removed, text: unit.repeat(Math.max(0, delta)) };
}

function subtreeEnd(lines: readonly Line[], index: number) {
  const depth = lines[index].item!.depth;
  let end = index + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (line.item ? line.item.depth <= depth : line.owner < index) break;
    end++;
  }
  return end;
}

function previousSibling(lines: readonly Line[], index: number) {
  const depth = lines[index].item!.depth;
  for (let i = index - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.item && line.item.depth <= depth) return line.item.depth === depth ? i : -1;
    if (!line.item && line.owner < 0) break;
  }
  return -1;
}

function outdentLevels(lines: readonly Line[], index: number, step: number) {
  const line = lines[index];
  const depth = line.item!.depth;
  const parent = lines[line.parent]?.item;
  return parent ? depth - parent.depth : Math.min(step, depth);
}

function indentLevels(lines: readonly Line[], previous: number, index: number, step: number) {
  for (let i = index - 1; i > previous; i--) {
    if (lines[i].parent === previous) return lines[i].item!.depth - lines[previous].item!.depth;
  }
  return step;
}

function continuationIndentWidth(line: Line) {
  const width = leadingIndent.exec(line.text)![0].length;
  return canonical.test(line.text.slice(width)) ? width - 1 : width;
}

function renumber(original: readonly Line[], intermediate: readonly Line[], map: ReturnType<typeof applyPatches>['map'], keepStarts = false) {
  const sourceByOffset = new Map(original.map((line, index) => [map(line.start, 'before'), index]));
  const identities = intermediate.map(line => sourceByOffset.get(line.start) ?? -1);
  const afterByIdentity = new Map(identities.flatMap((identity, index) => identity < 0 ? [] : [[identity, index] as const]));
  const numbers: (string | undefined)[] = [];
  const affected: boolean[] = [];
  const patches: Patch[] = [];
  for (const [index, line] of intermediate.entries()) {
    const item = line.item;
    if (!item?.number) continue;
    const old = original[identities[index]];
    const sameParent = old?.item?.kind === 'number' && old.parent === (identities[line.parent] ?? -1) &&
      (line.parent < 0 || identities[line.parent] >= 0);
    const samePrevious = line.previous < 0 ? old?.previous === -1 : identities[line.previous] >= 0 && old?.previous === identities[line.previous];
    affected[index] = !sameParent || !samePrevious || affected[line.previous] === true;

    let number = item.number;
    if (affected[index] && line.previous >= 0) {
      number = (BigInt(numbers[line.previous]!) + 1n).toString();
    } else if (!sameParent) {
      number = keepStarts ? original[old?.first ?? -1]?.item?.number ?? item.number : '1';
    } else if (!samePrevious) {
      const previousFirst = intermediate[afterByIdentity.get(old.first) ?? -1];
      if (previousFirst?.item?.kind !== 'number' || previousFirst.parent !== line.parent) {
        number = original[old.first].item!.number!;
      }
    }
    numbers[index] = number;
    if (number !== item.number) {
      patches.push({ start: item.markerStart, end: item.markerStart + item.number.length, text: number, inherit: true });
    }
  }
  return patches;
}

function replacement(patches: readonly Patch[], numbers: readonly Patch[], interim: ReturnType<typeof applyPatches>,
  final: ReturnType<typeof applyPatches>): TextRange & Output {
  const start = Math.min(patches[0].start, numbers.length ? interim.map(numbers[0].start, 'before', 'after') : Infinity);
  const end = Math.max(patches.at(-1)!.end, numbers.length ? interim.map(numbers.at(-1)!.end, 'after', 'after') : -Infinity);
  return { start, end, ...fragment(final.contents, final.map(interim.map(start, 'before'), 'before'), final.map(interim.map(end, 'after'), 'after')) };
}

function validOffset(text: string, offset: number) {
  return Number.isInteger(offset) && offset >= 0 && offset <= text.length && !splitsSurrogate(text, offset) &&
    !(text[offset - 1] === '\r' && text[offset] === '\n');
}

export function editList(source: Contents & { range: TextRange; backward?: boolean; composing?: boolean }, action: ListAction,
  indentation: 'legacy' | 'tabs' = 'legacy'): ListEdit | null {
  const { text, range } = source;
  const { start, end } = range;
  if (source.composing || end < start || !validOffset(text, start) || !validOffset(text, end)) return null;

  const lines = readLines(text);
  const index = lines.findIndex(line => start <= line.end);
  const line = lines[index];
  const owner = line.item ? index : line.owner;
  const item = lines[owner]?.item;
  const collapsed = start === end;
  const unit = indentation === 'tabs' ? '\t' : indent;
  const indentStep = indentation === 'tabs' ? 1 : defaultIndentSize / indent.length;
  const contentStart = line.item?.contentStart ?? line.start + leadingIndent.exec(line.text)![0].length;
  let patches: Patch[] = [];
  let caret: { offset: number; inserted: number } | undefined;
  let numberSiblings = false;

  if (typeof action === 'object') {
    const target = lines.find(row => row.item?.kind === 'todo' && row.item.markerStart === action.offset)?.item;
    if (!target) return null;
    patches = [{ start: target.markerStart, end: target.markerStart + 1, text: target.checked ? '☐' : '☑', inherit: true }];
  } else if (action === 'space') {
    const match = !line.fenced && collapsed && typed.exec(text.slice(line.start, start));
    if (!match) return null;
    const [, spaces, task, raw] = match;
    const replacement = task ? `${todoMarker(task)} ` : raw === '1.' ? ' ' : '• ';
    const offset = raw === '1.' ? start : line.start + spaces.length;
    patches = [{ start: offset, end: start, text: replacement, inherit: true }];
    if (indentation === 'tabs' && spaces.includes(' ')) {
      const typedText = text.slice(0, offset) + replacement + text.slice(start);
      const display = projectListIndents({ text: typedText });
      const position = display.map(line.start, 'before');
      const prefix = leadingIndent.exec(display.contents.text.slice(position))![0];
      if (prefix !== spaces) patches.unshift({ start: line.start, end: line.start + spaces.length, text: prefix, inherit: true });
    }
    caret = { offset, inserted: replacement.length };
    numberSiblings = true;
  } else if (action === 'indent' || action === 'outdent') {
    const last = collapsed ? index : lines.findIndex(row => end <= row.end);
    const stop = !collapsed && lines[last].start === end ? last : last + 1;
    const delta = action === 'indent' ? 1 : -1;
    let previousRoot = -1;
    let levels = 0;
    for (let i = index; i < stop;) {
      const root = lines[i].item ? i : lines[i].owner;
      if (root < 0 || (delta < 0 && lines[root].item!.depth === 0)) return null;
      if (delta > 0) {
        const sibling = previousSibling(lines, root);
        if (sibling < 0) return null;
        if (sibling !== previousRoot) levels = indentLevels(lines, sibling, root, indentStep);
      } else {
        levels = -outdentLevels(lines, root, indentStep);
      }
      const next = subtreeEnd(lines, root);
      patches.push(...lines.slice(root, next).map(row => shiftLine(row, levels, unit)));
      previousRoot = root;
      i = next;
    }
    numberSiblings = true;
  } else if (item && (action === 'backspace' || action === 'enter' || action === 'soft-enter')) {
    if (start < contentStart || end > line.end) return null;
    if (action === 'backspace' && (!collapsed || start !== contentStart)) return null;

    const afterSubtree = subtreeEnd(lines, owner);
    const ownedRows = lines.slice(owner + 1, afterSubtree);
    const continuations = ownedRows.filter(row => row.owner === owner);
    const empty = !text.slice(item.contentStart, item.end).trim() &&
      continuations.every(row => !row.text.trim());

    if (action === 'backspace' && !line.item) {
      patches = [{ start: line.start, end: line.start + continuationIndentWidth(line), text: '' }];
    } else if (action === 'backspace' || (action === 'enter' && empty && collapsed)) {
      if (item.depth > 0) {
        const levels = outdentLevels(lines, owner, indentStep);
        patches = lines.slice(owner, afterSubtree).map(row => shiftLine(row, -levels, unit));
      } else {
        patches = [{ start: item.start, end: empty ? item.end : item.contentStart, text: '' }];
        for (let i = owner + 1; i < afterSubtree;) {
          const row = lines[i];
          if (row.owner === owner) {
            const width = Math.min(unit.length * indentStep, continuationIndentWidth(row));
            patches.push({ start: row.start, end: empty ? row.end : row.start + width, text: '' });
            i++;
          } else {
            const next = subtreeEnd(lines, i);
            const levels = row.item!.depth;
            patches.push(...lines.slice(i, next).map(child => shiftLine(child, -levels, unit)));
            i = next;
          }
        }
      }
      numberSiblings = true;
    } else {
      const soft = action === 'soft-enter';
      const spaces = text.slice(item.start, item.markerStart) + (soft ? unit.repeat(indentStep) : '');
      const nextLine = spaces + text.slice(end, line.end);
      const delimiter = soft ? fenceMarker.exec(nextLine) : null;
      const ambiguous = soft && (canonical.test(nextLine) || (delimiter && completeIndent.test(delimiter[1])));
      const marker = soft ? (ambiguous ? ' ' : '') :
        item.kind === 'number' ? '1. ' : item.kind === 'todo' ? '☐ ' : '• ';
      const replacement = `\n${spaces}${marker}`;
      const offset = !soft && end === line.end ? lines[afterSubtree - 1].end : start;
      patches = [{ start: offset, end: offset === start ? end : offset, text: replacement }];
      caret = { offset, inserted: replacement.length };
      numberSiblings = !soft;
      if (offset !== start && !collapsed) patches.unshift({ start, end, text: '' });
    }
  } else return null;

  patches = patches.filter(patch => patch.start < patch.end || patch.text.length);
  if (!patches.length) return null;
  const interim = applyPatches(source, patches);
  const numbers = numberSiblings ? renumber(lines, readLines(interim.contents.text), interim.map) : [];
  const final = applyPatches(interim.contents, numbers);
  if (final.contents.text === text || (final.contents.text.length > maxLength && [...final.contents.text].length > maxLength)) return null;

  const newCaret = caret ? interim.map(caret.offset, 'before') + caret.inserted : undefined;
  const nextRange = newCaret !== undefined
    ? { start: final.map(newCaret, 'after'), end: final.map(newCaret, 'after') }
    : { start: final.map(interim.map(start, collapsed && action !== 'backspace' ? 'after' : 'before'), 'before'),
        end: final.map(interim.map(end, collapsed && action !== 'backspace' ? 'after' : 'before'), 'before') };
  return { ...final.contents, range: nextRange, backward: !!source.backward && nextRange.start !== nextRange.end,
    replacements: [replacement(patches, numbers, interim, final)] };
}

export function editDeletion(source: Contents & { range: TextRange }): ListEdit | null {
  const { text, range: { start } } = source;
  let { end } = source.range;
  if (end <= start || !validOffset(text, start) || !validOffset(text, end) || !/[\r\n]/.test(text.slice(start, end))) return null;
  const lines = readLines(text);
  const index = lines.findIndex(row => start <= row.end);
  const line = lines[index];
  const next = lines[index + 1]?.item;
  const joinsNumberedItem = (line.item || line.owner >= 0) && start === line.end && next?.number && end === next.start;
  if (joinsNumberedItem) end = next.contentStart;
  const patches: [Patch] = [{ start, end, text: '' }];
  const interim = applyPatches(source, patches);
  const numbers = renumber(lines, readLines(interim.contents.text), interim.map, true);
  if (!joinsNumberedItem && !numbers.length) return null;
  const final = applyPatches(interim.contents, numbers);
  if (final.contents.text.length > maxLength && [...final.contents.text].length > maxLength) return null;
  const caret = final.map(start, 'before');
  const range = { start: caret, end: caret };
  return { ...final.contents, range: normalizeListPrefixRange(final.contents.text, range) ?? range, backward: false,
    replacements: [replacement(patches, numbers, interim, final)] };
}
