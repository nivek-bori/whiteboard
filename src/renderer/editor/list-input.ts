import { listMarkerSelection, normalizeListPrefixRange, type ListEdit } from '../../shared/list-editing';
import { readRichText, selectRichRange, writeRichText } from './rich-text';

/** One native replacement keeps a multi-line list operation on the editor's undo stack. */
export function applyListInput(root: HTMLElement, next: ListEdit) {
  const { start, end, text, formats } = next.replacements[0];
  const doc = root.ownerDocument;
  selectRichRange(root, { start, end });
  let changed: boolean;
  if (!text.length) {
    changed = doc.execCommand('delete');
  } else if (!formats?.length && start === end && /^ +$/.test(text)) {
    changed = doc.execCommand('insertHTML', false, text);
  } else {
    const fragment = doc.createElement('span');
    fragment.style.whiteSpace = 'pre-wrap';
    fragment.style.fontWeight = 'normal';
    fragment.style.fontStyle = 'normal';
    fragment.style.textDecoration = 'none';
    writeRichText(fragment, { x: 0, y: 0, text, formats });
    changed = doc.execCommand('insertHTML', false, fragment.outerHTML);
  }
  if (!changed) return false;
  selectRichRange(root, next.range, undefined, next.backward);
  return true;
}

export function moveListMarkerCaret(root: HTMLElement, direction: 'left' | 'right', extend: boolean) {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.rangeCount) return false;
  const { text, range } = readRichText(root);
  if (!range) return false;
  const nativeRange = selection.getRangeAt(0);
  const backward = !selection.isCollapsed && selection.anchorNode === nativeRange.endContainer && selection.anchorOffset === nativeRange.endOffset;
  const move = listMarkerSelection(text, backward ? range.end : range.start, backward ? range.start : range.end, direction, extend);
  if (!move) return false;
  const { anchor, focus } = move;
  selectRichRange(root, { start: Math.min(anchor, focus), end: Math.max(anchor, focus) }, undefined, anchor > focus);
  return true;
}

export function snapListPrefixSelection(root: HTMLElement, selection: Selection, clampAll = false) {
  const { text, range } = readRichText(root);
  if (!range) return;
  const nativeRange = selection.getRangeAt(0);
  const backward = !selection.isCollapsed && selection.anchorNode === nativeRange.endContainer && selection.anchorOffset === nativeRange.endOffset;
  const snapped = normalizeListPrefixRange(text, range, clampAll || backward);
  if (!snapped) return;
  selectRichRange(root, snapped, undefined, backward);
}
