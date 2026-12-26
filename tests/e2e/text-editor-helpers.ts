import type { Locator } from 'playwright';

type Direction = 'forward' | 'backward' | 'none';
type EditorSelection = { start: number; end: number; direction: Direction };
type EditorState = { text: string; selection: EditorSelection | null };

function inspectEditor(element: HTMLElement, requested?: EditorSelection): EditorState {
  const document = element.ownerDocument;
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
    if (requested) {
      element.focus();
      element.setSelectionRange(requested.start, requested.end, requested.direction);
    }
    const { value, selectionStart, selectionEnd, selectionDirection } = element;
    return {
      text: value,
      selection: selectionStart === null || selectionEnd === null ? null : {
        start: selectionStart, end: selectionEnd, direction: selectionDirection ?? 'none',
      },
    };
  }
  if (!element.isContentEditable) throw new Error('Expected a text editor');

  let text = '';
  type Point = { node: Node; offset: number; index: number };
  const points: Point[] = [];

  function walk(parent: HTMLElement) {
    let previousBlock = false;
    for (const [offset, child] of Array.from(parent.childNodes).entries()) {
      const block = child instanceof HTMLElement && /^(DIV|P)$/.test(child.tagName);
      if (offset > 0 && (block || previousBlock)) text += '\n';
      points.push({ node: parent, offset, index: text.length });
      if (child instanceof Text) {
        const value = child.data;
        const start = text.length;
        for (let index = 0; index <= value.length; index++) {
          points.push({ node: child, offset: index, index: start + index });
        }
        text += value;
      } else if (child instanceof HTMLBRElement) {
        if (child.nextSibling) text += '\n';
      } else if (child instanceof HTMLElement) {
        walk(child);
      }
      previousBlock = block;
    }
    points.push({ node: parent, offset: parent.childNodes.length, index: text.length });
  }

  walk(element);
  if (text.endsWith('\u200b')) text = text.slice(0, -1);

  const selection = document.getSelection();
  if (!selection) throw new Error('Missing document selection');
  if (requested) {
    const pointAt = (index: number) => {
      if (index < 0 || index > text.length) throw new Error(`Editor offset out of bounds: ${index}`);
      const point = points.find(point => point.index === index && point.node instanceof Text)
        ?? points.find(point => point.index === index);
      if (!point) throw new Error(`Missing editor position: ${index}`);
      return point;
    };
    const start = pointAt(requested.start);
    const end = pointAt(requested.end);
    const [anchor, focus] = requested.direction === 'backward' ? [end, start] : [start, end];
    element.focus();
    selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
  }

  const offsetAt = (node: Node | null, offset: number) => {
    const point = points.find(point => point.node === node && point.offset === offset);
    return point && Math.min(point.index, text.length);
  };
  const anchor = offsetAt(selection.anchorNode, selection.anchorOffset);
  const focus = offsetAt(selection.focusNode, selection.focusOffset);
  return {
    text,
    selection: anchor === undefined || focus === undefined ? null : {
      start: Math.min(anchor, focus), end: Math.max(anchor, focus),
      direction: anchor === focus ? 'none' : anchor < focus ? 'forward' : 'backward',
    },
  };
}

export async function editorText(editor: Locator) {
  return (await editor.evaluate(inspectEditor)).text;
}

export async function setEditorRange(editor: Locator, start: number, end: number, direction: Direction = 'forward') {
  await editor.evaluate(inspectEditor, { start, end, direction });
}

export async function readEditorSelection(editor: Locator) {
  const { selection } = await editor.evaluate(inspectEditor);
  if (!selection) throw new Error('Missing editor selection');
  return selection;
}
