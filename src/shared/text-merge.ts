import { appendRun, marks, type FormatRun } from './inline-format';
import type { FormattedText } from './markdown-paste';

export interface TextChange { start: number; end: number; insert: string }
interface IndexHunk { start: number; end: number; from: number; to: number }
interface Piece { ours: number; merged: number }

export interface MergedText extends FormattedText {
  mapOurs(offset: number): number;
}

const tokenPattern = /\r\n|\n|[^\S\n]+|[\p{L}\p{N}\p{M}_'’]+|[\s\S]/gu;
const linePattern = /[^\n]*\n|[^\n]+/g;
const CELL_LIMIT = 4_000_000;

function isHighSurrogate(code: number) { return code >= 0xd800 && code <= 0xdbff; }
function isLowSurrogate(code: number) { return code >= 0xdc00 && code <= 0xdfff; }

function commonPrefix(left: string, right: string): number {
  const limit = Math.min(left.length, right.length);
  let length = 0;
  while (length < limit && left.charCodeAt(length) === right.charCodeAt(length)) length++;
  if (length > 0 && isHighSurrogate(left.charCodeAt(length - 1))) length--;
  return length;
}

function commonSuffix(left: string, right: string): number {
  const limit = Math.min(left.length, right.length);
  let length = 0;
  while (length < limit && left.charCodeAt(left.length - 1 - length) === right.charCodeAt(right.length - 1 - length)) length++;
  if (length > 0 && isLowSurrogate(left.charCodeAt(left.length - length))) length--;
  return length;
}

function sequenceHunks(base: readonly string[], side: readonly string[]): IndexHunk[] | null {
  let prefix = 0;
  while (prefix < base.length && prefix < side.length && base[prefix] === side[prefix]) prefix++;
  let suffix = 0;
  while (suffix < base.length - prefix && suffix < side.length - prefix &&
    base[base.length - 1 - suffix] === side[side.length - 1 - suffix]) suffix++;
  const rows = base.length - prefix - suffix;
  const columns = side.length - prefix - suffix;
  if (!rows && !columns) return [];
  if (!rows || !columns) return [{ start: prefix, end: prefix + rows, from: prefix, to: prefix + columns }];
  if (rows * columns > CELL_LIMIT) return null;
  const ids = new Map<string, number>();
  const intern = (value: string) => {
    let id = ids.get(value);
    if (id === undefined) { id = ids.size; ids.set(value, id); }
    return id;
  };
  const left = Int32Array.from({ length: rows }, (_, index) => intern(base[prefix + index]));
  const right = Int32Array.from({ length: columns }, (_, index) => intern(side[prefix + index]));
  const width = columns + 1;
  const table = new Uint32Array((rows + 1) * width);
  for (let row = rows - 1; row >= 0; row--) {
    for (let column = columns - 1; column >= 0; column--) {
      table[row * width + column] = left[row] === right[column]
        ? table[(row + 1) * width + column + 1] + 1
        : Math.max(table[(row + 1) * width + column], table[row * width + column + 1]);
    }
  }
  const hunks: IndexHunk[] = [];
  let open: IndexHunk | undefined;
  let row = 0;
  let column = 0;
  const extend = () => (open ??= { start: prefix + row, end: prefix + row, from: prefix + column, to: prefix + column });
  while (row < rows || column < columns) {
    if (row < rows && column < columns && left[row] === right[column]) {
      if (open) { hunks.push(open); open = undefined; }
      row++;
      column++;
    } else if (column >= columns || (row < rows && table[(row + 1) * width + column] >= table[row * width + column + 1])) {
      extend().end = prefix + ++row;
    } else {
      extend().to = prefix + ++column;
    }
  }
  if (open) hunks.push(open);
  return hunks;
}

function offsets(parts: readonly string[]): number[] {
  const result = [0];
  for (const part of parts) result.push(result[result.length - 1] + part.length);
  return result;
}

export function textChanges(base: string, side: string, lines = true): TextChange[] {
  if (base === side) return [];
  const prefix = commonPrefix(base, side);
  const suffix = commonSuffix(base.slice(prefix), side.slice(prefix));
  const baseMiddle = base.slice(prefix, base.length - suffix);
  const sideMiddle = side.slice(prefix, side.length - suffix);
  const whole = [{ start: prefix, end: prefix + baseMiddle.length, insert: sideMiddle }];
  if (!baseMiddle || !sideMiddle) return whole;
  const baseTokens = baseMiddle.match(tokenPattern) ?? [];
  const sideTokens = sideMiddle.match(tokenPattern) ?? [];
  const tokens = sequenceHunks(baseTokens, sideTokens);
  if (tokens) {
    const baseOffsets = offsets(baseTokens);
    const sideOffsets = offsets(sideTokens);
    return tokens.map(({ start, end, from, to }) => ({
      start: prefix + baseOffsets[start], end: prefix + baseOffsets[end],
      insert: sideMiddle.slice(sideOffsets[from], sideOffsets[to]),
    }));
  }
  if (!lines) return whole;
  const baseLines = baseMiddle.match(linePattern) ?? [];
  const sideLines = sideMiddle.match(linePattern) ?? [];
  const changed = sequenceHunks(baseLines, sideLines);
  if (!changed) return whole;
  const baseOffsets = offsets(baseLines);
  const sideOffsets = offsets(sideLines);
  return changed.flatMap(({ start, end, from, to }) => {
    const origin = prefix + baseOffsets[start];
    return textChanges(baseMiddle.slice(baseOffsets[start], baseOffsets[end]),
      sideMiddle.slice(sideOffsets[from], sideOffsets[to]), false)
      .map(hunk => ({ start: origin + hunk.start, end: origin + hunk.end, insert: hunk.insert }));
  });
}

function maskOf(run: FormatRun): number {
  let mask = 0;
  marks.forEach((mark, index) => { if (run[mark]) mask |= 1 << index; });
  return mask;
}

function masks(value: FormattedText): Uint8Array {
  const result = new Uint8Array(value.text.length);
  for (const run of value.formats ?? []) {
    result.fill(maskOf(run), Math.max(0, run.start), Math.min(value.text.length, run.end));
  }
  return result;
}

function formatsOf(values: readonly number[]): FormatRun[] | undefined {
  const result: FormatRun[] = [];
  let start = 0;
  for (let index = 1; index <= values.length; index++) {
    if (index < values.length && values[index] === values[start]) continue;
    const flags: Partial<Record<typeof marks[number], true>> = {};
    marks.forEach((mark, bit) => { if (values[start] & (1 << bit)) flags[mark] = true; });
    appendRun(result, start, index, flags);
    start = index;
  }
  return result.length ? result : undefined;
}

interface Region { start: number; end: number }

function within(change: TextChange, start: number, end: number) {
  return change.start < end && (change.end > start || change.start === start);
}

function conflictRegions(text: string, ours: readonly TextChange[], theirs: readonly TextChange[]): Region[] {
  const regions: Region[] = [];
  let mine = 0;
  let other = 0;
  while (mine < ours.length && other < theirs.length) {
    const left = ours[mine];
    const right = theirs[other];
    const begin = Math.min(left.start, right.start);
    const finish = Math.max(left.end, right.end);
    const word = /^[\p{L}\p{N}\p{M}_'’]+$/u;
    const touchesWord = (change: TextChange) => change.start < change.end ||
      (word.test(change.insert) && (word.test(text[change.start - 1] ?? '') || word.test(text[change.start] ?? '')));
    const sameWord = (begin === finish || word.test(text.slice(begin, finish))) &&
      touchesWord(left) && touchesWord(right) &&
      !(left.start === left.end && right.start === right.end &&
        (left.insert.startsWith(right.insert) || right.insert.startsWith(left.insert)));
    if (!sameWord && !(left.start < right.end && right.start < left.end)) {
      if (left.end < right.end || (left.end === right.end && left.start <= right.start)) mine++;
      else other++;
      continue;
    }
    let start = begin;
    let end = finish;
    if (start === end && start > 0 && text[start - 1] !== '\n') start--;
    if (start === end && end < text.length) end++;
    for (let grown = true; grown;) {
      grown = false;
      start = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
      const newline = text.indexOf('\n', Math.max(end - 1, start));
      end = newline === -1 ? text.length : newline + 1;
      for (const change of [...ours, ...theirs]) {
        if (!within(change, start, end) || (change.start >= start && change.end <= end)) continue;
        start = Math.min(start, change.start);
        end = Math.max(end, change.end);
        grown = true;
      }
    }
    regions.push({ start, end });
    while (mine < ours.length && (ours[mine].start < end || end === text.length)) mine++;
    while (other < theirs.length && (theirs[other].start < end || end === text.length)) other++;
  }
  return regions;
}

export function mergeText(base: FormattedText, ours: FormattedText, theirs: FormattedText): MergedText {
  const oursChanges = textChanges(base.text, ours.text);
  const theirsChanges = textChanges(base.text, theirs.text);
  const regions = conflictRegions(base.text, oursChanges, theirsChanges);
  const baseMasks = masks(base);
  const oursMasks = masks(ours);
  const theirsMasks = masks(theirs);
  const text: string[] = [];
  const merged: number[] = [];
  const pieces: Piece[] = [];
  let oursIndex = 0;
  let theirsIndex = 0;
  let oursNext = 0;
  let theirsNext = 0;
  let oursEnd = 0;
  let theirsEnd = 0;
  let region = 0;

  function shared(value: string, from: number) {
    if (!value) return;
    text.push(value);
    for (let index = 0; index < value.length; index++) merged.push(oursMasks[from + index]);
    pieces.push({ ours: value.length, merged: value.length });
  }
  function incoming(value: string, from: number) {
    if (!value) return;
    text.push(value);
    for (let index = 0; index < value.length; index++) merged.push(from < 0 ? 0 : theirsMasks[from + index]);
    pieces.push({ ours: 0, merged: value.length });
  }
  function versionLength(changes: readonly TextChange[], from: number, { start, end }: Region) {
    let length = end - start;
    let next = from;
    for (; next < changes.length && (changes[next].start < end || end === base.text.length); next++) {
      length += changes[next].insert.length - (changes[next].end - changes[next].start);
    }
    return { length, next };
  }

  for (let position = 0; position <= base.text.length;) {
    const conflict = regions[region]?.start === position ? regions[region++] : undefined;
    if (conflict && conflict.end > conflict.start) {
      const mine = versionLength(oursChanges, oursNext, conflict);
      const other = versionLength(theirsChanges, theirsNext, conflict);
      const oursVersion = ours.text.slice(oursIndex, oursIndex + mine.length);
      const theirsVersion = theirs.text.slice(theirsIndex, theirsIndex + other.length);
      shared(oursVersion, oursIndex);
      if (theirsVersion !== oursVersion && !('\n' + oursVersion + '\n').includes('\n' + theirsVersion + '\n')) {
        if (oursVersion && theirsVersion && !oursVersion.endsWith('\n')) incoming('\n', -1);
        incoming(theirsVersion, theirsIndex);
      }
      oursIndex += mine.length;
      theirsIndex += other.length;
      oursNext = mine.next;
      theirsNext = other.next;
      position = conflict.end;
      if (position === base.text.length && !(oursChanges[oursNext] || theirsChanges[theirsNext])) break;
      continue;
    }
    const oursChange = oursChanges[oursNext]?.start === position ? oursChanges[oursNext++] : undefined;
    const theirsChange = theirsChanges[theirsNext]?.start === position ? theirsChanges[theirsNext++] : undefined;
    if (oursChange) oursEnd = oursChange.end;
    if (theirsChange) theirsEnd = theirsChange.end;
    const mine = oursChange?.insert ?? '';
    const other = theirsChange?.insert ?? '';
    shared(mine, oursIndex);
    if (other.startsWith(mine)) incoming(other.slice(mine.length), theirsIndex + mine.length);
    else if (!mine.startsWith(other)) incoming(other, theirsIndex);
    oursIndex += mine.length;
    theirsIndex += other.length;
    if (position === base.text.length) break;
    const oursKeeps = position >= oursEnd;
    const theirsKeeps = position >= theirsEnd;
    if (oursKeeps && theirsKeeps) {
      const before = baseMasks[position];
      const mineChange = oursMasks[oursIndex] ^ before;
      const otherChange = theirsMasks[theirsIndex] ^ before;
      text.push(base.text[position]);
      merged.push(before ^ mineChange ^ (otherChange & ~mineChange));
      pieces.push({ ours: 1, merged: 1 });
    } else if (oursKeeps) {
      pieces.push({ ours: 1, merged: 0 });
    }
    if (oursKeeps) oursIndex++;
    if (theirsKeeps) theirsIndex++;
    position++;
  }

  return {
    text: text.join(''),
    formats: formatsOf(merged),
    mapOurs(offset) {
      let oursPosition = 0;
      let mergedPosition = 0;
      for (const piece of pieces) {
        if (offset <= oursPosition) return mergedPosition;
        if (offset < oursPosition + piece.ours) return mergedPosition + (piece.merged ? offset - oursPosition : 0);
        oursPosition += piece.ours;
        mergedPosition += piece.merged;
      }
      return mergedPosition;
    },
  };
}
