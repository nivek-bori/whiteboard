import type { RegionAnchor } from './region-chat';

type TextAnchor = Extract<RegionAnchor, { kind: 'text' }>;

/** UTF-16 offset mapping with inward-facing boundaries at insertions. */
export function followText(anchor: TextAnchor, previous: string | undefined, next: string): TextAnchor {
  const { start, end, quote } = anchor;
  const move = (a: number, b: number): TextAnchor => {
    const text = next.slice(a, b);
    return a === start && b === end && quote === text ? anchor : { ...anchor, start: a, end: b, quote: text };
  };
  if (!quote) return move(Math.min(start, next.length), Math.min(start, next.length));
  if (previous === undefined || previous.slice(start, end) !== quote) {
    if (next.slice(start, end) === quote) return anchor;
    const index = next.indexOf(quote);
    // A unique quotation can be recovered after an external edit while the app was closed.
    return index !== -1 && next.indexOf(quote, index + 1) === -1 ? move(index, index + quote.length)
      : move(Math.min(start, next.length), Math.min(start, next.length));
  }
  if (previous === next) return anchor;
  let first = 0;
  while (first < previous.length && first < next.length && next[first] === previous[first]) first++;
  let oldEnd = previous.length, newEnd = next.length;
  while (oldEnd > first && newEnd > first && previous[oldEnd - 1] === next[newEnd - 1]) { oldEnd--; newEnd--; }
  if (end <= first) return anchor;
  const delta = newEnd - oldEnd;
  if (start >= oldEnd) return move(start + delta, end + delta);
  if (first < start && oldEnd > end) return followText(anchor, undefined, next);
  return move(Math.min(start, first), end > oldEnd ? end + delta : newEnd);
}
