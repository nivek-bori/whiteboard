import { appendRun, type FormatRun, type TextRange } from './inline-format';

export type EmDashReplacement = Readonly<TextRange & { text: '—' }>;

export interface EmDashSubstitution {
  text: string;
  formats?: FormatRun[];
  /** Half-open source intervals in ascending order. Apply from last to first for native editing. */
  replacements: readonly EmDashReplacement[];
  /** Maps a UTF-16 source offset. A position between a pair's hyphens lands after the em dash. */
  mapOffset(offset: number): number;
  mapRange(range: TextRange): TextRange;
}

/** Convert left-to-right nonoverlapping pairs touching the newly inserted UTF-16 range.
 * Omit the range when the entire input is new, such as a decoded paste fragment.
 * Formats are sorted, nonoverlapping source runs. The em dash takes the first hyphen's marks. */
export function substituteEmDashes(
  { text, formats }: { text: string; formats?: readonly FormatRun[] },
  { start, end }: TextRange = { start: 0, end: text.length },
): EmDashSubstitution {
  const replacements: EmDashReplacement[] = [];
  if (start < end) {
    // Preserve left-to-right pairing when the edit starts inside a run of hyphens.
    let runStart = start;
    while (runStart > 0 && text[runStart - 1] === '-') runStart--;
    const scanStart = start - (start - runStart) % 2;
    for (const match of text.slice(scanStart, end + 1).matchAll(/--/g)) {
      const pairStart = scanStart + match.index;
      replacements.push({ start: pairStart, end: pairStart + 2, text: '—' });
    }
  }

  function mapOffset(offset: number): number {
    // Each pair ending at or before this offset removes one UTF-16 code unit.
    let low = 0;
    let high = replacements.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (replacements[middle].end <= offset) low = middle + 1;
      else high = middle;
    }
    return offset - low;
  }

  function mapRange({ start, end }: TextRange): TextRange {
    return { start: mapOffset(start), end: mapOffset(end) };
  }

  if (!replacements.length) return { text, formats: formats?.slice(), replacements, mapOffset, mapRange };

  const parts: string[] = [];
  let cursor = 0;
  for (const replacement of replacements) {
    parts.push(text.slice(cursor, replacement.start), replacement.text);
    cursor = replacement.end;
  }
  parts.push(text.slice(cursor));

  const mappedFormats: FormatRun[] = [];
  for (const run of formats ?? []) {
    appendRun(mappedFormats, mapOffset(run.start), mapOffset(run.end), run);
  }
  return { text: parts.join(''), formats: mappedFormats.length ? mappedFormats : undefined, replacements, mapOffset, mapRange };
}
