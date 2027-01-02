import type { Box } from '../../shared/board';
import { appendRun, textSegments, type FormatRun, type Marks } from '../../shared/inline-format';
import { listItems, projectListIndents } from '../../shared/list-editing';

export function listDisplayBox(box: Box): Box {
  const { contents } = projectListIndents(box);
  return contents.text === box.text ? box : { ...box, text: contents.text, formats: contents.formats?.slice() };
}

export function writeRichText(element: HTMLElement, box: Box, fillTrailingLine = false) {
  const doc = element.ownerDocument;
  const fragment = doc.createDocumentFragment();
  for (const { text, style } of textSegments(box.text, box.formats)) {
    let node: Node = doc.createTextNode(text);
    for (const [enabled, tag] of [[style?.bold, 'b'], [style?.italic, 'i'], [style?.underline, 'u']] as const) {
      if (!enabled) continue;
      const parent = doc.createElement(tag);
      parent.appendChild(node);
      node = parent;
    }
    fragment.appendChild(node);
  }
  if (fillTrailingLine && (!box.text || /[\r\n]$/.test(box.text))) fragment.append('\u200b');
  element.replaceChildren(fragment);
}

export type EditorRange = { start: number; end: number };
type DomPoint = { node: Node; offset: number };
type ReadInlineAtom = (element: HTMLElement, offset: number) => string | undefined;

const blockTags = /^(DIV|P)$/;
const lineFillers = new WeakSet<Node>();

function endsInlineLine(root: HTMLElement, node: Node): boolean {
  for (let current = node; current !== root; current = current.parentNode!) {
    if (blockTags.test(current.nodeName)) break;
    const next = current.nextSibling;
    if (next) return blockTags.test(next.nodeName);
  }
  return true;
}

export function noteNativeLineBreak(root: HTMLElement) {
  const selection = root.ownerDocument.getSelection();
  const node = selection?.anchorNode;
  // Chromium puts the caret before a second LF that holds the empty line open.
  if (selection?.isCollapsed && selection.anchorOffset === 0 && node?.nodeType === Node.TEXT_NODE &&
      node.nodeValue === '\n' && root.contains(node) && node.previousSibling?.nodeValue?.endsWith('\n') &&
      endsInlineLine(root, node)) lineFillers.add(node);
}

export function writeEditorText(root: HTMLElement, box: Box) {
  writeRichText(root, box);
  if (/[\r\n]$/.test(box.text)) root.append(root.ownerDocument.createElement('br'));
}

/** Read Chromium's native editing DOM as plain text and allowed inline styles.
 * Counting caret offsets during this walk gives DIV/P breaks the same length
 * in chat anchors and stored text, including the browser's empty-line BR. */
