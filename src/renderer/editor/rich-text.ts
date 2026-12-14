import type { Box } from '../../shared/board';
import { appendRun, textSegments, type FormatRun, type Marks } from '../../shared/inline-format';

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

/** Read Chromium's native editing DOM as plain text and allowed inline styles.
 * Counting caret offsets during this walk gives DIV/P breaks the same length
 * in chat anchors and stored text, including the browser's empty-line BR. */
export function readRichText(root: HTMLElement) {
  let text = '';
  const formats: FormatRun[] = [];
  const selection = root.ownerDocument.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
  let start: number | undefined;
  let end: number | undefined;
  function boundary(node: Node, offset: number) {
    if (range?.startContainer === node && range.startOffset === offset) start = text.length;
    if (range?.endContainer === node && range.endOffset === offset) end = text.length;
  }
  function append(value: string, style: Marks) {
    const from = text.length;
    text += value;
    appendRun(formats, from, text.length, style);
  }
  function walk(node: Node, inherited: Marks) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (range?.startContainer === node) start = text.length + range.startOffset;
      if (range?.endContainer === node) end = text.length + range.endOffset;
      append(node.textContent ?? '', inherited);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const tag = node.tagName;
    const style = { ...inherited };
    if (tag === 'B' || tag === 'STRONG' || node.style.fontWeight === 'bold' || Number(node.style.fontWeight) >= 600) style.bold = true;
    if (node.style.fontWeight === 'normal' || node.style.fontWeight === '400') delete style.bold;
    if (tag === 'I' || tag === 'EM' || node.style.fontStyle === 'italic') style.italic = true;
    if (node.style.fontStyle === 'normal') delete style.italic;
    if (tag === 'U' || node.style.textDecorationLine.includes('underline')) style.underline = true;
    if (tag === 'BR') {
      boundary(node, 0);
      if (node.nextSibling) append('\n', style);
      return;
    }
    let previousBlock = false;
    node.childNodes.forEach((child, index) => {
      const block = child instanceof HTMLElement && /^(DIV|P)$/.test(child.tagName);
      if (index > 0 && (block || previousBlock)) append('\n', style);
      boundary(node, index);
      walk(child, style);
      previousBlock = block;
    });
    boundary(node, node.childNodes.length);
  }
  walk(root, {});
  return { text, formats: formats.length ? formats : undefined,
    range: start === undefined || end === undefined ? null : { start, end } };
}

/** Initial snapshot contains only text nodes and inline formatting elements. */
export function selectRichRange(root: HTMLElement, range: EditorRange) {
  const doc = root.ownerDocument;
  const domRange = doc.createRange();
  domRange.selectNodeContents(root);
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let position = 0;
  let hasStart = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const limit = position + (node.textContent?.length ?? 0);
    if (!hasStart && range.start <= limit) {
      domRange.setStart(node, Math.max(0, range.start - position));
      hasStart = true;
    }
    if (range.end <= limit) {
      domRange.setEnd(node, Math.max(0, range.end - position));
      break;
    }
    position = limit;
  }
  const selection = doc.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(domRange);
}
