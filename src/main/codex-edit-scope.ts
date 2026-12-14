import { isDeepStrictEqual } from 'node:util';
import { hasOwn, type Board, type Box } from '../shared/board';
import { appendRun, sameFormats, type FormatRun } from '../shared/inline-format';
import type { RegionAnchor } from '../shared/region-chat';

function outsideScope(entity: string): never {
  throw new Error(`This edit would change ${entity} outside the chat selection.`);
}

function sliceFormats(box: Box, start: number, end: number) {
  const result: FormatRun[] = [];
  for (const run of box.formats ?? []) {
    appendRun(result, Math.max(run.start, start) - start, Math.min(run.end, end) - start, run);
  }
  return result;
}

function checkTextRange(before: Box, after: Box | undefined, anchor: Extract<RegionAnchor, {kind:'text'}>) {
  const { start, end, quote } = anchor;
  if (!after || !quote || before.text.slice(start, end) !== quote) outsideScope('the anchored text');
  const { text, formats: _beforeFormats, ...beforeStyles } = before;
  const { text: edited, formats: _afterFormats, ...afterStyles } = after;
  const suffixStart = end + edited.length - text.length;
  if (suffixStart < start || edited.slice(0, start) !== text.slice(0, start)
      || edited.slice(suffixStart) !== text.slice(end)
      || !sameFormats(sliceFormats(before, 0, start), sliceFormats(after, 0, start))
      || !sameFormats(sliceFormats(before, end, text.length), sliceFormats(after, suffixStart, edited.length))
      || !isDeepStrictEqual(beforeStyles, afterStyles)) outsideScope('the text box');
}

/** Check the complete transaction, including implicit connector removals and whole-tree moves. */
export function enforceEditScope(before: Board, after: Board, anchor: RegionAnchor): void {
  const selected = new Set(anchor.kind === 'objects' ? anchor.ids : []);
  for (const [id, box] of Object.entries(before.boxes)) {
    if (selected.has(id)) continue;
    const next = hasOwn(after.boxes, id) ? after.boxes[id] : undefined;
    if (isDeepStrictEqual(box, next)) continue;
    if (anchor.kind === 'text' && anchor.boxId === id) checkTextRange(box, next, anchor);
    else outsideScope(`box “${id}”`);
  }
  for (const [id, arrow] of Object.entries(before.arrows)) {
    const next = hasOwn(after.arrows, id) ? after.arrows[id] : undefined;
    if (selected.has(id) || isDeepStrictEqual(arrow, next)) continue;
    const deletedEndpoint = [arrow.from, arrow.to].some(endpoint => selected.has(endpoint) && !hasOwn(after.boxes, endpoint));
    if (!next && deletedEndpoint) continue;
    outsideScope(`arrow “${id}”`);
  }
  // Trees have no selectable wrapper. Their members authorize membership and anchor edits.
  for (const id of new Set([...Object.keys(before.trees ?? {}), ...Object.keys(after.trees ?? {})])) {
    const prev = before.trees && hasOwn(before.trees, id) ? before.trees[id] : undefined;
    const next = after.trees && hasOwn(after.trees, id) ? after.trees[id] : undefined;
    if (isDeepStrictEqual(prev, next)) continue;
    const protectedMember = (member: string) => hasOwn(before.boxes, member) && !selected.has(member);
    const beforeMembers = prev?.members.filter(protectedMember) ?? [];
    const afterMembers = next?.members.filter(protectedMember) ?? [];
    if (!isDeepStrictEqual(beforeMembers, afterMembers) ||
        (beforeMembers.length > 0 && (prev?.x !== next?.x || prev?.y !== next?.y))) {
      outsideScope(`tree “${id}”`);
    }
  }
}