function scanRichText(root: HTMLElement, requested?: EditorRange, readAtom?: ReadInlineAtom,
  locate?: (offset: number, node: Node, nodeOffset: number, length: number) => void, target?: AbstractRange) {
  let text = '';
  let bareNewline = false;
  const formats: FormatRun[] = [];
  const selection = root.ownerDocument.getSelection();
  const range = target ?? (selection?.rangeCount ? selection.getRangeAt(0) : undefined);
  let start: number | undefined;
  let end: number | undefined;
  let startPoint: { node: Node; offset: number } | undefined;
  let endPoint: { node: Node; offset: number } | undefined;
  const prefer = (point: { node: Node } | undefined, node: Node) => !point ||
    (point.node !== node && point.node.contains(node) && node.nodeName !== 'BR');
  function boundary(node: Node, offset: number) {
    locate?.(text.length, node, offset, 0);
    if (range?.startContainer === node && range.startOffset === offset) start = text.length;
    if (range?.endContainer === node && range.endOffset === offset) end = text.length;
    if (requested?.start === text.length && prefer(startPoint, node)) startPoint = { node, offset };
    if (requested?.end === text.length && prefer(endPoint, node)) endPoint = { node, offset };
  }
  function append(value: string, style: Marks) {
    const from = text.length;
    text += value;
    appendRun(formats, from, text.length, style);
  }
  function walk(node: Node, inherited: Marks) {
    if (node.nodeType === Node.TEXT_NODE) {
      const raw = node.nodeValue ?? '';
      const filler = lineFillers.has(node) && raw.endsWith('\n') && endsInlineLine(root, node);
      const value = filler ? raw.slice(0, -1) : raw;
      locate?.(text.length, node, 0, value.length);
      if (requested && prefer(startPoint, node) && requested.start >= text.length && requested.start <= text.length + value.length) {
        startPoint = { node, offset: requested.start - text.length };
      }
      if (requested && prefer(endPoint, node) && requested.end >= text.length && requested.end <= text.length + value.length) {
        endPoint = { node, offset: requested.end - text.length };
      }
      if (range?.startContainer === node) start = text.length + Math.min(range.startOffset, value.length);
      if (range?.endContainer === node) end = text.length + Math.min(range.endOffset, value.length);
      append(value, inherited);
      if (raw) bareNewline = !filler && value.endsWith('\n');
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const atom = readAtom?.(node, text.length);
    if (atom !== undefined) {
      if (range && node.contains(range.startContainer)) start = text.length;
      append(atom, inherited);
      if (range && node.contains(range.endContainer)) end = text.length;
      bareNewline = false;
      return;
    }
    const tag = node.tagName;
    const style = { ...inherited };
    if (tag === 'B' || tag === 'STRONG' || node.style.fontWeight === 'bold' || Number(node.style.fontWeight) >= 600) style.bold = true;
    if (node.style.fontWeight === 'normal' || node.style.fontWeight === '400') delete style.bold;
    if (tag === 'I' || tag === 'EM' || node.style.fontStyle === 'italic') style.italic = true;
    if (node.style.fontStyle === 'normal') delete style.italic;
    if (tag === 'U' || node.style.textDecorationLine.includes('underline')) style.underline = true;
    if (tag === 'BR') {
      boundary(node, 0);
      // A line-ending BR keeps Chromium's caret visible. The block boundary
      // already contributes the newline when another paragraph follows.
      if (!endsInlineLine(root, node)) append('\n', style);
      bareNewline = false;
      return;
    }
    let previousBlock = false;
    node.childNodes.forEach((child, index) => {
      const block = child instanceof HTMLElement && blockTags.test(child.tagName);
      if (index > 0 && (block || previousBlock)) {
        // A literal LF without a caret filler already separates these lines.
        if (!bareNewline) append('\n', style);
        bareNewline = false;
      }
      boundary(node, index);
      walk(child, style);
      previousBlock = block;
    });
    boundary(node, node.childNodes.length);
  }
  walk(root, {});
  return { text, formats: formats.length ? formats : undefined,
    range: start === undefined || end === undefined ? null : { start, end }, startPoint, endPoint };
}

export function readRichText(root: HTMLElement, readAtom?: ReadInlineAtom, target?: AbstractRange) {
  const { text, formats, range } = scanRichText(root, undefined, readAtom, undefined, target);
  return { text, formats, range };
}

export function selectRichRange(root: HTMLElement, range: EditorRange, readAtom?: ReadInlineAtom, backward = false) {
  const { startPoint, endPoint } = scanRichText(root, range, readAtom);
  const fallback = { node: root, offset: root.childNodes.length };
  const anchor = (backward ? endPoint : startPoint) ?? fallback;
  const focus = (backward ? startPoint : endPoint) ?? fallback;
  root.ownerDocument.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
}

export function richTextRange(root: HTMLElement, offsets: EditorRange): Range | null {
  const { text, startPoint, endPoint } = scanRichText(root, offsets);
  if (offsets.start < 0 || offsets.end > text.length || offsets.start >= offsets.end || !startPoint || !endPoint) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(startPoint.node, startPoint.offset);
  range.setEnd(endPoint.node, endPoint.offset);
  return range;
}

function richTextRanges(root: HTMLElement, offsets: readonly number[]): Range[] {
  const points: DomPoint[] = [];
  let index = 0;
  scanRichText(root, undefined, undefined, (start, node, nodeOffset, length) => {
    while (index < offsets.length && offsets[index] < start) index++;
    for (let i = index; i < offsets.length && offsets[i] <= start + length; i++) {
      if (!points[i] || points[i].node !== node && points[i].node.contains(node) && node.nodeName !== 'BR') {
        points[i] = { node, offset: nodeOffset + offsets[i] - start };
      }
    }
  });
  const ranges: Range[] = [];
  for (let i = 0; i < offsets.length; i += 2) {
    const start = points[i];
    const end = points[i + 1];
    if (!start || !end) continue;
    const range = root.ownerDocument.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    ranges.push(range);
  }
  return ranges;
}

function listSelectionOffsets(root: HTMLElement): number[] | undefined {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return;
  const { text, range } = readRichText(root);
  if (!range) return;
  const offsets: number[] = [];
  let start = range.start;
  for (const item of listItems(text)) {
    if (item.start >= range.end) break;
    if (item.contentStart <= start) continue;
    if (start < item.start) offsets.push(start, item.start);
    start = item.contentStart;
  }
  if (start === range.start) return;
  if (start < range.end) offsets.push(start, range.end);
  return offsets;
}

export function observeListSelection(root: HTMLElement) {
  const registry = CSS.highlights;
  const name = 'wb-list-selection';
  const highlight = registry.get(name) ?? new Highlight();
  highlight.priority = 2;
  registry.set(name, highlight);
  let ranges: Range[] = [];
  function update() {
    for (const range of ranges) highlight.delete(range);
    const offsets = listSelectionOffsets(root);
    ranges = offsets ? richTextRanges(root, offsets) : [];
    for (const range of ranges) highlight.add(range);
    root.toggleAttribute('data-list-selection', offsets !== undefined);
  }
  const observer = new MutationObserver(update);
  observer.observe(root, { childList: true, characterData: true, subtree: true });
  root.ownerDocument.addEventListener('selectionchange', update);
  update();
  return () => {
    observer.disconnect();
    root.ownerDocument.removeEventListener('selectionchange', update);
    for (const range of ranges) highlight.delete(range);
    root.removeAttribute('data-list-selection');
  };
}

export function observeCheckedTodos(root: HTMLElement) {
  const registry = CSS.highlights;
  const name = 'wb-checked-todo';
  const highlight = registry.get(name) ?? new Highlight();
  registry.set(name, highlight);
  let ranges: Range[] = [];
  function clear() {
    for (const range of ranges) highlight.delete(range);
    ranges = [];
  }
  function update() {
    clear();
    const { text } = readRichText(root);
    if (!text.includes('☑')) return;
    const offsets = listItems(text).flatMap(item => item.checked && item.contentStart < item.end
      ? [item.contentStart, item.end] : []);
    if (offsets.length) ranges = richTextRanges(root, offsets);
    for (const range of ranges) highlight.add(range);
  }
  const observer = new MutationObserver(update);
  observer.observe(root, { childList: true, characterData: true, subtree: true });
  update();
  return () => {
    observer.disconnect();
    clear();
  };
}
